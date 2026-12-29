// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEarTest, renderPath, madeSteps, PATH } from '../../ui/eartest.js';
import { parseMhr } from '../../ui/ears.js';
const dir = new URL('../../ui/ears/', import.meta.url), index = JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8'));
const load = id => { const b = fs.readFileSync(new URL(id + '.mhr', dir)); return parseMhr(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const under = n => typeof n === 'string' ? [n] : n.slice(1).flatMap(under);

test('three choices at most lead to any of the profiles, each round with two to four different examples', () => {
  const found = new Set(), go = picks => {
    const t = createEarTest(index.tree); for (const i of picks) t.pick(i);
    if (t.winner()) { found.add(t.winner()); assert.ok(picks.length <= 3); return; }
    const o = t.options(); assert.ok(o.length >= 2 && o.length <= 4 && new Set(o).size === o.length, o.join()); assert.equal(t.step(), picks.length + 1); assert.ok(t.total() >= t.step() && t.total() <= 3);
    o.forEach((_, i) => go([...picks, i]));
  };
  go([]); assert.deepEqual([...found].sort(), index.profiles);
});
test('an example stands for its own group: choosing it keeps it in the next round', () => {
  const t = createEarTest(index.tree), first = t.options(); assert.equal(first.length, 4);
  first.forEach((p, i) => { const u = createEarTest(index.tree); u.pick(i); assert.ok(u.winner() === p || u.options().includes(p)); assert.ok(under(index.tree[i + 1]).includes(p)); });
});
test('no difference: done with the group chosen before; back: the round before; neither does anything in the first round', () => {
  const t = createEarTest(index.tree), first = t.options(); t.same(); t.back(); assert.deepEqual(t.options(), first); assert.equal(t.winner(), null);
  t.pick(1); const second = t.options(); t.pick(0); t.back(); assert.deepEqual(t.options(), second); t.same(); assert.equal(t.winner(), first[1]); assert.equal(t.options(), null);
  const u = createEarTest(index.tree); u.pick(2); u.back(); assert.deepEqual(u.options(), first); u.pick(9); assert.deepEqual(u.options(), first);
});
test('the path: behind the head from right to left, then across the front from left to right', () => {
  const behind = PATH.filter(a => Math.abs(a) >= 90), front = PATH.filter(a => Math.abs(a) < 90);
  assert.deepEqual(PATH, [...behind, ...front]); assert.ok(behind.includes(180) && front.includes(0)); assert.ok(behind[0] === 90 && behind.at(-1) === -90 && front[0] < 0 && front.at(-1) > 0);
  const steps = madeSteps(), s = renderPath(load('irc_1002'), steps), t = renderPath(load('irc_1015'), steps);
  assert.equal(s.left.length, t.left.length, 'all in step'); assert.equal(s.left.length, s.right.length); assert.ok(s.left.length < 4 * 48000, 'short');
  const n = Math.round(48000 * 0.42), loud = (x, k) => { let p = 0; for (let i = k * n; i < (k + 1) * n; i++) p += x[i] ** 2; return p; };
  assert.ok(loud(s.right, 0) > 2 * loud(s.left, 0) && loud(s.left, behind.length - 1) > 2 * loud(s.right, behind.length - 1));
});
test('the footsteps made here are soft: no hard start, little above 9 kHz, never loud', () => {
  const steps = madeSteps(), x = steps[0], top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0), start = x.slice(0, 120).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(top <= 0.51 && top > 0.3, String(top)); assert.ok(start < top * 0.45, 'fades in'); assert.ok(Math.abs(x.at(-1)) < 0.001);
  const band = (lo, hi) => { let e = 0; for (let f = lo; f < hi; f += 100) { let re = 0, im = 0; for (let i = 0; i < x.length; i++) { const w = 2 * Math.PI * f * i / 48000; re += x[i] * Math.cos(w); im += x[i] * Math.sin(w); } e += re * re + im * im; } return e; };
  const all = band(200, 16000); assert.ok(band(9000, 16000) < all * 0.05); assert.ok(band(4000, 9000) > all * 0.05, 'enough up there to tell front from behind');
  for (const s of [renderPath(load('irc_1002'), steps), renderPath(null, steps)]) assert.ok([...s.left, ...s.right].every(v => Math.abs(v) <= 0.6));
});
test('with and without 3D sound: as long and about as loud, and without it nearly all in the middle', () => {
  const c = madeSteps(), a = renderPath(load('irc_1002'), c), b = renderPath(null, c), e = x => x.reduce((s, v) => s + v * v, 0), p = x => 10 * Math.log10(e(x.left) + e(x.right));
  assert.equal(a.left.length, b.left.length); assert.ok(Math.abs(p(a) - p(b)) < 4, `${p(a)} ${p(b)}`); const n = Math.round(48000 * 0.42), first = o => e(o.slice(0, n));
  assert.ok(first(b.right) < 3 * first(b.left)); assert.ok(first(a.right) > 3 * first(a.left));
});
