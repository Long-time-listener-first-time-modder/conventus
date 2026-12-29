// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { cropResize } from '../src/gameart/resample.js';
import { estimateBackdrop, removeBackdrop, onBackdrop, glyphMask } from '../src/gameart/backdrop.js';

const S = 64;
const at = (buf, x, y, w = S) => [...buf.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];

test('cropResize enlarges smoothly (in-between shades, not blocks) and keeps a flat picture flat', () => {
  const img = { w: 2, h: 2, rgba: Buffer.from([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]) };
  const out = cropResize(img, { x: 0, y: 0, s: 1 }, 16);
  const shades = new Set(); for (let x = 0; x < 16; x++) shades.add(at(out, x, 4, 16)[0]);
  assert.ok(shades.size > 4, `only ${shades.size} shades across a row`);
  const flat = { w: 3, h: 3, rgba: Buffer.alloc(36) }; for (let i = 0; i < 9; i++) flat.rgba.set([120, 107, 72, 255], i * 4);
  const f = cropResize(flat, { x: 0, y: 0, s: 1 }, 10);
  for (let i = 0; i < 100; i++) assert.deepEqual([...f.subarray(i * 4, i * 4 + 4)], [120, 107, 72, 255]);
});

test('cropResize gives a see-through edge no dark fringe', () => {
  const img = { w: 4, h: 1, rgba: Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 250, 40, 40, 255, 250, 40, 40, 255]) };
  const out = cropResize({ ...img, h: 1 }, { x: 0, y: 0, s: 1 }, 4);   // 4 x 4 from a 4 x 1 strip, rows repeat
  for (let x = 0; x < 4; x++) { const [r, , , a] = at(out, x, 0, 4); if (a > 20) assert.ok(r > 200, `pixel ${x}: red ${r} at alpha ${a}`); }
});

// a parchment with grain and a lighter middle, the same for every portrait (seeded noise)
function parchment() {
  let s = 7; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const p = Buffer.alloc(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const r = Math.hypot(x - S / 2, y - S / 2) / (S / 2), light = 30 * (1 - r * r * 0.7), g = (rnd() - 0.5) * 14;
    p.set([Math.round(105 + light + g), Math.round(93 + light + g), Math.round(62 + light * 0.9 + g), 255], (y * S + x) * 4);
  }
  return p;
}
// a portrait: the parchment with a solid head (an ellipse) and shoulders reaching the bottom edge
function portrait(bg, i, colour = [[225, 185, 160], [40, 30, 35], [205, 185, 120], [190, 190, 200]][i % 4]) {
  const p = Buffer.from(bg), cx = S / 2 + ((i * 7) % 9) - 4, cy = S * 0.45 + ((i * 5) % 7) - 3, rx = S * (0.2 + (i % 3) * 0.03), ry = S * 0.28;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const head = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1, body = y > S * 0.78 && Math.abs(x - cx) < S * 0.32;
    if (head || body) p.set([...colour, 255], (y * S + x) * 4);
  }
  return p;
}

test('removeBackdrop takes out the shared parchment and keeps the faces, blond and white hair included', () => {
  const bg = parchment(), pics = Array.from({ length: 14 }, (_, i) => portrait(bg, i));
  const bd = estimateBackdrop(pics, S);
  assert.ok(bd, 'no backdrop found');
  for (const [i, pic] of pics.entries()) {
    assert.ok(onBackdrop(pic, bd));
    const out = removeBackdrop(pic, bd);
    for (const [x, y] of [[1, 1], [S - 2, 2], [2, S / 2], [S - 2, S / 2]]) assert.ok(at(out, x, y)[3] < 10, `portrait ${i}: (${x}, ${y}) still shows the parchment`);
    const mid = at(out, Math.round(S / 2 + ((i * 7) % 9) - 4), Math.round(S * 0.45 + ((i * 5) % 7) - 3));
    assert.equal(mid[3], 255, `portrait ${i}: the face went see-through`);
    assert.deepEqual(mid.slice(0, 3), [[225, 185, 160], [40, 30, 35], [205, 185, 120], [190, 190, 200]][i % 4]);
  }
});

test('estimateBackdrop finds none in too few pictures or pictures that share no backdrop; onBackdrop spots other art', () => {
  const bg = parchment();
  assert.equal(estimateBackdrop([portrait(bg, 0), portrait(bg, 1), portrait(bg, 2)], S), null);
  let s = 3; const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const noise = Array.from({ length: 12 }, () => { const b = Buffer.alloc(S * S * 4, 255); for (let i = 0; i < S * S * 4; i++) if (i % 4 !== 3) b[i] = Math.floor(rnd() * 256); return b; });
  assert.equal(estimateBackdrop(noise, S), null);
  const bd = estimateBackdrop(Array.from({ length: 12 }, (_, i) => portrait(bg, i)), S);
  const blue = Buffer.alloc(S * S * 4); for (let i = 0; i < S * S; i++) blue.set([30, 60, 200, 255], i * 4);
  assert.equal(onBackdrop(blue, bd), false);
});

test("glyphMask turns Random's dark question mark into a solid mask and the parchment into nothing", () => {
  const bg = parchment(), bd = estimateBackdrop(Array.from({ length: 12 }, (_, i) => portrait(bg, i)), S);
  const q = Buffer.from(bg);
  for (let y = 20; y < 44; y++) for (let x = 28; x < 36; x++) q.set([70, 45, 30, 255], (y * S + x) * 4);
  const m = glyphMask(q, bd, { dark: true });
  assert.equal(at(m, 32, 30)[3], 255);
  assert.ok(at(m, 4, 4)[3] < 10 && at(m, 50, 50)[3] < 10);
  assert.deepEqual(at(m, 32, 30).slice(0, 3), [255, 255, 255]);
});

test('a fighter filling nearly the whole frame still counts as on the parchment, and loses what little shows', () => {
  const bg = parchment(), pics = Array.from({ length: 12 }, (_, i) => portrait(bg, i)), bd = estimateBackdrop(pics, S);
  const big = Buffer.from(bg);   // only a strip along the top and a corner of parchment left
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (y >= 6 && !(x > S - 8 && y < 14)) big.set([200, 60, 70, 255], (y * S + x) * 4);
  assert.ok(onBackdrop(big, bd));
  const out = removeBackdrop(big, bd);
  assert.ok(at(out, S / 2, 2)[3] < 10 && at(out, S - 3, 10)[3] < 10);
  assert.equal(at(out, S / 2, S / 2)[3], 255);
});
