// SPDX-License-Identifier: MIT
// The VS screen before a match (app.js renderVersus): it starts behind painted clouds (the launcher sky's own, tools/art/make_vs_clouds.py)
// that part to the left and right with the moon's light in the gap; the fighters come forward out of them, player 1 first, then the VS.
// The panels and the VS move in style.css (#screen-match.vs-clouded.vs-in, same times as VS_CLOUDS); this draws the clouds on a canvas
// over the screen. The spectators' VS screen (watch.js) keeps the plain zoom-out. Nothing is drawn when motion is off (embers.js motionOk).
import { motionOk } from './embers.js';

export const VS_CLOUDS = { part: 220, p1: 420, p2: 640, vs: 1100, open: 2700 };   // ms after .vs-in: they start to part, the fighters, the VS; all gone

// back to front: which picture on which side, how large, how late it leaves, how far down it hangs
export const BANKS = [
  { side: 1, pic: 1, size: 1.24, late: 260, y: -0.06 }, { side: -1, pic: 0, size: 1.24, late: 340, y: -0.04 },
  { side: -1, pic: 1, size: 1, late: 60, y: 0 }, { side: 1, pic: 0, size: 1, late: 0, y: 0 },
];

/** How far a bank has gone, 0 = closed .. 1 = out of the picture: it gathers way, then glides out. */
export function parted(ms, late = 0) {
  const t = Math.min(1, Math.max(0, (ms - VS_CLOUDS.part - late) / (VS_CLOUDS.open - VS_CLOUDS.part - 340)));
  return t < 0.3 ? t * t / 0.3 * 0.75 : 1 - (1 - 0.225) * ((1 - t) / 0.7) ** 2.2;
}
/** The moonlight in the gap, 0..1: up as they part, gone with them. */
export const moonlight = ms => Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (ms - VS_CLOUDS.part) / (VS_CLOUDS.open - VS_CLOUDS.part)))));

/** Where a bank is drawn in a W x H picture whose clouds are pw x ph: { x, y, w, h } of its left edge, before the right ones are mirrored. */
export function bankBox(b, ms, W, H, pw, ph) {
  const go = parted(ms, b.late), s = Math.max(1.1 * H / ph, 0.66 * W / (0.9 * ph)) * b.size * (1 + 0.22 * go), w = pw * s, h = ph * s;
  return { x: -go * w * 1.02 - (b.size - 1) * 0.35 * w * (1 - go), y: (H - h) / 2 + (b.y + 0.05 * go) * H, w, h };
}

const PICS = ['vs-cloud-1.webp', 'vs-cloud-2.webp'];

/** Returns { play({ onPart }), stop() }; onPart is called as they start to part (the wind's sound). */
export function createVsClouds(scr) {
  let stopNow = null;
  const pics = PICS.map(src => { const im = new Image(); im.src = src; return im; });
  function play({ onPart = () => {} } = {}) {
    stopNow?.();
    if (!motionOk() || !pics.every(p => p.complete && p.naturalWidth)) return false;
    const cv = Object.assign(document.createElement('canvas'), { className: 'vs-clouds' }), g = cv.getContext('2d');
    if (!g) return false;
    cv.setAttribute('aria-hidden', 'true'); scr.append(cv);
    const box = cv.getBoundingClientRect(), k = Math.min(1, 1920 / Math.max(1, box.width));
    const W = cv.width = Math.max(1, Math.round(box.width * k)), H = cv.height = Math.max(1, Math.round(box.height * k));
    let t0 = null, raf = 0, told = false;
    const stop = () => { cancelAnimationFrame(raf); clearTimeout(guard); cv.remove(); if (stopNow === stop) stopNow = null; };
    const guard = setTimeout(stop, VS_CLOUDS.open + 1500);              // a hidden window gets no frames: never left behind
    stopNow = stop;
    function draw(t) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
      const glow = moonlight(t);
      if (glow > 0.01) {
        const r = H * (0.35 + 0.5 * parted(t)), l = g.createRadialGradient(W / 2, H * 0.42, 0, W / 2, H * 0.42, r);
        l.addColorStop(0, 'rgba(214,230,255,.55)'); l.addColorStop(0.4, 'rgba(120,165,235,.22)'); l.addColorStop(1, 'rgba(60,100,190,0)');
        g.globalAlpha = glow; g.fillStyle = l; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
      }
      for (const b of BANKS) {
        const p = pics[b.pic], r = bankBox(b, t, W, H, p.naturalWidth, p.naturalHeight);
        g.setTransform(b.side === 1 ? 1 : -1, 0, 0, 1, b.side === 1 ? 0 : W, 0);
        g.drawImage(p, r.x, r.y, r.w, r.h);
      }
    }
    function frame(now) {
      t0 ??= now;
      const t = now - t0;
      if (t > VS_CLOUDS.open || scr.hidden) { stop(); return; }
      if (t >= VS_CLOUDS.part && !told) { told = true; onPart(); }
      draw(t);
      raf = requestAnimationFrame(frame);
    }
    draw(0);                                                            // closed from the first picture on
    raf = requestAnimationFrame(frame);
    return true;
  }
  return { play, stop: () => stopNow?.() };
}
