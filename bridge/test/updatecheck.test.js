// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareSemver, shouldCheck, pickRelease, createUpdateChecker, DAY_MS } from '../src/updatecheck.js';

test('semver compare: numbers, v prefix, prerelease order', () => {
  const lt = (a, b) => { assert.equal(compareSemver(a, b), -1, `${a} < ${b}`); assert.equal(compareSemver(b, a), 1, `${b} > ${a}`); };
  lt('0.2.0-alpha', '0.2.0');
  lt('0.2.0-alpha', '0.2.0-alpha.1');
  lt('0.2.0-alpha.1', '0.2.0-alpha.2');
  lt('0.2.0-alpha.2', '0.2.0-alpha.10');          // numeric identifiers compare as numbers
  lt('0.2.0-alpha', '0.2.0-beta');
  lt('0.2.0-alpha.1', '0.2.0-alpha.beta');        // numeric < alphanumeric
  lt('0.2.0-rc.1', '0.2.0');
  lt('0.2.9', '0.10.0');
  lt('0.2.0', 'v0.2.1-alpha');
  assert.equal(compareSemver('v0.2.0-alpha', '0.2.0-alpha'), 0);
  assert.equal(compareSemver('1.0.0+build5', '1.0.0'), 0);
  assert.equal(compareSemver('garbage', '0.2.0'), null);
  assert.equal(compareSemver('0.2', '0.2.0'), null);
});

test('throttle: at most once a day, retry after a clock jump back', () => {
  const now = 10 * DAY_MS;
  assert.equal(shouldCheck(undefined, now), true);
  assert.equal(shouldCheck(null, now), true);
  assert.equal(shouldCheck(now - 1000, now), false);
  assert.equal(shouldCheck(now - DAY_MS + 1, now), false);
  assert.equal(shouldCheck(now - DAY_MS, now), true);
  assert.equal(shouldCheck(now + 5 * DAY_MS, now), true);      // last check is "in the future": the clock moved
  assert.equal(shouldCheck('x', now), true);
});

const URL_BASE = 'https://github.com/Long-time-listener-first-time-modder/conventus/releases/tag/';
const rel = (tag, extra = {}) => ({ tag_name: tag, html_url: URL_BASE + tag, draft: false, prerelease: true, ...extra });

test('pickRelease: highest non-draft release, prereleases count, foreign urls refused', () => {
  const got = pickRelease([rel('v0.2.0-alpha'), rel('v0.3.0-alpha'), rel('v0.9.0', { draft: true }), rel('junk')]);
  assert.deepEqual(got, { version: '0.3.0-alpha', url: URL_BASE + 'v0.3.0-alpha' });
  assert.equal(pickRelease([rel('v1.0.0', { html_url: 'https://evil.example/x' })]), null);
  assert.equal(pickRelease([]), null);
  assert.equal(pickRelease('nope'), null);
});

test('pickRelease: server releases (server-v tags) never count as a launcher update', () => {
  const got = pickRelease([rel('server-v0.9.0', { prerelease: false }), rel('v0.3.3-alpha'), rel('server-v1.0.0')]);
  assert.deepEqual(got, { version: '0.3.3-alpha', url: URL_BASE + 'v0.3.3-alpha' });
  assert.equal(pickRelease([rel('server-v0.2.0')]), null);
});

function mk(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'));
  const calls = [];
  let t = 5 * DAY_MS;
  const o = { file: path.join(dir, 'update.json'), version: '0.2.0-alpha', now: () => t, fetch: async url => { calls.push(url); return { ok: true, json: async () => [rel('v0.3.0-alpha')] }; }, ...over };
  return { u: createUpdateChecker(o), calls, o, advance: ms => { t += ms; }, file: o.file };
}

test('check: newer release is offered, asks GitHub once per day, remembers across restarts', async () => {
  const m = mk();
  assert.deepEqual(await m.u.check(), { version: '0.3.0-alpha', url: URL_BASE + 'v0.3.0-alpha' });
  assert.equal(m.calls.length, 1);
  assert.match(m.calls[0], /^https:\/\/api\.github\.com\/repos\/Long-time-listener-first-time-modder\/conventus\/releases/);
  await m.u.check(); assert.equal(m.calls.length, 1);                       // same day: no request, still offered
  const again = createUpdateChecker({ ...m.o });                             // a restart: state comes from the file
  assert.equal((await again.check()).version, '0.3.0-alpha'); assert.equal(m.calls.length, 1);
  m.advance(DAY_MS + 1);
  await again.check(); assert.equal(m.calls.length, 2);
});

test('check: nothing when up to date or ahead', async () => {
  assert.equal(await mk({ version: '0.3.0-alpha' }).u.check(), null);
  assert.equal(await mk({ version: '0.4.0' }).u.check(), null);
});

test('check: offline / bad answers fail silently and do not use up the day', async () => {
  for (const fetch of [async () => { throw new Error('offline'); }, async () => ({ ok: false, status: 403 }), async () => ({ ok: true, json: async () => { throw new Error('bad json'); } })]) {
    const m = mk({ fetch });
    assert.equal(await m.u.check(), null);
    assert.equal(fs.existsSync(m.file), false);
  }
  let n = 0;
  const m = mk({ fetch: async () => { if (++n === 1) throw new Error('offline'); return { ok: true, json: async () => [rel('v0.3.0-alpha')] }; } });
  assert.equal(await m.u.check(), null);
  assert.equal((await m.u.check()).version, '0.3.0-alpha');                  // next start retries right away
});

test('dismiss: that version stays hidden (also after a restart); a newer one shows again', async () => {
  const m = mk();
  await m.u.check(); m.u.dismiss('0.3.0-alpha');
  assert.equal(await m.u.check(), null);
  assert.equal(await createUpdateChecker({ ...m.o }).check(), null);
  m.o.fetch = async () => ({ ok: true, json: async () => [rel('v0.3.1-alpha'), rel('v0.3.0-alpha')] });
  m.advance(DAY_MS + 1);
  assert.equal((await createUpdateChecker({ ...m.o }).check()).version, '0.3.1-alpha');
});

test('a hung request is cut off', async () => {
  const m = mk({ timeoutMs: 30, fetch: (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))) });
  assert.equal(await m.u.check(), null);
});

test('a corrupt state file is ignored', async () => {
  const m = mk(); fs.writeFileSync(m.file, '{not json');
  assert.equal((await m.u.check()).version, '0.3.0-alpha');
});

test('agent: update-check tells the UI, update-open opens the stored release page (never a page-supplied URL), dismiss remembers', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6upd-'));
  const opened = [], sent = [], dismissed = [];
  const url = URL_BASE + 'v0.3.0-alpha';
  const a = new Agent({ modDir: dir, log: () => {}, openUrl: u => opened.push(u),
    updateCheck: { check: async () => ({ version: '0.3.0-alpha', url }), dismiss: v => dismissed.push(v) } });
  a.toUi = m => sent.push(m);
  await a.onUi({ t: 'update-open', url: 'https://evil.example' });          // before any check: nothing to open
  assert.deepEqual(opened, []);
  await a.onUi({ t: 'update-check' });
  assert.deepEqual(sent, [{ t: 'update', version: '0.3.0-alpha', url }]);
  await a.onUi({ t: 'update-open', url: 'https://evil.example' });
  assert.deepEqual(opened, [url]);
  await a.onUi({ t: 'update-dismiss' });
  assert.deepEqual(dismissed, ['0.3.0-alpha']);
  await a.onUi({ t: 'update-open' });
  assert.deepEqual(opened, [url]);                                           // dismissed: nothing offered any more
});

test('agent without an update checker (tests, practice): update-check is a no-op', async () => {
  const { Agent } = await import('../src/agent.js');
  const sent = [], a = new Agent({ modDir: os.tmpdir(), log: () => {} });
  a.toUi = m => sent.push(m);
  await a.onUi({ t: 'update-check' });
  assert.deepEqual(sent, []);
});

test('pickRelease: the owner name in the release link may differ in case (GitHub names ignore case)', () => {
  const url = 'https://github.com/long-time-listener-first-time-modder/conventus/releases/tag/v9.0.0';
  assert.deepEqual(pickRelease([{ tag_name: 'v9.0.0', html_url: url, draft: false }]), { version: '9.0.0', url });
  assert.equal(pickRelease([{ tag_name: 'v9.0.0', html_url: 'https://github.com/someone-else/conventus/releases/tag/v9.0.0' }]), null);
});
