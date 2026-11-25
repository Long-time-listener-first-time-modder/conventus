// Launcher host: UI over HTTP, game state from the mod's scene file, game window control, practice matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { Agent, launchGame, findModDir } from '../src/agent.js';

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
    const c = JSON.parse(cfg.body);
    assert.deepEqual({ lobby: c.lobby, launcher: c.launcher }, { lobby: 'ws://example:1/ws', launcher: true });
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

// ---------- final-review fixes ----------
test('window file heartbeat while the launcher runs; close removes it (C1)', async () => {
  const s = await setup();
  const f = path.join(s.dir, 'sc6hook_window.txt');
  s.agent.setWindow('hide');
  const old = new Date(Date.now() - 60000); fs.utimesSync(f, old, old);
  await sleep(150);
  assert.ok(fs.statSync(f).mtimeMs > Date.now() - 5000, 'refreshed');
  assert.equal(s.file('sc6hook_window.txt'), 'hide');
  await s.agent.close();
  assert.equal(fs.existsSync(f), false, 'close removes the window file');
  s.ui.close(); fs.rmSync(s.dir, { recursive: true, force: true });
});

test('config reports the mod folder (I2/I3)', async () => {
  const s = await setup();
  try {
    const cfg = JSON.parse((await get(`http://127.0.0.1:${s.agent.wsPort}/config.json`)).body);
    assert.equal(cfg.modDirOk, true); assert.equal(cfg.modDir, s.dir);
  } finally { await s.done(); }
  const t = await setup({ modDir: path.join(os.tmpdir(), 'sc6-no-such-mod-dir') });
  try {
    const cfg = JSON.parse((await get(`http://127.0.0.1:${t.agent.wsPort}/config.json`)).body);
    assert.equal(cfg.modDirOk, false);
  } finally { await t.done(); }
});

test('findModDir finds the mod in a Steam library (I3)', async () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6lib-'));
  const mod = path.join(lib, 'steamapps', 'common', 'SoulcaliburVI', 'SoulcaliburVI', 'Binaries', 'Win64', 'ue4ss', 'Mods', 'SC6NetplayProbe');
  fs.mkdirSync(mod, { recursive: true });
  const vdf = path.join(lib, 'libraryfolders.vdf');
  fs.writeFileSync(vdf, `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\nowhere"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${lib.replace(/\\/g, '\\\\')}"\n\t}\n}\n`);
  assert.equal(findModDir({ vdfFiles: [vdf] }), mod);
  assert.equal(findModDir({ vdfFiles: [path.join(lib, 'none.vdf')] }), null);
  fs.rmSync(lib, { recursive: true, force: true });
});

test('unknown scene = game busy in another mode, window shown (I7)', async () => {
  const s = await setup();
  try {
    s.agent.setWindow('hide');
    s.scene('TrainingScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'busy');
    assert.equal(s.file('sc6hook_window.txt'), 'show');
  } finally { await s.done(); }
});

test('missing game is relaunched with park, debounced (I4)', async () => {
  let launches = 0;
  const s = await setup({ launch: async () => { launches++; }, relaunchDebounceMs: 10000 });
  try {
    s.proc.value = null;
    await s.ui.until(m => m.t === 'game' && m.state === 'missing');
    await sleep(150);
    assert.equal(launches, 1);
    assert.equal(s.file('sc6probe_park.txt'), 'park\n');
  } finally { await s.done(); }
});

test('practice that never reaches the setup scene times out (I5)', async () => {
  const s = await setup({ startTimeoutMs: 200 });
  try {
    s.scene('MainMenuScene_C_0');
    s.ui.send({ t: 'practice', char: 'taki', opp: 'voldo' });
    const e = await s.ui.until(m => m.t === 'error');
    assert.match(e.text, /did not start/);
    assert.equal(s.spawned[0].killed, true);
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
  } finally { await s.done(); }
});

test('foreign origins are refused; malformed paths do not crash (I8)', async () => {
  const s = await setup();
  try {
    const evil = new WebSocket(`ws://127.0.0.1:${s.agent.wsPort}`, { headers: { Origin: 'http://evil.example' } });
    const r = await new Promise(res => { evil.once('open', () => res('open')); evil.once('error', () => res('refused')); evil.once('unexpected-response', () => res('refused')); });
    assert.equal(r, 'refused');
    const own = new WebSocket(`ws://127.0.0.1:${s.agent.wsPort}`, { headers: { Origin: `http://127.0.0.1:${s.agent.wsPort}` } });
    assert.equal(await new Promise(res => { own.once('open', () => res('open')); own.once('error', () => res('refused')); }), 'open');
    own.close();
    assert.equal((await get(`http://127.0.0.1:${s.agent.wsPort}/%E0%A4%A`)).status, 400);
    assert.equal((await get(`http://127.0.0.1:${s.agent.wsPort}/config.json`)).status, 200);
  } finally { await s.done(); }
});

test('quit from the launcher UI calls onQuit (only in launcher mode)', async () => {
  let quits = 0;
  const s = await setup({ onQuit: () => { quits++; } });
  try {
    s.ui.send({ t: 'quit' });
    await sleep(100);
    assert.equal(quits, 1);
  } finally { await s.done(); }
});

test('practice = the game\'s Training mode: trigger, window shown in training, back to launcher at the main menu', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training' });
    await s.ui.until(() => s.file('sc6probe_training.txt') !== null);
    s.scene('TrainingBattleSetupScene_C_0');
    await s.ui.until(m => m.t === 'training' && m.state === 'open');
    assert.equal(s.file('sc6hook_window.txt'), 'show');
    s.scene('TrainingBattleScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'training');
    s.scene('MainMenuScene_C_1');
    await s.ui.until(m => m.t === 'training' && m.state === 'ended');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
  } finally { await s.done(); }
});

test('training needs the game on its main menu', async () => {
  const s = await setup();
  try {
    s.proc.value = null;
    await s.ui.until(m => m.t === 'game' && m.state === 'missing');
    s.ui.send({ t: 'training' });
    const e = await s.ui.until(m => m.t === 'error');
    assert.match(e.text, /not running|main menu/);
    assert.equal(s.file('sc6probe_training.txt'), null);
  } finally { await s.done(); }
});

// ---------- portraits captured from the player's own game (only with consent) ----------
async function portraitSetup() {
  const shots = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6shots-'));
  const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6portraits-'));
  const crops = [];
  const s = await setup({ screenshotDir: shots, portraitsDir: pdir, portraitDelayMs: 50,
    cropPortraits: async (src, out) => { crops.push(src); fs.writeFileSync(path.join(out, 'kilik_icon.png'), 'png'); fs.rmSync(src); return { saved: ['kilik'], rejected: [] }; } });
  const openTraining = async () => {
    s.scene('MainMenuScene_C_0'); await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training' }); await s.ui.until(() => s.file('sc6probe_training.txt') !== null);
    s.scene('TrainingBattleSetupScene_C_0'); await s.ui.until(m => m.t === 'training' && m.state === 'open');
  };
  return { ...s, shots, pdir, crops, openTraining, done2: async () => { await s.done(); fs.rmSync(shots, { recursive: true, force: true }); fs.rmSync(pdir, { recursive: true, force: true }); } };
}

test('portraits: with consent, the game screenshot at the training select is cropped and deleted', async () => {
  const s = await portraitSetup();
  try {
    s.ui.send({ t: 'portraits', allow: true });
    await s.openTraining();
    await s.ui.until(() => s.file('sc6probe_shot.txt') !== null);
    const shot = path.join(s.shots, 'ScreenShot00000.png'); fs.writeFileSync(shot, 'fake');      // what the game writes
    const done = await s.ui.until(m => m.t === 'portraits' && m.state === 'captured', 5000);
    assert.deepEqual(done.saved, ['kilik']);
    assert.deepEqual(s.crops, [shot]);
    assert.equal(fs.existsSync(shot), false, 'full screenshot deleted');
    assert.deepEqual(JSON.parse((await get(`http://127.0.0.1:${s.agent.wsPort}/portraits/index.json`)).body), ['kilik']);
    const img = await get(`http://127.0.0.1:${s.agent.wsPort}/portraits/kilik_icon.png`);
    assert.equal(img.status, 200);
    assert.equal((await get(`http://127.0.0.1:${s.agent.wsPort}/portraits/..%2Fconfig.json`)).status, 404);
  } finally { await s.done2(); }
});

test('portraits: without consent nothing is captured; revoking deletes them', async () => {
  const s = await portraitSetup();
  try {
    fs.writeFileSync(path.join(s.pdir, 'kilik_icon.png'), 'old');
    await s.openTraining();
    await sleep(300);
    assert.equal(s.file('sc6probe_shot.txt'), null, 'no screenshot without consent');
    s.ui.send({ t: 'portraits', allow: false });
    await sleep(150);
    assert.equal(fs.existsSync(path.join(s.pdir, 'kilik_icon.png')), false, 'portraits removed when the player says no');
  } finally { await s.done2(); }
});

test('boot progress: scene changes are reported to the launcher', async () => {
  const s = await setup();
  try {
    s.scene('AdvertiseScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.scene === 'AdvertiseScene_C_0');
    s.scene('TitleScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.scene === 'TitleScene_C_0' && m.state === 'starting');
  } finally { await s.done(); }
});

test('portraits: captured silently while the game boots (consent given, none yet), window never shown', async () => {
  const s = await portraitSetup();
  try {
    s.ui.send({ t: 'portraits', allow: true });
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'boot' && m.step === 'portraits');
    await s.ui.until(() => s.file('sc6probe_training.txt') !== null);
    s.scene('TrainingBattleSetupScene_C_0');
    await s.ui.until(() => s.file('sc6probe_shot.txt') !== null);
    fs.writeFileSync(path.join(s.shots, 'ScreenShot00001.png'), 'fake');
    await s.ui.until(m => m.t === 'portraits' && m.state === 'captured', 5000);
    await s.ui.until(() => s.file('sc6probe_menu.txt') !== null);
    assert.notEqual(s.file('sc6hook_window.txt'), 'show', 'the game stays hidden');
    assert.equal(s.ui.inbox.some(m => m.t === 'training'), false, 'not shown as Practice');
    s.scene('MainMenuScene_C_1');
    await s.ui.until(m => m.t === 'boot' && m.step === 'done');
  } finally { await s.done2(); }
});

// ---------- disconnects mid-match ----------
test('link silent while linked -> link-lost (opponent)', async () => {
  const s = await setup({ linkLostMs: 300 });
  try {
    s.ui.send(START);
    await s.ui.until(m => m.t === 'status');
    Object.assign(s.agent.match, { linked: true, peerAddr: { address: '127.0.0.1', port: 9 }, lastPeerSeen: Date.now() });
    const m = await s.ui.until(x => x.t === 'link-lost', 3000);
    assert.equal(m.who, 'opponent'); assert.equal(m.reason, 'link');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
  } finally { await s.done(); }
});

test('GGPO session lost in the game -> link-lost (opponent)', async () => {
  const s = await setup();
  try {
    s.ui.send(START);
    await s.ui.until(m => m.t === 'status');
    fs.writeFileSync(path.join(s.dir, 'sc6hook_net.txt'), 'lost stalled frame=812\n');
    const m = await s.ui.until(x => x.t === 'link-lost', 3000);
    assert.equal(m.who, 'opponent'); assert.equal(m.reason, 'stalled');
  } finally { await s.done(); }
});

test('own game gone mid-match -> link-lost (self)', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send(START);
    await s.ui.until(m => m.t === 'status');
    s.proc.value = null;                                   // the game crashed / was closed
    const m = await s.ui.until(x => x.t === 'link-lost', 3000);
    assert.equal(m.who, 'self'); assert.equal(m.reason, 'game');
  } finally { await s.done(); }
});
