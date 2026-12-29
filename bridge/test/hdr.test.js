// SPDX-License-Identifier: MIT
// HDR output (design 2026-12-18): per-screen profiles, the game's Engine.ini HDR keys and the mod's live file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SLIDERS, defaultProfile, cleanProfile, screenKey, setEngineHdr, hdrLine, parseScreens, HdrStore, reshadePresent } from '../src/hdr.js';

const LOW = { on: false, scale: 100, bright: 100, shade: null, curve: 1000, sat: 1.07, con: 1.01, gamma: 1.02, gain: 1.12, hi: 0.69, sh: 1.24, hud: 1.5 };
const HIGH = { on: false, scale: 100, bright: 100, shade: null, curve: 2000, sat: 1.00, con: 1.02, gamma: 1.04, gain: 1.79, hi: 1.12, sh: 0.99, hud: 2.45 };
const KEYS = ['r.HDR.EnableHDROutput=1', 'r.HDR.Display.ColorGamut=2', 'r.HDR.UI.CompositeMode=1'];
const INI_NO_BLOCK = '[Core.System]\r\nPaths=../../../Engine/Content\r\n';
const INI_OWN_BLOCK = '[Core.System]\r\nPaths=x\r\n\r\n[SystemSettings]\r\nr.Foo=1\r\n';

test('defaults by peak: below 800 nits the 27GL850 set, 800 and above the LG TV set', () => {
  assert.deepEqual(defaultProfile(400), LOW);
  assert.deepEqual(defaultProfile(0), LOW);
  assert.deepEqual(defaultProfile(800), HIGH);
  assert.deepEqual(defaultProfile(1200), HIGH);
});

test('sliders carry the design ranges', () => {
  const r = Object.fromEntries(SLIDERS.map(s => [s.k, [s.min, s.max]]));
  assert.deepEqual(r, { sat: [0.5, 1.6], con: [0.5, 1.5], gamma: [0.6, 1.6], gain: [0.5, 2], hi: [0.5, 2.5], sh: [0.5, 2], hud: [0.5, 4] });
});

test('a hand-edited profile is clamped, bad fields get the default', () => {
  const p = cleanProfile({ sat: 9, con: 'x', curve: 1500, on: 'yes' }, 400);
  assert.equal(p.sat, 1.6);
  assert.equal(p.con, 1.01);
  assert.equal(p.curve, 1000);
  assert.equal(p.on, false);
  assert.equal(cleanProfile({ hud: -3 }, 1200).hud, 0.5);
  assert.equal(cleanProfile(null, 1200).curve, 2000);
});

test('screen key is EDID id and name', () => {
  assert.equal(screenKey({ edid: '1E6D:0001', name: 'LG TV' }), '1E6D:0001|LG TV');
});

test('Engine.ini without [SystemSettings]: on adds the block, off gives the file back byte for byte', () => {
  const on = setEngineHdr(INI_NO_BLOCK, true);
  assert.ok(on.endsWith('[SystemSettings]\r\n' + KEYS.join('\r\n') + '\r\n'), JSON.stringify(on));
  assert.equal(setEngineHdr(on, false), INI_NO_BLOCK);
});

test('Engine.ini with its own [SystemSettings]: only our keys come and go', () => {
  const on = setEngineHdr(INI_OWN_BLOCK, true);
  assert.match(on, /r\.Foo=1\r\n/);
  for (const k of KEYS) assert.equal(on.split(k).length, 2, k);
  assert.equal(setEngineHdr(on, true), on, 'twice adds nothing');
  const off = setEngineHdr(on, false);
  assert.equal(off, INI_OWN_BLOCK);
});

test('Engine.ini with LF line ends keeps LF', () => {
  const on = setEngineHdr('[A]\nx=1\n', true);
  assert.ok(!on.includes('\r'));
  assert.equal(setEngineHdr(on, false), '[A]\nx=1\n');
});

test('live line: on only with Windows HDR on the screen, device 6 for curve 2000', () => {
  const s = { hdr: true, left: 0, top: 0, right: 3840, bottom: 2160 };
  assert.equal(hdrLine({ ...defaultProfile(1200), on: true }, s), '1 6 1 1.02 1.04 1.79 1.12 0.99 2.45 3840 2160\n');
  assert.ok(hdrLine({ ...defaultProfile(1200), on: true }, { ...s, hdr: false }).startsWith('0 6 '));
  assert.ok(hdrLine({ ...defaultProfile(400), on: true }, { ...s, left: -2560, right: 0, bottom: 1440 }).startsWith('1 5 1.07 1.01 1.02 1.12 0.69 1.24 1.5 2560 1440'));
});

test('screens file: two screens read, garbage skipped', () => {
  const t = '\\\\.\\DISPLAY1\tLG TV\t1E6D:0001\t1\t1200\t4480\t-290\t8320\t1870\t0\n'
    + 'junk line\n'
    + '\\\\.\\DISPLAY3\tLG ULTRAGEAR\t1E6D:5BBF\t1\t400\t0\t0\t2560\t1440\t1\n';
  const l = parseScreens(t);
  assert.equal(l.length, 2);
  assert.deepEqual(l[0], { device: '\\\\.\\DISPLAY1', name: 'LG TV', edid: '1E6D:0001', hdr: true, peak: 1200, left: 4480, top: -290, right: 8320, bottom: 1870, primary: false });
  assert.equal(l[1].primary, true);
  assert.deepEqual(parseScreens(''), []);
});

test('store: unknown screen gets the default, a saved profile survives a new store', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6hdr-')), 'hdr.json');
  const a = new HdrStore(f);
  assert.deepEqual(a.get('k|x', 1200), HIGH);
  a.set('k|x', { ...HIGH, on: true, sat: 1.1 });
  a.screen = '\\\\.\\DISPLAY1';
  const b = new HdrStore(f);
  assert.equal(b.get('k|x', 1200).sat, 1.1);
  assert.equal(b.get('k|x', 1200).on, true);
  assert.equal(b.screen, '\\\\.\\DISPLAY1');
});

test('store: a broken file gives defaults, no throw', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6hdr-')), 'hdr.json');
  fs.writeFileSync(f, '{nope');
  assert.deepEqual(new HdrStore(f).get('a|b', 300), LOW);
});

test('ReShade found only when dxgi.dll says ReShade', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6rs-'));
  assert.equal(reshadePresent(d), false);
  fs.writeFileSync(path.join(d, 'dxgi.dll'), 'MZ...some dll...');
  assert.equal(reshadePresent(d), false);
  fs.writeFileSync(path.join(d, 'dxgi.dll'), 'MZ...ReShade 6.5.1...');
  assert.equal(reshadePresent(d), true);
});

test('cleanProfile: render scale kept when one of 100-200, else 100', () => {
  assert.equal(cleanProfile({ scale: 150 }, 400).scale, 150);
  assert.equal(cleanProfile({ scale: 200 }, 400).scale, 200);
  assert.equal(cleanProfile({ scale: 130 }, 400).scale, 100);
  assert.equal(cleanProfile({}, 1200).scale, 100, 'profiles saved before render scale existed');
});

test('values saved before the wide colour range: saturation starts again at 1, once, the rest stays', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hdr-')), 'hdr.json');
  fs.writeFileSync(f, JSON.stringify({ profiles: { 'k|x': { on: true, curve: 1000, scale: 125, sat: 0.87, con: 0.85, gamma: 0.87, gain: 1.52, hi: 0.8, sh: 1.48, hud: 1.65 } } }));
  const a = new HdrStore(f), p = a.get('k|x', 400);
  assert.deepEqual(p, { on: true, curve: 1000, scale: 125, bright: 100, shade: null, sat: 1, con: 0.85, gamma: 0.87, gain: 1.52, hi: 0.8, sh: 1.48, hud: 1.65 });
  a.set('k|x', { ...p, sat: 0.9 });
  assert.equal(new HdrStore(f).get('k|x', 400).sat, 0.9);
});

test('the mod asks for the same colour range as Engine.ini', () => {
  const lua = fs.readFileSync(new URL('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua', import.meta.url), 'utf8');
  const ini = setEngineHdr('', true).match(/ColorGamut=(\d)/)[1];
  assert.equal(lua.match(/console\("r\.HDR\.Display\.ColorGamut (\d)"\)/)?.[1], ini);
});
