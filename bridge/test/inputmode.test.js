// One highlight at a time: the pad / keys or the mouse steers the launcher, never both (ui/input-mode.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { keySteers, launcherKey, pointedControl } from '../../ui/input-mode.js';

const app = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');

test('WASD, Tab, Enter and Esc take over from the mouse; typing, shortcuts and the pad\'s made-up keys do not', () => {
  const k = (key, x) => ({ key, isTrusted: true, ...x });
  for (const key of ['w', 'D', 'k', '<', 'Backspace', 'Tab', 'Enter', 'Escape']) assert.equal(keySteers(k(key), false), true, key);
  assert.equal(keySteers(k('x'), false), false); assert.equal(keySteers(k('ArrowLeft'), false), false); assert.equal(keySteers(k('w'), true), false); assert.equal(keySteers(k('Tab'), true), true);
  assert.equal(keySteers(k('Tab', { altKey: true }), false), false); assert.equal(keySteers(k('Enter', { isTrusted: false }), false), false);
});

test('the keyboard: WASD moves, K / L tabs, < / > sections, Backspace back; the arrows do nothing; text fields and shortcuts keep their keys', () => {
  const k = (key, x) => ({ key, isTrusted: true, ...x }), as = (key, x, typing = false) => launcherKey(k(key, x), typing);
  assert.deepEqual(['w', 'a', 's', 'd', 'W', 'k', 'l', ',', '<', '.', '>', 'Backspace'].map(x => as(x)),
    ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'TabPrev', 'TabNext', 'ZonePrev', 'ZonePrev', 'ZoneNext', 'ZoneNext', 'Escape']);
  assert.equal(as('ArrowUp'), 'none'); for (const x of ['Enter', 'Escape', 'q', 'e', ' ']) assert.equal(as(x), null, x);
  for (const x of ['w', 'k', 'Backspace', 'ArrowUp']) assert.equal(as(x, {}, true), null, x + ' in a text field');
  assert.equal(as('a', { ctrlKey: true }), null); assert.equal(as('w', { isTrusted: false }), null);
  assert.doesNotMatch(app, /e\.key === 'q'/);
});

test('the control the mouse points at: a lobby row stands for its button; not disabled ones, the fighter grid or the gallery', () => {
  const b = { closest: () => null }, on = hits => ({ closest: s => hits[s.startsWith('button') ? 'control' : 'row'] ?? null });
  assert.equal(pointedControl(on({ control: b })), b);
  assert.equal(pointedControl(on({ row: { querySelector: () => b } })), b);
  assert.equal(pointedControl(on({ control: { disabled: true, closest: () => null } })), null);
  assert.equal(pointedControl(on({ control: { closest: () => ({}) } })), null);
  assert.equal(pointedControl(on({})), null); assert.equal(pointedControl(null), null);
});

test('the launcher starts with the controller in charge', () => assert.match(app, /\nsetPadNav\(true\);/));
