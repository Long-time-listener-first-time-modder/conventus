// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FILTERS, normalizeFilters, barsFor, staticPass, linkPass, pingLowerBound } from '../src/filters.js';

const P = (rankIndex, o = {}) => ({ rankIndex, ctype: 'wired', hubRtt: 50, ...o, filters: { ...DEFAULT_FILTERS, ...(o.filters ?? {}) } });

test('barsFor uses the HUD thresholds, one less with stalls', () => {
  assert.equal(barsFor(59, false), 4);
  assert.equal(barsFor(60, false), 3);
  assert.equal(barsFor(149, false), 2);
  assert.equal(barsFor(150, false), 1);
  assert.equal(barsFor(59, true), 3);
  assert.equal(barsFor(200, true), 1);
});

test('rankUp 0 rejects anyone above, accepts anyone below', () => {
  const me = P(7, { filters: { rankUp: 0 } });
  assert.equal(staticPass(me, P(8)), false);
  assert.equal(staticPass(me, P(5)), true);   // further below fails B's own rankUp 5
});

test('rankUp 2 accepts +2, rejects +3', () => {
  const me = P(7, { filters: { rankUp: 2 } });
  assert.equal(staticPass(me, P(9)), true);
  assert.equal(staticPass(me, P(10)), false);
});

test('filters are mutual', () => {
  assert.equal(staticPass(P(10, { filters: { rankUp: 5 } }), P(7, { filters: { rankUp: 0 } })), false);
  assert.equal(staticPass(P(7, { filters: { rankUp: 0 } }), P(10, { filters: { rankUp: 5 } })), false);
});

test('connection type filter looks at the opponent', () => {
  assert.equal(staticPass(P(7, { filters: { ctype: 'wired' } }), P(7, { ctype: 'wifi' })), false);
  assert.equal(staticPass(P(7, { ctype: 'wifi', filters: { ctype: 'wired' } }), P(7, { ctype: 'wired' })), true);
  assert.equal(staticPass(P(7, { filters: { ctype: 'wifi' } }), P(7, { ctype: 'wifi' })), true);
});

test('link filters: max ping and min bars, both ways', () => {
  assert.equal(linkPass(P(7, { filters: { maxPing: 100 } }), P(7), { ping: 120, bars: 2 }), false);
  assert.equal(linkPass(P(7), P(7, { filters: { maxPing: 100 } }), { ping: 120, bars: 2 }), false);
  assert.equal(linkPass(P(7, { filters: { minBars: 3 } }), P(7), { ping: 120, bars: 2 }), false);
  assert.equal(linkPass(P(7, { filters: { maxPing: 140, minBars: 2 } }), P(7), { ping: 120, bars: 2 }), true);
});

test('normalizeFilters snaps bad input', () => {
  assert.deepEqual(normalizeFilters({ maxPing: 55, rankUp: 9, ctype: 'x' }), { maxPing: 60, rankUp: 5, ctype: 'any', minBars: 0 });
  assert.deepEqual(normalizeFilters(null), DEFAULT_FILTERS);
  assert.deepEqual(normalizeFilters({ maxPing: 10, minBars: 7 }), { ...DEFAULT_FILTERS, maxPing: 40, minBars: 4 });
  assert.deepEqual(normalizeFilters({ maxPing: 999 }), { ...DEFAULT_FILTERS, maxPing: 300 });
});

test('pingLowerBound is the hub RTT difference', () => {
  assert.equal(pingLowerBound(P(1, { hubRtt: 20 }), P(1, { hubRtt: 150 })), 130);
});

test('every Max ping choice the launcher offers survives normalizeFilters', () => {
  for (const v of [60, 80, 100, 120, 150, 200, 250, 300]) assert.equal(normalizeFilters({ maxPing: v }).maxPing, v);
});
