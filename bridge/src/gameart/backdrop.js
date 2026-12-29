// SPDX-License-Identifier: MIT
// Takes the game's tan parchment out from behind the face portraits, so the launcher's own theme shows through.
//
// Every portrait is painted on the same parchment picture, so with all of them side by side the parchment shows itself:
// at each spot, most portraits that leave that spot uncovered agree on its colour, grain and all. Where too few do
// (the middle, behind the faces), a smooth fit of the parchment's light (lighter in the middle, darker at the edges)
// stands in. A portrait then keeps every pixel that differs from the parchment at that spot, reached from the edge,
// with a soft edge and the tan taken out of its half see-through pixels. Nothing inside a face is ever reached, as
// skin, blond and white hair are all well away from the parchment's colour.

const MATCH = 14;            // two portraits "agree" on a spot within this colour distance
const MIN_AGREE = 6;         // portraits that must agree before a spot's parchment counts as known
const NEAR_PARCHMENT = 45;   // an agreed colour this far from the parchment's average is not parchment (a shared pose)
const KNOWN = [10, 26];      // where the parchment's grain is known: background up to the first, figure from the second
const FITTED = [16, 32];     // where only the smooth fit stands in, the grain (about 6) needs more room

/** Squared RGB distance. */
const dist2 = (a, ai, b, bi) => { const r = a[ai] - b[bi], g = a[ai + 1] - b[bi + 1], b2 = a[ai + 2] - b[bi + 2]; return r * r + g * g + b2 * b2; };
const M2 = MATCH * MATCH;

/** Solves the n x n system m x = v in place (Gaussian elimination with partial pivoting); null if singular. */
function solve(m, v, n) {
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-12) return null;
    [m[c], m[p]] = [m[p], m[c]]; [v[c], v[p]] = [v[p], v[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c] / m[c][c]; for (let k = c; k < n; k++) m[r][k] -= f * m[c][k]; v[r] -= f * v[c]; }
  }
  return v.map((x, i) => x / m[i][i]);
}
const terms = (x, y) => [1, x, y, x * x, y * y, x * y, x * x * y * y, x ** 4, y ** 4];

/**
 * pictures: RGBA buffers, all size x size, of portraits painted on one shared backdrop. Returns the backdrop
 * { size, rgb: Float32Array(size*size*3), known: Uint8Array(size*size) }, or null when they don't share one
 * (too few pictures, or no colour that most of them agree on along their edges).
 */
export function estimateBackdrop(pictures, size) {
  const n = pictures.length;
  if (n < MIN_AGREE + 2) return null;
  const px = size * size, rgb = new Float32Array(px * 3), agree = new Uint8Array(px);
  for (let p = 0; p < px; p++) {
    // the colour most portraits share at this spot: each portrait's colour is a candidate, scored by how many agree
    const o = p * 4; let best = -1, bestK = 0;
    for (let k = 0; k < n; k++) {
      if (pictures[k][o + 3] < 250) continue;
      let c = 0; for (let j = 0; j < n; j++) if (pictures[j][o + 3] >= 250 && dist2(pictures[k], o, pictures[j], o) < M2) c++;
      if (c > best) { best = c; bestK = k; if (c > n / 2) break; }   // a majority can't be beaten
    }
    if (best < 1) continue;
    let r = 0, g = 0, b = 0, c = 0;
    for (let j = 0; j < n; j++) if (pictures[j][o + 3] >= 250 && dist2(pictures[bestK], o, pictures[j], o) < M2) { r += pictures[j][o]; g += pictures[j][o + 1]; b += pictures[j][o + 2]; c++; }
    rgb[p * 3] = r / c; rgb[p * 3 + 1] = g / c; rgb[p * 3 + 2] = b / c; agree[p] = Math.min(255, best);
  }
  // the parchment's average, from the spots nearly every portrait agrees on
  const sure = Math.max(MIN_AGREE, Math.ceil(n * 0.4));
  let avg = [0, 0, 0], ns = 0;
  for (let p = 0; p < px; p++) if (agree[p] >= sure) { avg[0] += rgb[p * 3]; avg[1] += rgb[p * 3 + 1]; avg[2] += rgb[p * 3 + 2]; ns++; }
  if (ns < px * 0.08) return null;   // no shared backdrop round the edges
  avg = avg.map(v => v / ns);
  const known = new Uint8Array(px);
  for (let p = 0; p < px; p++) if (agree[p] >= MIN_AGREE && Math.hypot(rgb[p * 3] - avg[0], rgb[p * 3 + 1] - avg[1], rgb[p * 3 + 2] - avg[2]) < NEAR_PARCHMENT) known[p] = 1;
  // the smooth fit of the parchment's light (least squares over the known spots), for the spots nobody agrees on
  const T = 9, m = Array.from({ length: T }, () => new Float64Array(T)), v = [0, 1, 2].map(() => new Float64Array(T));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const p = y * size + x; if (!known[p]) continue;
    const t = terms(x / (size - 1) * 2 - 1, y / (size - 1) * 2 - 1);
    for (let i = 0; i < T; i++) { for (let j = 0; j < T; j++) m[i][j] += t[i] * t[j]; for (let c = 0; c < 3; c++) v[c][i] += t[i] * rgb[p * 3 + c]; }
  }
  const coef = [0, 1, 2].map(c => solve(m.map(r => Float64Array.from(r)), Array.from(v[c]), T));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const p = y * size + x; if (known[p]) continue;
    const t = terms(x / (size - 1) * 2 - 1, y / (size - 1) * 2 - 1);
    for (let c = 0; c < 3; c++) rgb[p * 3 + c] = coef[c] ? t.reduce((s, ti, i) => s + ti * coef[c][i], 0) : avg[c];
  }
  return { size, rgb, known };
}

const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

/** How much of each pixel is the portrait (0..1, the rest is parchment), before any clean-up. */
function figure(rgba, bd) {
  const { size, rgb, known } = bd, px = size * size;
  const d = new Float32Array(px), lim = new Float32Array(px * 2);
  for (let p = 0; p < px; p++) {
    d[p] = Math.hypot(rgba[p * 4] - rgb[p * 3], rgba[p * 4 + 1] - rgb[p * 3 + 1], rgba[p * 4 + 2] - rgb[p * 3 + 2]);
    const [a, b] = known[p] ? KNOWN : FITTED; lim[p * 2] = a; lim[p * 2 + 1] = b;
  }
  // the parchment is what is reached from the picture's edge without crossing the figure
  const bg = new Uint8Array(px), queue = new Int32Array(px); let qh = 0, qt = 0;
  const seed = p => { if (!bg[p] && d[p] < lim[p * 2 + 1] && rgba[p * 4 + 3] > 0) { bg[p] = 1; queue[qt++] = p; } };
  for (let i = 0; i < size; i++) { seed(i); seed((size - 1) * size + i); seed(i * size); seed(i * size + size - 1); }
  while (qh < qt) {
    const p = queue[qh++], x = p % size, y = (p - x) / size;
    if (x > 0) seed(p - 1); if (x < size - 1) seed(p + 1); if (y > 0) seed(p - size); if (y < size - 1) seed(p + size);
  }
  // parchment shut in by the figure (between strands of hair) is taken out too, where its grain matches exactly
  const shut = new Uint8Array(px), stack = new Int32Array(px), comp = [];
  for (let s = 0; s < px; s++) {
    if (bg[s] || shut[s] || !known[s] || d[s] >= KNOWN[0]) continue;
    let top = 0; stack[top++] = s; shut[s] = 1; comp.length = 0;
    while (top) {
      const p = stack[--top], x = p % size; comp.push(p);
      for (const q of [x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1, p - size, p + size])
        if (q >= 0 && q < px && !bg[q] && !shut[q] && known[q] && d[q] < KNOWN[0]) { shut[q] = 1; stack[top++] = q; }
    }
    if (comp.length >= Math.max(6, size * size * 0.0004)) for (const p of comp) bg[p] = 2;
  }
  const a = new Float32Array(px);
  for (let p = 0; p < px; p++) a[p] = bg[p] ? smooth(lim[p * 2], lim[p * 2 + 1], d[p]) : 1;
  // a faint leftover of grain reads as dust on the theme: under 12% figure is none
  for (let p = 0; p < px; p++) a[p] = Math.max(0, (a[p] - 0.12) / 0.88);
  return a;
}

/** Drops specks of figure (a few stray pixels of grain the parchment test missed) smaller than minArea. */
function dropSpecks(a, size, minArea) {
  const px = size * size, seen = new Uint8Array(px), stack = new Int32Array(px), comp = [];
  for (let s = 0; s < px; s++) {
    if (seen[s] || a[s] < 0.05) continue;
    let top = 0; stack[top++] = s; seen[s] = 1; comp.length = 0;
    while (top) {
      const p = stack[--top], x = p % size; comp.push(p);
      for (const q of [x > 0 ? p - 1 : -1, x < size - 1 ? p + 1 : -1, p - size, p + size]) if (q >= 0 && q < px && !seen[q] && a[q] >= 0.05) { seen[q] = 1; stack[top++] = q; }
    }
    if (comp.length < minArea) for (const p of comp) a[p] = 0;
  }
}

/** A light [1 2 1] blur, so the edge the flood fill drew is smooth, not stair-stepped. */
function soften(a, size) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const p = y * size + x, l = x ? a[p - 1] : a[p], r = x < size - 1 ? a[p + 1] : a[p]; t[p] = (l + 2 * a[p] + r) / 4; }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const p = y * size + x, u = y ? t[p - size] : t[p], d = y < size - 1 ? t[p + size] : t[p]; o[p] = (u + 2 * t[p] + d) / 4; }
  return o;
}

/** How much of each pixel is the portrait (0..1), cleaned up: no specks, a smooth edge. */
export function figureAlpha(rgba, bd) {
  const a = figure(rgba, bd);
  dropSpecks(a, bd.size, Math.max(4, Math.round(bd.size * bd.size * 0.004)));
  return soften(a, bd.size);
}

/** The portrait with the parchment taken out: see-through where it was, and its tan taken out of the soft edge. */
export function removeBackdrop(rgba, bd) {
  const a = figureAlpha(rgba, bd), out = Buffer.from(rgba), { rgb } = bd;
  for (let p = 0; p < a.length; p++) {
    const al = a[p], o = p * 4;
    if (al < 1) for (let c = 0; c < 3; c++) {
      // the pixel is al parts figure, 1 - al parts parchment: keep only the figure's own colour
      const f = al > 0.02 ? (rgba[o + c] - (1 - al) * rgb[p * 3 + c]) / al : rgba[o + c];
      out[o + c] = Math.round(Math.min(255, Math.max(0, f)));
    }
    out[o + 3] = Math.round(rgba[o + 3] * al);
  }
  return out;
}

/**
 * Random's question mark and Character Creation's compass as a white mask the launcher fills with the theme's colour
 * (like the arena shapes): the parts lighter than the parchment (the compass's cream spokes) or, when dark = true,
 * darker than it (the question mark's brown) are solid; the parchment, and the game's brown frame round the compass,
 * are see-through.
 */
export function glyphMask(rgba, bd, { dark = false } = {}) {
  const { size, rgb } = bd, px = size * size, out = Buffer.alloc(px * 4, 255);
  for (let p = 0; p < px; p++) {
    const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const l = lum(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]), lb = lum(rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]);
    const t = dark ? smooth(18, 60, lb - l) : smooth(20, 70, l - lb);
    out[p * 4 + 3] = Math.round(rgba[p * 4 + 3] * t);
  }
  return out;
}

/** Whether a portrait is painted on this backdrop: enough of it matches the parchment's grain exactly, wherever that
 *  is (a fighter filling the frame leaves only a little parchment at its edge). A picture on other art matches almost
 *  nowhere, and keeps its picture. */
export function onBackdrop(rgba, bd, share = 0.005) {
  const { size, rgb, known } = bd; let hit = 0;
  for (let p = 0; p < size * size; p++)
    if (known[p] && Math.hypot(rgba[p * 4] - rgb[p * 3], rgba[p * 4 + 1] - rgb[p * 3 + 1], rgba[p * 4 + 2] - rgb[p * 3 + 2]) < KNOWN[0]) hit++;
  return hit >= size * size * share;
}
