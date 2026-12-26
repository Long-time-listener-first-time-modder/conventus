// HDR output in the bridge (hdr-agent.js): launcher messages hdr-get / hdr-set / hdr-screen, Engine.ini before a
// game start, the mod's live file, the DLL's screen choice file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Agent } from '../src/agent.js';

const TV = '\\\\.\\DISPLAY1\tLG TV\t6D1E:0001\t1\t1200\t4480\t-290\t8320\t1870\t0\n';
const MON = '\\\\.\\DISPLAY3\t27GL850\t6D1E:5B7F\t1\t450\t0\t0\t2560\t1440\t1\n';
const MON_SDR = '\\\\.\\DISPLAY3\t27GL850\t6D1E:5B7F\t0\t450\t0\t0\t2560\t1440\t1\n';
const GUS = '[/Script/LuxorGame.LuxGameUserSettings]\r\nResolutionSizeX=2560\r\nResolutionSizeY=1440\r\nFullscreenMode=1\r\n\r\n[ScalabilityGroups]\r\nsg.ShadowQuality=3\r\n';

function rig(screens = TV + MON, { running = true, match = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6hdra-'));
  const modDir = path.join(dir, 'mod'); fs.mkdirSync(modDir);
  if (screens !== null) fs.writeFileSync(path.join(modDir, 'sc6hook_screens.txt'), screens);
  const engine = path.join(dir, 'Engine.ini'); fs.writeFileSync(engine, '[Core.System]\r\nPaths=x\r\n');
  const gus = path.join(dir, 'GameUserSettings.ini'); fs.writeFileSync(gus, GUS);
  const ui = [], order = [];
  const a = Object.assign(Object.create(Agent.prototype), {
    modDir, engineIniFile: engine, gameSettingsFile: gus, hdrFile: path.join(dir, 'hdr.json'), match, log() {},
    toUi: o => ui.push(o), setWindow: w => order.push('window ' + w), gameState: () => (running ? 'ready' : 'missing'), lastRelaunch: 5,
    closeGameFn: async () => { order.push('close'); },
  });
  const read = n => { try { return fs.readFileSync(path.join(modDir, n), 'utf8'); } catch { return null; } };
  return { a, ui, order, read, engine, gus };
}
const state = ui => ui.filter(m => m.t === 'hdr-state').at(-1);

test('hdr-get: the main screen is chosen, its brightness picks the starting values', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-get' });
  const s = state(r.ui);
  assert.equal(s.screen, '');
  assert.equal(s.key, '6D1E:5B7F|27GL850');
  assert.equal(s.profile.curve, 1000);
  assert.equal(s.profile.sat, 1.07);
  assert.equal(s.profile.on, false);
  assert.equal(s.winHdr, true);
  assert.equal(s.screens.length, 2);
  assert.equal(s.sliders.length, 7);
});

test('hdr-set on, Windows HDR on: the game restarts once with the three Engine.ini keys and the live line', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-get' });
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, on: true } });
  assert.deepEqual(r.order, ['window hide', 'close']);
  const ini = fs.readFileSync(r.engine, 'utf8');
  for (const k of ['r.HDR.EnableHDROutput=1', 'r.HDR.Display.ColorGamut=2', 'r.HDR.UI.CompositeMode=1']) assert.ok(ini.includes(k), k);
  assert.ok(r.read('sc6probe_hdr.txt').startsWith('1 5 1.07 '), r.read('sc6probe_hdr.txt'));
  assert.ok(r.read('sc6probe_hdr.txt').endsWith(' 2560 1440\n'));
  assert.equal(r.a.lastRelaunch, 0, 'the watchdog starts it again');
  assert.equal(state(r.ui).profile.on, true);
});

test('hdr-set on, Windows HDR off on that screen: no Engine.ini keys, live line off', async () => {
  const r = rig(TV + MON_SDR);
  await r.a.handleHdr({ t: 'hdr-get' });
  assert.equal(state(r.ui).winHdr, false);
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, on: true } });
  assert.ok(!fs.readFileSync(r.engine, 'utf8').includes('r.HDR'));
  assert.ok(r.read('sc6probe_hdr.txt').startsWith('0 '));
});

test('hdr-set with only a slider changed: live file rewritten, no restart', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-get' });
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, on: true } });
  r.order.length = 0;
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, sat: 1.1 } });
  assert.deepEqual(r.order, []);
  assert.ok(r.read('sc6probe_hdr.txt').startsWith('1 5 1.1 '), r.read('sc6probe_hdr.txt'));
});

test('hdr-set off: our Engine.ini keys go, the file is as before', async () => {
  const r = rig();
  const before = fs.readFileSync(r.engine, 'utf8');
  await r.a.handleHdr({ t: 'hdr-get' });
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, on: true } });
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, on: false } });
  assert.equal(fs.readFileSync(r.engine, 'utf8'), before);
  assert.ok(r.read('sc6probe_hdr.txt').startsWith('0 '));
});

test('hdr-set during a match: refused, nothing written', async () => {
  const r = rig(TV + MON, { match: { id: 'm' } });
  await r.a.handleHdr({ t: 'hdr-get' });
  await r.a.handleHdr({ t: 'hdr-set', profile: { ...state(r.ui).profile, on: true } });
  assert.deepEqual(r.order, []);
  assert.equal(r.read('sc6probe_hdr.txt'), null);
  assert.match(r.ui.at(-1).error, /match/);
});

test('hdr-screen: the TV is chosen, the DLL file and the game resolution follow, its own profile is shown', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  assert.equal(r.read('sc6hook_screen.txt'), '\\\\.\\DISPLAY1\n');
  assert.match(fs.readFileSync(r.gus, 'utf8'), /ResolutionSizeX=3840\r\nResolutionSizeY=2160/);
  assert.deepEqual(r.order, ['window hide', 'close']);
  const s = state(r.ui);
  assert.equal(s.screen, '\\\\.\\DISPLAY1');
  assert.equal(s.key, '6D1E:0001|LG TV');
  assert.equal(s.profile.curve, 2000);
});

test('hdr-screen to an unplugged screen: kept as the choice, the main screen profile shown', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY9' });
  const s = state(r.ui);
  assert.equal(s.screen, '\\\\.\\DISPLAY9');
  assert.equal(s.key, '6D1E:5B7F|27GL850');
  assert.match(fs.readFileSync(r.gus, 'utf8'), /ResolutionSizeX=2560/, 'resolution untouched');
});

test('hdr-screen back to the main screen: the DLL file is removed', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  await r.a.handleHdr({ t: 'hdr-screen', device: '' });
  assert.equal(r.read('sc6hook_screen.txt'), null);
});

test('no screens file yet (DLL not loaded): defaults, HDR shown as unavailable', async () => {
  const r = rig(null);
  await r.a.handleHdr({ t: 'hdr-get' });
  const s = state(r.ui);
  assert.deepEqual(s.screens, []);
  assert.equal(s.winHdr, false);
  assert.equal(s.profile.on, false);
});

test('before a game start: Engine.ini and the live file match the saved profile', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-get' });
  r.a.hdrStore().set(state(r.ui).key, { ...state(r.ui).profile, on: true });
  r.a.hdrPrepare();
  assert.ok(fs.readFileSync(r.engine, 'utf8').includes('r.HDR.EnableHDROutput=1'));
  assert.ok(r.read('sc6probe_hdr.txt').startsWith('1 '));
});

test('hdr-tune on: Practice opens on a stage, the game goes beside the launcher once Training is open; Done: back to the main menu', async () => {
  const r = rig();
  const opened = [];
  r.a.openTraining = async o => { opened.push(o); r.a.trainingMode = { open: false }; };
  await r.a.handleHdr({ t: 'hdr-tune', on: true });
  assert.equal(opened.length, 1);
  assert.deepEqual([opened[0].left, opened[0].right, opened[0].stage], ['nightmare', 'inferno', 'STG012']);   // dark and bright in one picture
  assert.equal(r.a.hdrTuning, true);
  assert.equal(r.a.trainingWindow(), 'tune');
  r.a.trainingMode.open = true;
  await r.a.handleHdr({ t: 'hdr-tune', on: false });
  assert.equal(r.a.hdrTuning, false);
  assert.equal(r.read('sc6probe_menu.txt'), 'menu\n', 'Done leaves Training: the mod goes back to the main menu (owner 2026-12-18: no way out)');
  assert.deepEqual(r.order, ['window hide'], 'hidden first: the game\'s own fade and its main menu stay behind the launcher (owner 2026-12-18)');
  assert.equal(r.a.trainingWindow(), 'show');
  assert.deepEqual(r.ui.filter(m => m.t === 'hdr-tune').map(m => m.on), [true, false]);
});

test('hdr-tune while a screen change restarts the game: Practice opens once the game is back, not on the closing one', async () => {
  let st = 'ready', closed; const r = rig();
  r.a.gameState = () => st;
  r.a.closeGameFn = () => new Promise(res => { r.order.push('close'); closed = () => { st = 'missing'; res(); }; });
  r.a.openTraining = async () => { r.order.push('practice ' + st); };
  r.a.hdrReadyPollMs = 5;
  const wait = ms => new Promise(res => setTimeout(res, ms));
  const screen = r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  const tune = r.a.handleHdr({ t: 'hdr-tune', on: true });
  await wait(20);
  assert.ok(!r.order.some(x => x.startsWith('practice')), 'not while the old game closes');
  closed(); await screen; await wait(20);
  assert.ok(!r.order.some(x => x.startsWith('practice')), 'not while the game is gone');
  st = 'ready'; await tune;
  assert.equal(r.order.at(-1), 'practice ready');
  assert.equal(r.ui.filter(m => m.t === 'hdr-tune').at(-1).on, true);
});

test('Screen choice: the launcher goes to that screen at once (one px short, like its own full screen), back to the main one for ""', async () => {
  const r = rig(), placed = [];
  r.a.placeLauncherFn = rect => placed.push(rect);
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  assert.deepEqual(placed.at(-1), { left: 4480, top: -290, width: 3840, height: 2159 });
  await r.a.handleHdr({ t: 'hdr-screen', device: '' });
  assert.deepEqual(placed.at(-1), { left: 0, top: 0, width: 2560, height: 1439 });
  r.a.hdrPlaceLauncher();   // a launcher window connecting: the saved choice again
  assert.deepEqual(placed.at(-1), { left: 0, top: 0, width: 2560, height: 1439 });
});

test('Screen choice with no screens listed yet (the game never ran): the launcher is not moved', () => {
  const r = rig(null), placed = [];
  r.a.placeLauncherFn = rect => placed.push(rect);
  r.a.hdrPlaceLauncher();
  assert.equal(placed.length, 0);
});

test('hdr-tune when Practice cannot open: the error goes to the launcher, tuning off', async () => {
  const r = rig();
  r.a.openTraining = async () => { throw new Error('SOULCALIBUR VI must be on its main menu first.'); };
  await r.a.handleHdr({ t: 'hdr-tune', on: true });
  assert.equal(r.a.hdrTuning, false);
  const m = r.ui.filter(x => x.t === 'hdr-tune').at(-1);
  assert.equal(m.on, false);
  assert.match(m.error, /main menu/);
});

const TV2 = TV.replace('DISPLAY1', 'DISPLAY2'), MON1 = MON.replace('DISPLAY3', 'DISPLAY1');

test('Screen choice is the screen, not its Windows number: the renumbered TV is still the one used', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  fs.writeFileSync(path.join(r.a.modDir, 'sc6hook_screens.txt'), MON1 + TV2);
  r.a.hdrPrepare();
  clearInterval(r.a._hdrWatch);
  assert.equal(r.read('sc6hook_screen.txt'), '\\\\.\\DISPLAY2\n');
  assert.match(r.read('sc6probe_hdr.txt'), / 3840 2160\n?$/);
  await r.a.handleHdr({ t: 'hdr-get' });
  assert.equal(state(r.ui).screen, '\\\\.\\DISPLAY2');
});

test('chosen TV unplugged and the monitor takes its number: the main screen and its own values, not the TV\'s', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  fs.writeFileSync(path.join(r.a.modDir, 'sc6hook_screens.txt'), MON1);
  r.a.hdrPrepare();
  clearInterval(r.a._hdrWatch);
  assert.equal(r.read('sc6hook_screen.txt'), null);
  assert.match(r.read('sc6probe_hdr.txt'), / 2560 1440\n?$/);
  await r.a.handleHdr({ t: 'hdr-get' });
  assert.equal(state(r.ui).key, '6D1E:5B7F|27GL850');
});

test('the game lists new screens (TV unplugged while running): live line, DLL file and launcher follow at once', async () => {
  const r = rig();
  const placed = [];
  r.a.placeLauncherFn = rect => placed.push(rect);
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  r.a.hdrPrepare();
  clearInterval(r.a._hdrWatch);
  assert.ok(r.a._hdrWatch, 'the screen watch runs from the first game start');
  fs.writeFileSync(path.join(r.a.modDir, 'sc6hook_screens.txt'), MON1);
  r.a.hdrScreensChanged();
  assert.equal(r.read('sc6hook_screen.txt'), null);
  assert.match(r.read('sc6probe_hdr.txt'), / 2560 1440\n?$/);
  assert.deepEqual(placed.at(-1), { left: 0, top: 0, width: 2560, height: 1439 });
  assert.equal(state(r.ui).key, '6D1E:5B7F|27GL850');
});

test('launcher started with the game already running: the live line follows the screens at once', () => {
  const r = rig(MON1);
  r.a.hdrStore().screen = '6D1E:0001|LG TV';
  fs.writeFileSync(path.join(r.a.modDir, 'sc6probe_hdr.txt'), '1 6 1 1 1 1 1 1 2 3840 2160\n');
  r.a.hdrWatch();
  clearInterval(r.a._hdrWatch);
  assert.match(r.read('sc6probe_hdr.txt'), / 2560 1440\n?$/);
});

test('hdr-set: the render scale of the chosen screen goes into the graphics file', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-get' });
  const p = { ...state(r.ui).profile, scale: 150 };
  await r.a.handleHdr({ t: 'hdr-set', profile: p });
  assert.match(r.read('sc6probe_gfx.txt'), /^scale 150$/m);
  assert.equal(state(r.ui).profile.scale, 150);
});

// ---------- final review 2026-12-19 ----------
const UI = path.join(import.meta.dirname, '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** a listening bridge with Practice open for HDR tuning */
async function tuning({ open = true, startTimeoutMs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6hdrt-'));
  let proc = { pid: 1, startMs: Date.now() - 60000 };
  const a = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, gamePollMs: 100000, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', windowControl: true,
    gameProcess: async () => proc, onBootCover: () => {} }).listen();
  if (startTimeoutMs) a.startTimeoutMs = startTimeoutMs;
  const ui = []; a.toUi = m => ui.push(m); a.hdrFile = path.join(dir, 'hdr.json');
  const scene = s => fs.writeFileSync(path.join(dir, 'sc6probe_scene.txt'), s);
  const win = () => { try { return fs.readFileSync(path.join(dir, 'sc6hook_window.txt'), 'utf8').trim(); } catch { return null; } };
  fs.writeFileSync(path.join(dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
  scene('MainMenuScene_C_0'); await a.pollGame();
  await a.handleHdr({ t: 'hdr-tune', on: true });
  if (open) { scene('TrainingBattleScene_C_0'); await a.pollGame(); assert.equal(win(), 'tune'); }
  return { a, ui, scene, win, gone: () => { proc = null; }, back: () => { proc = { pid: 2, startMs: Date.now() - 1000 }; },
    done: async () => { clearTimeout(a.trainingMode?.timer); clearInterval(a.trainingMode?.watch); await a.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('HDR tuning ends when the game goes away (HDR switch, crash): the next Practice is a normal one', async () => {
  const r = await tuning();
  try {
    r.gone(); await r.a.pollGame();
    assert.equal(r.a.hdrTuning, false);
    assert.equal(r.ui.filter(m => m.t === 'hdr-tune').at(-1).on, false);
    r.back(); r.scene('MainMenuScene_C_0'); await r.a.pollGame();
    await r.a.openTraining({ left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    r.scene('TrainingBattleScene_C_0'); await r.a.pollGame();
    assert.equal(r.win(), 'show');
  } finally { await r.done(); }
});

test('HDR tuning ends when Practice never opens', async () => {
  const r = await tuning({ open: false, startTimeoutMs: 30 });
  try { await sleep(80); assert.equal(r.a.trainingMode, null); assert.equal(r.a.hdrTuning, false); } finally { await r.done(); }
});

test('HDR tuning ends when a match starts, and a Practice picked by the player is never a tuning one', async () => {
  const r = await tuning();
  try {
    await r.a.start({ matchId: 'm', key: 'k', me: 'x', side: 1, players: [{ side: 1, char: 'mitsurugi', username: 'x' }, { side: 2, char: 'kilik', username: 'y' }] }).catch(() => {});
    assert.equal(r.a.hdrTuning, false);
    r.a.end('test'); r.a.match = null; r.a.hdrTuning = true;
    r.scene('MainMenuScene_C_0'); await r.a.pollGame();
    await r.a.openTraining({ left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    assert.equal(r.a.hdrTuning, false);
  } finally { await r.done(); }
});

test('a match found while tuning: the launcher leaves the tuning layout', () => {
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8'), found = app.slice(app.indexOf("'mm.found'(m)"), app.indexOf("'cs.state'(m)"));
  assert.match(found, /if \(S\.hdrTuning\) setHdrTuning\(false\);/);
});

test('two identical monitors: the second can be chosen, also after Windows renumbers them', async () => {
  const A = '\\\\.\\DISPLAY1\tTwin\tAAAA:0001\t0\t300\t0\t0\t1920\t1080\t1\n', B = '\\\\.\\DISPLAY2\tTwin\tAAAA:0001\t0\t300\t1920\t0\t3840\t1080\t0\n';
  const r = rig(A + B);
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY2' });
  assert.equal(r.read('sc6hook_screen.txt'), '\\\\.\\DISPLAY2\n');
  assert.equal(state(r.ui).screen, '\\\\.\\DISPLAY2');
  fs.writeFileSync(path.join(r.a.modDir, 'sc6hook_screens.txt'), A.replace('DISPLAY1', 'DISPLAY2') + B.replace('DISPLAY2', 'DISPLAY1'));
  r.a.hdrScreenFile();
  assert.equal(r.read('sc6hook_screen.txt'), '\\\\.\\DISPLAY1\n', 'the one at the same place');
});

test('Screen choice: the resolution is written after the game closed (it saves its own on the way out), the main screen gets its own back', async () => {
  const r = rig();
  r.a.closeGameFn = async () => { fs.writeFileSync(r.gus, GUS); };
  await r.a.handleHdr({ t: 'hdr-screen', device: '\\\\.\\DISPLAY1' });
  assert.match(fs.readFileSync(r.gus, 'utf8'), /ResolutionSizeX=3840\r\nResolutionSizeY=2160/);
  r.a.closeGameFn = async () => {};
  await r.a.handleHdr({ t: 'hdr-screen', device: '' });
  assert.match(fs.readFileSync(r.gus, 'utf8'), /ResolutionSizeX=2560\r\nResolutionSizeY=1440/);
});

test("HDR never used: a player's own HDR lines in Engine.ini stay", () => {
  const r = rig(), own = '[SystemSettings]\r\nr.HDR.EnableHDROutput=1\r\n';
  fs.writeFileSync(r.engine, own);
  r.a.hdrPrepare(); clearInterval(r.a._hdrWatch);
  assert.equal(fs.readFileSync(r.engine, 'utf8'), own);
});

test('Engine.ini cannot be written: the live line says HDR off too', async () => {
  const r = rig();
  await r.a.handleHdr({ t: 'hdr-get' });
  r.a.hdrStore().set(state(r.ui).key, { ...state(r.ui).profile, on: true });
  r.a.engineIniFile = path.join(r.a.modDir, 'nowhere', 'Engine.ini');
  r.a.hdrPrepare(); clearInterval(r.a._hdrWatch);
  assert.ok(r.read('sc6probe_hdr.txt').startsWith('0 '), r.read('sc6probe_hdr.txt'));
});

test('render scale 100 % touches nothing unless another one was set in this game run', () => {
  const lua = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'game', 'ue4ss', 'SC6NetplayProbe', 'Scripts', 'main.lua'), 'latin1');
  assert.match(lua, /scale = function\(v, was\)\s+if v == "100" then return was and was ~= "100" and \{ "r\.ScreenPercentage 100" \} or \{\} end/);
});
