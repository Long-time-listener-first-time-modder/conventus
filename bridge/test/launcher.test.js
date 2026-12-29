// SPDX-License-Identifier: MIT
// Launcher host: UI over HTTP, game state from the mod's scene file, game window control, practice matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { Agent, launchGame, findModDir, stateForScene } from '../src/agent.js';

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
    modDir: dir, wsPort: 0, dllPort: 0, pollMs: 30, gamePollMs: 30, log: () => {}, direct: true, netcode: 'ggpo', ctype: 'Wired',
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
  const r2 = await launchGame(() => {}, { isRunning: async () => false, spawn: () => { spawns++; return { unref() {} }; }, settingsFile: path.join(os.tmpdir(), 'sc6-none', 'GameUserSettings.ini') });
  assert.equal(r2, true); assert.equal(spawns, 1);
});

test('every game start switches exclusive fullscreen to borderless first; a running game is left alone', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6bl-')), 'GameUserSettings.ini');
  const ini = '[/Script/LuxorGame.LuxGameUserSettings]\r\nFullscreenMode=0\r\nLastConfirmedFullscreenMode=0\r\nPreferredFullscreenMode=0\r\n';
  fs.writeFileSync(f, ini);
  const spawn = () => ({ unref() {} });
  await launchGame(() => {}, { isRunning: async () => true, spawn, settingsFile: f });
  assert.equal(fs.readFileSync(f, 'utf8'), ini, 'the running game writes its settings when it closes: not touched');
  const lines = [];
  await launchGame(l => lines.push(l), { isRunning: async () => false, spawn, settingsFile: f });
  assert.equal(fs.readFileSync(f, 'utf8'), ini.replace(/=0/g, '=1'));
  assert.ok(lines.some(l => /borderless/i.test(l)));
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

test('goodbye: the closing screen stands for its time and until the game is closed, then the page is told to fade out', async () => {
  let gone = null, close; const work = new Promise(r => { close = r; });
  const s = await setup({ onQuit: () => { s.agent.goodbye(work).then(() => { gone = Date.now(); }); } });
  try {
    s.ui.send({ t: 'quit', hold: 150 }); await sleep(300);
    assert.ok(!s.ui.inbox.some(m => m.t === 'bye'), 'the game is still closing');
    s.agent.byeMs = 100; close(); const m = await s.ui.until(x => x.t === 'bye'); assert.equal(m.ms, 100); const at = Date.now();
    while (!gone) await sleep(10); assert.ok(gone - at >= 60, 'the fade has its time');
    s.agent.quitHold = 1e9; assert.ok(s.agent.holdMs() <= 8000, 'never for long');
    s.agent.quitHold = 0; s.ui.inbox.length = 0; await s.agent.goodbye(Promise.resolve()); await sleep(50); assert.ok(!s.ui.inbox.some(x => x.t === 'bye'), 'no closing screen: at once');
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

const TRAIN = { t: 'training', left: 'mitsurugi', right: 'kilik', stage: 'STG003' };
test('practice = Training started directly: fighters, stage, request file; the game shows only in the battle', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' }, PlayerLeft: [{ CharaCode: '001', WeaponSetting: { style: 'EFS_KILIK' } }], PlayerRight: [{ CharaCode: '001' }] }, null, 1));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send(TRAIN);
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
    assert.match(s.file('override.txt'), /^left=0\r?\nright=8\r?\nseed=-?\d+/);
    assert.equal(JSON.parse(s.file('direct_training.json')).StageSetting.StageCode, 'STG003');
    assert.match(JSON.parse(s.file('direct_training.json')).PlayerLeft[0].WeaponSetting.style, /^EFS_(?!KILIK)/, 'the HUD weapon icon is the chosen fighter\'s');
    assert.equal(s.file('sc6probe_training.txt'), null, 'the old request (the game\'s own select) is never used');
    s.scene('TrainingBattleSetupScene_C_0');
    await sleep(200);
    assert.notEqual(s.file('sc6hook_window.txt'), 'show', 'the training setup scene stays hidden');
    assert.equal(s.ui.inbox.some(m => m.t === 'training' && m.state === 'open'), false);
    s.scene('TrainingBattleScene_C_0');
    await s.ui.until(m => m.t === 'training' && m.state === 'open');
    assert.equal(s.file('sc6hook_window.txt'), 'show');
    s.scene('MainMenuScene_C_1');
    await s.ui.until(m => m.t === 'training' && m.state === 'ended');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
  } finally { await s.done(); }
});

test('practice: a random stage is resolved from the stage list; a missing fighter is refused', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_stages.txt'), 'STG005\tKunpaetku Temple\n');
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training', right: 'kilik', stage: 'STG003' });
    const e = await s.ui.until(m => m.t === 'error');
    assert.match(e.text, /fighter/i);
    assert.equal(s.file('sc6probe_practice.txt'), null);
    s.ui.send({ ...TRAIN, stage: 'random' });
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
    assert.equal(JSON.parse(s.file('direct_training.json')).StageSetting.StageCode, 'STG005');
  } finally { await s.done(); }
});

test('practice: if Training never opens, the request is withdrawn with an error', async () => {
  const s = await setup({ startTimeoutMs: 200 });
  try {
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send(TRAIN);
    await s.ui.until(m => m.t === 'error' && /Training/.test(m.text), 3000);
    assert.equal(s.file('sc6probe_practice.txt'), null);
  } finally { await s.done(); }
});

test('character creator: trigger, window shown in Creation, test battle stays in Creation, back at the main menu', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'creation' });
    await s.ui.until(() => s.file('sc6probe_creation.txt') !== null);
    assert.equal(s.file('sc6probe_creation.txt').trim(), 'creation');
    s.scene('CreationScene_C_0');
    await s.ui.until(m => m.t === 'creation' && m.state === 'open');
    assert.equal(s.file('sc6hook_window.txt'), 'show');
    s.scene('CreationBattleScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'creation' && m.scene === 'CreationBattleScene_C_0');
    assert.equal(s.ui.inbox.some(m => m.t === 'creation' && m.state === 'ended'), false);
    assert.equal(s.file('sc6hook_window.txt'), 'show');
    s.scene('MainMenuScene_C_1');
    await s.ui.until(m => m.t === 'creation' && m.state === 'ended');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
  } finally { await s.done(); }
});

test('character creator needs the game on its main menu', async () => {
  const s = await setup();
  try {
    s.proc.value = null;
    await s.ui.until(m => m.t === 'game' && m.state === 'missing');
    s.ui.send({ t: 'creation' });
    const e = await s.ui.until(m => m.t === 'error');
    assert.match(e.text, /not running|main menu/);
    assert.equal(s.file('sc6probe_creation.txt'), null);
  } finally { await s.done(); }
});

test('character creator: game closed while open ends the mode', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'creation' });
    await s.ui.until(() => s.file('sc6probe_creation.txt') !== null);
    s.scene('CreationScene_C_0');
    await s.ui.until(m => m.t === 'creation' && m.state === 'open');
    s.proc.value = null;
    await s.ui.until(m => m.t === 'creation' && m.state === 'ended');
  } finally { await s.done(); }
});

test('character creator: timeout when the game never opens Creation', async () => {
  const s = await setup({ startTimeoutMs: 200 });
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'creation' });
    const e = await s.ui.until(m => m.t === 'error');
    assert.match(e.text, /Character Creation/);
    assert.equal(s.file('sc6probe_creation.txt'), null);
  } finally { await s.done(); }
});

test('character creator: a match starting while Creation is open takes over (no creation ended later)', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'creation' });
    await s.ui.until(() => s.file('sc6probe_creation.txt') !== null);
    s.scene('CreationScene_C_0');
    await s.ui.until(m => m.t === 'creation' && m.state === 'open');
    s.ui.send({ ...START });
    await sleep(200);
    s.scene('MainMenuScene_C_1');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready' && m.scene === 'MainMenuScene_C_1');
    await sleep(200);
    assert.equal(s.ui.inbox.some(m => m.t === 'creation' && m.state === 'ended'), false);
  } finally { await s.done(); }
});

test('character creator: Creation reached without a launcher request shows the game window', async () => {
  const s = await setup();
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.scene('CreationScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'creation');
    await s.ui.until(() => s.file('sc6hook_window.txt') === 'show');
  } finally { await s.done(); }
});

test('stateForScene maps creation scenes', () => {
  assert.equal(stateForScene('CreationScene_C_0'), 'creation');
  assert.equal(stateForScene('CreationBattleScene_C_2'), 'creation');
});

test('training needs the game on its main menu', async () => {
  const s = await setup();
  try {
    s.proc.value = null;
    await s.ui.until(m => m.t === 'game' && m.state === 'missing');
    s.ui.send({ t: 'training', left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    const e = await s.ui.until(m => m.t === 'error');
    assert.match(e.text, /not running|main menu/);
    assert.equal(s.file('sc6probe_practice.txt'), null);
  } finally { await s.done(); }
});

// ---------- menu music from the player's own game files ----------
test('window: the launcher is told when the game is shown or hidden (music crossfade)', async () => {
  const s = await setup();
  try {
    s.ui.send(START);
    await s.ui.until(m => m.t === 'window' && m.state === 'hide');
    s.scene('VersusBattleSetupScene_C_1');
    await s.ui.until(m => m.t === 'game' && m.state === 'loading');
    s.scene('VersusBattleScene_C_1');
    await s.ui.until(m => m.t === 'window' && m.state === 'show');
  } finally { await s.done(); }
});

test('font: the overlay font is copied from the game files into the art folder when the launcher starts', async () => {
  const calls = [];
  const s = await setup({ font: true, gameDir: 'G:/fake-game', artDir: 'G:/fake-art', extractFont: o => { calls.push(o); return 'x'; } });
  try {
    for (let i = 0; i < 50 && !calls.length; i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(calls, [{ gameDir: 'G:/fake-game', outDir: 'G:/fake-art' }]);
  } finally { await s.done(); }
  const off = await setup({ extractFont: o => { calls.push(o); return 'x'; } });   // tests and fake games: off
  try { await new Promise(r => setTimeout(r, 100)); assert.equal(calls.length, 1); } finally { await off.done(); }
});

test('music: decoded once at start, served at /music; an up-to-date cache is reused; failures are reported', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6music-'));
  const calls = [];
  const extractMusic = async ({ outDir }) => {
    calls.push(outDir); fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, 'menu.wav'), 'RIFF....');
    fs.mkdirSync(path.join(outDir, 'sfx'), { recursive: true }); fs.writeFileSync(path.join(outDir, 'sfx', 'move.wav'), 'RIFFmove');
    fs.mkdirSync(path.join(outDir, 'voice'), { recursive: true }); fs.writeFileSync(path.join(outDir, 'voice', 'name_00B.wav'), 'RIFFname'); fs.writeFileSync(path.join(outDir, 'voice', 'title0.wav'), 'RIFFtitle');
    const m = { stamp: 'M1', file: 'menu.wav', cue: '001_Main_Menu', sampleRate: 48000, loopStart: 6.3, loopEnd: 118.5 };
    fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(m)); return m;
  };
  try {
    const s = await setup({ music: true, musicDir: dir, gameDir: 'G:/fake-game', musicStamp: () => 'M1', extractMusic });
    try {
      await s.ui.until(m => m.t === 'music' && m.state === 'ready', 3000);
      const base = `http://127.0.0.1:${s.agent.wsPort}`;
      assert.equal(JSON.parse((await get(`${base}/music/index.json`)).body).loopEnd, 118.5);
      const wav = await get(`${base}/music/menu.wav`);
      assert.equal(wav.status, 200); assert.equal(wav.body, 'RIFF....');
      assert.equal((await get(`${base}/music/..%2Fconfig.json`)).status, 404);
      assert.equal((await get(`${base}/music/sfx/move.wav`)).body, 'RIFFmove');
      assert.equal((await get(`${base}/music/sfx/nope.wav`)).status, 404);
      assert.equal((await get(`${base}/music/voice/name_00B.wav`)).body, 'RIFFname');
      assert.equal((await get(`${base}/music/voice/title0.wav`)).body, 'RIFFtitle');
      assert.equal((await get(`${base}/music/voice/name_111.wav`)).status, 404);
      assert.equal((await get(`${base}/music/sfx/..%2Fmenu.wav`)).status, 404);
    } finally { await s.done(); }
    const again = await setup({ music: true, musicDir: dir, gameDir: 'G:/fake-game', musicStamp: () => 'M1', extractMusic });
    try { await again.ui.until(m => m.t === 'music' && m.state === 'ready', 3000); assert.equal(calls.length, 1, 'cache reused'); } finally { await again.done(); }
    const bad = await setup({ music: true, musicDir: dir, gameDir: 'G:/fake-game', musicStamp: () => 'M2', extractMusic: async () => { throw new Error('no main menu music in BGM.acb'); } });
    try {
      const f = await bad.ui.until(m => m.t === 'music' && m.state === 'failed', 3000);
      assert.match(f.text, /no main menu music/);
      assert.equal(JSON.parse((await get(`http://127.0.0.1:${bad.agent.wsPort}/music/index.json`)).body).state, 'failed');
      assert.equal((await get(`http://127.0.0.1:${bad.agent.wsPort}/music/menu.wav`)).status, 404);
    } finally { await bad.done(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('music: the SoulCalibur 2 track for owners of its DLC, else the Soul Edge one, else the main menu theme; it changes once ownership is known', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6music-')), tracks = [];
  const extractMusic = async ({ outDir, track }) => { tracks.push(track); fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(path.join(outDir, 'menu.wav'), track); fs.writeFileSync(path.join(outDir, 'exit.wav'), 'bye');
    const m = { voice: { bye: 'voice/bye.wav' }, stamp: 'M|' + track, file: 'menu.wav', cue: track, loopStart: 0, loopEnd: 1 }; fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(m)); return m; };
  const s = await setup({ music: true, musicDir: dir, gameDir: 'G:/fake-game', musicStamp: (g, t) => 'M|' + t, extractMusic });
  try {
    await s.ui.until(m => m.t === 'music' && m.state === 'ready', 3000); assert.deepEqual(tracks, ['main']);
    fs.writeFileSync(path.join(s.agent.modDir, 'sc6hook_dlc.txt'), '874341\t1\tDLC3\n'); s.agent.music.state === 'ready' && s.agent.ensureMusic();
    for (let i = 0; i < 40 && s.agent.music.manifest.cue !== 'soulEdge'; i++) await new Promise(r => setTimeout(r, 25));
    assert.deepEqual(tracks, ['main', 'soulEdge']); s.agent.ensureMusic(); await new Promise(r => setTimeout(r, 50)); assert.equal(tracks.length, 2, 'once');
    fs.writeFileSync(path.join(s.agent.modDir, 'sc6hook_dlc.txt'), '874341\t1\tDLC3\n874343\t1\tDLC5\n'); s.agent.ensureMusic();
    for (let i = 0; i < 40 && s.agent.music.manifest.cue !== 'soulCalibur2'; i++) await new Promise(r => setTimeout(r, 25));
    assert.deepEqual(tracks, ['main', 'soulEdge', 'soulCalibur2']);
    assert.equal((await get(`http://127.0.0.1:${s.agent.wsPort}/music/exit.wav`)).status, 200);
    const bye = async () => JSON.parse((await get(`http://127.0.0.1:${s.agent.wsPort}/music/index.json`)).body).voice.bye;
    assert.equal(await bye(), null, 'a line of DLC4: its owners only'); fs.appendFileSync(path.join(s.agent.modDir, 'sc6hook_dlc.txt'), '874340\t1\tDLC4\n'); assert.equal(await bye(), 'voice/bye.wav');
  } finally { await s.done(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- art cache from the player's own game files ----------
async function artSetup(extractArt, opts = {}) {
  const art = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6art-'));
  const legacy = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6portraits-'));
  fs.writeFileSync(path.join(legacy, 'kilik_icon.png'), 'old');
  const calls = [];
  const s = await setup({ artDir: art, legacyPortraitsDir: legacy, gameDir: 'G:/fake-game', artStamp: () => 'S1',
    extractArt: async a => { calls.push(a); return extractArt(a); }, ...opts });
  return { ...s, art, legacy, calls, done2: async () => { await s.done(); fs.rmSync(art, { recursive: true, force: true }); fs.rmSync(legacy, { recursive: true, force: true }); } };
}
const fakeExtract = async ({ outDir, codes }) => {
  fs.mkdirSync(path.join(outDir, 'fighters'), { recursive: true });
  fs.writeFileSync(path.join(outDir, 'fighters', 'kilik.png'), 'png');
  const m = { stamp: 'S1', fighters: { kilik: { full: 'fighters/kilik.png', tile: 'tiles/kilik.png' } }, stages: {}, random: null, missing: Object.keys(codes).filter(id => id !== 'kilik') };
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(m));
  return m;
};
const FULL_TABLE = [[0,'001'],[1,'002'],[2,'003'],[3,'004'],[4,'005'],[5,'006'],[6,'007'],[7,'00B'],[8,'00C'],[9,'00D'],[10,'00F'],[12,'012']].map(([a, b]) => a + '\t' + b).join('\n');

test('art: built in the background from the code table once the game is on its menu; served at /art', async () => {
  const s = await artSetup(fakeExtract);
  try {
    await s.ui.until(m => m.t === 'art' && m.state === 'preparing');
    fs.writeFileSync(path.join(s.dir, 'sc6probe_charcodes.txt'), FULL_TABLE);
    fs.writeFileSync(path.join(s.dir, 'sc6probe_stages.txt'), 'STG003\tWindswept Plains\n');
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'art' && m.state === 'ready', 3000);
    assert.equal(s.calls.length, 1);
    assert.equal(s.calls[0].codes.kilik, '00C'); assert.equal(s.calls[0].codes.astaroth, '012');
    assert.deepEqual(s.calls[0].stages, ['STG003']);
    assert.equal(s.calls[0].gameDir, 'G:/fake-game');
    const base = `http://127.0.0.1:${s.agent.wsPort}`;
    assert.equal(JSON.parse((await get(`${base}/art/index.json`)).body).fighters.kilik.full, 'fighters/kilik.png');
    assert.equal((await get(`${base}/art/fighters/kilik.png`)).status, 200);
    assert.equal((await get(`${base}/art/fighters/..%2F..%2Fconfig.json`)).status, 404);
    assert.equal((await get(`${base}/art/tiles/nobody.png`)).status, 404);
    fs.mkdirSync(path.join(s.art, 'shapes'), { recursive: true }); fs.writeFileSync(path.join(s.art, 'shapes', 'STG003.png'), 'png');
    assert.equal((await get(`${base}/art/shapes/STG003.png`)).status, 200);   // the arena shapes
    assert.equal(fs.existsSync(path.join(s.legacy, 'kilik_icon.png')), false, 'old screenshot portraits removed');
  } finally { await s.done2(); }
});

test('art: an extraction failure is reported once and does not stop the launcher', async () => {
  const s = await artSetup(async () => { throw new Error('pak key not found in the game exe'); });
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_charcodes.txt'), FULL_TABLE);
    s.scene('MainMenuScene_C_0');
    const f = await s.ui.until(m => m.t === 'art' && m.state === 'failed', 3000);
    assert.match(f.text, /key not found/);
    await sleep(200);
    assert.equal(s.calls.length, 1, 'not retried in a loop');
    assert.equal(JSON.parse((await get(`http://127.0.0.1:${s.agent.wsPort}/art/index.json`)).body).state, 'failed');
  } finally { await s.done2(); }
});

test('art: an up-to-date cache is used as it is (no extraction)', async () => {
  const first = await artSetup(fakeExtract);
  fs.writeFileSync(path.join(first.dir, 'sc6probe_charcodes.txt'), FULL_TABLE);
  first.scene('MainMenuScene_C_0');
  await first.ui.until(m => m.t === 'art' && m.state === 'ready', 3000);
  await first.done();
  const s = await artSetup(fakeExtract, { artDir: first.art });
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_charcodes.txt'), FULL_TABLE);
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'art' && m.state === 'ready', 3000);
    assert.equal(s.calls.length, 0);
  } finally { await s.done2(); fs.rmSync(first.art, { recursive: true, force: true }); }
});

test('stages.json: the stage list for the launcher (from the mod)', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_stages.txt'), 'STG003\tWindswept Plains\nSTG001\tCloud Sanctuary\n');
    const r = await get(`http://127.0.0.1:${s.agent.wsPort}/stages.json`);
    assert.deepEqual(JSON.parse(r.body), [{ code: 'STG003', name: 'Windswept Plains' }, { code: 'STG001', name: 'Cloud Sanctuary' }]);
  } finally { await s.done(); }
});

test('art: the old portraits message is ignored and nothing opens Training on its own', async () => {
  const s = await artSetup(fakeExtract);
  try {
    s.ui.send({ t: 'portraits', allow: true });
    s.scene('MainMenuScene_C_0');
    await sleep(300);
    assert.equal(s.file('sc6probe_training.txt'), null);
    assert.equal(s.file('sc6probe_practice.txt'), null);
    assert.equal(s.ui.inbox.some(m => m.t === 'boot' && m.step === 'portraits'), false);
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

// ---------- in-game rematch (the game's after-battle menu) ----------
import dgram from 'node:dgram';
import { rematchSeed } from '../src/agent.js';

async function seriesSetup(opts) {
  const s = await setup({ winAnimMs: 0, pbGuardMs: 0, ...opts });   // no win-animation wait / input guard unless a test asks
  const peer = dgram.createSocket('udp4');
  await new Promise(r => peer.bind(0, '127.0.0.1', r));
  const fromPeer = [];
  const mine = dgram.createSocket('udp4');
  await new Promise(r => mine.bind(0, '127.0.0.1', r));
  peer.on('message', b => fromPeer.push(JSON.parse(b.toString())));
  s.scene('MainMenuScene_C_0');
  await s.ui.until(m => m.t === 'game' && m.state === 'ready');
  s.ui.send({ ...START, mode: 'casual' });
  await s.ui.until(m => m.t === 'series');
  const m = s.agent.match;
  Object.assign(m, { linked: true, udp: mine, peer: { id: 'SC6-CCCC-DDDD' }, peerAddr: { address: '127.0.0.1', port: peer.address().port },
    lastPeerSeen: Date.now(), netplay: { delay: 2, netcode: 'ggpo' } });
  s.scene('VersusBattleSetupScene_C_0'); await sleep(100);
  s.scene('VersusBattleScene_C_0');
  await s.ui.until(x => x.t === 'battle');
  const fromPeerPkt = obj => s.agent.onUdp(m, Buffer.from(JSON.stringify({ ...obj, matchId: m.id, from: 'SC6-CCCC-DDDD' })), m.peerAddr);
  const result = side => fs.writeFileSync(path.join(s.dir, 'result.txt'), `winnerIndex=${side - 1}\ntime=${Math.floor(Date.now() / 1000) + 1}\n`);
  let pseq = 0;
  const pb = obj => fromPeerPkt({ t: 'pb', r: m.round, seq: ++pseq, ...obj });
  const done = async () => { peer.close(); await s.done(); };
  return { ...s, m, fromPeer, fromPeerPkt, pb, result, done };
}

// ---------- after-battle overlay (the DLL draws it; the bridge decides) ----------
// a fake game DLL: says HELLO so the bridge knows where it is, collects VIEW (4) / HUD (5) packets, sends PAD (3)
async function fakeDll(agent) {
  const sock = dgram.createSocket('udp4');
  await new Promise(r => sock.bind(0, '127.0.0.1', r));
  const views = [], huds = [];
  sock.on('message', b => {
    if (b[0] !== 0x53 || b[1] !== 0x36) return;
    if (b[3] === 4) views.push(b.length > 4 ? JSON.parse(b.subarray(4).toString()) : null);
    if (b[3] === 5) huds.push(JSON.parse(b.subarray(4).toString()));
  });
  const pkt = (...bytes) => sock.send(Buffer.from([0x53, 0x36, 1, ...bytes]), agent.dllPort, '127.0.0.1');
  pkt(1);                                                        // HELLO
  await sleep(50);
  const BTN = { up: 1, down: 2, left: 3, right: 4, a: 5, b: 6 };
  return { views, huds, press: async (...btns) => { for (const b of btns) { pkt(3, BTN[b]); await sleep(30); } }, close: () => sock.close() };
}
const KEY = 'STG001|taki|voldo';                                 // START's stage (template) and characters, side order

async function overlay(opts) {
  const s = await seriesSetup(opts);
  const dll = await fakeDll(s.agent);
  s.m.stage = 'STG001';
  s.result(1);
  await s.ui.until(x => x.t === 'pb-open');
  const done = async () => { dll.close(); await s.done(); };
  return { ...s, dll, done };
}

test('overlay: a result opens it - view sent to the DLL, netplay paused, the series stays open', async () => {
  const s = await overlay();
  try {
    await sleep(100);
    assert.equal(s.agent.match, s.m);
    assert.equal(s.m.phase, 'menu');
    assert.match(s.file('sc6hook_ctl.txt'), /^mode=off/);
    const v = s.dll.views.at(-1);
    assert.equal(v.title, 'YOU WIN');
    assert.deepEqual(v.items.map(i => i.label), ['Rematch', 'Change character', 'Change stage', 'Leave']);
    assert.equal(v.total, 30);
    assert.ok(v.timer <= 30 && v.timer >= 29);
  } finally { await s.done(); }
});

test('overlay: a lobby match is a series too (gets the after-battle overlay)', async () => {
  const s = await setup({ winAnimMs: 0, pbGuardMs: 0 });
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ ...START, mode: 'lobby' });
    await s.ui.until(m => m.t === 'series');
    assert.equal(s.agent.match.series, true);
  } finally { await s.done(); }
});

test('overlay: after the result the pads are held (hold view) for the win animation, then the menu shows', async () => {
  const s = await seriesSetup({ winAnimMs: 600 });
  const dll = await fakeDll(s.agent);
  try {
    s.m.stage = 'STG001';
    s.result(1);
    await sleep(350);
    assert.deepEqual(dll.views.at(-1), { hold: true }, 'win animation: pads taken, nothing drawn');
    assert.equal(s.m.phase, 'menu');
    s.pb({ a: 'ready', v: KEY });                                  // the opponent is already on its menu
    await dll.press('a');                                          // ignored: no menu yet
    assert.equal(s.fromPeer.some(p => p.t === 'pb' && p.a === 'ready'), false);
    await s.ui.until(x => x.t === 'pb-open', 2000);
    await sleep(50);
    assert.equal(dll.views.at(-1).title, 'YOU WIN');
    assert.match(dll.views.at(-1).status, /Opponent wants a rematch/, 'the early ready was kept');
  } finally { dll.close(); await s.done(); }
});

test('overlay: pb-opts from the launcher (no rematch, note, set) reach the menu', async () => {
  const s = await overlay();
  try {
    s.ui.send({ t: 'pb-opts', matchId: s.m.id, canRematch: false, leaveHint: 'Back to the lobby', note: 'Next: Kael vs Taki' });
    await sleep(80);
    const v = s.dll.views.at(-1);
    assert.deepEqual(v.items.map(i => i.label), ['Leave']);
    assert.ok(v.lines.includes('Next: Kael vs Taki'));
    s.ui.send({ t: 'pb-opts', matchId: s.m.id, canRematch: true, set: { me: 1, opp: 0, ft: 3 } });
    await sleep(80);
    assert.equal(s.dll.views.at(-1).score, 'Set 1-0  (first to 3)');
  } finally { await s.done(); }
});

test('overlay: pb-opts sent before the menu opens are applied when it does', async () => {
  const s = await seriesSetup({ winAnimMs: 300 });
  const dll = await fakeDll(s.agent);
  try {
    s.m.stage = 'STG001';
    s.result(1);
    await sleep(100);
    s.ui.send({ t: 'pb-opts', matchId: s.m.id, canRematch: false });
    await s.ui.until(x => x.t === 'pb-open', 2000);
    await sleep(50);
    assert.deepEqual(dll.views.at(-1).items.map(i => i.label), ['Leave']);
  } finally { dll.close(); await s.done(); }
});

test('overlay: both pick Rematch -> pb-done; the server confirmation arms netplay and restarts the battle with the agreed seed', async () => {
  const s = await overlay();
  try {
    await s.dll.press('a');                                      // Rematch
    await sleep(50);
    assert.deepEqual(s.fromPeer.filter(p => p.t === 'pb').map(p => [p.a, p.v]), [['ready', KEY]]);
    s.pb({ a: 'ready', v: KEY });
    await sleep(50); s.pb({ a: 'commit-ok', v: KEY });         // the opponent confirms our proposal
    const d = await s.ui.until(x => x.t === 'pb-done');
    assert.equal(d.result, 'rematch');
    assert.equal(s.m.phase, 'picked');
    s.ui.send({ t: 'rematch-go', matchId: 'm1-r1' });
    await s.ui.until(x => x.t === 'rematch');
    assert.match(s.file('sc6hook_ctl.txt'), /^mode=ggpo side=1 .*gwait=150000/);
    assert.equal(s.file('sc6probe_restart.txt'), `seed=${rematchSeed('m1', 1)}\n`);
    assert.equal(s.m.phase, 'battle');
    await sleep(50);
    assert.equal(s.dll.views.at(-1), null, 'overlay hidden for the fight');
    s.result(2);                                                 // the rematch's own result opens the overlay again
    await s.ui.until(x => x.t === 'pb-open' && x.round === 1);
  } finally { await s.done(); }
});

test('overlay: the opponent was quicker than our result - their Rematch is kept', async () => {
  const s = await seriesSetup();
  const dll = await fakeDll(s.agent);
  try {
    s.m.stage = 'STG001';
    s.pb({ a: 'ready', v: KEY });              // arrives during our fight
    s.result(1);
    await s.ui.until(x => x.t === 'pb-open');
    await dll.press('a');
    await sleep(50); s.pb({ a: 'commit-ok', v: KEY });
    const d = await s.ui.until(x => x.t === 'pb-done');
    assert.equal(d.result, 'rematch');
  } finally { dll.close(); await s.done(); }
});

test('overlay: a character pick (= ready) + the opponent ready -> pb-done change with the new setup', async () => {
  const s = await overlay();
  try {
    await s.dll.press('down', 'a');                                // Change character
    const fighters = s.m.pb.fighters.map(f => f.id);
    const want = fighters[(fighters.indexOf('taki') + 1) % fighters.length];
    await s.dll.press('down', 'a');                                // next fighter: the pick is our ready
    await sleep(50);
    s.pb({ a: 'ready', v: `STG001|${want}|voldo` });
    await sleep(50); s.pb({ a: 'commit-ok', v: `STG001|${want}|voldo` });
    const d = await s.ui.until(x => x.t === 'pb-done');
    assert.deepEqual(d, { t: 'pb-done', result: 'change', setup: { stage: 'STG001', me: want, opp: 'voldo' } });
  } finally { await s.done(); }
});

test('overlay: Leave ends the series for both (peer told, game back to its main menu)', async () => {
  const s = await overlay();
  try {
    await s.dll.press('up', 'a');                                  // up from Rematch wraps to Leave
    const e = await s.ui.until(x => x.t === 'series-end');
    assert.equal(e.who, 'self');
    await sleep(100);
    assert.ok(s.fromPeer.some(p => p.t === 'pb' && p.a === 'search'));
    assert.equal(s.agent.match, null);
    assert.equal(s.dll.views.at(-1), null, 'overlay hidden');
  } finally { await s.done(); }
  const t = await overlay();
  try {
    t.pb({ a: 'search', v: 'self' });
    const e = await t.ui.until(x => x.t === 'series-end');
    assert.equal(e.who, 'opponent');
    assert.equal(t.file('sc6probe_menu.txt'), 'menu\n');
  } finally { await t.done(); }
});

test('overlay: a rank-up (leave-series afterWin) lets the win animation play, then ends the series with no menu', async () => {
  const s = await seriesSetup({ winAnimMs: 500 });
  const dll = await fakeDll(s.agent);
  try {
    s.m.stage = 'STG001';
    s.result(1);
    await sleep(250);
    assert.equal(s.m.phase, 'menu');
    s.ui.send({ t: 'leave-series', afterWin: true, reason: 'rankup' });   // the launcher saw the promotion in the result
    await sleep(100);
    assert.equal(s.agent.match, s.m, 'still in the win animation');
    assert.deepEqual(dll.views.at(-1), { hold: true });
    const e = await s.ui.until(x => x.t === 'series-end', 2000);
    assert.deepEqual([e.who, e.reason], ['self', 'rankup']);
    assert.equal(s.ui.inbox.some(x => x.t === 'pb-open'), false, 'the after-battle menu never opened');
    await sleep(100);
    assert.ok(s.fromPeer.some(p => p.t === 'leave' && p.reason === 'rankup'), 'the opponent is told');
    assert.equal(s.agent.match, null);
    assert.equal(s.file('sc6probe_menu.txt'), 'menu\n', 'the game goes back to its main menu');
  } finally { dll.close(); await s.done(); }
});

test('overlay: a rank-up once the menu is already open ends the series at once', async () => {
  const s = await overlay();
  try {
    s.ui.send({ t: 'leave-series', afterWin: true, reason: 'rankup' });
    const e = await s.ui.until(x => x.t === 'series-end', 2000);
    assert.deepEqual([e.who, e.reason], ['self', 'rankup']);
    assert.equal(s.agent.match, null);
    assert.equal(s.dll.views.at(-1), null, 'overlay hidden');
  } finally { await s.done(); }
});

test('overlay: the opponent ranked up and left: our series ends as for their Leave', async () => {
  const s = await overlay();
  try {
    s.fromPeerPkt({ t: 'leave', reason: 'rankup' });
    const e = await s.ui.until(x => x.t === 'series-end', 2000);
    assert.deepEqual([e.who, e.reason], ['opponent', 'left']);
  } finally { await s.done(); }
});

test('overlay: the 30 s countdown ends the series (timeout) and tells the opponent', async () => {
  const s = await overlay();
  try {
    s.m.pb.deadline = Date.now() + 100;
    const e = await s.ui.until(x => x.t === 'series-end', 2000);
    assert.deepEqual([e.who, e.reason], ['self', 'timeout']);
    await sleep(50);
    assert.ok(s.fromPeer.some(p => p.t === 'pb' && p.a === 'search' && p.v === 'timeout'));
  } finally { await s.done(); }
});

test('overlay: opponent silent -> series ends (not a disconnect); GGPO net file ignored', async () => {
  const s = await overlay({ linkLostMs: 300 });
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6hook_net.txt'), 'lost stalled frame=9000\n');
    s.m.lastPeerSeen = Date.now();
    const e = await s.ui.until(x => x.t === 'series-end', 3000);
    assert.equal(e.who, 'opponent');
    assert.equal(s.ui.inbox.some(x => x.t === 'link-lost'), false);
  } finally { await s.done(); }
});

test('overlay: our game crashing while it is open ends the series', async () => {
  const s = await overlay();
  try {
    s.proc.value = null;
    const e = await s.ui.until(x => x.t === 'series-end', 3000);
    assert.deepEqual([e.who, e.reason], ['self', 'game']);
  } finally { await s.done(); }
});

test('review #2: overlay messages are resent until acknowledged, and applied once, in order', async () => {
  const s = await overlay();
  try {
    await s.dll.press('a');                                      // our Rematch: ready (+ nothing else)
    await sleep(700);
    const sent = s.fromPeer.filter(p => p.t === 'pb' && p.a === 'ready');
    assert.ok(sent.length >= 2, `resent while unacknowledged (${sent.length})`);
    assert.equal(sent[0].seq, 1);
    s.fromPeerPkt({ t: 'pb-ack', r: s.m.round, seq: 1 });
    await sleep(100); const n = s.fromPeer.length; await sleep(600);
    assert.equal(s.fromPeer.filter(p => p.t === 'pb').length, s.fromPeer.slice(0, n).filter(p => p.t === 'pb').length, 'no resend after the ack');
    // the opponent's seq 2 arrives before its seq 1: held back; then 1 arrives (twice): applied once, in order
    s.fromPeerPkt({ t: 'pb', r: s.m.round, seq: 2, a: 'ready', v: KEY });
    await sleep(100);
    assert.equal(s.m.pb.ready.opp, null, 'not applied before seq 1');
    s.fromPeerPkt({ t: 'pb', r: s.m.round, seq: 1, a: 'unready' });
    s.fromPeerPkt({ t: 'pb', r: s.m.round, seq: 1, a: 'unready' });
    await sleep(50); s.fromPeerPkt({ t: 'pb', r: s.m.round, seq: 3, a: 'commit-ok', v: KEY });
    const d = await s.ui.until(x => x.t === 'pb-done');
    assert.equal(d.result, 'rematch');
    assert.ok(s.fromPeer.some(p => p.t === 'pb-ack' && p.seq === 2));
  } finally { await s.done(); }
});

test('review #1: the opponent leaves its overlay before our result is in - we wait for our result, no disconnect', async () => {
  const s = await seriesSetup();
  try {
    s.m.stage = 'STG001';
    s.pb({ a: 'search', v: 'self' });                            // the opponent's overlay: Return to Search...
    s.fromPeerPkt({ t: 'leave', reason: 'left' });              // ...and its series end, before our result.txt
    await sleep(200);
    assert.equal(s.ui.inbox.some(x => x.t === 'link-lost'), false, 'not a mid-fight quit');
    s.result(1);
    const e = await s.ui.until(x => x.t === 'series-end');
    assert.equal(e.who, 'opponent');
    assert.ok(s.ui.inbox.some(x => x.t === 'result'), 'our result is still reported');
  } finally { await s.done(); }
});

test('review #5: decided but the server never answers - the overlay gives up (unconfirmed) instead of staying up', async () => {
  const s = await overlay({ pbConfirmMs: 300 });
  try {
    await s.dll.press('a');
    s.pb({ a: 'ready', v: KEY });
    await sleep(50); s.pb({ a: 'commit-ok', v: KEY });
    await s.ui.until(x => x.t === 'pb-done');
    const e = await s.ui.until(x => x.t === 'series-end', 3000);
    assert.deepEqual([e.who, e.reason], ['self', 'unconfirmed']);
  } finally { await s.done(); }
});

test('review #10: the in-place restart failed in the game - the series ends at once (no 150 s wait)', async () => {
  const s = await overlay();
  try {
    await s.dll.press('a');
    s.pb({ a: 'ready', v: KEY });
    await sleep(50); s.pb({ a: 'commit-ok', v: KEY });
    await s.ui.until(x => x.t === 'pb-done');
    s.ui.send({ t: 'rematch-go', matchId: 'm1-r1' });
    await s.ui.until(x => x.t === 'rematch');
    fs.writeFileSync(path.join(s.dir, 'sc6probe_restart_failed.txt'), 'not in a battle scene\n');
    const e = await s.ui.until(x => x.t === 'series-end', 3000);
    assert.deepEqual([e.who, e.reason], ['self', 'restart']);
    assert.match(s.file('sc6hook_ctl.txt'), /^mode=off/, 'the DLL stops waiting for the new battle');
  } finally { await s.done(); }
});

test('stage list: the game\'s stage names (sc6probe_stages.txt); only stages both PCs have', async () => {
  const s = await seriesSetup();
  const dll = await fakeDll(s.agent);
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_stages.txt'), 'STG001\tShrine of Eurydice: Cloud Sanctuary\nSTG002\tOstrheinsburg Castle: Hall of the Chosen\nSTG003\tWindswept Plains\n');
    s.fromPeerPkt({ t: 'ka', sl: ['STG001', 'STG003', 'STG099'] });
    s.m.stage = 'STG001';
    s.result(1);
    await s.ui.until(x => x.t === 'pb-open');
    assert.deepEqual(s.m.pb.stages, [{ code: 'STG001', name: 'Shrine of Eurydice: Cloud Sanctuary' }, { code: 'STG003', name: 'Windswept Plains' }]);
    await sleep(100);
    assert.match(dll.views.at(-1).stage, /^Shrine of Eurydice: Cloud Sanctuary/);
  } finally { dll.close(); await s.done(); }
});

test('HUD: the keep-alive carries our connection type; the DLL gets both', async () => {
  const s = await seriesSetup();
  const dll = await fakeDll(s.agent);
  try {
    s.fromPeerPkt({ t: 'ka', ct: 'Wi-Fi', fi: ['taki', 'voldo'] });
    s.agent.sendHud(s.m);
    await sleep(50);
    assert.deepEqual(dll.huds.at(-1), { me: 'Wired', opp: 'Wi-Fi' });
    assert.deepEqual(s.m.peerFighters, ['taki', 'voldo']);
  } finally { dll.close(); await s.done(); }
});

test('series: quitting to the main menu DURING a fight is a disconnect (the server decides), not a quiet series end', async () => {
  const s = await seriesSetup();
  try {
    s.scene('MainMenuScene_C_1');                              // pause menu -> Main Menu, mid-fight
    const l = await s.ui.until(x => x.t === 'link-lost');
    assert.equal(l.who, 'self');
    assert.equal(s.ui.inbox.some(x => x.t === 'series-end'), false);
    await sleep(100);
    assert.equal(s.fromPeer.some(p => p.t === 'leave'), false);
  } finally { await s.done(); }
  const t = await seriesSetup();
  try {
    t.fromPeerPkt({ t: 'leave', reason: 'left' });             // the opponent quit mid-fight
    const l = await t.ui.until(x => x.t === 'link-lost');
    assert.equal(l.who, 'opponent');
    assert.equal(t.ui.inbox.some(x => x.t === 'series-end'), false);
  } finally { await t.done(); }
});

test('a stale back-to-menu request is removed when a new match starts', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_menu.txt'), 'menu\n');
    s.ui.send({ ...START, mode: 'casual' });
    await s.ui.until(m => m.t === 'status');
    assert.equal(s.file('sc6probe_menu.txt'), null);
  } finally { await s.done(); }
});

test('stage state dirty (the game ran its own setup scene): restarted at its main menu before the next match', async () => {
  let restarted = 0;
  const s = await setup({ restartGame: async () => { restarted++; } });
  try {
    s.scene('MainMenuScene_C_0');
    fs.writeFileSync(path.join(s.dir, 'sc6probe_stage_dirty.txt'), 'dirty\n');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    await sleep(200);
    assert.equal(restarted, 1);
    assert.equal(s.file('sc6probe_stage_dirty.txt'), null);
  } finally { await s.done(); }
});

test('an exiting launcher never starts the game again', async () => {
  const { Agent } = await import('../src/agent.js');
  let launched = 0;
  const a = Object.assign(Object.create(Agent.prototype), { launch: async () => { launched++; }, lastRelaunch: 0, relaunchDebounceMs: 60000, modDir: '.', log() {} });
  a.quitting = true;
  assert.equal(await a.relaunchGame(), false);
  assert.equal(launched, 0);
});

test('boot cover: stays on during start, comes off only after a delay', async () => {
  const { Agent } = await import('../src/agent.js');
  const calls = [];
  const a = Object.assign(Object.create(Agent.prototype), { onBootCover: on => calls.push(on), lastRelaunch: 0, coverOffMs: 80, log() {} });
  a.updateBootCover('starting');
  assert.deepEqual(calls, [true]);
  a.updateBootCover('ready');
  assert.deepEqual(calls, [true], 'not off at once (the game window hides a moment later)');
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(calls, [true, false]);
});

test('orphaned: the launcher window closed and did not come back for 15 s (and no match runs)', async () => {
  const { Agent } = await import('../src/agent.js');
  const a = Object.assign(Object.create(Agent.prototype), { ui: null, match: null });
  assert.equal(a.orphaned(1_000_000), false, 'no window seen yet (Edge still opening)');
  a.uiSeen = true; a.uiLostAt = 1_000_000;
  assert.equal(a.orphaned(1_010_000), false, 'a reload comes back within the grace time');
  assert.equal(a.orphaned(1_016_000), true);
  a.match = { id: 'm' };
  assert.equal(a.orphaned(1_016_000), false, 'never in the middle of a match');
  a.match = null; a.ui = {};
  assert.equal(a.orphaned(1_016_000), false, 'window back');
});

// ---------- final review fixes ----------
test('review 1: Practice removes override.txt once the Training battle is up (and on timeout)', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training', left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    await s.ui.until(() => s.file('override.txt') !== null);
    s.scene('TrainingBattleScene_C_0');
    await s.ui.until(m => m.t === 'training' && m.state === 'open');
    assert.equal(s.file('override.txt'), null, 'the game\'s own pause-menu Character Select must not be overridden');
  } finally { await s.done(); }
  const t = await setup({ startTimeoutMs: 200 });
  try {
    fs.writeFileSync(path.join(t.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    t.scene('MainMenuScene_C_0');
    await t.ui.until(m => m.t === 'game' && m.state === 'ready');
    t.ui.send({ t: 'training', left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    await t.ui.until(m => m.t === 'error' && /Training/.test(m.text), 3000);
    assert.equal(t.file('override.txt'), null);
  } finally { await t.done(); }
});

test('review 2: a match found while Practice loads keeps the game hidden when Training opens', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training', left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
    s.scene('TrainingBattleSetupScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'training');
    s.ui.send({ t: 'window', state: 'hide' });            // what the UI sends on mm.found
    await sleep(100);
    s.scene('TrainingBattleScene_C_0');
    await sleep(300);
    assert.equal(s.file('sc6hook_window.txt'), 'hide', 'the online select stays in front');
  } finally { await s.done(); }
});

test('review 3: the art waits for the code table on the menu, and gives up cleanly when it never comes', async () => {
  const s = await artSetup(fakeExtract, { artTableWaitMs: 300 });
  try {
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    await sleep(100);
    fs.writeFileSync(path.join(s.dir, 'sc6probe_charcodes.txt'), Object.entries({ 0: '001', 1: '002', 2: '003', 3: '004', 4: '005', 5: '006', 6: '007', 7: '00B', 8: '00C', 9: '00D', 10: '00F', 12: '012' }).map(([a, b]) => a + '\t' + b).join('\n'));
    await s.ui.until(m => m.t === 'art' && m.state === 'ready', 3000);
    assert.equal(s.calls.length, 1, 'the table written after the menu appeared is still used');
  } finally { await s.done2(); }
  const t = await artSetup(fakeExtract, { artTableWaitMs: 300 });
  try {
    t.scene('MainMenuScene_C_0');
    const f = await t.ui.until(m => m.t === 'art' && m.state === 'failed', 3000);
    assert.match(f.text, /code table/);
  } finally { await t.done2(); }
});

test('review 4: a nearly empty code table is not cached; a changed table rebuilds the cache', async () => {
  const s = await artSetup(fakeExtract, { artTableWaitMs: 400 });
  try {
    fs.writeFileSync(path.join(s.dir, 'sc6probe_charcodes.txt'), '8\t00C\n');
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'art' && m.state === 'failed', 3000);
    assert.equal(s.calls.length, 0, 'one code is not a usable table');
  } finally { await s.done2(); }
  const full = Object.entries({ 0: '001', 1: '002', 2: '003', 3: '004', 4: '005', 5: '006', 6: '007', 7: '00B', 8: '00C', 9: '00D', 10: '00F', 12: '012' }).map(([a, b]) => a + '\t' + b).join('\n');
  const t = await artSetup(fakeExtract);
  try {
    fs.writeFileSync(path.join(t.art, 'index.json'), JSON.stringify({ stamp: 'S1', key: 'old', fighters: {}, stages: {}, random: null, missing: [] }));
    fs.writeFileSync(path.join(t.dir, 'sc6probe_charcodes.txt'), full);
    t.scene('MainMenuScene_C_0');
    await t.ui.until(m => m.t === 'art' && m.state === 'ready', 3000);
    assert.equal(t.calls.length, 1, 'same game files but a different table: rebuilt');
  } finally { await t.done2(); }
});

test('review 6: Practice that stalls on the hidden setup scene shows the game so the player can back out', async () => {
  const s = await setup({ startTimeoutMs: 300 });
  try {
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training', left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
    s.scene('TrainingBattleSetupScene_C_0');
    const e = await s.ui.until(m => m.t === 'error', 3000);
    assert.match(e.text, /did not start|back/i);
    assert.equal(s.file('sc6hook_window.txt'), 'show');
  } finally { await s.done(); }
});

test('review 7: a match start withdraws pending Practice / Training / Creation requests', async () => {
  const s = await setup();
  try {
    for (const f of ['sc6probe_practice.txt', 'sc6probe_training.txt', 'sc6probe_creation.txt']) fs.writeFileSync(path.join(s.dir, f), 'x');
    s.ui.send(START);
    await s.ui.until(() => s.file('sc6probe_direct.txt') !== null);
    for (const f of ['sc6probe_practice.txt', 'sc6probe_training.txt', 'sc6probe_creation.txt']) assert.equal(s.file(f), null, f);
  } finally { await s.done(); }
});

function request(url, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((res, rej) => {
    const r = http.request(url, { method, headers }, resp => { const b = []; resp.on('data', d => b.push(d)); resp.on('end', () => res({ status: resp.statusCode, type: resp.headers['content-type'], body: Buffer.concat(b) })); });
    r.on('error', rej); if (body) r.write(body); r.end();
  });
}

test('themes: install, list, serve files, export, delete; the game font; foreign pages may not post', async () => {
  const { writeZip } = await import('../src/themes.js');
  const artDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6art-')), themesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6th-'));
  fs.writeFileSync(path.join(artDir, 'overlay-font.otf'), 'OTTO');
  const s = await setup({ artDir, themesDir });
  const base = `http://127.0.0.1:${s.agent.wsPort}`, own = { Origin: base };
  try {
    const zip = writeZip([{ name: 'theme.json', data: Buffer.from(JSON.stringify({ name: 'Sea', values: { background: 'bg.png' } })) },
      { name: 'bg.png', data: Buffer.from('PNGDATA') }]);
    assert.equal((await request(base + '/themes/install', { method: 'POST', body: zip, headers: { Origin: 'http://evil.example' } })).status, 403);
    const ins = await request(base + '/themes/install', { method: 'POST', body: zip, headers: own });
    assert.equal(ins.status, 200); assert.equal(JSON.parse(ins.body).id, 'sea');
    assert.deepEqual(JSON.parse((await request(base + '/themes/index.json')).body).themes.map(t => t.id), ['sea']);
    assert.equal(JSON.parse((await request(base + '/themes/sea/theme.json')).body).values.background, 'bg.png');
    const bg = await request(base + '/themes/sea/bg.png');
    assert.equal(bg.status, 200); assert.equal(bg.type, 'image/png'); assert.equal(bg.body.toString(), 'PNGDATA');
    assert.equal((await request(base + '/themes/sea/..%2F..%2Fx.png')).status, 404);
    const exp = await request(base + '/themes/sea.sc6theme');
    assert.equal(exp.status, 200); assert.equal(exp.body.readUInt32LE(0), 0x04034b50);
    const saved = await request(base + '/themes/save', { method: 'POST', headers: { ...own, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'sea', theme: { name: 'Sea', values: { background: 'bg.png', panel: '#000000' } }, assets: {} }) });
    assert.equal(saved.status, 200);
    const bad = await request(base + '/themes/install', { method: 'POST', body: Buffer.from('nope'), headers: own });
    assert.equal(bad.status, 400); assert.ok(JSON.parse(bad.body).error);
    assert.equal((await request(base + '/themes/sea/delete', { method: 'POST', headers: own })).status, 200);
    assert.deepEqual(JSON.parse((await request(base + '/themes/index.json')).body).themes, []);
    const font = await request(base + '/art/overlay-font.otf');
    assert.equal(font.status, 200); assert.equal(font.type, 'font/otf');
  } finally { await s.done(); fs.rmSync(artDir, { recursive: true, force: true }); fs.rmSync(themesDir, { recursive: true, force: true }); }
});

test('practice with a created fighter: its build file and the override name it; an unknown index is refused', async () => {
  const s = await setup();
  try {
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
    fs.mkdirSync(path.join(s.dir, 'creations'));
    fs.writeFileSync(path.join(s.dir, 'sc6probe_creations.txt'), '0\t1\tQueen Pink\n');
    const text = '(characterName="Queen Pink",styleData=(STYLE=EFS_MINA),modified=True)';
    fs.writeFileSync(path.join(s.dir, 'creations', '0.txt'), text);
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ ...TRAIN, left: 'creation', leftCreation: 7 });
    assert.match((await s.ui.until(m => m.t === 'error')).text, /created fighter/i);
    s.ui.send({ ...TRAIN, left: 'creation', leftCreation: 0, leftColor: 2 });
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
    const o = s.file('override.txt');
    assert.match(o, /^left=1\r?\nright=8\r?\n/);
    assert.match(o, /cleft=1/);
    assert.doesNotMatch(o, /leftColor/);
    assert.equal(s.file('creation_left.txt'), 'style 1\n' + text);
  } finally { await s.done(); }
});

test('one launcher window: the newest window wins, an older one (left over from a closed launcher) is turned away', async () => {
  const s = await setup();
  const open = w => new Promise(res => {
    const ws = new WebSocket(`ws://127.0.0.1:${s.agent.wsPort}/?w=${w}`);
    const r = { ws, closed: null };
    ws.once('close', code => { r.closed = code; });
    ws.once('open', () => res(r));
  });
  const settle = () => new Promise(r => setTimeout(r, 150));
  try {
    const newer = await open(2000);
    const older = await open(1000); await settle();
    assert.equal(older.closed, 4001, 'the older window is turned away');
    assert.equal(newer.closed, null, 'the newer window keeps the bridge');
    s.agent.toUi({ t: 'status', text: 'x' });
    const newest = await open(3000); await settle();
    assert.equal(newer.closed, 4000, 'a newer window replaces it');
    assert.equal(newest.closed, null);
    newest.ws.close();
  } finally { await s.done(); }
});

test('Practice writes the chosen color and weapon of both sides into the battle setting; none chosen = the first ones', async () => {
  const s = await setup();
  try {
    const side = () => [{ CharaCode: '001', CharaColor: 3, WeaponSetting: { style: 'EFS_KILIK', variation: 'EWV_05' } }];
    fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' }, PlayerLeft: side(), PlayerRight: side() }));
    s.scene('MainMenuScene_C_0');
    await s.ui.until(m => m.t === 'game' && m.state === 'ready');
    s.ui.send({ t: 'training', left: 'voldo', right: 'ivy', stage: 'STG003', leftColor: 2, leftWeapon: 6 });
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
    const o = JSON.parse(s.file('direct_training.json')), look = p => [p[0].CharaColor, p[0].WeaponSetting.variation];
    assert.deepEqual(look(o.PlayerLeft), [2, 'EWV_06']);
    assert.deepEqual(look(o.PlayerRight), [0, 'EWV_00'], 'not the look of the last Practice');
  } finally { await s.done(); }
});

// ---------- the Practice menu (practice-agent.js) ----------
async function inPractice() {
  const s = await setup();
  fs.writeFileSync(path.join(s.dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
  s.scene('MainMenuScene_C_0');
  await s.ui.until(m => m.t === 'game' && m.state === 'ready');
  s.ui.send(TRAIN);
  await s.ui.until(() => s.file('sc6probe_practice.txt') !== null);
  fs.rmSync(path.join(s.dir, 'sc6probe_practice.txt'));
  s.scene('TrainingBattleScene_C_0');
  await s.ui.until(m => m.t === 'training' && m.state === 'open');
  s.pm = () => s.file('sc6probe_pm.txt') ?? '';
  s.ack = (state = 'idle') => fs.writeFileSync(path.join(s.dir, 'sc6probe_pmstate.txt'), `seq=${/seq=(\d+)/.exec(s.pm())[1]} state=${state} m1=1 m2=0 replay=1\n`);
  s.ack(); s.agent.practiceTick(s.agent.trainingMode);      // the settings of this battle are in
  return s;
}
test('practice menu: opens paused, one batch at a time, the list hides it, resume unpauses', async () => {
  const s = await inPractice();
  try {
    const a = s.agent;
    a.overlayPad('menu');
    assert.match(s.pm(), /\npause 1\n/);
    a.overlayPad('down'); a.overlayPad('a');                              // Move list: waits for the pause to be done
    assert.doesNotMatch(s.pm(), /open/);
    s.ack(); a.practiceTick(a.trainingMode);
    assert.match(s.pm(), /\nopen 0 commandList\n/);
    fs.writeFileSync(path.join(s.dir, 'sc6probe_pmstate.txt'), 'seq=1 state=list m1=1 m2=0 replay=1\n');
    a.practiceTick(a.trainingMode);
    assert.equal(a.trainingMode.listUp, true);
    s.ack(); a.practiceTick(a.trainingMode);
    assert.equal(a.trainingMode.listUp, false); assert.equal(a.trainingMode.menuUp, true);
    a.overlayPad('b');
    assert.equal(a.trainingMode.menuUp, false); assert.match(s.pm(), /\npause 0\n/);
  } finally { await s.done(); }
});
test('practice menu: exit hides the game before it leaves the fight', async () => {
  const s = await inPractice();
  try {
    const a = s.agent;
    a.overlayPad('menu'); a.overlayPad('up'); a.overlayPad('a');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
    assert.equal(s.file('sc6probe_menu.txt'), null);
    await s.ui.until(() => s.file('sc6probe_menu.txt') !== null, 2000);
    assert.equal(s.file('sc6probe_pm.txt'), null);
    s.scene('MainMenuScene_C_1');
    await s.ui.until(m => m.t === 'training' && m.state === 'ended');
  } finally { await s.done(); }
});
test('practice menu: a new dummy starts Practice again and opens only in the new fight', async () => {
  const s = await inPractice();
  try {
    const a = s.agent;
    const t = a.trainingMode;
    a.overlayPad('menu');
    while (!a.trainingMode.pm.view().items.find(i => i.sel).label.startsWith("Dummy's fighter")) a.overlayPad('down');
    a.overlayPad('a'); a.overlayPad('down'); a.overlayPad('a');
    assert.equal(s.file('sc6hook_window.txt'), 'hide');
    await s.ui.until(m => m.t === 'training' && m.state === 'loading');
    await s.ui.until(() => s.file('sc6probe_practice.txt') !== null, 2000);
    assert.notEqual(a.trainingMode, t); assert.notEqual(a.trainingMode.setup.right, 'kilik'); assert.equal(a.trainingMode.setup.left, 'mitsurugi');
    await sleep(200);
    assert.equal(a.trainingMode.open, false, 'still the old fight');
    s.scene('MainMenuScene_C_1'); await sleep(150);
    s.scene('TrainingBattleScene_C_1'); await sleep(250);
    assert.equal(a.trainingMode.open, true); assert.equal(s.file('sc6hook_window.txt'), 'show');
  } finally { await s.done(); }
});

test('peer link: both of the opponent\'s announced addresses count once linked, no other does', () => {
  const sent = [], seen = addr => {
    const m = { id: 'M', linked: true, lastPeerSeen: 0, peer: { id: 'B', address: '203.0.113.5', port: 4000, local: { address: '192.168.0.20', port: 5000 } }, peerAddr: { address: '203.0.113.5', port: 4000 } };
    const a = Object.assign(Object.create(Agent.prototype), { match: m, netcode: 'ggpo', ggpoPort: 7, dllSock: { send: b => sent.push(b.toString()) }, relayed: { toDll: 0 } });
    sent.length = 0;
    a.onUdp(m, Buffer.from('G6x'), { address: addr[0], port: addr[1] });
    a.onUdp(m, Buffer.from(JSON.stringify({ t: 'ka', matchId: 'M', from: 'B', ct: 'Wired' })), { address: addr[0], port: addr[1] });
    return [m.lastPeerSeen > 0, sent.length, m.peerCtype ?? null];
  };
  assert.deepEqual(seen(['203.0.113.5', 4000]), [true, 1, 'Wired']);
  assert.deepEqual(seen(['192.168.0.20', 5000]), [true, 1, 'Wired'], 'their side linked over the LAN, ours over the public address');
  assert.deepEqual(seen(['192.168.0.20', 5001]), [false, 0, null], 'another port on that PC');
  assert.deepEqual(seen(['198.51.100.9', 4000]), [false, 0, null], 'a stranger');
});
