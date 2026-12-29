// SPDX-License-Identifier: MIT
// Tournament commentary, bridge side: the OBS plugin link (framing, pairing, proofs), the Browser Source voice page,
// the commentary mix out as sp.au, and the viewer's queue that holds commentary until the replay reaches its frame.
// Design: docs/design/specs/2026-12-20-obs-commentary-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Agent } from '../src/agent.js';
import { OBS, obsFrame, FrameReader, hmac, voiceFrame, cleanRoster, cleanMix, AuQueue, PairingStore } from '../src/commentary.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pcmFrame = (slot, seq, n = 960, v = 1000) => {
  const b = Buffer.alloc(8 + n * 2); b[0] = 0x43; b[1] = 0x56; b[2] = 1; b[3] = slot; b.writeUInt32LE(seq, 4);
  for (let i = 0; i < n; i++) b.writeInt16LE(v, 8 + i * 2);
  return b;
};

// ---------- pure parts ----------
test('obs frames: round trip, split across TCP chunks, two in one chunk, oversize refused', () => {
  const a = obsFrame(OBS.HELLO, { v: 1 }), b = obsFrame(OBS.PCM, Buffer.from([1, 2, 3]));
  const r = new FrameReader();
  assert.deepEqual(r.push(a.subarray(0, 3)), []);
  const got = [...r.push(Buffer.concat([a.subarray(3), b]))];
  assert.equal(got.length, 2);
  assert.equal(got[0].type, OBS.HELLO); assert.deepEqual(JSON.parse(got[0].body), { v: 1 });
  assert.equal(got[1].type, OBS.PCM); assert.deepEqual([...got[1].body], [1, 2, 3]);
  const huge = Buffer.alloc(5); huge.writeUInt32LE(70_000, 0);
  assert.throws(() => new FrameReader().push(huge));
});

test('voice frames from the launcher: CV header, slot 0-7, whole samples, at most 60 ms', () => {
  assert.deepEqual({ ...voiceFrame(pcmFrame(3, 9, 4)), pcm: undefined }, { slot: 3, seq: 9, pcm: undefined });
  assert.equal(voiceFrame(pcmFrame(3, 9)).pcm.length, 1920);
  assert.equal(voiceFrame(pcmFrame(8, 1)), null, 'slot 8 is past the last commentator');
  assert.equal(voiceFrame(Buffer.from('{"t":"x"}')), null);
  assert.equal(voiceFrame(pcmFrame(0, 1, 960 * 4)), null, 'too long');
  assert.equal(voiceFrame(Buffer.concat([pcmFrame(0, 1, 2), Buffer.from([1])])), null, 'half a sample');
});

test('roster and mix are cleaned before they go anywhere', () => {
  assert.deepEqual(cleanRoster([{ slot: 0, id: 'p1', name: 'Kilik', live: 1 }, { slot: 0, id: 'dup' }, { slot: 9 }, null, { slot: 1, name: 'x'.repeat(50) }]),
    [{ slot: 0, id: 'p1', name: 'Kilik', live: true, muted: false }, { slot: 1, id: '', name: 'x'.repeat(32), live: false, muted: false }]);
  assert.deepEqual(cleanMix({ matchId: 'm1', f: 10, a: ['QUJD'], extra: 1 }), { matchId: 'm1', f: 10, a: ['QUJD'] });
  for (const bad of [{ matchId: '', f: 1, a: ['QQ'] }, { matchId: 'm', f: -1, a: ['QQ'] }, { matchId: 'm', f: 1.5, a: ['QQ'] }, { matchId: 'm', f: 1, a: [] },
    { matchId: 'm', f: 1, a: Array(7).fill('QQ') }, { matchId: 'm', f: 1, a: ['<b>'] }, { matchId: 'm', f: 1, a: ['x'.repeat(401)] }])
    assert.equal(cleanMix(bad), null, JSON.stringify(bad).slice(0, 60));
});

test('commentary waits for its frame: plays when the replay gets there, in order, once', () => {
  const q = new AuQueue();
  q.push({ f: 130, a: ['b'] }); q.push({ f: 124, a: ['a'] }); q.push({ f: 124, a: ['dup'] });
  assert.deepEqual(q.take(q.est(110, 0, 0)), []);
  assert.deepEqual(q.take(q.est(120, 0, 100)), [{ f: 124, a: ['a'] }], '120 + 6 frames of 100 ms');
  assert.deepEqual(q.take(q.est(120, 0, 200)), [{ f: 130, a: ['b'] }]);
  assert.equal(q.q.length, 0);
});

test('commentary stalls with the replay: the frame estimate stops 20 frames past the last report', () => {
  const q = new AuQueue();
  q.push({ f: 150, a: ['x'] });
  assert.equal(q.est(120, 0, 10_000), 140, 'the replay waits for inputs: no running ahead');
  assert.deepEqual(q.take(q.est(120, 0, 10_000)), []);
  assert.deepEqual(q.take(q.est(150, 10_000, 10_000)).map(p => p.f), [150]);
});

test('late commentary is dropped, absurd frames too; without a playhead it plays at once', () => {
  const q = new AuQueue();
  q.push({ f: 10, a: ['late'] }); q.push({ f: 99_999, a: ['absurd'] }); q.push({ f: 100, a: ['now'] });
  assert.deepEqual(q.take(100).map(p => p.a[0]), ['now']);
  assert.equal(q.dropped, 2);
  q.push({ f: 5, a: ['old mod'] });
  assert.equal(q.est(undefined, 0, 0), null);
  assert.deepEqual(q.take(null).map(p => p.a[0]), ['old mod']);
  const small = new AuQueue({ max: 3 });
  for (let f = 0; f < 5; f++) small.push({ f, a: ['x'] });
  assert.deepEqual(small.q.map(p => p.f), [2, 3, 4], 'the oldest go when it overflows');
});

test('pairing store: a 6-digit code works once, 5 wrong tries end it, it expires, the file keeps pairings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pair-'));
  try {
    const file = path.join(tmp, 'obs-pairing.json');
    const s = new PairingStore(file);
    assert.match(s.pageKey, /^[0-9a-f]{32}$/);
    const { code } = s.newCode(1000);
    assert.match(code, /^\d{6}$/);
    const p = s.redeem(code, 'OBS Studio', 2000);
    assert.ok(p && /^[0-9a-f]{16}$/.test(p.id) && /^[0-9a-f]{64}$/.test(p.secret));
    assert.equal(s.redeem(code, 'again', 2000), null, 'used');
    const c2 = s.newCode(3000).code, wrong = c2 === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) assert.equal(s.redeem(wrong, 'x', 3000), null);
    assert.equal(s.redeem(c2, 'x', 3000), null, 'five wrong tries ended the code');
    const c3 = s.newCode(0).code;
    assert.equal(s.redeem(c3, 'x', 5 * 60_000 + 1), null, 'expired');
    const again = new PairingStore(file);
    assert.equal(again.pageKey, s.pageKey);
    assert.deepEqual(again.find(p.id), p);
    again.forget();
    assert.equal(new PairingStore(file).find(p.id), null);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// ---------- the bridge ----------
async function rig() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6comm-'));
  const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, obsPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws',
    streamDir: path.join(tmp, 'stream') }).listen();
  const ui = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`), fromBridge = [];
  ui.on('message', d => { try { fromBridge.push(JSON.parse(d.toString())); } catch {} });
  await new Promise(r => ui.once('open', r));
  const say = m => ui.send(Buffer.isBuffer(m) ? m : JSON.stringify(m));
  const last = t => [...fromBridge].reverse().find(m => m.t === t);
  const done = async () => { ui.close(); await agent.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
  return { agent, ui, say, last, fromBridge, done, tmp };
}

/** A pretend Conventus OBS plugin: raw TCP with the frame reader. */
async function plugin(port) {
  const sock = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  const r = new FrameReader(), got = [];
  let closed = false;
  sock.on('data', c => { for (const f of r.push(c)) got.push(f.type === OBS.PCM ? { type: f.type, slot: f.body[0], seq: f.body.readUInt32LE(1), n: (f.body.length - 5) / 2 } : { type: f.type, j: JSON.parse(f.body) }); });
  sock.on('close', () => { closed = true; });
  const send = (type, j) => sock.write(obsFrame(type, j));
  const wait = async (type, ms = 1000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const f = got.find(x => x.type === type); if (f) return f; await sleep(10); } return null; };
  return { sock, got, send, wait, get closed() { return closed; }, end: () => sock.destroy() };
}
const nonce = () => crypto.randomBytes(16).toString('hex');

test('obs link: pair with the launcher code, then get the roster and each voice', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    r.say({ t: 'obs-pair' }); await sleep(100);
    const st = r.last('obs-status');
    assert.match(st.code, /^\d{6}$/);
    const p = await plugin(r.agent.obsPort);
    p.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: nonce(), code: st.code });
    const w = await p.wait(OBS.WELCOME);
    assert.ok(w.j.ok && /^[0-9a-f]{16}$/.test(w.j.id) && /^[0-9a-f]{64}$/.test(w.j.secret));
    r.say({ t: 'voice-roster', voices: [{ slot: 0, id: 'p1', name: 'Kilik', live: true }] });
    await sleep(100);
    assert.deepEqual((await p.wait(OBS.ROSTER)).j.voices, [{ slot: 0, id: 'p1', name: 'Kilik', live: true, muted: false }]);
    r.say(pcmFrame(0, 42)); r.say(Buffer.from('not a voice'));
    await sleep(150);
    assert.deepEqual(p.got.filter(f => f.type === OBS.PCM), [{ type: OBS.PCM, slot: 0, seq: 42, n: 960 }]);
    p.send(OBS.STATUS, { sources: [{ slot: 0, active: true, level: -18.5 }] });
    await sleep(100);
    assert.deepEqual(r.last('obs-status').plugins, [{ name: 'OBS', sources: [{ slot: 0, active: true, level: -18.5 }] }]);
    assert.equal(r.last('obs-status').paired, 1);
    p.end();
  } finally { await r.done(); }
});

test('obs link: a paired plugin comes back with proofs both ways; a wrong proof or code is refused', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    r.say({ t: 'obs-pair' }); await sleep(100);
    const p1 = await plugin(r.agent.obsPort);
    p1.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: nonce(), code: r.last('obs-status').code });
    const { id, secret } = (await p1.wait(OBS.WELCOME)).j;
    p1.end();
    // back later: the bridge proves it knows the secret before the plugin trusts its audio
    const p2 = await plugin(r.agent.obsPort), n = nonce();
    p2.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: n, id });
    const ch = await p2.wait(OBS.CHALLENGE);
    assert.equal(ch.j.proof, hmac(secret, 'bridge:' + n));
    p2.send(OBS.PROVE, { proof: hmac(secret, 'plugin:' + ch.j.nonce) });
    assert.ok((await p2.wait(OBS.WELCOME)).j.ok);
    assert.equal((await p2.wait(OBS.WELCOME)).j.secret, undefined, 'the secret is sent only when pairing');
    p2.end();
    const p3 = await plugin(r.agent.obsPort);
    p3.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: nonce(), id });
    await p3.wait(OBS.CHALLENGE);
    p3.send(OBS.PROVE, { proof: '0'.repeat(64) });
    assert.equal((await p3.wait(OBS.DENY)).j.error, 'bad_proof');
    await sleep(100); assert.ok(p3.closed);
    const p4 = await plugin(r.agent.obsPort);
    p4.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: nonce(), code: '123456' });
    assert.equal((await p4.wait(OBS.DENY)).j.error, 'bad_code');
    const p5 = await plugin(r.agent.obsPort);
    p5.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: nonce(), id: 'f'.repeat(16) });
    assert.equal((await p5.wait(OBS.DENY)).j.error, 'unpaired');
    // a plugin that skips the handshake gets no audio
    const p6 = await plugin(r.agent.obsPort);
    r.say(pcmFrame(0, 1)); await sleep(150);
    assert.equal(p6.got.length, 0);
    p6.end();
    // Forget pairings: the old id is unpaired
    r.say({ t: 'obs-unpair' }); await sleep(100);
    const p7 = await plugin(r.agent.obsPort);
    p7.send(OBS.HELLO, { v: 1, name: 'OBS', nonce: nonce(), id });
    assert.equal((await p7.wait(OBS.DENY)).j.error, 'unpaired');
  } finally { await r.done(); }
});

test('voice page (Browser Source): needs the page key, gets its slot only, and leaves the launcher connected', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    r.say({ t: 'obs-get' }); await sleep(100);
    const key = r.last('obs-status').pageKey;
    const origin = `http://127.0.0.1:${r.agent.wsPort}`;          // an OBS Browser Source on the launcher's own address
    const bad = new WebSocket(`ws://127.0.0.1:${r.agent.wsPort}/obs/voice?k=nope&slot=0`, { origin });
    const code = await new Promise(res => bad.on('close', c => res(c)));
    assert.equal(code, 4003);
    const page = new WebSocket(`ws://127.0.0.1:${r.agent.wsPort}/obs/voice?k=${key}&slot=1`, { origin }), got = [];
    page.on('message', (d, bin) => got.push(bin ? voiceFrame(Buffer.from(d))?.slot : JSON.parse(d.toString()).t));
    await new Promise(res => page.once('open', res));
    r.say({ t: 'voice-roster', voices: [{ slot: 1, id: 'p2', name: 'Maxi', live: true }] });
    r.say(pcmFrame(0, 1)); r.say(pcmFrame(1, 2));
    await sleep(200);
    assert.deepEqual(got, ['roster', 'roster', 1]);
    assert.equal(r.ui.readyState, WebSocket.OPEN, 'the launcher window keeps its connection');
    assert.equal((await fetch(`${origin}/obs-voice.html`)).status, 200);
    page.close();
  } finally { await r.done(); }
});

test('the commentary mix goes to the lobby server as sp.au, with this launcher\'s voice key', { timeout: 10000 }, async () => {
  const r = await rig();
  const server = dgram.createSocket('udp4'), got = [];
  server.on('message', b => got.push(JSON.parse(b.toString())));
  await new Promise(res => server.bind(0, '127.0.0.1', res));
  try {
    r.say({ t: 'voice-mix', matchId: 'm1', f: 300, a: ['QUJD'] });          // not receiving yet: nothing goes out
    r.say({ t: 'voice-host', on: true, me: 'SC6-TECH-0001', key: 'vk', rendezvous: { host: '127.0.0.1', port: server.address().port } });
    r.say({ t: 'voice-mix', matchId: 'm1', f: 300, a: ['QUJD', 'RUZH'] });
    r.say({ t: 'voice-mix', matchId: 'm1', f: 306, a: ['<bad>'] });
    await sleep(200);
    assert.deepEqual(got, [{ t: 'sp.au', matchId: 'm1', playerId: 'SC6-TECH-0001', key: 'vk', f: 300, a: ['QUJD', 'RUZH'] }]);
    r.say({ t: 'voice-host', on: false });
    r.say({ t: 'voice-mix', matchId: 'm1', f: 312, a: ['QUJD'] });
    await sleep(150);
    assert.equal(got.length, 1);
  } finally { server.close(); await r.done(); }
});
