// SPDX-License-Identifier: MIT
// The screen setup (ui/screen-setup.js), the picture maths behind it (ui/picture-tone.js) and Windows' white (sdrwhite.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupSteps, setupProfile, setupDue, valueText } from '../../ui/screen-setup.js';
import { hdrNits, curveTable, uniforms } from '../../ui/picture-tone.js';
import { SLIDERS, defaultProfile, cleanProfile } from '../src/hdr.js';
import { whiteNits, sdrWhite } from '../src/sdrwhite.js';

const ROOT = path.join(import.meta.dirname, '..', '..'), read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('three steps with HDR, two without; every value they can give is one the bridge keeps', () => {
  assert.deepEqual(setupSteps(true, SLIDERS).map(s => s.k), ['sh', 'hi', 'hud']);
  assert.deepEqual(setupSteps(false).map(s => s.k), ['shade', 'bright']);
  for (const s of [...setupSteps(true, SLIDERS), ...setupSteps(false)]) for (const v of [s.min, s.max]) assert.equal(cleanProfile({ ...defaultProfile(450), [s.k]: v }, 450)[s.k], v, s.k);
  for (const s of [...setupSteps(true, SLIDERS), ...setupSteps(false)]) assert.ok(fs.existsSync(path.join(ROOT, 'ui', 'screen-pics', s.pic + '.webp')), s.pic);
});

test('Done: the steps\' values, HDR as in the pictures; never switched on a screen where Windows has it off', () => {
  const p = { ...defaultProfile(450), on: false, scale: 150 };
  assert.deepEqual(setupProfile(p, true, { sh: 1.3 }), { ...p, sh: 1.3, on: true });
  assert.equal(setupProfile({ ...p, on: true }, false, {}).on, false, 'Without HDR');
  assert.equal(setupProfile({ ...p, on: true }, false, { bright: 80 }, false).on, true, 'Windows HDR off: the choice stays for later');
});

test('opens by itself only for a new screen, on the main menu, with nothing else open', () => {
  const state = { isNew: true };
  assert.equal(setupDue({ state, screen: 'home', busy: false }), true);
  for (const o of [{ state: { isNew: false } }, { state: null }, { screen: 'title' }, { screen: 'match' }, { busy: true }]) assert.equal(setupDue({ state, screen: 'home', busy: false, ...o }), false);
});

test('values as the player reads them', () => {
  assert.deepEqual([valueText('shade', 0), valueText('shade', 30), valueText('bright', 85), valueText('hud', 1.5)], ['Off', '30%', '85%', '1.50']);
});

test('bad brightness or shadow values become the default', () => {
  for (const bright of [39, 131, 80.5, '80', null]) assert.equal(cleanProfile({ bright }, 450).bright, 100);
  for (const shade of [-1, 101, '5', undefined]) assert.equal(cleanProfile({ shade }, 450).shade, null);
});

test('the HDR curves: mid grey is 10 nits, the top is the curve\'s own, always rising (checked against the real game, MODLOG)', () => {
  for (const [curve, one, eight] of [[1000, 86.455, 511.628], [2000, 89.324, 640.97]]) {
    assert.ok(Math.abs(hdrNits(0.18, curve) - 10) < 0.01); assert.ok(Math.abs(hdrNits(1, curve) - one) < 0.1); assert.ok(Math.abs(hdrNits(8, curve) - eight) < 0.5);
    const t = curveTable(curve); assert.ok(t.every((v, i) => !i || v >= t[i - 1] - 1e-6)); assert.ok(Math.exp(t.at(-1)) <= curve * 1.6);
  }
});

test('the picture uses the profile like the mod: HDR values count twice, without HDR brightness and shadows', () => {
  const p = { sat: 1, con: 1, gamma: 1, gain: 1.5, hi: 0.5, sh: 2, hud: 1.5, bright: 80, shade: 50 };
  const h = [...uniforms(p, { hdr: true, white: 228, hud: true })], s = [...uniforms(p, { hdr: false })];
  assert.deepEqual(h.slice(0, 6), [2.25, 1, 1, 1, 0.25, 4]); assert.deepEqual(h.slice(8), [1, 228, 240, 1]);
  assert.ok(Math.abs(s[0] - 0.8) < 1e-6); assert.ok(Math.abs(s[6] - 0.85) < 1e-6); assert.equal(s[7], 0.25); assert.equal(s[8], 0);
});

test("Windows' white: thousandths of 80 nits; no answer or nonsense is 200; only a screen's own name reaches PowerShell", async () => {
  assert.equal(whiteNits('2850\r\n'), 228); assert.equal(whiteNits('1000'), 80);
  for (const x of ['', '0', 'x', '99999']) assert.equal(whiteNits(x), 200);
  assert.equal(await sdrWhite("\\\\.\\DISPLAY1'; calc"), 200); assert.equal(await sdrWhite(undefined), 200);
});

test('the mod: brightness in percent, off while HDR is on', () => {
  const lua = read('game/ue4ss/SC6NetplayProbe/Scripts/main.lua');
  assert.match(lua, /\\nbright \(%d\+\)/); assert.match(lua, /ColorGain/);
});

test('the dialog: Skip and the button in Options, legend entries, no more tuning in Practice', () => {
  const html = read('ui/index.html'), app = read('ui/app.js');
  assert.match(html, /<dialog class="frame training-card screen-setup" id="screen-setup"/); assert.match(html, /id="ss-skip"/); assert.match(html, /id="screen-setup-open"/);
  assert.match(app, /dlg\?\.id === 'screen-setup'\) h\.push\(/); assert.doesNotMatch(html + app, /hdr-tune/);
});
