// SPDX-License-Identifier: MIT
// Tournament commentary: the receiving Stream Tech (tn.voice), voice signalling (tn.rtc) and the commentary mix in
// viewers' games (sp.au on the spectator relay). Spec: docs/design/specs/2026-12-20-obs-commentary-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(new AccountStore(null), { now: clock.now, random: () => 0.9 });
  const udpOut = [];
  hub.udpSend = (ep, obj) => udpOut.push({ ep, obj });
  let n = 0;
  const client = () => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    return {
      id, inbox,
      send: m => hub.handle(id, m),
      last: t => [...inbox].reverse().find(m => m.t === t),
      all: t => inbox.filter(m => m.t === t),
      clear: () => { inbox.length = 0; },
      close: () => hub.disconnect(id),
    };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.pid = c.last('welcome').player.id; c.name = name; return c; };
  return { hub, clock, client, player, udpOut };
}

/** Started 4-player bracket (W1-1 = a v d) with Stream Tech e, Commentators f and g, viewer h, Mod b. */
function crew() {
  const env = setup();
  const [a, b, c, d, e, f, g, h] = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'].map(env.player);
  a.send({ t: 'tn.create', name: 'Friday Cup', size: 8 });
  const id = a.last('tn.state').tournament.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  a.send({ t: 'tn.start', id });
  for (const p of [e, f, g, h]) p.send({ t: 'tn.watch', id });
  const role = (by, who, r, on = true) => by.send({ t: 'tn.role', id, player: who.pid, role: r, on });
  role(a, e, 'tech'); role(a, b, 'mod'); role(e, f, 'commentator'); role(e, g, 'commentator');
  return { ...env, a, b, c, d, e, f, g, h, id, role };
}
const T = (env) => env.hub.tournaments.get(env.id);
const err = p => p.last('error')?.code;

test('a stream tech turns on receiving: voiceHost is public, the voice key goes to them alone', () => {
  const env = crew();
  env.e.send({ t: 'tn.voice', id: env.id, on: true });
  assert.equal(T(env).voiceHost, env.e.pid);
  const k = env.e.last('tn.voiceKey');
  assert.ok(k && k.key.length >= 16 && k.id === env.id);
  for (const p of [env.a, env.f, env.h]) {
    assert.equal(p.last('tn.voiceKey'), undefined);
    const v = p.last('tn.state').tournament;
    assert.equal(v.voiceHost, env.e.pid);
    assert.equal(JSON.stringify(v).includes(k.key), false, 'the key is never in a tournament view');
  }
});

test('only a stream tech may receive; a commentator, a mod and the creator are refused', () => {
  const env = crew();
  for (const p of [env.f, env.b, env.a]) {
    p.send({ t: 'tn.voice', id: env.id, on: true });
    assert.equal(err(p), 'not_allowed');
  }
  assert.equal(T(env).voiceHost, null);
});

test('the newest stream tech to turn it on receives, with a new key; off only by the one receiving', () => {
  const env = crew();
  const e2 = env.player('India');
  e2.send({ t: 'tn.watch', id: env.id });
  env.role(env.a, e2, 'tech');
  env.e.send({ t: 'tn.voice', id: env.id, on: true });
  const k1 = env.e.last('tn.voiceKey').key;
  e2.send({ t: 'tn.voice', id: env.id, on: true });
  assert.equal(T(env).voiceHost, e2.pid);
  assert.notEqual(e2.last('tn.voiceKey').key, k1);
  env.e.send({ t: 'tn.voice', id: env.id, on: false });
  assert.equal(T(env).voiceHost, e2.pid, 'switching off someone else does nothing');
  e2.send({ t: 'tn.voice', id: env.id, on: false });
  assert.equal(T(env).voiceHost, null);
  assert.equal(T(env).hub.voiceKey, null);
});

test('losing the stream tech role stops receiving', () => {
  const env = crew();
  env.e.send({ t: 'tn.voice', id: env.id, on: true });
  env.role(env.a, env.e, 'tech', false);
  assert.equal(T(env).voiceHost, null);
});

test('tn.rtc passes between a commentator and the receiving stream tech, both ways, with the sender named', () => {
  const env = crew();
  env.e.send({ t: 'tn.voice', id: env.id, on: true });
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'offer', body: { sdp: 'v=0 offer' } });
  assert.deepEqual(env.e.last('tn.rtc'), { t: 'tn.rtc', id: env.id, from: env.f.pid, kind: 'offer', body: { sdp: 'v=0 offer' } });
  env.e.send({ t: 'tn.rtc', id: env.id, to: env.f.pid, kind: 'answer', body: { sdp: 'v=0 answer' } });
  assert.equal(env.f.last('tn.rtc').kind, 'answer');
  assert.equal(env.f.last('tn.rtc').from, env.e.pid);
  assert.equal(env.g.last('tn.rtc'), undefined, 'the other commentator hears nothing of it');
});

test('tn.rtc refused: nobody receiving, a viewer, commentator to commentator, a player, a bad kind', () => {
  const env = crew();
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'offer', body: {} });
  assert.equal(err(env.f), 'not_allowed', 'no stream tech receives yet');
  env.e.send({ t: 'tn.voice', id: env.id, on: true });
  env.h.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'offer', body: {} });
  assert.equal(err(env.h), 'not_allowed');
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.g.pid, kind: 'offer', body: {} });
  assert.equal(err(env.f), 'not_allowed');
  env.e.send({ t: 'tn.rtc', id: env.id, to: env.a.pid, kind: 'answer', body: {} });
  assert.equal(err(env.e), 'not_allowed', 'the host may only answer commentators');
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'chat', body: {} });
  assert.equal(err(env.f), 'bad_rtc');
  assert.equal(env.e.all('tn.rtc').length, 0);
});

test('tn.rtc limits: 16 KB a message, 60 a player in 10 s', () => {
  const env = crew();
  env.e.send({ t: 'tn.voice', id: env.id, on: true });
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'offer', body: { sdp: 'x'.repeat(17 * 1024) } });
  assert.equal(err(env.f), 'too_big');
  for (let i = 0; i < 60; i++) env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'ice', body: { c: i } });
  assert.equal(env.e.all('tn.rtc').length, 60);
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'ice', body: { c: 'one more' } });
  assert.equal(err(env.f), 'slow_down');
  env.clock.advance(10_001);
  env.f.send({ t: 'tn.rtc', id: env.id, to: env.e.pid, kind: 'ice', body: { c: 'later' } });
  assert.equal(env.e.all('tn.rtc').length, 61);
});

// ---------- the commentary mix in viewers' games ----------
function streaming() {
  const env = crew();
  const { a, d, e, f, h, id } = env;
  env.e.send({ t: 'tn.voice', id, on: true });
  const key = e.last('tn.voiceKey').key;
  e.send({ t: 'tn.stream', id, setId: 'W1-1' });
  h.send({ t: 'tn.watch', id, setId: 'W1-1' });
  a.send({ t: 'tn.watch', id, setId: 'W1-1' });          // a player who also watches their own set
  a.send({ t: 'tn.ready', id }); d.send({ t: 'tn.ready', id });
  const mid = a.last('mm.found').matchId;
  for (const x of [a, d]) x.send({ t: 'cs.lock', matchId: mid, charId: 'random' });
  for (const x of [a, d]) x.send({ t: 'match.ready', matchId: mid });
  const EP = { a: { address: '10.0.0.1', port: 1001 }, f: { address: '10.0.0.6', port: 1006 }, h: { address: '10.0.0.8', port: 1008 }, e: { address: '10.0.0.5', port: 1005 } };
  const sub = (p, au) => env.hub.onUdp({ t: 'sp.sub', matchId: mid, playerId: p.pid, key: p.last('sp.start').key, have: 0, ...(au === undefined ? {} : { au }) }, EP[p === a ? 'a' : p === f ? 'f' : 'h']);
  const au = (extra = {}) => env.hub.onUdp({ t: 'sp.au', matchId: mid, playerId: e.pid, key, f: 300, a: ['T3B1c0hlYWQ='], ...extra }, EP.e);
  const got = p => env.udpOut.filter(o => o.ep.port === EP[p].port && o.obj.t === 'sp.au');
  return { ...env, key, mid, EP, sub, au, got };
}

test('sp.au reaches the watchers who listen, stamped with its frame; never the players, never the muted', () => {
  const env = streaming();
  assert.ok(env.h.last('sp.start') && env.f.last('sp.start'), 'h and the commentator got a watch key');
  assert.equal(env.a.last('sp.start'), undefined, 'a player gets no watch key for their own game (rust test: and no sp.au)');
  env.sub(env.h, true); env.sub(env.f, false);
  env.udpOut.length = 0;
  env.au();
  assert.deepEqual(env.got('h').map(o => o.obj), [{ t: 'sp.au', matchId: env.mid, f: 300, a: ['T3B1c0hlYWQ='] }]);
  assert.equal(env.got('f').length, 0, 'muted (au:false)');
  // h mutes: the server stops sending, which saves upload too
  env.sub(env.h, false); env.udpOut.length = 0; env.au();
  assert.equal(env.got('h').length, 0);
  // a launcher from before commentary (no au in its sp.sub) gets none
  env.sub(env.h); env.udpOut.length = 0; env.au();
  assert.equal(env.got('h').length, 0);
});

test('sp.au dropped: wrong key, not the receiving stream tech, a set not on stream, bad frames or audio', () => {
  const env = streaming();
  env.sub(env.h, true);
  env.udpOut.length = 0;
  env.au({ key: 'wrong' });
  env.au({ playerId: env.f.pid });
  env.au({ f: -1 }); env.au({ f: 1.5 }); env.au({ f: 200_000 }); env.au({ f: '300' });
  env.au({ a: [] }); env.au({ a: Array(7).fill('QQ==') }); env.au({ a: ['x'.repeat(401)] }); env.au({ a: ['<script>'] }); env.au({ a: [5] }); env.au({ a: 'QQ==' });
  assert.equal(env.got('h').length, 0);
  env.e.send({ t: 'tn.stream', id: env.id, setId: 'W1-2' });   // another set on stream: this game's mix stops
  env.au();
  assert.equal(env.got('h').length, 0);
  env.e.send({ t: 'tn.stream', id: env.id, setId: 'W1-1' });
  env.au();
  assert.equal(env.got('h').length, 1, 'back on stream: it flows again');
});

test('sp.au: an old key stops working once another stream tech takes over', () => {
  const env = streaming();
  env.sub(env.h, true);
  const e2 = env.player('India');
  e2.send({ t: 'tn.watch', id: env.id });
  env.role(env.a, e2, 'tech');
  e2.send({ t: 'tn.voice', id: env.id, on: true });
  env.udpOut.length = 0;
  env.au();
  assert.equal(env.got('h').length, 0);
});

test('sp.au budget: at most 20 a second per game', () => {
  const env = streaming();
  env.sub(env.h, true);
  env.udpOut.length = 0;
  for (let i = 0; i < 50; i++) env.au({ f: 300 + i * 6 });
  assert.equal(env.got('h').length, 20);
  env.clock.advance(1000);
  for (let i = 0; i < 50; i++) env.au({ f: 900 + i * 6 });
  assert.equal(env.got('h').length, 40);
});
