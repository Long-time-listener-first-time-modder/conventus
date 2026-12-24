import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseMhr } from '../../ui/ears.js';

const dir = new URL('../../ui/ears/', import.meta.url), index = JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8'));
const load = id => { const b = fs.readFileSync(new URL(id + '.mhr', dir)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const power = a => a.reduce((s, v) => s + v * v, 0);

test('50 profiles from IRCAM Listen; not the possibly broken 1034, not CIAIR; the list and the files agree', () => {
  assert.equal(index.profiles.length, 50);
  assert.ok(index.profiles.every(p => /^irc_10\d\d$/.test(p)) && !index.profiles.includes('irc_1034'));
  assert.deepEqual(fs.readdirSync(dir).filter(f => f.endsWith('.mhr')).map(f => f.slice(0, -4)).sort(), index.profiles);
});
test('every profile reads: louder and earlier in the ear on that side, even in front', () => {
  for (const id of index.profiles) {
    const e = parseMhr(load(id)), l = e.ear(-90), r = e.ear(90), f = e.ear(0);
    assert.ok(power(l.left) > 3 * power(l.right) && power(r.right) > 3 * power(r.left), id + ' sides');
    assert.ok(l.delayLeft < l.delayRight && r.delayRight < r.delayLeft, id + ' delays');
    assert.ok(Math.abs(10 * Math.log10(power(f.left) / power(f.right))) < 6, id + ' front');
    assert.ok(e.level > 0.8 && e.level < 4, id + ' level ' + e.level);
  }
});
test('angles wrap round and are never off the end', () => {
  const e = parseMhr(load('irc_1002'));
  for (const [a, b] of [[-90, 270], [360, 0], [-725, -5], [179.6, 180]]) assert.deepEqual(e.ear(a), e.ear(b));
});
test('the ear test list: six starters, and for each profile all others, most alike first', () => {
  assert.equal(new Set(index.starters).size, 6); assert.ok(index.starters.every(p => index.profiles.includes(p)));
  for (const p of index.profiles) assert.deepEqual([...index.near[p], p].sort(), index.profiles, p);
  assert.ok(['irc_1005', 'irc_1015'].every(p => index.near.irc_1002.slice(0, 4).includes(p)), 'the two that also suit the owner of 1002');
});
test('damaged files are refused', () => {
  const b = load('irc_1002');
  for (const bad of [b.slice(0, 10), b.slice(0, b.byteLength - 1), b.slice(0, 5000), new ArrayBuffer(0), new Uint8Array(2000).buffer]) assert.throws(() => parseMhr(bad));
  const wrongRate = new Uint8Array(b.slice(0)); wrongRate[8]++; assert.throws(() => parseMhr(wrongRate.buffer));
});
test('credits', () => { const t = fs.readFileSync(new URL('CREDITS.txt', dir), 'utf8'); for (const n of ['IRCAM', 'kcat', 'IDrinkLava', 'Kittaywoman']) assert.ok(t.includes(n), n); });
