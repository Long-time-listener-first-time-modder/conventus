// SPDX-License-Identifier: MIT
// Tournament spectating, bridge side: confirmed inputs from the game DLL (S6 type 7) go to the lobby server (sp.in).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import WebSocket from 'ws';
import { Agent, inputsPacket, parseInputsPacket } from '../src/agent.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function rig(mode) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6spec-'));
  const server = dgram.createSocket('udp4'), got = [];
  server.on('message', b => { try { got.push(JSON.parse(b.toString())); } catch {} });
  await new Promise(r => server.bind(0, '127.0.0.1', r));
  const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, pollMs: 50, log: () => {} }).listen();
  const ui = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`);
  await new Promise(r => ui.once('open', r));
  ui.send(JSON.stringify({ t: 'start', matchId: 'm1', key: 'k1', me: 'SC6-AAAA-BBBB', seed: 7, side: 1, mode,
    rendezvous: { host: '127.0.0.1', port: server.address().port },
    players: [{ id: 'SC6-AAAA-BBBB', side: 1, char: 'taki' }, { id: 'SC6-CCCC-DDDD', side: 2, char: 'voldo' }] }));
  await sleep(300);
  const dll = dgram.createSocket('udp4');
  await new Promise(r => dll.bind(0, '127.0.0.1', r));
  const toAgent = buf => dll.send(buf, agent.dllPort, '127.0.0.1');
  const done = async () => { ui.close(); await agent.close(); server.close(); dll.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
  return { got, toAgent, done, agent };
}

test('inputs packet round-trip (type 7 / type 8 body)', () => {
  const b = inputsPacket(7, 300, [[0x0102, 0x0304], [0xffff, 0]], 0x1122334455667788n);
  assert.deepEqual([...b.subarray(0, 4)], [0x53, 0x36, 1, 7]);
  assert.deepEqual(parseInputsPacket(b), { from: 300, inputs: [[0x0102, 0x0304], [0xffff, 0]], sum: '1122334455667788' });
  assert.equal(parseInputsPacket(inputsPacket(8, 0, [[1, 2]], 0n)).sum, null);
});

test('tournament match: a type-7 packet from the DLL becomes one sp.in to the lobby server', { timeout: 10000 }, async () => {
  const r = await rig('tournament');
  try {
    r.toAgent(inputsPacket(7, 30, [[1, 2], [3, 4]], 5n));
    await sleep(300);
    const sp = r.got.filter(m => m.t === 'sp.in');
    assert.equal(sp.length, 1);
    assert.deepEqual(sp[0], { t: 'sp.in', matchId: 'm1', playerId: 'SC6-AAAA-BBBB', key: 'k1', from: 30, inputs: [[1, 2], [3, 4]], sum: '0000000000000005' });
  } finally { await r.done(); }
});

test('lobby match: inputs from the DLL go to the lobby server too (lobby watchers)', { timeout: 10000 }, async () => {
  const r = await rig('lobby');
  try {
    r.toAgent(inputsPacket(7, 0, [[1, 2]], 0n));
    await sleep(300);
    assert.equal(r.got.filter(m => m.t === 'sp.in').length, 1);
  } finally { await r.done(); }
});

test('casual match: inputs from the DLL are never sent anywhere', { timeout: 10000 }, async () => {
  const r = await rig('casual');
  try {
    r.toAgent(inputsPacket(7, 0, [[1, 2]], 0n));
    await sleep(300);
    assert.equal(r.got.filter(m => m.t === 'sp.in').length, 0);
  } finally { await r.done(); }
});

// ---------- the spectator's bridge ----------
async function specRig(extra = {}, opts = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6spec-'));
  const server = dgram.createSocket('udp4'), got = [];
  let subFrom = null;
  server.on('message', (b, rinfo) => { const m = JSON.parse(b.toString()); got.push(m); subFrom = rinfo; });
  await new Promise(r => server.bind(0, '127.0.0.1', r));
  const agent = new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, pollMs: 50, log: () => {}, ...opts });
  agent.gameSettingsFile = path.join(tmp, 'GameUserSettings.ini');            // none: not exclusive fullscreen
  await agent.listen();
  const dll = dgram.createSocket('udp4'), toDll = [];
  const chat = [];                                                          // type 10: the watch view (null = none)
  dll.on('message', b => { if (b[3] === 8) toDll.push(parseInputsPacket(b)); if (b[3] === 10) chat.push(b.length > 4 ? JSON.parse(b.subarray(4).toString()) : null); });
  await new Promise(r => dll.bind(0, '127.0.0.1', r));
  dll.send(Buffer.from([0x53, 0x36, 1, 1]), agent.dllPort, '127.0.0.1');     // HELLO: the bridge learns the DLL's address
  const ui = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`), fromBridge = [];
  ui.on('message', d => { try { fromBridge.push(JSON.parse(d.toString())); } catch {} });
  await new Promise(r => ui.once('open', r));
  await sleep(100);
  ui.send(JSON.stringify({ t: 'spectate', matchId: 'm9', key: 'sk', me: 'SC6-EEEE-EEEE', seed: 77, stage: 'STG003', round: 0, seriesId: 'm9',
    rendezvous: { host: '127.0.0.1', port: server.address().port },
    players: [{ id: 'SC6-AAAA-BBBB', side: 1, char: 'taki' }, { id: 'SC6-CCCC-DDDD', side: 2, char: 'voldo' }], ...extra }));
  await sleep(300);
  const fromServer = obj => server.send(Buffer.from(JSON.stringify(obj)), subFrom.port, subFrom.address);
  const done = async () => { ui.close(); await agent.close(); server.close(); dll.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
  const dllSay = b => dll.send(b, agent.dllPort, '127.0.0.1');
  return { tmp, got, toDll, ui, fromServer, done, agent, dllSay, chat, fromBridge };
}

test('spectate: replay control, override with the match setup, and a subscription to the server', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    assert.match(fs.readFileSync(path.join(r.tmp, 'sc6hook_ctl.txt'), 'utf8'), /^mode=replay rbuf=120 rid=m9\b/);
    assert.equal(fs.readFileSync(path.join(r.tmp, 'override.txt'), 'utf8'), 'left=2\nright=4\nseed=77\n');
    const sub = r.got.find(m => m.t === 'sp.sub');
    assert.deepEqual(sub, { t: 'sp.sub', matchId: 'm9', playerId: 'SC6-EEEE-EEEE', key: 'sk', have: 0, au: false });
  } finally { await r.done(); }
});

test('spectate: a rematch round uses the series seed the players use', { timeout: 10000 }, async () => {
  const { rematchSeed, toInt32 } = await import('../src/agent.js');
  const r = await specRig({ round: 2, seriesId: 'm1', seed: 5 });
  try {
    assert.equal(fs.readFileSync(path.join(r.tmp, 'override.txt'), 'utf8'), `left=2\nright=4\nseed=${toInt32(rematchSeed('m1', 2))}\n`);
  } finally { await r.done(); }
});

test('spectate: relayed inputs reach the DLL in frame order, once each', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    const batch = (from, n) => Array.from({ length: n }, (_, i) => [from + i, 7]);
    r.fromServer({ t: 'sp.in', matchId: 'm9', from: 120, inputs: batch(120, 10), sum: null });
    r.fromServer({ t: 'sp.in', matchId: 'm9', from: 0, inputs: batch(0, 120), sum: null });
    r.fromServer({ t: 'sp.in', matchId: 'm9', from: 0, inputs: batch(0, 120), sum: null });   // a resend
    await sleep(300);
    const frames = r.toDll.flatMap(p => p.inputs.map((x, i) => p.from + i));
    assert.deepEqual(frames, Array.from({ length: 130 }, (_, i) => i));
    await sleep(1200);
    assert.equal(r.got.filter(m => m.t === 'sp.sub').at(-1).have, 130, 'the keep-alive asks for the next frame');
  } finally { await r.done(); }
});

test('spectate-end: replay off, nothing more sent', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    r.ui.send(JSON.stringify({ t: 'spectate-end' }));
    await sleep(200);
    assert.equal(fs.readFileSync(path.join(r.tmp, 'sc6hook_ctl.txt'), 'utf8'), 'mode=off\n');
    assert.equal(fs.existsSync(path.join(r.tmp, 'override.txt')), false);
    const n = r.got.length;
    await sleep(1200);
    assert.equal(r.got.length, n, 'no more subscriptions');
  } finally { await r.done(); }
});

// ---------- final review fixes ----------
test('review C1: after an in-game rematch the inputs carry the new match id', { timeout: 10000 }, async () => {
  const r = await rig('tournament');
  try {
    // the bridge is mid-series: the server confirmed rematch m2 (rematch-go); netplay was on for the first game
    const a = r.agent;
    a.match.netplay = { delay: 1 }; a.match.phase = 'picked';
    a.rematchGo(a.match, 'm2');
    r.toAgent(inputsPacket(7, 0, [[1, 2]], 0n));
    await sleep(300);
    assert.equal(r.got.filter(m => m.t === 'sp.in').at(-1).matchId, 'm2');
  } finally { await r.done(); }
});

test('review I5: a player resends its recent inputs every second (the server drops duplicates)', { timeout: 10000 }, async () => {
  const r = await rig('tournament');
  try {
    r.toAgent(inputsPacket(7, 0, [[1, 2], [3, 4]], 0n));
    await sleep(1400);
    assert.ok(r.got.filter(m => m.t === 'sp.in' && m.from === 0).length >= 2, 'resent');
  } finally { await r.done(); }
});

test('review I7: a changed-setup rematch replays with the server seed', { timeout: 10000 }, async () => {
  const r = await specRig({ round: 2, kind: 'change', seriesId: 'm1', seed: 5 });
  try {
    assert.equal(fs.readFileSync(path.join(r.tmp, 'override.txt'), 'utf8'), 'left=2\nright=4\nseed=5\n');
  } finally { await r.done(); }
});

test('review I3/I4: the DLL says which frame it needs; the bridge resends from there and keeps a window ahead', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    const batch = (from, n) => Array.from({ length: n }, (_, i) => [from + i, 7]);
    for (let f = 0; f < 1000; f += 100) r.fromServer({ t: 'sp.in', matchId: 'm9', from: f, inputs: batch(f, 100), sum: null });
    await sleep(300);
    const sent = () => r.toDll.flatMap(p => p.inputs.map((x, i) => p.from + i));
    assert.equal(Math.max(...sent()), 599, 'no more than the window ahead of the DLL');
    r.toDll.length = 0;
    r.dllSay(Buffer.from([0x53, 0x36, 1, 9, 0, 0, 0, 0]));          // NEED frame 0 (e.g. the DLL reset its buffer)
    await sleep(300);
    assert.equal(sent()[0], 0, 'resent from the frame the DLL needs');
    r.toDll.length = 0;
    const need = Buffer.from([0x53, 0x36, 1, 9, 0, 0, 0, 0]); need.writeUInt32LE(500, 4);
    r.dllSay(need);
    await sleep(300);
    assert.equal(sent()[0], 500);
    assert.equal(Math.max(...sent()), 999);
  } finally { await r.done(); }
});

// ---------- spectator chat in the game (S6 type 10 to the DLL, type 11 TOGGLE from it) ----------
const line = (i, tag = 'spectator') => ({ tag, name: `P${i}`, text: `line ${i}` });
const lines = n => Array.from({ length: n }, (_, i) => line(i));

const BAR = { left: 'Alpha', right: 'Bravo', sl: 2, sr: 1, ft: 3 };
const view = (v, more = {}) => JSON.stringify({ t: 'spec-view', view: v, widget: true, total: 0, bar: BAR, ...more });
const windowFile = r => { try { return fs.readFileSync(path.join(r.tmp, 'sc6hook_window.txt'), 'utf8'); } catch { return null; } };
const TOGGLE = Buffer.from([0x53, 0x36, 1, 11]);
const SCORE = Buffer.from([0x53, 0x36, 1, 12]);

test('spec-view while spectating writes side to the window file and sends type 10 every second', { timeout: 10000 }, async () => {
  const r = await specRig({}, { windowControl: true });
  try {
    r.agent.setWindow('show');                                  // the spectated battle is on screen
    r.ui.send(view('side'));
    await sleep(200);
    assert.equal(windowFile(r), 'side');
    assert.deepEqual(r.chat.at(-1), { view: 'side', unread: 0, widget: true, score: true, bar: BAR });
    const n = r.chat.length;
    await sleep(1200);
    assert.ok(r.chat.length > n, 'resent every second while spectating');
  } finally { await r.done(); }
});

test('no type 10 and no side/full when not spectating (players never get it)', { timeout: 10000 }, async () => {
  const r = await specRig({}, { windowControl: true });
  try {
    r.ui.send(JSON.stringify({ t: 'spectate-end' }));
    await sleep(200);
    const n = r.chat.length;
    r.agent.setWindow('show');
    r.ui.send(view('full'));
    await sleep(1300);
    assert.equal(r.chat.slice(n).filter(Boolean).length, 0);
    assert.equal(windowFile(r), 'show');
  } finally { await r.done(); }
});

test('type 11 flips side <-> full, rewrites the window file, tells the launcher', { timeout: 10000 }, async () => {
  const r = await specRig({}, { windowControl: true });
  try {
    r.agent.setWindow('show');
    r.ui.send(view('side'));
    await sleep(150);
    r.dllSay(TOGGLE);
    await sleep(150);
    assert.equal(r.chat.at(-1).view, 'full');
    assert.equal(windowFile(r), 'full');
    assert.deepEqual(r.fromBridge.filter(m => m.t === 'spec-view-state').at(-1), { t: 'spec-view-state', view: 'full' });
    r.dllSay(TOGGLE);
    await sleep(150);
    assert.equal(r.chat.at(-1).view, 'side');
    assert.equal(windowFile(r), 'side');
  } finally { await r.done(); }
});

test('unread counts only while full, resets on side', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    r.ui.send(view('side', { total: 3 }));
    await sleep(150);
    r.ui.send(view('side', { total: 5 }));
    await sleep(150);
    assert.equal(r.chat.at(-1).unread, 0);
    r.ui.send(view('full', { total: 5 }));
    await sleep(150);
    r.ui.send(view('full', { total: 8 }));
    await sleep(150);
    assert.equal(r.chat.at(-1).unread, 3);
    r.dllSay(TOGGLE);
    await sleep(150);
    assert.equal(r.chat.at(-1).view, 'side');
    assert.equal(r.chat.at(-1).unread, 0);
  } finally { await r.done(); }
});

test('exclusive fullscreen: view stays show, launcher told reason exclusive', { timeout: 10000 }, async () => {
  const r = await specRig({}, { windowControl: true });
  try {
    fs.writeFileSync(r.agent.gameSettingsFile, '[/Script/Engine.GameUserSettings]\r\nFullscreenMode=0\r\n');
    r.agent.setWindow('show');
    r.ui.send(view('side'));
    await sleep(200);
    assert.equal(windowFile(r), 'show');
    assert.equal(r.chat.at(-1) ?? null, null);
    assert.deepEqual(r.fromBridge.filter(m => m.t === 'spec-view-state').at(-1), { t: 'spec-view-state', view: 'show', reason: 'exclusive' });
  } finally { await r.done(); }
});

test('spectate-end restores hide and sends an empty type 10', { timeout: 10000 }, async () => {
  const r = await specRig({}, { windowControl: true });
  try {
    r.agent.setWindow('show');
    r.ui.send(view('full'));
    await sleep(150);
    assert.equal(windowFile(r), 'full');
    r.ui.send(JSON.stringify({ t: 'spectate-end' }));
    await sleep(150);
    assert.equal(r.chat.at(-1), null);
    assert.equal(windowFile(r), 'hide');
  } finally { await r.done(); }
});

test('widget:false (a Stream) sends full with widget false; hostile bar values are cut and clamped', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    r.ui.send(view('full', { widget: false, bar: { left: 'x'.repeat(500), right: 7, sl: 1e9, sr: -3, ft: 'many' } }));
    await sleep(150);
    assert.deepEqual(r.chat.at(-1), { view: 'full', unread: 0, widget: false, score: true, bar: { left: 'x'.repeat(20), right: '7', sl: 99, sr: 0, ft: 1 } });
  } finally { await r.done(); }
});

test('type 12 (pad Y / H in the game) and spec-score from the launcher hide and show the score bar; kept for the next watch', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    r.ui.send(view('full'));
    await sleep(150);
    assert.equal(r.chat.at(-1).score, true);
    r.dllSay(SCORE);
    await sleep(150);
    assert.equal(r.chat.at(-1).score, false);
    assert.equal(r.chat.at(-1).view, 'full', 'the view stays');
    r.ui.send(JSON.stringify({ t: 'spec-score' }));
    await sleep(150);
    assert.equal(r.chat.at(-1).score, true);
    r.dllSay(SCORE);
    await sleep(150);
    r.ui.send(JSON.stringify({ t: 'spectate-end' }));
    await sleep(150);
    r.ui.send(JSON.stringify({ t: 'spectate', matchId: 'm10', key: 'sk', me: 'SC6-EEEE-EEEE', seed: 78, stage: 'STG003', round: 0, seriesId: 'm10',
      rendezvous: { host: '127.0.0.1', port: 9 }, players: [{ id: 'SC6-AAAA-BBBB', side: 1, char: 'taki' }, { id: 'SC6-CCCC-DDDD', side: 2, char: 'voldo' }] }));
    await sleep(150);
    r.ui.send(view('full'));
    await sleep(150);
    assert.equal(r.chat.at(-1)?.score, false, 'hidden stays hidden for the next set');
  } finally { await r.done(); }
});

// ---------- the end of a replay (live test 2026-12-16) ----------
// NEED with the playhead: 'S','6',1,9 | u32 first frame not buffered | i32 frame being played (-1 = not started)
const need = (n, played) => { const b = Buffer.alloc(12); b.set([0x53, 0x36, 1, 9]); b.writeUInt32LE(n, 4); b.writeInt32LE(played, 8); return b; };
const feed = (r, n) => { for (let f = 0; f < n; f += 100) r.fromServer({ t: 'sp.in', matchId: 'm9', from: f, inputs: Array.from({ length: 100 }, () => [0, 0]), sum: null }); };
const told = (r, t) => r.fromBridge.filter(m => m.t === t);
async function endRig() {
  const r = await specRig();
  Object.assign(r.agent, { specStallMs: 400, specTailMs: 200 });
  r.agent.spec.shown = true; r.agent.spec.shownAt = Date.now();
  return r;
}
const keep = async (r, ms, n, played) => { for (let t = 0; t < ms; t += 50) { r.dllSay(need(n, typeof played === 'function' ? played(t) : played)); await sleep(50); } };

test('stall: a full buffer during the stage intro is not a stall', { timeout: 10000 }, async () => {
  const r = await endRig();
  try {
    feed(r, 1500);
    await keep(r, 2200, 1200, -1);                    // the DLL looks at most 1200 frames ahead: NEED stands still
    assert.equal(told(r, 'spec-nodata').length, 0);
    assert.ok(r.agent.spec, 'still watching');
  } finally { await r.done(); }
});

test('stall: the replay ran out of inputs and no more come: watching stops', { timeout: 10000 }, async () => {
  const r = await endRig();
  try {
    feed(r, 300);
    await keep(r, 2500, 300, 300);
    assert.deepEqual(told(r, 'spec-nodata'), [{ t: 'spec-nodata', matchId: 'm9', stalled: true }]);
    assert.equal(r.agent.spec, null);
  } finally { await r.done(); }
});

test('stall: the game stopped reporting: watching stops', { timeout: 10000 }, async () => {
  const r = await endRig();
  try {
    feed(r, 1500);
    r.dllSay(need(900, 300));
    await sleep(2500);
    assert.equal(told(r, 'spec-nodata').length, 1);
  } finally { await r.done(); }
});

test('spec-done: only once the fight is over for the players and the replay has played it all', { timeout: 10000 }, async () => {
  const r = await endRig();
  try {
    feed(r, 1000);
    r.ui.send(JSON.stringify({ t: 'spec-final', matchId: 'm9' }));
    await keep(r, 1500, 1000, t => 100 + t / 5 | 0);    // over for the players, the replay still runs
    assert.equal(told(r, 'spec-done').length, 0);
    await keep(r, 1800, 1000, 999);
    assert.deepEqual(told(r, 'spec-done'), [{ t: 'spec-done', matchId: 'm9' }], 'once');
    assert.equal(told(r, 'spec-nodata').length, 0, 'not called a stall');
    assert.ok(r.agent.spec, 'the launcher decides what comes next');
  } finally { await r.done(); }
});

test('spec-done: a fight that was over before its replay began still plays out', { timeout: 10000 }, async () => {
  const r = await endRig();
  try {
    r.agent.endSpectate('test');
    r.ui.send(JSON.stringify({ t: 'spec-final', matchId: 'm9' }));          // sent before the bridge is back at the menu
    await sleep(50);
    await r.agent.spectate({ matchId: 'm9', key: 'sk', me: 'SC6-EEEE-EEEE', seed: 1, round: 0, rendezvous: { host: '127.0.0.1', port: 9 },
      players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }] });
    r.agent.spec.next = 100;
    await keep(r, 1800, 100, 99);
    assert.equal(told(r, 'spec-done').length, 1);
  } finally { await r.done(); }
});

// ---------- commentary in the viewer's game (docs/design/specs/2026-12-20-obs-commentary-design.md) ----------
test('commentary: listening goes in sp.sub; each sp.au plays when the replay reaches its frame, late ones never', { timeout: 10000 }, async () => {
  const r = await specRig();
  try {
    r.ui.send(JSON.stringify({ t: 'spec-au', on: true }));
    await sleep(1100);
    assert.equal(r.got.filter(m => m.t === 'sp.sub').at(-1).au, true, 'the server is told to send the commentary');
    feed(r, 400);
    r.dllSay(need(300, 100)); await sleep(60);
    r.fromServer({ t: 'sp.au', matchId: 'm9', f: 150, a: ['QUJD'] });
    r.fromServer({ t: 'sp.au', matchId: 'm9', f: 20, a: ['TGF0ZQ=='] });            // already played: dropped
    r.fromServer({ t: 'sp.au', matchId: 'other', f: 150, a: ['T3RoZXI='] });        // another game: ignored
    await sleep(150);
    assert.equal(told(r, 'spec-au').length, 0, 'held: the replay is at frame 100');
    assert.deepEqual(told(r, 'spec-frame').at(-1), { t: 'spec-frame', matchId: 'm9', played: 100 }, 'the replay frame for a commentator\'s launcher');
    r.dllSay(need(300, 150)); await sleep(120);
    assert.deepEqual(told(r, 'spec-au'), [{ t: 'spec-au', matchId: 'm9', f: 150, a: ['QUJD'] }]);
    r.ui.send(JSON.stringify({ t: 'spec-au', on: false }));
    r.fromServer({ t: 'sp.au', matchId: 'm9', f: 160, a: ['QUJD'] });
    r.dllSay(need(300, 170)); await sleep(1100);
    assert.equal(told(r, 'spec-au').length, 1, 'muted: nothing more');
    assert.equal(r.got.filter(m => m.t === 'sp.sub').at(-1).au, false);
  } finally { await r.done(); }
});
