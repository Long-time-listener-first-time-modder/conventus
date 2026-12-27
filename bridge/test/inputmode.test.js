// One highlight at a time: the pad / keys or the mouse steers the launcher, never both (ui/input-mode.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { keySteers, pointedControl } from '../../ui/input-mode.js';

const app = fs.readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');

test('arrows, Tab, Enter and Esc take over from the mouse; typing, shortcuts and the pad\'s made-up keys do not', () => {
  const k = (key, x) => ({ key, isTrusted: true, ...x });
  for (const key of ['ArrowDown', 'Tab', 'Enter', 'Escape']) assert.equal(keySteers(k(key), false), true, key);
  assert.equal(keySteers(k('a'), false), false); assert.equal(keySteers(k('ArrowLeft'), true), false); assert.equal(keySteers(k('Tab'), true), true);
  assert.equal(keySteers(k('Tab', { altKey: true }), false), false); assert.equal(keySteers(k('Enter', { isTrusted: false }), false), false);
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
