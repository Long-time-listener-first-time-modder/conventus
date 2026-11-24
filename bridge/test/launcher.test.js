// Launcher host: UI over HTTP, game state from the mod's scene file, game window control, practice matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { Agent, launchGame } from '../src/agent.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');

function client(url) {
  const ws = new WebSocket(url);
  const inbox = [];
  ws.on('message', d => inbox.push(JSON.parse(d.toString())));
  return {
    inbox,
    open: () => new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }),
    send: m => ws.send(JSON.stringify(m)),
    until: async (pred, ms = 4000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { const m = inbox.find(pred); if (m) return m; await sleep(20); }
      throw new Error('timeout; inbox: ' + JSON.stringify(inbox));
    },
    close: () => ws.close(),
  };
}
function get(url) {
  return new Promise((res, rej) => http.get(url, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res({ status: r.statusCode, body: b })); }).on('error', rej));
}

async function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6launcher-'));
  const proc = { value: { pid: 42, startMs: Date.now() - 60000 } };
  const spawned = [];
  const agent = await new Agent({
    modDir: dir, wsPort: 0, dllPort: 0, pollMs: 30, gamePollMs: 30, log: () => {}, direct: true, netcode: 'ggpo',
    uiDir: UI, lobbyUrl: 'ws://example:1/ws', windowControl: true,
    gameProcess: async () => proc.value,
    spawnPractice: () => { const h = { killed: false, kill() { h.killed = true; } }; spawned.push(h); return h; },
    ...opts,
  }).listen();
  const ui = client(`ws://127.0.0.1:${agent.wsPort}`); await ui.open();
  const scene = name => fs.writeFileSync(path.join(dir, 'sc6probe_scene.txt'), name);
  const file = n => { try { return fs.readFileSync(path.join(dir, n), 'utf8'); } catch { return null; } };
  const done = async () => { ui.close(); await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, agent, ui, proc, spawned, scene, file, done };
}
const START = { t: 'start', matchId: 'm1', key: 'k', me: 'SC6-AAAA-BBBB', seed: 5, side: 1,
  players: [{ id: 'SC6-AAAA-BBBB', side: 1, char: 'taki' }, { id: 'SC6-CCCC-DDDD', side: 2, char: 'voldo' }] };

test('serves ui and config', async () => {
  const s = await setup();
  try {
    const page = await get(`http://127.0.0.1:${s.agent.wsPort}/`);
    assert.equal(page.status, 200); assert.match(page.body, /<html/i);
    const cfg = await get(`http://127.0.0.1:${s.agent.wsPort}/config.json`);
    assert.deepEqual(JSON.parse(cfg.body), { lobby: 'ws://example:1/ws', launcher: true });
    assert.equal((await get(`http://127.0.0.1:${s.agent.wsPort}/../package.json`)).status, 404);
  } finally { await s.done(); }
});

test('game state follows scene file', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.scene('VersusBattleSetupScene_C_1');
    await s.ui.until(m => m.t === 'game' && m.state === 'loading');
  } finally { await s.done(); }
});

test('scene file stale: written before the game process started', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    const old = new Date(Date.now() - 3600000); fs.utimesSync(path.join(s.dir, 'sc6probe_scene.txt'), old, old);
    await s.ui.until(m => m.t === 'game' && m.state === 'starting');
  } finally { await s.done(); }
});

test('game missing', async () => {
  const s = await setup();
  try {
    s.proc.value = null;
    await s.ui.until(m => m.t === 'game' && m.state === 'missing');
  } finally { await s.done(); }
});

test('battle shows window', async () => {
  const s = await setup();
  try {
    s.ui.send(START);
    await s.ui.until(m => m.t === 'status');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
    s.scene('VersusBattleScene_C_0');                 // previous battle still up: not this match's battle
    await sleep(120);
    assert.equal(s.ui.inbox.some(m => m.t === 'battle'), false);
    s.scene('VersusBattleSetupScene_C_1');
    await s.ui.until(m => m.t === 'game' && m.state === 'loading');
    s.scene('VersusBattleScene_C_1');
    await s.ui.until(m => m.t === 'battle');
    assert.equal(s.file('sc6hook_window.txt'), 'show');
  } finally { await s.done(); }
});

test('end hides window', async () => {
  const s = await setup();
  try {
    s.ui.send(START);
    await s.ui.until(m => m.t === 'status');
    s.scene('VersusBattleSetupScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'loading');
    s.scene('VersusBattleScene_C_0');
    await s.ui.until(m => m.t === 'battle');
    s.ui.send({ t: 'end' });
    await sleep(150);
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
  } finally { await s.done(); }
});

test('practice writes files and starts helpers', async () => {
  const s = await setup();
  try {
    s.ui.send({ t: 'practice', char: 'taki', opp: 'voldo' });
    await s.ui.until(m => m.t === 'status');
    assert.match(s.file('override.txt'), /^left=2\nright=4\nseed=-?\d+\n$/);
    assert.equal(s.file('sc6probe_direct.txt'), 'match=practice\n');
    assert.match(s.file('sc6hook_ctl.txt'), /mode=ggpo side=1 gport=7591 gremote=7581/);
    assert.equal(s.spawned.length, 1);
    s.ui.send({ t: 'end' });
    await sleep(150);
    assert.equal(s.spawned[0].killed, true);
    assert.equal(s.file('sc6hook_ctl.txt'), 'mode=off\n');
  } finally { await s.done(); }
});

test('launch skipped when running', async () => {
  let spawns = 0;
  const r = await launchGame(() => {}, { isRunning: async () => true, spawn: () => { spawns++; return { unref() {} }; } });
  assert.equal(r, false); assert.equal(spawns, 0);
  const r2 = await launchGame(() => {}, { isRunning: async () => false, spawn: () => { spawns++; return { unref() {} }; } });
  assert.equal(r2, true); assert.equal(spawns, 1);
});
