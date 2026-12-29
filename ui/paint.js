// SPDX-License-Identifier: MIT
// The painterly finish of the stage pictures, for the painted backgrounds (scene.js): the same parts as the rank icons'
// and the moon's (tools/art/rank_icons/build.py painterly(), tools/art/paint_moon.py), worked out once when a scene is
// painted, never per frame:
//   oil():      a picture painted over with real brush strokes, broad to fine (the sky, the clouds; the moon and the
//               fire's glow have theirs from tools/art/oil.py, made the same way)
//   finish():   brush streaks in two directions mixed by a slow field, colour dabs, a faint warm / cool drift, and the
//               canvas weave lit from the upper left, laid over a painted canvas
// finish() works in "toward" layers: each pixel moves its colour a little toward white (lighter), black (darker) or a
// tint, which keeps a layer's own transparency (source-atop) as well as working on an opaque one.

const STREAKS = 0.5;                                   // the brush streaks, against the stage pictures (gentler on a smooth sky)

function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

/** A grid of random values, read back smooth (eased bilinear) over a gw x gh area with cells cx x cy pixels. Returns
 *  the grid and, per column and per row, the cell and the weight, so the inner loop is only lookups. */
function grid(gw, gh, cx, cy, seed) {
  const cw = Math.ceil(gw / cx) + 2, ch = Math.ceil(gh / cy) + 2, r = rng(seed), g = new Float32Array(cw * ch);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const ease = t => t * t * (3 - 2 * t);
  const axis = (n, c) => { const i = new Int32Array(n), f = new Float32Array(n); for (let k = 0; k < n; k++) { const v = k / c; i[k] = Math.floor(v); f[k] = ease(v - i[k]); } return { i, f }; };
  return { g, cw, x: axis(gw, cx), y: axis(gh, cy) };
}
function at(G, x, y) {
  const xi = G.x.i[x], fx = G.x.f[x], o = G.y.i[y] * G.cw + xi, fy = G.y.f[y], g = G.g;
  const a = g[o], b = g[o + 1], c = g[o + G.cw], d = g[o + G.cw + 1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Paints a picture (RGBA pixels, in place) in oils: broad brush strokes over all of it, then finer ones only where it
 *  still differs from the picture. Works on premultiplied colour, so see-through parts take paint as well.
 *    layers:  [half width, difference that calls for a stroke (0..1)] from broad to fine; 0 = strokes everywhere
 *    dir:     (x, y) -> the brush's direction where the picture is even; along its shapes the brush follows them
 *    vary:    how much the paint differs from stroke to stroke; light: how much the bristles' ridges catch the light
 *    wrap:    the picture repeats across (the drifting clouds): strokes go round its left and right edges */
export function oil(img, { layers = [[20, 0], [10, 0.05]], seed = 1, dir = () => 0, vary = 0.05, light = 0.06, wrap = false } = {}) {
  const { width: w, height: h, data: px } = img, n = w * h, r = rng(seed);
  const col = x => wrap ? (x % w + w) % w : x < 0 ? 0 : x >= w ? w - 1 : x, row = y => y < 0 ? 0 : y >= h ? h - 1 : y;
  // two box blurs, across and down, as running sums (whole rows at a time, so it is quick)
  const blur = (from, rad) => {
    const k = Math.max(1, Math.round(rad)), d = 1 / (2 * k + 1), edge = new Int32Array(w + 2 * k + 2); let a = from;
    for (let x = 0; x < edge.length; x++) edge[x] = col(x - k);
    for (let pass = 0; pass < 2; pass++) {
      const t = new Float32Array(n), o = new Float32Array(n), sum = new Float32Array(w);
      for (let y = 0; y < h; y++) { const q = y * w; let s = 0; for (let x = 0; x <= 2 * k; x++) s += a[q + edge[x]]; for (let x = 0; x < w; x++) { t[q + x] = s * d; s += a[q + edge[x + 2 * k + 1]] - a[q + edge[x]]; } }
      for (let y = -k; y <= k; y++) { const q = row(y) * w; for (let x = 0; x < w; x++) sum[x] += t[q + x]; }
      for (let y = 0; y < h; y++) { const q = y * w, p = row(y + k + 1) * w, m = row(y - k) * w; for (let x = 0; x < w; x++) { o[q + x] = sum[x] * d; sum[x] += t[p + x] - t[m + x]; } }
      a = o;
    }
    return a;
  };
  const src = [0, 1, 2, 3].map(() => new Float32Array(n)), tone = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = px[i * 4 + 3] / 255; src[3][i] = a;
    for (let c = 0; c < 3; c++) src[c][i] = px[i * 4 + c] / 255 * a;
    tone[i] = src[0][i] * 0.3 + src[1][i] * 0.59 + src[2][i] * 0.11;
  }
  // which way the shapes run (structure tensor of the softened picture)
  const g = blur(tone, 3); let xx = new Float32Array(n), yy = new Float32Array(n), xy = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, gx = g[y * w + col(x + 1)] - g[y * w + col(x - 1)], gy = g[row(y + 1) * w + x] - g[row(y - 1) * w + x];
    xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy;
  }
  xx = blur(xx, 8); yy = blur(yy, 8); xy = blur(xy, 8);
  const [R, G, B, A] = src.map(c => blur(c, layers[0][0] * 0.6)), ridge = new Float32Array(n), BR = 16, bristle = new Float32Array(BR + 2);
  for (const [rad, need] of layers) {
    const ref = src.map(c => blur(c, rad * 0.3)), step = rad * 1.45;
    let err = null;
    if (need) {
      err = new Float32Array(n);
      for (let i = 0; i < n; i++) err[i] = (Math.abs(ref[0][i] - R[i]) + Math.abs(ref[1][i] - G[i]) + Math.abs(ref[2][i] - B[i])) / 3 + Math.abs(ref[3][i] - A[i]) * 0.5;
      err = blur(err, rad * 0.4);
    }
    const nx = Math.ceil(w / step), ny = Math.ceil(h / step) + 1, order = Uint32Array.from({ length: nx * ny }, (_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
    for (const at of order) {
      const cx = col(Math.round((at % nx + r()) * w / nx)), cy = row(Math.round((Math.floor(at / nx) + r() - 0.5) * step)), i = cy * w + cx;
      if (err ? err[i] < need : ref[3][i] < 0.004) continue;
      const dxy = xx[i] - yy[i], str = Math.hypot(dxy, 2 * xy[i]), k = str / (str + 2e-5), along = Math.atan2(2 * xy[i], dxy) + Math.PI, even = 2 * dir(cx, cy);
      const th = 0.5 * Math.atan2(k * Math.sin(along) + (1 - k) * Math.sin(even), k * Math.cos(along) + (1 - k) * Math.cos(even)) + (r() - 0.5) * 0.5;
      const ln = rad * (2.2 + r() * 1.6), c = Math.cos(th), s = Math.sin(th), bend = (r() - 0.5) * 0.7, v0 = 1 + (r() - 0.5) * 2 * vary;
      for (let b = 0; b < bristle.length; b++) bristle[b] = r();
      const p0 = ref[0][i] * v0, p1 = ref[1][i] * v0, p2 = ref[2][i] * v0, p3 = ref[3][i];
      const ex = Math.ceil(Math.abs(c) * ln + Math.abs(s) * rad * 1.3), ey = Math.ceil(Math.abs(s) * ln + Math.abs(c) * rad * 1.3);
      const bs = Math.min(BR, Math.max(4, rad * 0.5)), e1 = rad / 2, e2 = ln / 4;
      for (let y = Math.max(0, cy - ey); y <= Math.min(h - 1, cy + ey); y++) {
        const dy = y - cy;
        for (let dx = -ex; dx <= ex; dx++) {
          const u = (dx * c + dy * s) / ln, v = (dy * c - dx * s) / rad + bend * (u * u - 0.3), av = v < 0 ? -v : v, au = u < 0 ? -u : u;
          if (av >= 1 || au >= 1) continue;
          let x = cx + dx; if (x < 0 || x >= w) { if (!wrap) continue; x = (x + w) % w; }
          const f = (v + 1) * 0.5 * bs, fi = f | 0, br = bristle[fi] + (bristle[fi + 1] - bristle[fi]) * (f - fi);
          const end = (0.84 + 0.16 * br - 0.38 * v * v - au) * e2; if (end <= 0) continue;    // round, ragged ends
          let m = (1 - av) * e1; if (m > 1) m = 1; if (end < 1) m *= end;
          m *= 0.92 - (u > 0 ? 0.35 * u * br : 0);                                          // the paint runs out
          const o = y * w + x, t = 1 + (br - 0.5) * vary;
          R[o] += (p0 * t - R[o]) * m; G[o] += (p1 * t - G[o]) * m; B[o] += (p2 * t - B[o]) * m; A[o] += (p3 - A[o]) * m;
          ridge[o] += ((br - 0.5) * 0.8 + 0.5 * av * av * av - ridge[o]) * m;
        }
      }
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, a = A[i];
    let l = ((ridge[y * w + col(x + 1)] - ridge[y * w + col(x - 1)]) * 0.3 + (ridge[row(y + 1) * w + x] - ridge[row(y - 1) * w + x]) * 0.4) * 8 * light;
    l = 1 + Math.max(-light, Math.min(light, l));                                           // ridges lit from the upper left
    const q = a > 0.002 ? 255 * l / a : 0;
    px[i * 4] = R[i] * q; px[i * 4 + 1] = G[i] * q; px[i * 4 + 2] = B[i] * q; px[i * 4 + 3] = a * 255;
  }
  return img;
}

/** The finish as a canvas of the given size (screen pixels; s = screen pixels per 1920-wide design pixel): brush
 *  streaks, dabs and drift worked out at up to design resolution and scaled up, then the canvas weave at full size.
 *  strength scales it all (1 = as on the stage pictures). */
export function finishLayer(W, H, s, seed = 1, strength = 1) {
  const gs = Math.max(1, s), gw = Math.ceil(W / gs), gh = Math.ceil(H / gs);
  const streakH = grid(gw, gh, 10, 1.6, seed + 2), streakV = grid(gw, gh, 1.6, 10, seed + 3);   // long and thin, across and down
  const mixF = grid(gw, gh, 40, 40, seed + 1);                                                // which way the brush went, here
  const dab3 = grid(gw, gh, 3, 3, seed + 7), dab9 = grid(gw, gh, 9, 9, seed + 8), hueF = grid(gw, gh, 18, 18, seed + 4);
  const small = document.createElement('canvas'); small.width = gw; small.height = gh;
  const sc = small.getContext('2d'), img = sc.createImageData(gw, gh), px = img.data;
  const WARM = [255, 196, 150], COOL = [150, 172, 255];                                       // the warm or cool drift
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const mix = Math.min(1, Math.max(0, at(mixF, x, y) * 1.6 - 0.3));
    const st = (at(streakH, x, y) * mix + at(streakV, x, y) * (1 - mix) - 0.5) * 0.22 * STREAKS;
    const dab = (at(dab3, x, y) - 0.5) * 0.22 + (at(dab9, x, y) - 0.5) * 0.14;
    const v = (st + dab * 0.5) * strength, hue = (at(hueF, x, y) - 0.5) * 0.06 * strength;
    const o = (y * gw + x) * 4, base = v > 0 ? 255 : 0, a = Math.abs(v) + Math.abs(hue), t = a > 0 ? Math.abs(hue) / a : 0;
    const tint = hue > 0 ? WARM : COOL;
    px[o] = base + (tint[0] - base) * t; px[o + 1] = base + (tint[1] - base) * t; px[o + 2] = base + (tint[2] - base) * t;
    px[o + 3] = Math.min(255, a * 255);
  }
  sc.putImageData(img, 0, 0);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const oc = out.getContext('2d');
  oc.imageSmoothingEnabled = true; oc.imageSmoothingQuality = 'high';
  oc.drawImage(small, 0, 0, gw * gs, gh * gs);
  oc.fillStyle = oc.createPattern(weaveTile(s, seed, strength), 'repeat');
  oc.fillRect(0, 0, W, H);
  return out;
}

/** The canvas weave, lit from the upper left, as a small repeating tile: light where the threads face the light,
 *  dark where they turn away. A whole number of threads fits the tile, so it repeats without a seam. */
function weaveTile(s, seed, strength) {
  const threads = 24, per = Math.max(2.2, 2.6 * s), T = Math.round(per * threads), p = T / threads;
  const r = rng(seed + 5), cells = Math.max(3, Math.round(T / Math.max(1.2, 1.2 * s)));
  const fine = new Float32Array(cells * cells);                       // fine fibre noise, repeating with the tile
  for (let i = 0; i < fine.length; i++) fine[i] = r();
  const at = (x, y) => {
    const fx = ((x / T) * cells % cells + cells) % cells, fy = ((y / T) * cells % cells + cells) % cells;
    const xi = Math.floor(fx), yi = Math.floor(fy), tx = fx - xi, ty = fy - yi, x1 = (xi + 1) % cells, y1 = (yi + 1) % cells;
    const nv = fine[yi * cells + xi] * (1 - tx) * (1 - ty) + fine[yi * cells + x1] * tx * (1 - ty) + fine[y1 * cells + xi] * (1 - tx) * ty + fine[y1 * cells + x1] * tx * ty;
    return Math.sin(x * 2 * Math.PI / p) * Math.sin(y * 2 * Math.PI / p) * 0.5 + nv * 0.8;
  };
  const c = document.createElement('canvas'); c.width = c.height = T;
  const g = c.getContext('2d'), img = g.createImageData(T, T), px = img.data;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const gx = (at(x + 1, y) - at(x - 1, y)) / 2, gy = (at(x, y + 1) - at(x, y - 1)) / 2;
    const v = (-gx * 0.6 - gy * 0.8) * 0.04 * p / Math.PI * strength, o = (y * T + x) * 4;   // about 4% at the threads, as on the stage pictures
    px[o] = px[o + 1] = px[o + 2] = v > 0 ? 255 : 0;
    px[o + 3] = Math.min(255, Math.abs(v) * 255);
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Lays the finish over what is on ctx (W x H): opaque layers as they are, see-through ones keeping their own shape
 *  (atop). */
let cached = null;                                     // the sky and the clouds share one layer per size
export function finish(ctx, W, H, s, { seed = 1, strength = 1, atop = false, over = 1 } = {}) {
  const key = `${W}x${H}x${s}x${seed}x${strength}`;
  if (cached?.key !== key) cached = { key, layer: finishLayer(W, H, s, seed, strength) };
  ctx.save();
  // an opaque layer takes it in soft light: lighter and darker in proportion, so a dark sky stays dark (as when the
  // stage pictures' strokes multiply the colour); a see-through one keeps its own shape (atop)
  ctx.globalCompositeOperation = atop ? 'source-atop' : 'soft-light';
  ctx.globalAlpha = over;
  ctx.drawImage(cached.layer, 0, 0);
  ctx.restore();
}
