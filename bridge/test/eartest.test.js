import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEarTest, renderPath, renderFight, madeClash, PATH } from '../../ui/eartest.js';
import { parseMhr } from '../../ui/ears.js';
const dir = new URL('../../ui/ears/', import.meta.url), index = JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8'));
const load = id => { const b = fs.readFileSync(new URL(id + '.mhr', dir)); return parseMhr(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const alike = (target, p) => p === target ? -1 : index.near[target].indexOf(p);
/** Runs a test with a listener; returns { winner, pairs }. */
function listen(choose, t = createEarTest(index)) { const pairs = []; for (let i = 0; t.pair() && i < 100; i++) { const p = t.pair(); pairs.push(p); t.pick(choose(...p)); } return { winner: t.winner(), pairs }; }

test('a listener with one right profile ends up with it when it can be reached, and always near it', () => {
  let exact = 0, reach = 0;
  for (const target of index.profiles) {
    const best = [...index.starters].sort((a, b) => alike(target, a) - alike(target, b))[0];
    const { winner, pairs } = listen((a, b) => alike(target, a) < alike(target, b) ? 'a' : 'b');
    assert.ok(pairs.length <= 11, target + ' ' + pairs.length);
    if (best === target || index.near[best].slice(0, 6).includes(target)) { reach++; assert.equal(winner, target); }
    if (winner === target) exact++; assert.ok(alike(target, winner) < 25, `${target} got ${winner}`);
  }
  assert.ok(exact >= reach && reach >= 20, `${exact} exact, ${reach} in reach`);
});
test('the owner of 1002 gets 1002', () => assert.equal(listen((a, b) => alike('irc_1002', a) < alike('irc_1002', b) ? 'a' : 'b').winner, 'irc_1002'));
test('no pair comes twice, both sides are used, and the count is right', () => {
  let r = 1; const rnd = () => (r = r * 48271 % 2147483647) / 2147483647;
  for (let k = 0; k < 40; k++) { const t = createEarTest(index); let n = 0; const seen = new Set();
    while (t.pair()) { const [a, b] = t.pair(); assert.notEqual(a, b); const key = [a, b].sort().join(); assert.ok(!seen.has(key), key); seen.add(key); assert.equal(t.step(), ++n); assert.ok(t.total() >= n); t.pick(rnd() < .5 ? 'a' : 'b'); }
    assert.equal(n, 11); assert.equal(t.total(), 11); assert.ok(t.winner()); }
});
test('"neither" drops both for good; dropping everything goes on with new ones and ends without a winner', () => {
  const t = createEarTest(index), dropped = new Set(); let n = 0;
  while (t.pair() && n++ < 60) { const p = t.pair(); for (const x of p) assert.ok(!dropped.has(x), x + ' came back'); p.forEach(x => dropped.add(x)); t.pick('none'); }
  assert.equal(dropped.size, 50); assert.equal(t.winner(), null); assert.equal(t.pair(), null);
  const u = createEarTest(index); const first = u.pair(); u.pick('none'); assert.ok(!first.some(x => u.pair().includes(x))); const { winner } = listen(() => 'a', u); assert.ok(winner && !first.includes(winner));
});
test('the path: behind the head from right to left, then across the front from left to right', () => {
  const behind = PATH.filter(a => Math.abs(a) >= 90), front = PATH.filter(a => Math.abs(a) < 90);
  assert.deepEqual(PATH, [...behind, ...front]); assert.ok(behind.includes(180) && front.includes(0)); assert.ok(behind[0] === 90 && behind.at(-1) === -90 && front[0] < 0 && front.at(-1) > 0);
  const e = load('irc_1002'), clash = madeClash(), s = renderPath(e, clash), t = renderPath(load('irc_1015'), clash);
  assert.equal(s.left.length, t.left.length, 'A and B run in step'); assert.equal(s.left.length, s.right.length);
  const loud = (x, k) => { const n = s.left.length / PATH.length; let p = 0; for (let i = Math.floor(k * n); i < Math.floor((k + 1) * n); i++) p += x[i] ** 2; return p; };
  assert.ok(loud(s.right, 0) > 2 * loud(s.left, 0) && loud(s.left, behind.length - 1) > 2 * loud(s.right, behind.length - 1)); assert.ok([...s.left, ...s.right].every(v => Math.abs(v) <= 1));
});
test('the short fight, with and without 3D sound, is as long and about as loud', () => {
  const c = madeClash(), a = renderFight(load('irc_1002'), c), b = renderFight(null, c), p = x => 10 * Math.log10([...x.left, ...x.right].reduce((s, v) => s + v * v, 0));
  assert.equal(a.left.length, b.left.length); assert.ok(Math.abs(p(a) - p(b)) < 3, `${p(a)} ${p(b)}`);
});
