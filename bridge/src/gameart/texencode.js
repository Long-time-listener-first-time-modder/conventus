// SPDX-License-Identifier: MIT
// RGBA pixels -> the game's own texture formats (PF_DXT1, PF_DXT5, PF_B8G8R8A8), and resizing, for health bar packs.
// The DXT encoder is a plain bounding-box fit with a least-error index pick: UI art (flat fills, soft edges) comes out
// close to the original; it is not a production BC compressor.

/** Resize RGBA (straight alpha) to w x h: area average when shrinking, bilinear when growing; colours weighted by alpha
 *  so clear pixels do not bleed a dark edge. */
export function resize(src, sw, sh, w, h) {
  if (sw === w && sh === h) return Buffer.from(src);
  const out = Buffer.alloc(w * h * 4);
  const fx = sw / w, fy = sh / h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0, n = 0;
    const add = (sx, sy, wt) => {
      const o = (sy * sw + sx) * 4, al = src[o + 3] * wt;
      r += src[o] * al; g += src[o + 1] * al; b += src[o + 2] * al; a += al; n += wt;
    };
    if (fx >= 1 && fy >= 1) {                                       // shrink: every source pixel under this one
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx)), y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
      for (let yy = y0; yy < Math.min(y1, sh); yy++) for (let xx = x0; xx < Math.min(x1, sw); xx++) add(xx, yy, 1);
    } else {                                                        // grow (or grow on one side): bilinear
      const gx = Math.min(sw - 1, Math.max(0, (x + 0.5) * fx - 0.5)), gy = Math.min(sh - 1, Math.max(0, (y + 0.5) * fy - 0.5));
      const ix = Math.floor(gx), iy = Math.floor(gy), tx = gx - ix, ty = gy - iy, ix1 = Math.min(sw - 1, ix + 1), iy1 = Math.min(sh - 1, iy + 1);
      add(ix, iy, (1 - tx) * (1 - ty)); add(ix1, iy, tx * (1 - ty)); add(ix, iy1, (1 - tx) * ty); add(ix1, iy1, tx * ty);
    }
    const o = (y * w + x) * 4;
    if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
    out[o + 3] = Math.round(a / n);
  }
  return out;
}

const to565 = (r, g, b) => ((Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(b * 31 / 255));
const from565 = v => [((v >> 11) & 31) * 255 / 31 | 0, ((v >> 5) & 63) * 255 / 63 | 0, (v & 31) * 255 / 31 | 0];
const dist = (p, q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

/** 16 pixels [[r,g,b,a]] -> one 8-byte colour block. punch: DXT1 with clear pixels (3 colours + clear). */
function colourBlock(px, punch) {
  const use = punch ? px.filter(p => p[3] >= 128) : px;
  const out = Buffer.alloc(8);
  if (!use.length) { out.writeUInt16LE(0, 0); out.writeUInt16LE(0, 2); out.writeUInt32LE(0xFFFFFFFF, 4); return out; }  // all clear (c0 <= c1, index 3)
  let lo = [255, 255, 255], hi = [0, 0, 0];
  for (const p of use) for (let c = 0; c < 3; c++) { if (p[c] < lo[c]) lo[c] = p[c]; if (p[c] > hi[c]) hi[c] = p[c]; }
  const inset = c => (hi[c] - lo[c]) / 16;                       // pull the ends in a little: less error on the in-betweens
  const top = [0, 1, 2].map(c => hi[c] - inset(c)), bot = [0, 1, 2].map(c => lo[c] + inset(c));
  // which diagonal of the colour box: each of the four (the widest channel fixed), the one with the least error wins
  const ref = [0, 1, 2].reduce((k, c) => (hi[c] - lo[c] > hi[k] - lo[k] ? c : k), 1), others = [0, 1, 2].filter(c => c !== ref);
  let best = null;
  for (let flip = 0; flip < 4; flip++) {
    const a = [...top], b = [...bot];
    others.forEach((c, i) => { if (flip & (1 << i)) [a[c], b[c]] = [b[c], a[c]]; });
    let c0 = to565(...a), c1 = to565(...b);
    if (punch) { if (c0 > c1) [c0, c1] = [c1, c0]; }               // 3-colour mode: c0 <= c1
    else if (c0 < c1) [c0, c1] = [c1, c0]; else if (c0 === c1) {   // 4-colour mode needs c0 > c1
      if (c1 > 0) c1--; else c0++;
    }
    const k0 = from565(c0), k1 = from565(c1);
    const pal = c0 > c1 ? [k0, k1, k0.map((x, i) => (2 * x + k1[i]) / 3 | 0), k0.map((x, i) => (x + 2 * k1[i]) / 3 | 0)]
      : [k0, k1, k0.map((x, i) => (x + k1[i]) / 2 | 0)];
    let err = 0;
    for (const p of use) { let m = Infinity; for (const q of pal) m = Math.min(m, dist(p, q)); err += m; }
    if (!best || err < best.err) best = { err, c0, c1, pal };
    if (hi[others[0]] === lo[others[0]] && hi[others[1]] === lo[others[1]]) break;   // a grey-line block: no other diagonal
  }
  const { c0, c1, pal } = best;
  let idx = 0;
  px.forEach((p, i) => {
    let k;
    if (punch && p[3] < 128) k = 3;
    else { k = 0; let best = Infinity; pal.forEach((q, j) => { const d = dist(p, q); if (d < best) { best = d; k = j; } }); }
    idx |= k << (2 * i);
  });
  out.writeUInt16LE(c0, 0); out.writeUInt16LE(c1, 2); out.writeUInt32LE(idx >>> 0, 4);
  return out;
}

function alphaBlock(px) {
  const out = Buffer.alloc(8);
  let lo = 255, hi = 0; for (const p of px) { if (p[3] < lo) lo = p[3]; if (p[3] > hi) hi = p[3]; }
  // a0 > a1: 8 steps between them; with 0 or 255 in the block and others between, the 6-step mode keeps exact 0 / 255
  const mid = px.filter(p => p[3] > 0 && p[3] < 255);
  let a0, a1, pal;
  if ((lo === 0 || hi === 255) && mid.length && lo !== hi) {
    const ml = Math.min(...mid.map(p => p[3])), mh = Math.max(...mid.map(p => p[3]));
    a0 = ml; a1 = mh === ml ? Math.min(255, ml + 1) : mh;
    pal = [a0, a1]; for (let i = 1; i <= 4; i++) pal.push(((5 - i) * a0 + i * a1) / 5 | 0); pal.push(0, 255);
  } else {
    a0 = hi; a1 = lo;
    if (a0 === a1) pal = [a0, a1, a0, a0, a0, a0, a0, a0];
    else { pal = [a0, a1]; for (let i = 1; i <= 6; i++) pal.push(((7 - i) * a0 + i * a1) / 7 | 0); }
  }
  out[0] = a0; out[1] = a1;
  let bits = 0n;
  px.forEach((p, i) => {
    let k = 0, best = Infinity; pal.forEach((v, j) => { const d = Math.abs(v - p[3]); if (d < best) { best = d; k = j; } });
    bits |= BigInt(k) << BigInt(3 * i);
  });
  for (let i = 0; i < 6; i++) out[2 + i] = Number((bits >> BigInt(8 * i)) & 255n);
  return out;
}

/** Bytes this format needs for one w x h picture. */
export function formatSize(format, w, h) {
  if (format === 'PF_B8G8R8A8') return w * h * 4;
  const blocks = Math.ceil(w / 4) * Math.ceil(h / 4);
  if (format === 'PF_DXT1') return blocks * 8;
  if (format === 'PF_DXT5') return blocks * 16;
  throw new Error(`unsupported pixel format ${format}`);
}

/** RGBA w x h -> the format's bytes. */
export function encodePixels(format, w, h, rgba) {
  if (format === 'PF_B8G8R8A8') {
    const out = Buffer.alloc(w * h * 4);
    for (let i = 0; i < w * h; i++) { out[i * 4] = rgba[i * 4 + 2]; out[i * 4 + 1] = rgba[i * 4 + 1]; out[i * 4 + 2] = rgba[i * 4]; out[i * 4 + 3] = rgba[i * 4 + 3]; }
    return out;
  }
  const dxt5 = format === 'PF_DXT5'; formatSize(format, w, h);
  let punch = false;
  if (!dxt5) for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 128) { punch = true; break; }
  const parts = [];
  for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4) {
    const px = [];
    for (let i = 0; i < 16; i++) {
      const x = Math.min(w - 1, bx + (i & 3)), y = Math.min(h - 1, by + (i >> 2)), o = (y * w + x) * 4;   // edge blocks repeat the last row / column
      px.push([rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]]);
    }
    if (dxt5) parts.push(alphaBlock(px), colourBlock(px, false));
    else parts.push(colourBlock(px, punch));
  }
  return Buffer.concat(parts);
}
