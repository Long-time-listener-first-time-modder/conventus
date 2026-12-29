// SPDX-License-Identifier: MIT
// Downloads inside the launcher: extra packs (ground textures, themes, health bars) from this project's own GitHub
// releases. The list is packs.json on the fixed release "downloads":
//   { "format": 1, "packs": [{ "type": "ground"|"theme"|"bars", "id", "name", "author", "version": 1, "size", "sha256",
//     "file", "release" (optional, else "downloads"), "disk" (ground: size once installed), "picture": { file, size, sha256 } }] }
// Only https, only this project's release files and the GitHub file servers they redirect to. A file is opened only when
// its size and SHA-256 are the list's. Nothing about the player is sent.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPO } from './updatecheck.js';

const RELEASE = 'downloads', PREFIX = `/${REPO}/releases/download/`, SITE = 'https://github.com';
const FILE_HOSTS = ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'];
const FILE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/, SHA = /^[0-9a-f]{64}$/, ID = /^[a-z0-9-]{1,60}$/;
const MAX = { ground: 1 << 30, theme: 256 << 20, bars: 256 << 20 }, PIC_MAX = 2 << 20, LIST_MAX = 2 << 20;
const okFile = n => typeof n === 'string' && FILE.test(n) && !n.includes('..');

export const fileUrl = ({ release = RELEASE, file }, base = SITE) => `${base}${PREFIX}${release}/${file}`;
export const CATALOG_URL = fileUrl({ file: 'packs.json' });

/** May the launcher fetch this address? base: the tests' own server instead of GitHub. */
export function allowedUrl(url, base = null) {
  let u; try { u = new URL(url); } catch { return false; }
  if (base) return u.origin === new URL(base).origin;
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  return FILE_HOSTS.includes(u.hostname) || (u.hostname === 'github.com' && u.pathname.toLowerCase().startsWith(PREFIX.toLowerCase()));
}

const LAYERS = 'ground-layers';                                       // a stage laid over the game's own pictures: launchers up to 0.3.18 cannot build it and leave this type out
/** packs.json checked: the usable entries, each with a key "type/id". Throws when it is no list for this launcher. */
export function checkCatalog(j) {
  if (!j || typeof j !== 'object') throw new Error('the list cannot be read');
  if (j.format !== 1) throw new Error('the list needs a newer launcher');
  const out = [], seen = new Set(), size = (n, max) => Number.isInteger(n) && n > 0 && n <= max;
  for (const q of Array.isArray(j.packs) ? j.packs.slice(0, 500) : []) {
    const p = q?.type === LAYERS ? { ...q, type: 'ground' } : q;
    if (!p || !Object.hasOwn(MAX, p.type ?? '') || !ID.test(p.id ?? '') || typeof p.name !== 'string' || !p.name.trim() || !okFile(p.file) || !SHA.test(p.sha256 ?? '') || !size(p.size, MAX[p.type]) || !size(p.version, 1e6)) continue;
    if ((p.release !== undefined && !okFile(p.release)) || (p.type === 'ground' && !size(p.disk, 2 ** 31))) continue;
    const key = `${p.type}/${p.id}`; if (seen.has(key)) continue; seen.add(key);
    const c = p.picture, picture = c && okFile(c.file) && SHA.test(c.sha256 ?? '') && size(c.size, PIC_MAX) ? { file: c.file, size: c.size, sha256: c.sha256, release: p.release ?? RELEASE } : null;
    out.push({ key, type: p.type, id: p.id, name: p.name.trim().slice(0, 60), author: typeof p.author === 'string' ? p.author.trim().slice(0, 40) : '', version: p.version, size: p.size, sha256: p.sha256, file: p.file, release: p.release ?? RELEASE, disk: p.disk ?? 0, picture });
  }
  return out;
}

const sleep = (ms, signal) => new Promise((ok, no) => {
  const stop = () => { clearTimeout(t); no(signal.reason); }, t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
});
const final = (msg) => Object.assign(new Error(msg), { final: true });       // trying again would not help

/** GET with every redirect checked first. */
async function get(url, { fetch: doFetch = globalThis.fetch, base = null, signal, from = 0 }) {
  for (let hop = 0; hop < 6; hop++) {
    if (!allowedUrl(url, base)) throw final('the download was sent to an address this launcher does not trust');
    const res = await doFetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'Conventus', 'Accept-Encoding': 'identity', ...(from ? { Range: `bytes=${from}-` } : {}) } });
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    await res.body?.cancel?.().catch(() => {});
    url = new URL(res.headers.get('location') ?? '', url).href;
  }
  throw final('the download was sent on too often');
}

/** The list from the release page: checkCatalog's entries. */
export async function fetchCatalog({ base = null, timeoutMs = 15000, ...net } = {}) {
  const res = await get(fileUrl({ file: 'packs.json' }, base ?? SITE), { ...net, base, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 404) { await res.body?.cancel?.().catch(() => {}); return []; }                  // nothing published yet
  if (res.status !== 200) { await res.body?.cancel?.().catch(() => {}); throw new Error(`the release page answered ${res.status}`); }
  const parts = []; let n = 0;
  for await (const c of res.body) { n += c.length; if (n > LIST_MAX) throw new Error('the list is too big'); parts.push(c); }
  return checkCatalog(JSON.parse(Buffer.concat(parts).toString('utf8')));
}

async function hashOf(file) { const h = crypto.createHash('sha256'); for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20 })) h.update(c); return h.digest('hex'); }

/**
 * Fetches one file into dir and returns its path once size and hash are right. A break goes on where it stopped (also
 * after a cancel or a restart of the launcher: the .part file stays). busy(): true during a match - the connection is
 * closed and the download goes on afterwards. tries: breaks in a row without any new data before it gives up.
 */
export async function download(item, { dir, onProgress = () => {}, busy = () => false, signal = null, base = null, fetch, tries = 5, retryMs = 3000, stallMs = 30000, pollMs = 1000 } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, item.sha256 + '.part'), done = path.join(dir, item.sha256 + '.file');
  const have = () => { try { return fs.statSync(part).size; } catch { return 0; } };
  let left = tries;
  for (;;) {
    signal?.throwIfAborted();
    while (busy()) await sleep(pollMs, signal);
    let from = have();
    if (from > item.size) { fs.rmSync(part, { force: true }); from = 0; }
    onProgress(from);
    if (from === item.size) break;
    const stop = new AbortController(), both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    let stall = null; const alive = () => { clearTimeout(stall); stall = setTimeout(() => stop.abort(new Error('no answer')), stallMs); };
    let out = null, got = from;
    try {
      alive();
      const res = await get(fileUrl(item, base ?? SITE), { fetch, base, signal: both, from });
      if (res.status === 404) throw final('the file is not there any more');
      if (from && res.status === 200) got = 0;                                       // no resume here: from the start
      else if (res.status === 416) { fs.rmSync(part, { force: true }); throw new Error('starting over'); }
      else if (res.status !== (from ? 206 : 200) || (from && !(res.headers.get('content-range') ?? '').startsWith(`bytes ${from}-`))) throw new Error(`the server answered ${res.status}`);
      out = fs.openSync(part, got ? 'a' : 'w');
      for await (const c of res.body) {
        alive(); got += c.length;
        if (got > item.size) throw final('that is not the file the list describes');
        fs.writeSync(out, c); onProgress(got); left = tries;
        if (busy()) { stop.abort(new Error('match')); break; }
      }
      if (got < item.size && !busy()) throw new Error('the connection was lost');
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (e.final) { if (out !== null) { fs.closeSync(out); out = null; } fs.rmSync(part, { force: true }); throw e; }
      if (['ENOSPC', 'EACCES', 'EPERM', 'EROFS'].includes(e.code)) throw new Error(e.code === 'ENOSPC' ? 'the drive is full' : `the file could not be written (${e.code})`);
      if (!busy()) { if (--left <= 0) throw new Error('the connection was lost. Start the download again and it goes on where it stopped'); await sleep(retryMs, signal); }
    } finally { clearTimeout(stall); if (out !== null) fs.closeSync(out); stop.abort(); }
  }
  if (await hashOf(part) !== item.sha256) { fs.rmSync(part, { force: true }); throw new Error('that is not the file the list describes'); }
  signal?.throwIfAborted();
  fs.renameSync(part, done);
  return done;
}
