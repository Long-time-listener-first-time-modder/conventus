// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTIONS, PHYS, STICK_ROWS, DEFAULT_BINDS, normalizeBinds, defaultBinds, bindsLine, maskLabel, padState, padsState, numpad } from '../../ui/binds.js';
import { stickHtml, boardView } from '../../ui/btncheck.js';
import { writeBindsFile, BINDS_FILE } from '../src/binds.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pad = (held = [], axes = [0, 0, 0, 0], extra = {}) => {
  const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: held.includes(i), value: held.includes(i) ? 1 : 0, ...extra[i] }));
  return { buttons, axes };
};
// standard Gamepad API indices
const A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, VIEW = 8, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

test('the bindable buttons and actions are the ones asked for (plus Nothing and the game\'s own B+G)', () => {
  assert.deepEqual(PHYS.map(p => p.key), ['X', 'Y', 'A', 'B', 'LT', 'LB', 'RT', 'RB']);
  assert.deepEqual(ACTIONS.map(a => a[1]), ['Nothing', 'A', 'B', 'K', 'G', 'A+B', 'B+K', 'A+K', 'A+B+K', 'G+A', 'G+K', 'B+G']);
  for (const [m, label] of ACTIONS) if (m) {                          // each name is exactly the bits it presses
    assert.equal(maskLabel(m), label);
    assert.equal(label.split('+').reduce((x, k) => x | { A: 1, B: 2, K: 4, G: 8 }[k], 0), m);
  }
  assert.equal(maskLabel(0), ''); assert.equal(maskLabel(14), 'B+K+G');
  assert.deepEqual(STICK_ROWS.flat().sort(), PHYS.map(p => p.key).sort());
});

test('defaults are the game\'s own Xbox layout, switched off: buttons set in the game itself stay until the player binds here', () => {
  const d = defaultBinds();
  assert.equal(d.on, false); assert.equal(d.stick, true);
  assert.deepEqual(d.map, { X: 1, Y: 2, A: 8, B: 4, LT: 9, LB: 3, RT: 7, RB: 10 });
  assert.notEqual(d.map, DEFAULT_BINDS.map);                         // a copy: changing it can't change the defaults
});

test('normalizeBinds: bad values take the game\'s layout, unknown keys are dropped', () => {
  assert.deepEqual(normalizeBinds(null), defaultBinds());
  assert.deepEqual(normalizeBinds('nope'), defaultBinds());
  const b = normalizeBinds({ on: false, stick: 'yes', map: { X: 7, Y: 11, A: '4', B: 15, START: 1, LT: 0 }, extra: 1 });
  assert.equal(b.on, false); assert.equal(b.stick, true);
  assert.deepEqual(b.map, { X: 7, Y: 2, A: 8, B: 4, LT: 0, LB: 3, RT: 7, RB: 10 });   // 11, '4' and 15 are not actions
  assert.deepEqual(Object.keys(b), ['on', 'stick', 'map']);
});

test('bindsLine: the DLL\'s line, keys in the order hook/binds.inc.c packs them', () => {
  assert.equal(bindsLine(defaultBinds()), 'on=0 stick=1 x=1 y=2 a=8 b=4 lt=9 lb=3 rt=7 rb=10');
  assert.equal(bindsLine({ on: false, stick: false, map: { X: 4, RB: 7 } }), 'on=0 stick=0 x=4 y=2 a=8 b=4 lt=9 lb=3 rt=7 rb=7');
  // the C side lists the same keys in the same order with the same XInput bits
  const c = fs.readFileSync(path.join(ROOT, 'hook', 'binds.inc.c'), 'utf8');
  const keys = [...c.match(/BIND_PHYS\[BIND_KEYS\] = \{([\s\S]*?)\};/)[1].matchAll(/\{"(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(keys, PHYS.map(p => p.key.toLowerCase()));
  assert.match(c, /def\[BIND_KEYS\] = \{ 1, 2, 8, 4, 9, 3, 7, 10 \}/);   // binds_default = DEFAULT_BINDS in PHYS order
  assert.deepEqual(PHYS.map(p => DEFAULT_BINDS.map[p.key]), [1, 2, 8, 4, 9, 3, 7, 10]);
});

test('writeBindsFile: one line in the mod folder, written whole (temp + rename)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binds-'));
  try {
    const line = writeBindsFile(dir, { on: true, stick: false, map: { LT: 0 } });
    assert.equal(line, 'on=1 stick=0 x=1 y=2 a=8 b=4 lt=0 lb=3 rt=7 rb=10');
    assert.equal(fs.readFileSync(path.join(dir, BINDS_FILE), 'utf8'), line + '\n');
    assert.deepEqual(fs.readdirSync(dir), [BINDS_FILE]);
    writeBindsFile(dir, { on: true, map: { LB: 99 } });                // a bad value never reaches the DLL
    assert.match(fs.readFileSync(path.join(dir, BINDS_FILE), 'utf8'), / lb=3 /);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('padState: held buttons press their bound game buttons', () => {
  const d = defaultBinds();
  assert.deepEqual(padState(pad([X]), d).game, 1);
  assert.deepEqual(padState(pad([RB]), d).game, 2 | 8);
  assert.deepEqual(padState(pad([LB, B]), d).game, 1 | 2 | 4);
  assert.deepEqual(padState(pad([], [0, 0], { [LT]: { value: 0.8 } }), d), { down: { LT: true }, game: 1 | 8, dir: { up: false, down: false, left: false, right: false }, stickMoved: false });
  assert.equal(padState(pad([], [0, 0], { [RT]: { value: 0.3 } }), d).game, 0);   // a trigger barely touched
  assert.equal(padState(pad([VIEW]), d).game, 0);
  const custom = normalizeBinds({ map: { A: 0, RB: 12 } });
  assert.equal(padState(pad([A]), custom).game, 0);
  assert.deepEqual(padState(pad([A]), custom).down, { A: true });   // still lit on the board, just presses nothing
  assert.equal(padState(pad([RB]), custom).game, 4 | 8);
});

test('padState: the d-pad always moves, the left stick only while it is switched on', () => {
  const on = defaultBinds(), off = normalizeBinds({ stick: false });
  assert.equal(numpad(padState(pad([DOWN, RIGHT]), off).dir), '3');
  assert.equal(numpad(padState(pad([], [-0.9, -0.9]), on).dir), '7');
  assert.equal(numpad(padState(pad([], [-0.9, -0.9]), off).dir), '5');
  assert.equal(padState(pad([], [-0.9, 0]), off).stickMoved, true);
  assert.equal(padState(pad([], [-0.9, 0]), on).stickMoved, false);
  assert.equal(numpad(padState(pad([], [0.3, 0.2]), on).dir), '5');           // inside the dead zone
  assert.equal(numpad(padState(pad([UP, DOWN, LEFT]), on).dir), '4');        // up + down cancel
});

test('padsState: every controller at once, as the DLL reads them in a fight', () => {
  const d = defaultBinds();
  const s = padsState([null, pad([X]), pad([B], [0.9, 0])], d);
  assert.equal(s.connected, 2);
  assert.equal(s.game, 1 | 4);
  assert.deepEqual(s.down, { X: true, B: true });
  assert.equal(numpad(s.dir), '6');
  assert.equal(padsState([], d).connected, 0);
});

test('Button check: a stick with eight buttons labelled with their game buttons, the lever and A B K G', () => {
  const h = stickHtml(normalizeBinds({ stick: false, map: { LT: 0, RB: 7 } }));
  assert.equal((h.match(/class="bc-btn/g) ?? []).length, 8);
  assert.match(h, /data-k="X"><b class="bc-act">A<\/b>/);
  assert.match(h, /data-k="RB"><b class="bc-act">A\+B\+K<\/b>/);
  assert.match(h, /class="bc-btn bc-none" data-k="LT"><b class="bc-act">-<\/b>/);
  assert.match(h, /D-pad only/);
  assert.deepEqual([...h.matchAll(/data-g="(\w)"/g)].map(m => m[1]), ['A', 'B', 'K', 'G']);
  // rows in a fightstick's order
  assert.deepEqual([...h.matchAll(/data-k="(\w+)"/g)].map(m => m[1]), ['X', 'Y', 'RB', 'LB', 'A', 'B', 'RT', 'LT']);
  assert.match(stickHtml(defaultBinds()), /D-pad \+ left stick/);
});

test('Button check: what lights up for a moment of input, and the hint', () => {
  const d = normalizeBinds({ on: true });
  let v = boardView([pad([LB, RIGHT])], d);
  assert.deepEqual(v.lit, ['LB']); assert.deepEqual(v.game, ['A', 'B']); assert.equal(v.dir, '6'); assert.deepEqual(v.lever, [1, 0]);
  assert.match(v.hint, /View or Esc closes/);
  v = boardView([], d);
  assert.equal(v.connected, 0); assert.match(v.hint, /No controller/);
  assert.match(boardView([pad()], normalizeBinds({ on: false })).hint, /bindings are off/);
  v = boardView([pad([], [0, 0.9])], normalizeBinds({ on: true, stick: false }));
  assert.equal(v.dir, '5'); assert.match(v.hint, /Left stick ignored/);
});

test('launcher wiring: Controls tab, lobby button, dialog, and the bridge message', () => {
  const html = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
  assert.match(html, /data-tab="controls"/);
  assert.match(html, /data-panel="controls"/);
  for (const id of ['bind-on', 'bind-stick', 'bind-grid', 'bind-reset', 'btn-check', 'btncheck-dialog', 'bc-body', 'bc-close']) assert.match(html, new RegExp(`id="${id}"`), id);
  const app = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  assert.match(app, /t: 'binds', binds: gameBinds\(\)/);           // sent when the launcher reaches the bridge
  assert.equal((app.match(/on: true, (map|stick)/g) ?? []).length, 2);   // a changed binding switches them on
  assert.match(app, /btnCheck\?\.open/);                            // the pad moves nothing while Button check is open
  const agent = fs.readFileSync(path.join(ROOT, 'bridge', 'src', 'agent.js'), 'latin1');
  assert.match(agent, /msg\.t === 'binds'\) return this\.setBinds\(msg\.binds\)/);
});
