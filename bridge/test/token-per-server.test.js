// SPDX-License-Identifier: MIT
// Security review 2026-12-21: the launcher keeps one session token per lobby server and sends it only to the server
// that issued it (one shared key used to hand the official lobby's token to any server the player switched to).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const app = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui', 'app.js'), 'utf8');
const store = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };
function helpers(local = store(), session = store()) {
  const src = app.slice(app.indexOf('// ---------- session tokens'), app.indexOf('function connect()'));
  const ctx = { localStorage: local, sessionStorage: session, S: { token: 'x' } };
  vm.runInNewContext(src + ';this.h = { loadToken, saveToken, clearToken };', ctx);
  return { ...ctx.h, local, session, S: ctx.S };
}
const OFFICIAL = 'wss://conventus-sc6.duckdns.org/ws', OLD = 'ws://159.89.53.1:7460/ws', OTHER = 'wss://eu.example/ws';

test('a token goes only to the server that issued it', () => {
  const h = helpers();
  h.saveToken(OFFICIAL, 'official-token');
  assert.equal(h.loadToken(OFFICIAL), 'official-token');
  assert.equal(h.loadToken(OTHER), null, "another lobby would get the official lobby's token");
  h.saveToken(OTHER, 'eu-token');
  assert.equal(h.loadToken(OTHER), 'eu-token');
  assert.equal(h.loadToken(OFFICIAL), 'official-token');
});

test("the official lobby's two addresses share one token", () => {
  const h = helpers();
  h.saveToken(OLD, 't');
  assert.equal(h.loadToken(OFFICIAL), 't');
});

test('a token saved by an older launcher is kept for the official lobby only', () => {
  const a = helpers(); a.local.setItem('sc6.token', 'legacy');
  assert.equal(a.loadToken(OTHER), null);
  assert.equal(a.local.getItem('sc6.token'), null, 'the unscoped token is gone');
  const b = helpers(); b.local.setItem('sc6.token', 'legacy');
  assert.equal(b.loadToken(OFFICIAL), 'legacy');
  assert.equal(b.loadToken(OFFICIAL), 'legacy');
});

test('log out, kicked and bad_session clear the saved token, not only the session copy', () => {
  const h = helpers();
  h.saveToken(OFFICIAL, 't'); h.clearToken(OFFICIAL);
  assert.equal(h.loadToken(OFFICIAL), null);
  assert.equal(h.S.token, null);
  for (const handler of ['kicked(m)', "m.code === 'bad_session'", 'function logout(']) {
    const at = app.indexOf(handler);
    assert.ok(at > 0 && /clearToken\(serverUrl\(\)\)/.test(app.slice(at, at + 200)), handler);
  }
  assert.doesNotMatch(app, /(local|session)Storage\.setItem\('sc6\.token'/, 'no unscoped token is written');
});
