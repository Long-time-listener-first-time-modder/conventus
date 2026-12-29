// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGameSettings, writeGameSettings, forceBorderless } from '../src/gamesettings.js';

const INI = ['[/Script/LuxorGame.LuxGameUserSettings]', 'bUseVSync=False', 'FrameRateLimit=0.000000', 'ResolutionSizeX=3840',
  'ResolutionSizeY=2160', 'FullscreenMode=2', 'AudioQualityLevel=0', '', '[ScalabilityGroups]', 'sg.ResolutionQuality=100.000000',
  'sg.ViewDistanceQuality=3', 'sg.AntiAliasingQuality=3', 'sg.ShadowQuality=3', 'sg.PostProcessQuality=3', 'sg.TextureQuality=3',
  'sg.EffectsQuality=3', 'sg.FoliageQuality=3', ''].join('\r\n');
const file = () => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6gs-')), 'GameUserSettings.ini'); fs.writeFileSync(f, INI); return f; };

test('reads resolution, display mode, vsync, frame limit and one quality level', () => {
  assert.deepEqual(readGameSettings(file()), { width: 3840, height: 2160, mode: 'windowed', vsync: false, fps: 0, quality: 3 });
});

test('writes only the given keys, keeps everything else, CRLF kept', () => {
  const f = file();
  writeGameSettings(f, { width: 1920, height: 1080, mode: 'borderless', vsync: true, fps: 60, quality: 1 });
  const s = fs.readFileSync(f, 'utf8');
  assert.match(s, /ResolutionSizeX=1920\r\n/);
  assert.match(s, /ResolutionSizeY=1080\r\n/);
  assert.match(s, /FullscreenMode=1\r\n/);
  assert.match(s, /bUseVSync=True\r\n/);
  assert.match(s, /FrameRateLimit=60\.000000\r\n/);
  assert.match(s, /sg\.ShadowQuality=1\r\n/);
  assert.match(s, /sg\.TextureQuality=1\r\n/);
  assert.match(s, /AudioQualityLevel=0\r\n/, 'other keys untouched');
  assert.match(s, /sg\.ResolutionQuality=100\.000000/, 'resolution scale untouched');
  assert.deepEqual(readGameSettings(f), { width: 1920, height: 1080, mode: 'borderless', vsync: true, fps: 60, quality: 1 });
});

test('bad values are refused, not written', () => {
  const f = file();
  assert.throws(() => writeGameSettings(f, { width: 99999 }), /resolution/);
  assert.throws(() => writeGameSettings(f, { mode: 'nope' }), /mode/);
  assert.equal(fs.readFileSync(f, 'utf8'), INI);
});

test('Agent: applying settings closes the game first, writes, then lets it start again', async () => {
  const { Agent } = await import('../src/agent.js');
  const f = file(), ui = [], order = [];
  const a = Object.assign(Object.create(Agent.prototype), { match: null, gameSettingsFile: f, log() {}, toUi: o => ui.push(o),
    setWindow: () => order.push('hide'), gameState: () => 'ready', lastRelaunch: 0,
    closeGameFn: async () => { order.push('close'); assert.match(fs.readFileSync(f, 'utf8'), /ResolutionSizeX=3840/, 'written after closing'); } });
  await a.applyGameSettings({ width: 1920, height: 1080 });
  assert.deepEqual(order, ['hide', 'close']);
  assert.equal(ui.at(-1).applied, true);
  assert.equal(ui.at(-1).settings.width, 1920);
  assert.equal(a.lastRelaunch, 0);
});

test('Agent: game volume is written for the DLL (0-100, bad values refused)', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6vol-')), ui = [];
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi: o => ui.push(o) });
  a.setGameVolume(65);
  assert.equal(fs.readFileSync(path.join(dir, 'sc6hook_volume.txt'), 'utf8').trim(), '65');
  a.setGameVolume(250);
  assert.equal(fs.readFileSync(path.join(dir, 'sc6hook_volume.txt'), 'utf8').trim(), '65', 'out of range: unchanged');
});

test('Agent: background blur is written for the mod (blur 1 / blur 0, non-booleans refused)', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6blur-'));
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  const read = () => fs.readFileSync(path.join(dir, 'sc6probe_gfx.txt'), 'utf8');
  a.setGameBlur(false);
  assert.match(read(), /^blur 0$/m);
  a.setGameBlur(true);
  assert.match(read(), /^blur 1$/m);
  a.setGameBlur('x');
  assert.match(read(), /^blur 1$/m, 'not a boolean: unchanged');
  await a.onUi({ t: 'game-blur', on: false });
  assert.match(read(), /^blur 0$/m, 'sent from the launcher');
});

test('Agent: anti-aliasing is written for the mod (default/steady, others refused)', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6aa-'));
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  const read = () => fs.readFileSync(path.join(dir, 'sc6probe_gfx.txt'), 'utf8');
  a.setGameBlur(false);
  a.setGameAa('steady');
  assert.match(read(), /^aa steady$/m);
  assert.match(read(), /^blur 0$/m, 'blur kept beside it');
  a.setGameAa('ultra');
  assert.match(read(), /^aa steady$/m, 'unknown mode: unchanged');
  await a.onUi({ t: 'game-aa', mode: 'default' });
  assert.match(read(), /^aa default$/m, 'sent from the launcher');
});

test('Agent: lighting switches are written for the mod (seven known keys, booleans only)', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6light-'));
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  const read = () => fs.readFileSync(path.join(dir, 'sc6probe_gfx.txt'), 'utf8');
  a.setGameAa('steady');
  for (const k of ['soft', 'contact', 'distant', 'ambient', 'bounce', 'glow', 'fire']) {
    a.setGameLight(k, true);
    assert.match(read(), new RegExp(`^${k} 1$`, 'm'));
  }
  assert.match(read(), /^aa steady$/m, 'the other settings stay');
  a.setGameLight('soft', 'x');
  assert.match(read(), /^soft 1$/m, 'not a boolean: unchanged');
  const before = read();
  a.setGameLight('constructor', true); a.setGameLight('scale', true);
  assert.equal(read(), before, 'unknown key: unchanged');
  await a.onUi({ t: 'game-light', key: 'soft', on: false });
  assert.match(read(), /^soft 0$/m, 'sent from the launcher');
});

test('exclusive fullscreen is never offered: refused when written, shown as borderless when read', () => {
  const f = file();
  assert.throws(() => writeGameSettings(f, { mode: 'fullscreen' }), /mode/);
  fs.writeFileSync(f, INI.replace('FullscreenMode=2', 'FullscreenMode=0'));
  assert.equal(readGameSettings(f).mode, 'borderless');
  fs.writeFileSync(f, INI.replace('FullscreenMode=2\r\n', ''));
  assert.equal(readGameSettings(f).mode, 'borderless', 'no line: the game starts borderless');
});

test('forceBorderless: 0 -> 1 in all three mode keys, windowed and other keys kept, false when nothing to do', () => {
  const f = file();
  fs.writeFileSync(f, INI.replace('FullscreenMode=2', 'FullscreenMode=0\r\nLastConfirmedFullscreenMode=0\r\nPreferredFullscreenMode=0'));
  assert.equal(forceBorderless(f), true);
  const s = fs.readFileSync(f, 'utf8');
  assert.match(s, /^FullscreenMode=1\r$/m);
  assert.match(s, /^LastConfirmedFullscreenMode=1\r$/m);
  assert.match(s, /^PreferredFullscreenMode=1\r$/m);
  assert.equal(s, INI.replace('FullscreenMode=2', 'FullscreenMode=1\r\nLastConfirmedFullscreenMode=1\r\nPreferredFullscreenMode=1'));
  assert.equal(forceBorderless(f), false);
  const w = file();
  assert.equal(forceBorderless(w), false, 'windowed stays windowed');
  assert.equal(fs.readFileSync(w, 'utf8'), INI);
  assert.equal(forceBorderless(path.join(os.tmpdir(), 'sc6-none', 'x.ini')), false, 'no file: nothing to do');
});

test('Agent: the texture filter is written for the mod (known values only)', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6tex-'));
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  const read = () => fs.readFileSync(path.join(dir, 'sc6probe_gfx.txt'), 'utf8');
  a.setGameAa('steady');
  for (const v of ['default', 'trilinear', '2', '4', '8', '16']) { await a.onUi({ t: 'game-filter', value: v }); assert.match(read(), new RegExp(`^filter ${v}$`, 'm')); }
  for (const v of ['bilinear', 16, '32', null, 'default\nblur 0']) a.setGameFilter(v);
  assert.match(read(), /^filter 16$/m, 'others: unchanged'); assert.match(read(), /^aa steady$/m, 'the other settings stay');
});
test('Options: texture filter on the Game tab, sent on connect and on change; no Ground detail (removed 2026-12-24: muddy floors)', () => {
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8'), app = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  const panel = n => { const i = html.indexOf(`data-panel="${n}"`); return html.slice(i, html.indexOf('class="tab-panel"', i + 10)); };
  const values = (p, id) => [...p.slice(p.indexOf(`id="${id}"`), p.indexOf('</select>', p.indexOf(`id="${id}"`))).matchAll(/value="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(values(panel('game'), 'gfx-filter'), ['default', 'trilinear', '2', '4', '8', '16']);
  const read = f => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
  for (const f of ['ui/index.html', 'ui/app.js', 'bridge/src/agent.js', 'game/ue4ss/SC6NetplayProbe/Scripts/main.lua', 'README.md']) assert.doesNotMatch(read(f), /ground detail|gfx-ground|game-?ground/i, f);
  for (const [t, f] of [['game-filter', 'gameFilter']]) {
    assert.match(app, new RegExp(`S\\.bridge\\.send\\(\\{ t: '${t}', value: ${f}\\(\\) \\}\\)`), t + ' on connect');
    assert.match(app, new RegExp(`onchange = [^\\n]*S\\.bridge\\?\\.send\\?\\.\\(\\{ t: '${t}'`), t + ' on change'); }
});

test('Agent: Smoother motion writes the blending file for the DLL, and takes it away again', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6smooth-')), f = path.join(dir, 'sc6hook_interp.txt');
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  await a.onUi({ t: 'game-smooth', on: false }); assert.equal(fs.existsSync(f), false, 'never asked for: no file, the DLL part sleeps');
  await a.onUi({ t: 'game-smooth', on: true });
  const t = fs.readFileSync(f, 'utf8');
  assert.match(t, /^mode=blend /); for (const k of ['cam=410', 'bones=920', 'bidx=944', 'c2w=270', 'dyn=85', 'xf=84']) assert.match(t, new RegExp(`\\b${k}\\b`));
  assert.doesNotMatch(t, /\bhz=/, 'the screen\'s own rate'); assert.doesNotMatch(t, /\blead=/, 'the input wait stays the game\'s own');
  for (const bad of ['1', 1, null]) await a.onUi({ t: 'game-smooth', on: bad });
  assert.equal(fs.readFileSync(f, 'utf8'), t, 'others: unchanged');
  await a.onUi({ t: 'game-smooth', on: false }); assert.equal(fs.existsSync(f), false);
});
test('Agent: the performance panel file names the numbers to show, and goes when there are none', async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6perf-')), f = path.join(dir, 'sc6hook_perf.txt');
  const a = Object.assign(Object.create(Agent.prototype), { modDir: dir, log() {}, toUi() {} });
  await a.onUi({ t: 'game-perf', show: [] }); assert.equal(fs.existsSync(f), false);
  await a.onUi({ t: 'game-perf', show: ['delay', 'fps', 'x y', 7] }); assert.equal(fs.readFileSync(f, 'utf8'), 'fps delay\n');
  for (const bad of ['fps', 0, null, true]) await a.onUi({ t: 'game-perf', show: bad });
  assert.equal(fs.readFileSync(f, 'utf8'), 'fps delay\n', 'others: unchanged');
  await a.onUi({ t: 'game-perf', show: [] }); assert.equal(fs.existsSync(f), false);
});
test('Options: a switch for each performance number under Advanced, Troubleshooting, sent on connect and on change', () => {
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8'), app = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  const i = html.indexOf('data-panel="trouble"'), panel = html.slice(i, html.indexOf('</form>', i));
  for (const k of ['fps', 'ms', 'slow', 'delay']) assert.match(panel, new RegExp(`<input type="checkbox" class="toggle" id="perf-${k}">`));
  assert.match(app, /S\.bridge\.send\(\{ t: 'game-perf', show: gamePerf\(\) \}\)/, 'on connect');
  assert.match(app, /\$\('#perf-' \+ k\)\.onchange = [^\n]*t: 'game-perf'/, 'on change');
  assert.match(app, /\$\('#perf-' \+ k\)\.checked = gamePerf\(\)\.includes\(k\)/, 'shown');
  assert.match(app, /x\.matches\('\.toggle'\) && x\.closest\('\.toggle-row'\)/, 'Down from the tab above lands on a switch');
});
test('Options: Smoother motion on the Game tab, off by default, sent on connect and on change', () => {
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8'), app = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  const i = html.indexOf('data-panel="game"'), panel = html.slice(i, html.indexOf('class="tab-panel"', i));
  assert.match(panel, /<input type="checkbox" class="toggle" id="gfx-smooth">/);
  assert.match(app, /const gameSmooth = \(\) => localStorage\.getItem\('sc6\.smooth'\) === '1'/);
  assert.match(app, /S\.bridge\.send\(\{ t: 'game-smooth', on: gameSmooth\(\) \}\)/, 'on connect');
  assert.match(app, /\$\('#gfx-smooth'\)\.onchange = [^\n]*t: 'game-smooth'/, 'on change');
  assert.match(app, /\$\('#gfx-smooth'\)\.checked = gameSmooth\(\)/, 'shown');
});
