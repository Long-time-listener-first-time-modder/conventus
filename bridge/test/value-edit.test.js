// SPDX-License-Identifier: MIT
// Options on a controller: left / right change the highlighted setting at once, up / down move on; only a colour is entered with A.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valueKey, stepIndex, holdRepeats, chevronSide } from '../../ui/value-edit.js';
import { rowStep } from '../../ui/spatial-nav.js';

test('a dropdown or slider: left / right change it without A first, up / down and B move on', () => {
  for (const kind of ['select', 'range']) {
    assert.deepEqual(valueKey(false, 'ArrowLeft', kind), { action: 'step', dir: -1 }); assert.deepEqual(valueKey(false, 'ArrowRight', kind), { action: 'step', dir: 1 });
    for (const k of ['ArrowUp', 'ArrowDown', 'Escape', 'Tab']) assert.deepEqual(valueKey(false, k, kind), { action: 'nav' }, k);
  }
  assert.deepEqual(valueKey(false, 'Enter', 'select'), { action: 'confirm' });
  assert.deepEqual(valueKey(false, 'Enter', 'range'), { action: 'none' });
});

test('a colour: arrows move past it until A / Enter starts changing it; A or B ends', () => {
  assert.deepEqual(valueKey(false, 'ArrowRight', 'color'), { action: 'nav' });
  assert.deepEqual(valueKey(false, 'Enter', 'color'), { action: 'start' });
  assert.deepEqual(valueKey(true, 'ArrowRight', 'color'), { action: 'step', dir: 1 });
  assert.deepEqual(valueKey(true, 'ArrowUp', 'color'), { action: 'none' });
  for (const k of ['Enter', 'Escape', 'Tab']) assert.deepEqual(valueKey(true, k, 'color'), { action: 'confirm' });
});

test('a dropdown goes round with single presses and stops at the end while the button is held', () => {
  assert.equal(stepIndex(3, 4, 1, false), 0); assert.equal(stepIndex(0, 4, -1, false), 3);
  assert.equal(stepIndex(3, 4, 1, true), 3); assert.equal(stepIndex(0, 4, -1, true), 0); assert.equal(stepIndex(1, 4, 1, true), 2);
});

test('a held direction repeats after a moment, a slider faster after a while', () => {
  assert.equal(holdRepeats(300, 300, true), false); assert.equal(holdRepeats(400, 120, false), true); assert.equal(holdRepeats(400, 60, true), false);
  assert.equal(holdRepeats(1500, 60, true), true); assert.equal(holdRepeats(1500, 60, false), false);
});

test('up / down from a dropdown or slider reach what stands beside it, in reading order', () => {
  const r = (left, top) => ({ left, top, right: left + 80, bottom: top + 30 }), row = [r(0, 0), r(100, 0), r(200, 0), r(0, 50)];
  assert.equal(rowStep(row, 0, 'down'), 1); assert.equal(rowStep(row, 1, 'down'), 2); assert.equal(rowStep(row, 2, 'down'), -1);
  assert.equal(rowStep(row, 2, 'up'), 1); assert.equal(rowStep(row, 0, 'up'), -1); assert.equal(rowStep(row, 0, 'left'), -1);
});

test('a click on a dropdown: the left chevron steps back, the right one forward, the middle opens the list', () => {
  assert.equal(chevronSide(105, 100, 300), -1);
  assert.equal(chevronSide(395, 100, 300), 1);
  assert.equal(chevronSide(250, 100, 300), 0);
  assert.equal(chevronSide(100 + 35, 100, 300), -1, 'the chevron zone is 36 px');
  assert.equal(chevronSide(100 + 37, 100, 300), 0);
});
