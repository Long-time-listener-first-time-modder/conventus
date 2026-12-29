// SPDX-License-Identifier: MIT
// Update check: the newest GitHub release of the project against this launcher's own version. Unauthenticated, at most
// once a day, silent when offline; a dismissed version stays hidden. State lives in one small JSON file.
import fs from 'node:fs';
import path from 'node:path';

export const DAY_MS = 24 * 3600 * 1000;
export const REPO = 'Long-time-listener-first-time-modder/conventus';
export const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=20`;
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/** semver 2.0 precedence (build metadata ignored): -1 / 0 / 1, or null when either side is not a version. */
export function compareSemver(a, b) {
  const x = SEMVER.exec(String(a).trim()), y = SEMVER.exec(String(b).trim());
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d) return d > 0 ? 1 : -1; }
  if (!x[4] && !y[4]) return 0;
  if (!x[4]) return 1;                              // a release is newer than its prereleases
  if (!y[4]) return -1;
  const p = x[4].split('.'), q = y[4].split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1;              // the shorter identifier list is older
    if (q[i] === undefined) return 1;
    const pn = /^\d+$/.test(p[i]), qn = /^\d+$/.test(q[i]);
    if (pn && qn) { const d = Number(p[i]) - Number(q[i]); if (d) return d > 0 ? 1 : -1; }
    else if (pn !== qn) return pn ? -1 : 1;         // numeric identifiers are older than alphanumeric ones
    else if (p[i] !== q[i]) return p[i] > q[i] ? 1 : -1;
  }
  return 0;
}

/** Is a check due? Never checked, a day has passed, or the clock moved back past the last check. */
export function shouldCheck(lastAt, now, interval = DAY_MS) {
  if (typeof lastAt !== 'number' || !Number.isFinite(lastAt)) return true;
  return lastAt > now || now - lastAt >= interval;
}

/** The highest published (non-draft) release in GitHub's list, as {version, url}; null if none is usable. */
export function pickRelease(list) {
  if (!Array.isArray(list)) return null;
  let best = null;
  for (const r of list) {
    if (!r || r.draft || typeof r.tag_name !== 'string' || typeof r.html_url !== 'string') continue;
    if (!r.html_url.toLowerCase().startsWith(`https://github.com/${REPO}/`.toLowerCase()) || !SEMVER.test(r.tag_name)) continue;   // GitHub names ignore case
    const version = r.tag_name.replace(/^v/, '');
    if (!best || compareSemver(version, best.version) > 0) best = { version, url: r.html_url };
  }
  return best;
}

export function createUpdateChecker({ file, version, fetch: doFetch = globalThis.fetch, now = Date.now, timeoutMs = 8000, interval = DAY_MS } = {}) {
  const load = () => { try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return s && typeof s === 'object' ? s : {}; } catch { return {}; } };
  const save = s => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(s)); } catch {} };
  const offer = s => {
    const l = s.latest;
    if (!l || typeof l.version !== 'string' || compareSemver(l.version, version) !== 1 || s.dismissed === l.version) return null;
    return { version: l.version, url: l.url };
  };
  return {
    /** The update to offer ({version, url}) or null. Asks GitHub only when a check is due; any failure is silent. */
    async check() {
      let s = load();
      if (shouldCheck(s.lastCheck, now(), interval)) {
        const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
        try {
          const r = await doFetch(RELEASES_API, { signal: ctl.signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'conventus-launcher' } });
          if (r?.ok) { const latest = pickRelease(await r.json()); if (latest) { s = { ...load(), lastCheck: now(), latest }; save(s); } }
        } catch {} finally { clearTimeout(timer); }
      }
      return offer(s);
    },
    /** Hide this version's banner from now on. */
    dismiss(v) { if (typeof v === 'string' && v.length < 64) save({ ...load(), dismissed: v }); },
  };
}
