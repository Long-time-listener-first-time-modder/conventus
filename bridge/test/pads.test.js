// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writePadsFile, PADS_FILE } from '../src/binds.js';
import { CONTROLS, KNOWN, padFamily, padId, readPad, livePads, unknownPads, padsFile, normalizeMaps, createSetup, ASK } from '../../ui/pads.js';

const btn = (n, ...on) => Array.from({ length: n }, (_, i) => ({ pressed: on.includes(i), value: on.includes(i) ? 1 : 0 }));
const REST = [0, 0, 0, -1, -1, 0, 0, 0, 0, 1.2857];          // a PS-type pad as the browser gives it raw: triggers at -1, hat out of range
const pad = (o = {}) => ({ index: 0, connected: true, mapping: '', id: 'Fight Stick (Vendor: 1209 Product: 5c60)', buttons: btn(14, ...(o.on ?? [])), axes: o.axes ?? REST });
const STD = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, ls: 10, rs: 11, up: 12, down: 13, left: 14, right: 15 };
const held = gp => Object.keys(STD).filter(k => gp.buttons[STD[k]].pressed);

test('pads: vendor and product from Chromium and Firefox names; an Xbox pad has none', () => {
  assert.equal(padId('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), '054c:09cc');
  assert.equal(padId('54c-9cc-Wireless Controller'), '054c:09cc');
  assert.equal(padId('Xbox 360 Controller (XInput STANDARD GAMEPAD)'), null);
});
test('pads: whose icons: by what is printed on the buttons, by position when nobody knows', () => {
  const of = v => padFamily(`Pad (Vendor: ${v} Product: 0001)`);
  assert.deepEqual([of('054c'), of('057e'), of('045e'), of('046d'), of('0f0d'), padFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)')], ['ps', 'ns', 'xbox', 'xbox', 'any', 'xbox']);
});
test('pads: a raw PlayStation pad comes out in the Xbox layout', () => {
  const m = KNOWN['054c:09cc'];
  assert.deepEqual(held(readPad(pad({ on: [1] }), m)), ['a']);          // Cross
  assert.deepEqual(held(readPad(pad({ on: [2] }), m)), ['b']);          // Circle
  assert.deepEqual(held(readPad(pad({ on: [0, 3] }), m)), ['x', 'y']);
  assert.deepEqual(held(readPad(pad(), m)), []);
  assert.deepEqual(held(readPad(pad({ axes: [0, 0, 0, 1, -1, 0, 0, 0, 0, -1 + 2 / 7] }), m)), ['lt', 'up', 'right']);   // hat up-right
  const s = readPad(pad({ axes: [0.5, -0.25, 0.75, -1, -1, 1, 0, 0, 0, 2] }), m);
  assert.deepEqual(s.axes, [0.5, -0.25, 0.75, 1]); assert.equal(s.mapping, 'standard');
});
test('pads: standard pads pass untouched, set-up ones are translated, unknown ones press nothing', () => {
  const std = { ...pad(), mapping: 'standard', id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)' }, raw = pad({ on: [5] });
  assert.deepEqual(livePads([null, std, raw], {}), [std]);
  assert.deepEqual(unknownPads([null, std, raw], {}), [raw]);
  const maps = { '1209:5c60': { a: 'b5' } };
  assert.deepEqual(held(livePads([raw], maps)[0]), ['a']); assert.deepEqual(unknownPads([raw], maps), []);
});
test('pads: a saved setup is checked; junk never reaches the game', () => {
  assert.deepEqual(normalizeMaps({ '1209:5c60': { a: 'b1', b: 'b2; rm', zz: 'b3', up: 'h9u', lx: '-a0' }, 'nope': { a: 'b1' }, '1209:0001': {} }), { '1209:5c60': { a: 'b1', up: 'h9u', lx: '-a0' } });
  assert.deepEqual(normalizeMaps('x'), {}); assert.deepEqual(normalizeMaps(null), {});
});
test('pads: the mod gets one line per controller, the player\'s own setup over the built-in one', () => {
  const f = padsFile({ '054c:09cc': { a: 'b0' } }), l = f.split('\n').filter(x => x.startsWith('054c:09cc'));
  assert.deepEqual(l, ['054c:09cc icons=ps a=b0']); assert.match(f, /^icons=auto\nseen=xbox\n/); assert.match(padsFile({}, 'ps', 'ns'), /^icons=ps\nseen=ns\n/); assert.match(padsFile({}, 'x\ny', 'auto'), /^icons=auto\nseen=xbox\n054c/);
  assert.match(f, /^054c:0ce6 icons=ps a=b1 b=b2 x=b0 y=b3 /m); assert.ok(f.endsWith('\n'));
});
test('setup: press each button once, in any numbering', () => {
  const s = createSetup(pad()); let t = 0;
  const step = o => { s.feed(pad(o), t += 50); s.feed(pad(), t += 50); };
  const want = { a: 'b7', b: 'b3', x: 'b2', y: 'b1', lb: 'b0', rb: 'b4', lt: 'a3~', rt: 'b9', back: 'b10', start: 'b11' };
  for (const [k, v] of Object.entries(want)) { assert.equal(s.step(), k); step(v === 'a3~' ? { axes: REST.with(3, 1) } : { on: [Number(v.slice(1))] }); }
  s.skip(); s.skip();                                                    // no stick buttons on this one
  for (const v of [-1, 1 / 7, 5 / 7, -3 / 7]) step({ axes: REST.with(9, v) });   // up down left right on the hat
  assert.equal(s.step(), 'lx'); step({ axes: REST.with(0, 1) }); step({ axes: REST.with(1, -1) });
  s.skip(); s.skip();
  assert.equal(s.step(), null);
  assert.deepEqual(s.map(), { ...want, up: 'h9u', down: 'h9d', left: 'h9l', right: 'h9r', lx: 'a0', ly: '-a1' });
});
test('setup: the button that opened it does not answer the first step, and one button is not taken twice', () => {
  const s = createSetup(pad({ on: [6] }));
  s.feed(pad({ on: [6] }), 0); assert.equal(s.step(), 'a');
  s.feed(pad(), 50); s.feed(pad({ on: [1] }), 100); s.feed(pad(), 150); assert.equal(s.step(), 'b');
  s.feed(pad({ on: [1] }), 200); assert.equal(s.step(), 'b'); assert.equal(s.taken(), 'a');
});
test('setup: a trigger that is a button and an axis at once counts as the button; a pad alone can skip by holding', () => {
  const s = createSetup(pad()); for (let i = 0; i < 6; i++) s.skip();
  s.feed(pad({ axes: REST.with(3, 0.9) }), 0); s.feed(pad({ on: [6], axes: REST.with(3, 1) }), 16); s.feed(pad(), 200);
  assert.equal(s.map().lt, 'b6'); assert.equal(s.step(), 'rt');
  s.feed(pad({ on: [6] }), 300); s.feed(pad({ on: [6] }), 1400); assert.equal(s.step(), 'back');   // a button it knows, held a second: skip
  s.feed(pad({ on: [6] }), 3000); assert.equal(s.step(), 'back');                                   // still the same hold
});
test('setup: needs the buttons a menu cannot do without', () => {
  const s = createSetup(pad()); for (const _ of CONTROLS) s.skip();
  assert.equal(s.step(), null); assert.equal(s.usable(), false);
});
test('bridge: writes the controller file for the mod, and only when it changed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pads-'));
  assert.equal(writePadsFile(dir, { '1209:5c60': { a: 'b5', b: 'x' } }), true); assert.equal(writePadsFile(dir, { '1209:5c60': { a: 'b5' } }), false);
  const f = fs.readFileSync(path.join(dir, PADS_FILE), 'utf8');
  assert.match(f, /^1209:5c60 icons=any a=b5$/m); assert.match(f, /^054c:09cc icons=ps a=b1 /m);
  for (const bad of [undefined, null, 5, 'x']) writePadsFile(dir, bad);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, PADS_FILE), 'utf8'), /1209/);
  fs.rmSync(dir, { recursive: true });
});
test('launcher: every screen reads controllers through the one place that knows their buttons; the setup asks for all', () => {
  const ui = f => fs.readFileSync(new URL('../../ui/' + f, import.meta.url), 'utf8');
  for (const f of ['app.js', 'burn.js', 'commentary.js', 'btncheck.js', 'binds.js']) assert.doesNotMatch(ui(f), /getGamepads/, f);
  assert.deepEqual(Object.keys(ASK), CONTROLS);
  assert.match(ui('app.js'), /padsetup-dialog'\) h\.push/);          // a legend entry for the setup window
  assert.match(ui('app.js'), /t: 'pads', maps:/);
  assert.match(fs.readFileSync(new URL('../src/agent.js', import.meta.url), 'utf8'), /msg\.t === 'pads'\) return this\.setPads\(msg\.maps, msg\.icons, msg\.seen\)/);
});
