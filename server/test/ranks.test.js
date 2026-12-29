// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANKS, rankFor } from '../src/rating.js';

test('21 ranks with strictly increasing minimums', () => {
  assert.equal(RANKS.length, 21);
  for (let i = 1; i < RANKS.length; i++) assert.ok(RANKS[i].min > RANKS[i - 1].min);
  RANKS.forEach((r, i) => assert.equal(r.index, i));
});

test('rankFor maps ratings to the spec table', () => {
  assert.equal(rankFor(1500).name, 'Knight II');
  assert.equal(rankFor(1500).index, 7);
  assert.equal(rankFor(1099).name, 'Initiate III');
  assert.equal(rankFor(1100).name, 'Initiate II');
  assert.equal(rankFor(1965).name, 'Warlord II');
  assert.equal(rankFor(2300).name, 'Soul Sovereign I');
  assert.equal(rankFor(2300).index, 20);
  assert.equal(rankFor(-50).name, 'Initiate III');
});
