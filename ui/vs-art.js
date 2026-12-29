// SPDX-License-Identifier: MIT
// Where a fighter stands inside their picture: the pictures are not centred on the fighter (a long weapon, a cape), and created
// fighters' have empty space above them. app.js renderSideArt asks for it; style.css (.vs-art) places the picture in its frame so
// the fighter is in the middle, with the head near the top.

/** The middle of what is drawn, 0 (left edge) .. 1 (right edge). alpha: one value per pixel, row by row. Empty picture: 0.5. */
export function visibleCentre(alpha, width) {
  let sum = 0, at = 0;
  for (let i = 0; i < alpha.length; i++) { sum += alpha[i]; at += alpha[i] * ((i % width) + 0.5); }
  return sum ? at / sum / width : 0.5;
}
/** The first row with something drawn in it, 0 (top) .. 1. Empty picture: 0. */
export function visibleTop(alpha, width) {
  const i = alpha.findIndex(v => v > 90);
  return i < 0 ? 0 : Math.floor(i / width) / (alpha.length / width);
}

/** Is the fighter cut off by the picture's top edge (a hat, a weapon)? top: the top row's alpha. A few pixels of hair do not count. */
export const cutOff = top => top.reduce((a, v) => a + v, 0) / (top.length * 255) >= 0.1;

const known = new Map();   // url -> Promise<{ cx, cy, ratio, cut }>
/** Reads a picture once: the fighter's middle and topmost point (parts of its width / height), and its width / height. */
function measure(url) {
  if (!known.has(url)) known.set(url, new Promise(done => {
    const img = new Image();
    img.onerror = () => { known.delete(url); done(null); };
    img.onload = () => {
      try {
        const w = 64, h = Math.max(1, Math.round(w * img.naturalHeight / img.naturalWidth));
        const g = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0, w, h);
        const px = g.getImageData(0, 0, w, h).data, alpha = new Uint8Array(w * h);
        for (let i = 0; i < alpha.length; i++) alpha[i] = px[i * 4 + 3];
        // the middle of the upper part: the legs are below the frame
        done({ cx: visibleCentre(alpha.subarray(0, w * Math.max(1, Math.round(h * 0.65))), w), cy: visibleTop(alpha, w), ratio: img.naturalWidth / img.naturalHeight, cut: cutOff([...alpha.subarray(0, w)]) });
      } catch { done(null); }
    };
    img.src = url;
  }));
  return known.get(url);
}

/** How wide a name is, roughly, in ems of the display type: capitals are wider. */
export const nameEms = name => Math.max(1, [...String(name)].reduce((a, c) => a + (/[A-ZÀ-Þ]/.test(c) ? 0.86 : /[MWmw@]/.test(c) ? 0.95 : 0.6), 0));

/** Sets --cx, --cy, --ratio and --gap on a VS picture (url null: the middle). A newer picture wins over a slow older one. */
export async function centreArt(el, url) {
  el.dataset.centre = url ?? '';
  const m = url ? await measure(url) : null;
  if (el.dataset.centre !== (url ?? '')) return;
  for (const [k, v] of [['--cx', m?.cx ?? 0.5], ['--cy', m?.cy ?? 0.03], ['--ratio', m?.ratio ?? 0.67]]) el.style.setProperty(k, v.toFixed(4));
  el.style.setProperty('--gap', m?.cut ? '0cqh' : '3cqh');
}
