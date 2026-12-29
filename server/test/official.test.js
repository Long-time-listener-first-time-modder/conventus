// SPDX-License-Identifier: MIT
// The public server's own rules: only the official launcher gets in, and chat needs an account that has run the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Hub } from '../src/hub.js';
import { AccountStore } from '../src/accounts.js';

const KEY = 'k'.repeat(32);
const proofOf = (nonce, key = KEY) => crypto.createHmac('sha256', key).update('conventus-launcher:' + nonce).digest('hex');
function rig(opts) {
  const hub = new Hub(new AccountStore(null), { now: () => 1_000_000, random: () => 0.9, ...opts });
  let n = 0;
  return () => { const id = ++n, inbox = []; hub.connect(id, m => inbox.push(m)); return { inbox, send: m => hub.handle(id, m), last: t => [...inbox].reverse().find(m => m.t === t) }; };
}
const reg = (c, username) => c.send({ t: 'register', username, password: 'hunter22', version: '1.0.0' });

test('official launcher: without the right proof nothing is answered but a refusal', () => {
  const mk = rig({ launcherKeys: [KEY] }), c = mk();
  assert.match(c.last('hello').nonce, /^[\w-]{20,}$/);
  reg(c, 'Forked'); assert.equal(c.last('welcome'), undefined); assert.equal(c.last('error').code, 'not_official');
  c.send({ t: 'launcher.proof', proof: proofOf(c.last('hello').nonce, 'x'.repeat(32)) });
  reg(c, 'Forked'); assert.equal(c.last('welcome'), undefined);
  const other = mk(); c.send({ t: 'launcher.proof', proof: proofOf(other.last('hello').nonce) });   // another connection's proof
  reg(c, 'Forked'); assert.equal(c.last('welcome'), undefined);
  for (const proof of [undefined, null, 7, '', 'zz', {}]) c.send({ t: 'launcher.proof', proof });
  reg(c, 'Forked'); assert.equal(c.last('welcome'), undefined);
});

test('official launcher: the right proof opens the connection; a second key works too; an old launcher hears "outdated"', () => {
  const mk = rig({ launcherKeys: ['old'.repeat(12), KEY], minVersion: '1.0.0' }), c = mk();
  c.send({ t: 'launcher.proof', proof: proofOf(c.last('hello').nonce) }); reg(c, 'Official'); assert.ok(c.last('welcome'));
  const old = mk(); old.send({ t: 'register', username: 'Oldie', password: 'hunter22', version: '0.9.0' });
  assert.equal(old.last('error').code, 'outdated');
});

test('a server without a key takes every launcher and sends no nonce', () => {
  const c = rig({})(); assert.equal(c.last('hello').nonce, undefined); reg(c, 'Anyone'); assert.ok(c.last('welcome'));
});

test('chat needs the game: refused until the launcher has seen it run, remembered for the account', () => {
  const mk = rig({ chatNeedsGame: true }), c = mk();
  reg(c, 'Chatter'); c.send({ t: 'lobby.create', name: 'Room' });
  c.send({ t: 'lobby.chat', text: 'hello' }); assert.equal(c.last('error').code, 'no_game'); assert.ok(!c.inbox.some(m => m.t === 'lobby.chat' && m.from));
  c.send({ t: 'game.seen' }); c.send({ t: 'lobby.chat', text: 'hello again' });
  assert.ok(c.inbox.some(m => JSON.stringify(m).includes('hello again')));
  assert.ok(!JSON.stringify(c.last('welcome')).includes('hasGame'), 'not shown to others');
  const d = mk(); d.send({ t: 'login', username: 'Chatter', password: 'hunter22' }); d.send({ t: 'lobby.create', name: 'Room 2' });
  d.send({ t: 'lobby.chat', text: 'later on' }); assert.ok(d.inbox.some(m => JSON.stringify(m).includes('later on')));
});
