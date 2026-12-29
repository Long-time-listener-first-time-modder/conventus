// SPDX-License-Identifier: MIT
// Layers over the game's own stage pictures (ground.js, .sc6ground format 2): moss, cracks and ivy we painted, laid on
// the picture from the player's own game files on their PC. A download so made holds none of the game's pixels.
// Two parts per texture, for every channel:  finished = game picture * mul + add
//   mul  MUL_ONE leaves the game's picture as it is, 0 takes it away (the value is one that DXT colours can hold)
//   add  what is laid on top; for normals and for alpha 128 is nothing, below and above it lean / clear and fill
// The game's picture is scaled up (cubic), a part smaller than the finished picture too (linear).
export const MUL_ONE = 214;
const SPAN_MS = 12;                                                   // work this long, then let the launcher breathe

const breathe = () => new Promise(r => setImmediate(r));
/** for y in 0..n, with breaks */
async function rows(n, f) { let t = performance.now(); for (let y = 0; y < n; y++) { f(y); if (performance.now() - t > SPAN_MS) { await breathe(); t = performance.now(); } } }

// ---------- blocks ----------

const pal = new Uint8Array(16), ramp = new Uint8Array(8);
function readRamp(d, q, out, o, w, h, x0, y0, W) {
  const a = ramp[0] = d[q], b = ramp[1] = d[q + 1];
  if (a > b) for (let i = 1; i < 7; i++) ramp[i + 1] = ((7 - i) * a + i * b + 3) / 7; else { for (let i = 1; i < 5; i++) ramp[i + 1] = ((5 - i) * a + i * b + 2) / 5; ramp[6] = 0; ramp[7] = 255; }
  const lo = d[q + 2] | d[q + 3] << 8 | d[q + 4] << 16, hi = d[q + 5] | d[q + 6] << 8 | d[q + 7] << 16;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * 4 + x; out[((y0 + y) * W + x0 + x) * 4 + o] = ramp[((i < 8 ? lo >> 3 * i : hi >> 3 * (i - 8)) & 7)]; }
}
function readColour(d, q, out, w, h, x0, y0, W, four) {
  const a = d[q] | d[q + 1] << 8, b = d[q + 2] | d[q + 3] << 8, k = four || a > b;
  for (const [v, o] of [[a, 0], [b, 4]]) { pal[o] = (v >> 11) * 255 / 31 + 0.5; pal[o + 1] = (v >> 5 & 63) * 255 / 63 + 0.5; pal[o + 2] = (v & 31) * 255 / 31 + 0.5; }
  for (let c = 0; c < 3; c++) { pal[8 + c] = k ? (2 * pal[c] + pal[4 + c] + 1) / 3 : (pal[c] + pal[4 + c]) / 2; pal[12 + c] = k ? (pal[c] + 2 * pal[4 + c] + 1) / 3 : 0; }
  for (let y = 0; y < h; y++) for (let x = 0, bits = d[q + 4 + y]; x < w; x++) { const p = (bits >> 2 * x & 3) * 4, o = ((y0 + y) * W + x0 + x) * 4; out[o] = pal[p]; out[o + 1] = pal[p + 1]; out[o + 2] = pal[p + 2]; }
}
function decodeRow(format, W, d, by, out) {
  const bw = Math.max(1, W >> 2), bs = format === 'PF_DXT1' ? 8 : 16, h = Math.min(4, W), w = h;
  for (let bx = 0, q = by * bw * bs; bx < bw; bx++, q += bs) {
    if (format === 'PF_BC5') { readRamp(d, q, out, 0, w, h, bx * 4, by * 4, W); readRamp(d, q + 8, out, 1, w, h, bx * 4, by * 4, W); }
    else { if (bs === 16) readRamp(d, q, out, 3, w, h, bx * 4, by * 4, W); readColour(d, q + bs - 8, out, w, h, bx * 4, by * 4, W, bs === 16); }
  }
}
/** One picture's blocks (the first size in data) -> RGBA. DXT1: alpha `alpha`; BC5: red and green only. */
export function decodeBlocks(format, size, data, alpha = 255) {
  const out = new Uint8Array(size * size * 4); if (format !== 'PF_DXT5') for (let i = 3; i < out.length; i += 4) out[i] = alpha;
  for (let y = 0; y < Math.max(1, size >> 2); y++) decodeRow(format, size, data, y, out); return out;
}

const B = new Float64Array(64);                                       // the 16 pixels being written
function putRamp(out, q, c) {
  let lo = 255, hi = 0; for (let i = c; i < 64; i += 4) { if (B[i] < lo) lo = B[i]; if (B[i] > hi) hi = B[i]; }
  lo = Math.round(lo); hi = Math.round(hi); out[q] = hi; out[q + 1] = lo; let a = 0, b = 0;
  if (hi > lo) for (let i = 0; i < 16; i++) { const t = Math.max(0, Math.min(7, Math.round((B[i * 4 + c] - lo) * 7 / (hi - lo)))), k = t === 7 ? 0 : t === 0 ? 1 : 8 - t; if (i < 8) a |= k << 3 * i; else b |= k << 3 * (i - 8); }
  out[q + 2] = a; out[q + 3] = a >> 8; out[q + 4] = a >> 16; out[q + 5] = b; out[q + 6] = b >> 8; out[q + 7] = b >> 16;
}
const E = new Float64Array(6), T = { a: 0, b: 0, bits: 0, err: 0, aa: 0, bb: 0, ab: 0, x: new Float64Array(6) }, Q = new Float64Array(6), to = (v, n) => Math.max(0, Math.min(n, Math.round(v * n / 255)));
function fit() {                                                      // the ends in E -> 565, the nearest of the four colours for each pixel
  let a = to(E[0], 31) << 11 | to(E[1], 63) << 5 | to(E[2], 31), b = to(E[3], 31) << 11 | to(E[4], 63) << 5 | to(E[5], 31); if (a < b) { const s = a; a = b; b = s; }
  Q[0] = (a >> 11) * 255 / 31; Q[1] = (a >> 5 & 63) * 255 / 63; Q[2] = (a & 31) * 255 / 31; Q[3] = (b >> 11) * 255 / 31; Q[4] = (b >> 5 & 63) * 255 / 63; Q[5] = (b & 31) * 255 / 31;
  const dx = Q[0] - Q[3], dy = Q[1] - Q[4], dz = Q[2] - Q[5], len = dx * dx + dy * dy + dz * dz; T.a = a; T.b = b; T.bits = T.err = T.aa = T.bb = T.ab = 0; T.x.fill(0);
  for (let i = 0; i < 16; i++) {
    const r = B[i * 4], g = B[i * 4 + 1], u = B[i * 4 + 2], t = len ? Math.max(0, Math.min(3, Math.round(((r - Q[3]) * dx + (g - Q[4]) * dy + (u - Q[5]) * dz) / len * 3))) : 3, w = t / 3, v = 1 - w;
    T.bits |= (t === 3 ? 0 : t === 0 ? 1 : t === 2 ? 2 : 3) << 2 * i;
    T.err += (r - Q[3] - w * dx) ** 2 + (g - Q[4] - w * dy) ** 2 + (u - Q[5] - w * dz) ** 2; T.aa += w * w; T.bb += v * v; T.ab += w * v;
    T.x[0] += w * r; T.x[1] += w * g; T.x[2] += w * u; T.x[3] += v * r; T.x[4] += v * g; T.x[5] += v * u;
  }
}
function putColour(out, q) {
  let mr = 0, mg = 0, mb = 0; for (let i = 0; i < 64; i += 4) { mr += B[i]; mg += B[i + 1]; mb += B[i + 2]; } mr /= 16; mg /= 16; mb /= 16;
  let rr = 0, gg = 0, bb = 0, rg = 0, rb = 0, gb = 0;
  for (let i = 0; i < 64; i += 4) { const r = B[i] - mr, g = B[i + 1] - mg, b = B[i + 2] - mb; rr += r * r; gg += g * g; bb += b * b; rg += r * g; rb += r * b; gb += g * b; }
  let x = rr >= gg && rr >= bb ? rr : gg >= bb ? rg : rb, y = rr >= gg && rr >= bb ? rg : gg >= bb ? gg : gb, z = rr >= gg && rr >= bb ? rb : gg >= bb ? gb : bb;   // the long axis of the colours
  for (let n = 0; n < 4; n++) { const a = x * rr + y * rg + z * rb, b = x * rg + y * gg + z * gb, c = x * rb + y * gb + z * bb, l = Math.hypot(a, b, c); if (!(l > 1e-9)) { x = y = z = 0; break; } x = a / l; y = b / l; z = c / l; }
  let lo = 0, hi = 0; for (let i = 0; i < 64; i += 4) { const t = (B[i] - mr) * x + (B[i + 1] - mg) * y + (B[i + 2] - mb) * z; if (t < lo) lo = t; if (t > hi) hi = t; }
  E[0] = mr + x * hi; E[1] = mg + y * hi; E[2] = mb + z * hi; E[3] = mr + x * lo; E[4] = mg + y * lo; E[5] = mb + z * lo; fit();
  let { a, b, bits } = T; const err = T.err, det = T.aa * T.bb - T.ab * T.ab;
  if (det > 1e-6) { for (let c = 0; c < 3; c++) { E[c] = (T.x[c] * T.bb - T.x[3 + c] * T.ab) / det; E[3 + c] = (T.x[3 + c] * T.aa - T.x[c] * T.ab) / det; } fit(); if (T.err < err) ({ a, b, bits } = T); }
  if (a === b) bits = 0;
  out[q] = a; out[q + 1] = a >> 8; out[q + 2] = b; out[q + 3] = b >> 8; out[q + 4] = bits; out[q + 5] = bits >> 8; out[q + 6] = bits >> 16; out[q + 7] = bits >>> 24;
}
function encodeRow(format, W, px, by, out, start = 0) {
  const bw = Math.max(1, W >> 2), bs = format === 'PF_DXT1' ? 8 : 16, m = W - 1;
  for (let bx = 0, q = start + by * bw * bs; bx < bw; bx++, q += bs) {
    for (let i = 0; i < 16; i++) { const o = (((by * 4 + (i >> 2)) & m) * W + ((bx * 4 + (i & 3)) & m)) * 4; B[i * 4] = px[o]; B[i * 4 + 1] = px[o + 1]; B[i * 4 + 2] = px[o + 2]; B[i * 4 + 3] = px[o + 3]; }
    if (format === 'PF_BC5') { putRamp(out, q, 0); putRamp(out, q + 8, 1); } else { if (bs === 16) putRamp(out, q, 3); putColour(out, q + bs - 8); }
  }
}
const blockSize = (format, w) => Math.max(1, w >> 2) ** 2 * (format === 'PF_DXT1' ? 8 : 16);
/** RGBA (0..255, any number array) -> one picture's blocks. */
export function encodeBlocks(format, size, px) {
  const out = Buffer.alloc(blockSize(format, size)); for (let y = 0; y < Math.max(1, size >> 2); y++) encodeRow(format, size, px, y, out); return out;
}

// ---------- layers ----------

/** A picture asked for row by row at a bigger size: at(y) -> the row, W * 4 numbers. */
function scaled(px, from, W, cubic) {
  if (from === W) return y => px.subarray(y * W * 4, (y + 1) * W * 4);
  const A = -0.75, near = t => { t = Math.abs(t); return !cubic ? Math.max(0, 1 - t) : t <= 1 ? ((A + 2) * t - (A + 3)) * t * t + 1 : t < 2 ? ((A * t - 5 * A) * t + 8 * A) * t - 4 * A : 0; };
  const s = from / W, at = Array.from({ length: W }, (_, i) => { const p = (i + 0.5) * s - 0.5, f = Math.floor(p); return { f, w: [-1, 0, 1, 2].map(k => near(p - f - k)) }; }), clamp = i => (i < 0 ? 0 : i >= from ? from - 1 : i);
  const kept = new Map(), out = new Float32Array(W * 4);
  const line = y => {
    let r = kept.get(y); if (r) return r;
    if (kept.size > 5) { const old = Math.min(...kept.keys()); r = kept.get(old); kept.delete(old); } else r = new Float32Array(W * 4);
    for (let x = 0; x < W; x++) { const { f, w } = at[x], o = y * from, a = (o + clamp(f - 1)) * 4, b = (o + clamp(f)) * 4, c = (o + clamp(f + 1)) * 4, d = (o + clamp(f + 2)) * 4; for (let k = 0; k < 4; k++) r[x * 4 + k] = px[a + k] * w[0] + px[b + k] * w[1] + px[c + k] * w[2] + px[d + k] * w[3]; }
    kept.set(y, r); return r;
  };
  return y => { const { f, w } = at[y], r = [-1, 0, 1, 2].map(k => line(clamp(f + k))); for (let i = 0; i < out.length; i++) out[i] = r[0][i] * w[0] + r[1][i] * w[1] + r[2][i] * w[2] + r[3][i] * w[3]; return out; };
}

const LIN = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const SRGB = Float32Array.from({ length: 4097 }, (_, i) => { const v = (i / 4096) ** 2; return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055); });   // by the square root: fine steps in the dark
const srgb = v => SRGB[Math.round(Math.sqrt(v) * 4096)];

/** t { size, format, kind: 'colour' | 'normal' | 'data' }, the game's picture and both parts as { size, format, data }
 *  -> every size's blocks, largest first, as ground.js wants them. */
export async function layerBlock(t, game, mul, add) {
  const W = t.size, normal = t.kind === 'normal', colour = t.kind === 'colour', px = new Uint8ClampedArray(W * W * 4);
  const open = async (p, alpha) => { await breathe(); return decodeBlocks(p.format, p.size, p.data, alpha); };
  const g = scaled(await open(game, 255), game.size, W, true), m = scaled(await open(mul, MUL_ONE), mul.size, W, false), a = scaled(await open(add, 128), add.size, W, false);
  await rows(W, y => {
    const G = g(y), M = m(y), D = a(y); let o = y * W * 4;
    if (normal) for (let i = 0; i < W * 4; i += 4, o += 4) {
      const x = (G[i] / 127.5 - 1) * M[i] / MUL_ONE + (D[i] - 128) / 127, v = (G[i + 1] / 127.5 - 1) * M[i + 1] / MUL_ONE + (D[i + 1] - 128) / 127, r = Math.sqrt(x * x + v * v), f = r > 0.93 ? 0.93 / r : 1;
      px[o] = (x * f + 1) * 127.5; px[o + 1] = (v * f + 1) * 127.5;
    } else for (let i = 0; i < W * 4; i += 4, o += 4) {
      px[o] = G[i] * M[i] / MUL_ONE + D[i]; px[o + 1] = G[i + 1] * M[i + 1] / MUL_ONE + D[i + 1]; px[o + 2] = G[i + 2] * M[i + 2] / MUL_ONE + D[i + 2]; px[o + 3] = G[i + 3] * M[i + 3] / MUL_ONE + D[i + 3] - 128;
    }
  });
  let total = 0; for (let w = W; w >= 1; w >>= 1) total += blockSize(t.format, w);
  const out = Buffer.alloc(total); let from = 0, cur = null;                            // cur: the last size as light, directions or plain numbers
  for (let w = W; ; w >>= 1) {
    let show = px;
    if (w < W) {
      const n = new Float32Array(w * w * 4), big = w * 2, was = cur; show = new Float32Array(w * w * 4);
      const get = was ? (o, c) => was[o + c] : normal ? (o, c) => (c < 2 ? px[o + c] / 127.5 - 1 : c === 2 ? Math.sqrt(Math.max(0, 1 - (px[o] / 127.5 - 1) ** 2 - (px[o + 1] / 127.5 - 1) ** 2)) : 0) : colour ? (o, c) => (c < 3 ? LIN[px[o + c]] : px[o + 3]) : (o, c) => px[o + c];
      await rows(w, y => { for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4, p = (y * 2 * big + x * 2) * 4, q = p + big * 4;
        for (let c = 0; c < 4; c++) n[o + c] = (get(p, c) + get(p + 4, c) + get(q, c) + get(q + 4, c)) / 4;
        if (normal) { const l = Math.hypot(n[o], n[o + 1], n[o + 2]) || 1; for (let c = 0; c < 3; c++) { n[o + c] /= l; show[o + c] = (n[o + c] + 1) * 127.5; } }
        else for (let c = 0; c < 4; c++) show[o + c] = colour && c < 3 ? srgb(n[o + c]) : n[o + c];
      } });
      cur = n;
    }
    const start = from; await rows(Math.max(1, w >> 2), y => encodeRow(t.format, w, show, y, out, start)); from += blockSize(t.format, w);
    if (w === 1) return out;
  }
}
