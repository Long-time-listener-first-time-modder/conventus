// SPDX-License-Identifier: MIT
// Smooth resizing for the launcher's art cache. A Lanczos-3 filter (the kind photo editors use): sharp when it shrinks a
// picture, and smooth, not blocky, when it enlarges one. Colours are weighted by their see-through (premultiplied
// alpha), so a see-through edge never picks up a dark or coloured fringe.

const A = 3;
const sinc = x => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const lanczos = x => (x <= -A || x >= A ? 0 : sinc(x) * sinc(x / A));

/** For each output pixel along one axis: the first source pixel and the normalised weights. */
function weights(srcStart, srcLen, srcMax, outLen) {
  const scale = srcLen / outLen, support = A * Math.max(1, scale), stretch = Math.max(1, scale);
  const out = [];
  for (let i = 0; i < outLen; i++) {
    const centre = srcStart + (i + 0.5) * scale;
    const lo = Math.max(0, Math.floor(centre - support)), hi = Math.min(srcMax - 1, Math.ceil(centre + support));
    const w = new Float64Array(hi - lo + 1); let sum = 0;
    for (let s = lo; s <= hi; s++) { const v = lanczos((s + 0.5 - centre) / stretch); w[s - lo] = v; sum += v; }
    if (sum) for (let k = 0; k < w.length; k++) w[k] /= sum;
    out.push({ lo, w });
  }
  return out;
}

/**
 * Crops box (x, y, s as fractions of the image's width: top-left corner and side) from an RGBA image and resizes it to
 * an out x out square with a Lanczos-3 filter. Returns the RGBA bytes.
 */
export function cropResize(img, box, out) {
  const side = Math.max(1, box.s * img.w);
  const x0 = Math.min(Math.max(0, box.x * img.w), Math.max(0, img.w - side));
  const y0 = Math.min(Math.max(0, box.y * img.w), Math.max(0, img.h - side));
  return resizeRegion(img, x0, y0, Math.min(side, img.w), Math.min(side, img.h), out, out);
}

/** Resizes the region (x0, y0, sw, sh) of an RGBA image to ow x oh. */
export function resizeRegion(img, x0, y0, sw, sh, ow, oh) {
  const { w, h, rgba } = img;
  const pre = new Float32Array(w * h * 4);   // premultiplied, 0..1
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3] / 255;
    pre[i * 4] = rgba[i * 4] / 255 * a; pre[i * 4 + 1] = rgba[i * 4 + 1] / 255 * a; pre[i * 4 + 2] = rgba[i * 4 + 2] / 255 * a; pre[i * 4 + 3] = a;
  }
  const wx = weights(x0, sw, w, ow), wy = weights(y0, sh, h, oh);
  // horizontal pass over the rows the vertical pass will read
  const rowLo = wy.length ? Math.min(...wy.map(r => r.lo)) : 0, rowHi = wy.length ? Math.max(...wy.map(r => r.lo + r.w.length - 1)) : -1;
  const tmp = new Float32Array((rowHi - rowLo + 1) * ow * 4);
  for (let y = rowLo; y <= rowHi; y++) for (let x = 0; x < ow; x++) {
    const { lo, w: k } = wx[x]; let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < k.length; j++) { const o = (y * w + lo + j) * 4, v = k[j]; r += pre[o] * v; g += pre[o + 1] * v; b += pre[o + 2] * v; a += pre[o + 3] * v; }
    const t = ((y - rowLo) * ow + x) * 4; tmp[t] = r; tmp[t + 1] = g; tmp[t + 2] = b; tmp[t + 3] = a;
  }
  const res = Buffer.alloc(ow * oh * 4);
  const clamp = v => (v < 0 ? 0 : v > 1 ? 1 : v);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const { lo, w: k } = wy[y]; let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < k.length; j++) { const o = ((lo + j - rowLo) * ow + x) * 4, v = k[j]; r += tmp[o] * v; g += tmp[o + 1] * v; b += tmp[o + 2] * v; a += tmp[o + 3] * v; }
    a = clamp(a); const o = (y * ow + x) * 4;
    if (a > 1 / 512) { res[o] = Math.round(clamp(r / a) * 255); res[o + 1] = Math.round(clamp(g / a) * 255); res[o + 2] = Math.round(clamp(b / a) * 255); }
    res[o + 3] = Math.round(a * 255);
  }
  return res;
}
