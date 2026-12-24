// The painterly finish of the stage pictures, for the painted backgrounds (scene.js): the same parts as the rank icons'
// and the moon's (tools/art/rank_icons/build.py painterly(), tools/art/paint_moon.py), worked out once when a scene is
// painted, never per frame:
//   kuwahara(): detail turned into flat brush strokes (the clouds, at their own low resolution)
//   strokeTile(): the same for a tile that repeats across, softened a touch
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

/** Kuwahara filter on RGBA pixels (in place): each pixel takes the mean of whichever of its four (r+1)-square
 *  neighbourhoods is the most even, so detail becomes flat strokes and edges stay. Works on premultiplied colour, so
 *  see-through parts blend as paint would. */
export function kuwahara(img, r = 2, amount = 1) {
  const { width: w, height: h, data: px } = img, n = w * h, k = r + 1;
  const ch = [0, 1, 2, 3].map(() => new Float32Array(n)), lum = new Float32Array(n), lum2 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = px[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) ch[c][i] = px[i * 4 + c] * a;
    ch[3][i] = px[i * 4 + 3];
    const l = ch[0][i] * 0.3 + ch[1][i] * 0.59 + ch[2][i] * 0.11;
    lum[i] = l; lum2[i] = l * l;
  }
  // mean over the k x k window whose top-left is each pixel (rows then columns, running sums, edges held)
  const box = src => {
    const t = new Float32Array(n), o = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const row = y * w; let s = 0;
      for (let x = 0; x < k; x++) s += src[row + Math.min(w - 1, x)];
      for (let x = 0; x < w; x++) { t[row + x] = s; s += src[row + Math.min(w - 1, x + k)] - src[row + x]; }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = 0; y < k; y++) s += t[Math.min(h - 1, y) * w + x];
      for (let y = 0; y < h; y++) { o[y * w + x] = s / (k * k); s += t[Math.min(h - 1, y + k) * w + x] - t[y * w + x]; }
    }
    return o;
  };
  const m = ch.map(box), ml = box(lum), ml2 = box(lum2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = Infinity, bi = 0;
    for (const dy of [0, r]) for (const dx of [0, r]) {
      const j = Math.max(0, y - dy) * w + Math.max(0, x - dx), v = ml2[j] - ml[j] * ml[j];
      if (v < best) { best = v; bi = j; }
    }
    // amount < 1 keeps part of the original: softer strokes, finer edges
    const o = (y * w + x) * 4, a0 = px[o + 3], a = a0 + (m[3][bi] - a0) * amount;
    for (let c = 0; c < 3; c++) {
      const p0 = px[o + c] * a0 / 255, p1 = m[c][bi], pm = p0 + (p1 - p0) * amount;
      px[o + c] = a > 0.5 ? Math.min(255, pm * 255 / a) : px[o + c];
    }
    px[o + 3] = a;
  }
  return img;
}

/** Kuwahara strokes for a tile that repeats across (the drifting clouds), softened a touch so the strokes' square edges
 *  never show as steps (in place). Both go round its left and right edges, so the loop has no line where copies meet. */
export function strokeTile(img, r = 2, amount = 1) {
  const { width: w, height: h, data } = img, pad = r + 2, pw = w + pad * 2, px = new Uint8ClampedArray(pw * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < pw; x++) {
    const o = (y * pw + x) * 4, i = (y * w + (x - pad + w) % w) * 4;
    for (let c = 0; c < 4; c++) px[o + c] = data[i + c];
  }
  kuwahara({ width: pw, height: h, data: px }, r, amount);
  const K = [0.1065, 0.787, 0.1065];                                  // a 0.5 px blur, on premultiplied colour
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let R = 0, G = 0, B = 0, A = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const o = (Math.max(0, Math.min(h - 1, y + dy)) * pw + x + pad + dx) * 4, a = K[dy + 1] * K[dx + 1] * px[o + 3];
      R += px[o] * a; G += px[o + 1] * a; B += px[o + 2] * a; A += a;
    }
    const o = (y * w + x) * 4;
    if (A > 0) { data[o] = R / A; data[o + 1] = G / A; data[o + 2] = B / A; }
    data[o + 3] = A;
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
