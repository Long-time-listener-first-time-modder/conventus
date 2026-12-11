// Options: a value control (dropdown, slider, colour) moves focus like any other until A / Enter starts changing it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valueKey } from '../../ui/value-edit.js';

test('not editing: arrows move between options, A / Enter starts changing the value, B is the screen\'s Back', () => {
  for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) assert.deepEqual(valueKey(false, k), { action: 'nav' });
  assert.deepEqual(valueKey(false, 'Enter'), { action: 'start' });
  assert.deepEqual(valueKey(false, ' '), { action: 'start' });
  assert.deepEqual(valueKey(false, 'Escape'), { action: 'nav' });
});

test('editing: left / right step the value, up / down do nothing, A or B ends editing (the value stays; options have Apply)', () => {
  assert.deepEqual(valueKey(true, 'ArrowLeft'), { action: 'step', dir: -1 });
  assert.deepEqual(valueKey(true, 'ArrowRight'), { action: 'step', dir: 1 });
  assert.deepEqual(valueKey(true, 'ArrowUp'), { action: 'none' });
  assert.deepEqual(valueKey(true, 'ArrowDown'), { action: 'none' });
  assert.deepEqual(valueKey(true, 'Enter'), { action: 'confirm' });
  assert.deepEqual(valueKey(true, 'Escape'), { action: 'confirm' });
  assert.deepEqual(valueKey(true, 'Tab'), { action: 'confirm' });
});
