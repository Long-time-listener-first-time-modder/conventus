// SPDX-License-Identifier: MIT
// Launcher Options > Game > Screen and HDR (ui/hdr-ui.js, pure helpers).
import test from 'node:test';
import assert from 'node:assert/strict';
import { hdrView, screenOptions, WIN_HDR_HINT, RESHADE_HINT } from '../../ui/hdr-ui.js';
import { SLIDERS, defaultProfile } from '../src/hdr.js';

const TV = { device: '\\\\.\\DISPLAY1', name: 'LG TV', edid: '6D1E:0001', hdr: true, peak: 1200, left: 4480, top: -290, right: 8320, bottom: 1870, primary: false };
const MON = { device: '\\\\.\\DISPLAY3', name: '27GL850', edid: '6D1E:5B7F', hdr: false, peak: 450, left: 0, top: 0, right: 2560, bottom: 1440, primary: true };
const st = o => ({ screens: [TV, MON], screen: '', key: 'k', profile: defaultProfile(450), winHdr: true, reshade: false, sliders: SLIDERS, ...o });

test('hint texts are the design copy', () => {
  assert.equal(WIN_HDR_HINT, 'Turn on "Use HDR" in Windows display settings for this screen.');
  assert.equal(RESHADE_HINT, "ReShade's SDR effects distort HDR: turn them off while HDR is on.");
});

test('Windows HDR off: the HDR controls are disabled with the Windows hint', () => {
  const v = hdrView(st({ winHdr: false }));
  assert.equal(v.disabled, true);
  assert.equal(v.hint, WIN_HDR_HINT);
});

test('ReShade found: its hint is added', () => {
  assert.equal(hdrView(st({ reshade: true })).hint, RESHADE_HINT);
  assert.equal(hdrView(st({ reshade: true, winHdr: false })).hint, WIN_HDR_HINT + ' ' + RESHADE_HINT);
  assert.equal(hdrView(st()).hint, '');
  assert.equal(hdrView(st()).disabled, false);
});

test('rows carry the slider ranges and two-decimal texts', () => {
  const rows = hdrView(st()).rows;
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0], { k: 'sat', label: 'Saturation', min: 0.5, max: 1.6, step: 0.01, value: 1.07, text: '1.07' });
  assert.equal(rows.find(r => r.k === 'hud').text, '1.50');
  assert.equal(hdrView(st({ profile: { ...defaultProfile(1200) } })).rows.find(r => r.k === 'sat').text, '1.00');
});

test('screen choices: Windows main screen first, then the other screens with their HDR state (the main one not twice)', () => {
  assert.deepEqual(screenOptions(st()), [
    { value: '', label: 'Windows main screen (27GL850)' },
    { value: '\\\\.\\DISPLAY1', label: 'LG TV (HDR)' },
  ]);
  assert.deepEqual(screenOptions(st({ screens: [] })), [{ value: '', label: 'Windows main screen' }]);
});

test('a chosen screen that is unplugged stays listed so the choice is visible', () => {
  const o = screenOptions(st({ screen: '\\\\.\\DISPLAY9' }));
  assert.deepEqual(o.at(-1), { value: '\\\\.\\DISPLAY9', label: 'Not connected (the main screen is used)' });
});
