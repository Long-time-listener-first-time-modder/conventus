// SPDX-License-Identifier: MIT
// "A NEW CHALLENGER / APPROACHES": when a match is found the banner slams in over character select and burns away from
// the bottom up (noise field, glowing edge, charred rim, embers) on one canvas, about 2.4 s in all. It only draws: it
// never takes the focus, the mouse, a key or the pad, so a fighter can be picked under it. Any key, click or pad press
// still does its own job and also burns the banner early. Not shown when motion is off (embers.js motionOk).
// The planning half (burnField, burnAt, burnPhase) has no DOM, so bridge/test/challenger.test.js can check it.
import { motionOk } from './embers.js';
import { rawGamepads } from './pads.js';
import { rng } from './sky.js';

export const BURN = { slam: 260, hold: 900, total: 2400, early: 650 };   // ms: banner landed, fire starts, gone; early: a hurried burn
const EDGE = 0.045, CHAR = 0.12;                                         // widths of the glowing edge and the charred rim (in field units)
const ROUGH = 0.34;                                                      // how ragged the fire line is (0 = a straight line)
const FIELD_W = 320, FIELD_H = 180;                                      // the burn is worked out small and scaled up smoothly

const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = x => x * x * (3 - 2 * x);

/** When each point catches fire: 0 (first, at the bottom) .. 1 (last, at the top), made ragged by 4 octaves of value noise. */
export function burnField(w = FIELD_W, h = FIELD_H, seed = 7919) {
  const r = rng(seed), G = 64, grid = Float32Array.from({ length: G * G }, () => r());
  const at = (x, y) => grid[(y & (G - 1)) * G + (x & (G - 1))];
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = smooth(x - xi), v = smooth(y - yi);
    return (at(xi, yi) * (1 - u) + at(xi + 1, yi) * u) * (1 - v) + (at(xi, yi + 1) * (1 - u) + at(xi + 1, yi + 1) * u) * v;
  };
  const f = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let n = 0, amp = 0.5, s = 7 / h;
    for (let o = 0; o < 4; o++, amp /= 2, s *= 2) n += amp * noise(x * s + o * 17, y * s + o * 31);
    f[y * w + x] = clamp01((1 - y / Math.max(1, h - 1)) * (1 - ROUGH) + clamp01(n / 0.9375) * ROUGH);
  }
  return f;
}

/** One point's look when the fire front is at `front`: keep (banner opacity), char (darkening), glow (fire light). 0..1 each. */
export function burnAt(field, front) {
  const d = field - front;                                               // < 0: burnt through
  return {
    keep: clamp01(d / 0.012 + 0.5),
    char: d <= 0 ? 1 : clamp01(1 - (d - EDGE * 0.5) / CHAR),
    glow: d < -EDGE || d > EDGE ? 0 : (1 - Math.abs(d) / EDGE) ** 1.4,
  };
}

/** Where the show is `t` ms after the start; earlyAt = when a press hurried it (null: nobody did).
 *  slam 0..1 (the banner landing), front (the fire line; starts below the field and ends above it), done. */
export function burnPhase(t, earlyAt = null) {
  const start = earlyAt === null ? BURN.hold : Math.min(BURN.hold, earlyAt);
  let p = clamp01((t - start) / (BURN.total - BURN.hold));
  if (earlyAt !== null) {                                                // goes on from where the fire was, only faster
    const was = clamp01((earlyAt - start) / (BURN.total - BURN.hold));
    p = t < earlyAt ? p : clamp01(Math.max(p, was + (t - earlyAt) / BURN.early));
  }
  return { slam: clamp01(t / BURN.slam), front: -EDGE * 1.5 + p * (1 + EDGE * 3), burning: p > 0, done: p >= 1 };
}

// ---------- drawing ----------
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

/** The banner itself, once, at the canvas size: a dark crimson band between double gold lines, white words outlined in gold. */
function paintBanner(w, h) {
  const c = canvasOf(w, h), g = c.getContext('2d'), u = h / 900, mid = h / 2, half = 165 * u;
  const font = getComputedStyle(document.querySelector('#screen-match .vs-mid') ?? document.body).fontFamily;
  g.fillStyle = 'rgba(3,2,5,.62)'; g.fillRect(0, 0, w, h);               // the whole sheet burns, not only the band
  const bg = g.createLinearGradient(0, 0, w, 0);
  for (const [o, col] of [[0, 'rgba(16,3,6,.97)'], [0.5, 'rgba(96,12,22,.97)'], [1, 'rgba(16,3,6,.97)']]) bg.addColorStop(o, col);
  g.fillStyle = bg; g.fillRect(0, mid - half, w, half * 2);
  g.fillStyle = '#c9a14a';
  for (const s of [-1, 1]) { g.fillRect(0, mid + s * half - 1.5 * u, w, 3 * u); g.fillRect(0, mid + s * (half - 9 * u) - 0.75 * u, w, 1.5 * u); }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const words = (text, y, size) => {
    g.font = `900 ${size}px ${font}`;
    const fit = Math.min(1, w * 0.9 / g.measureText(text).width);
    g.font = `900 ${size * fit}px ${font}`;
    g.shadowColor = 'rgba(255,60,40,.6)'; g.shadowBlur = 26 * u;
    g.strokeStyle = '#c9a14a'; g.lineWidth = 7 * u; g.strokeText(text, w / 2, y);
    g.shadowBlur = 0; g.fillStyle = '#fff'; g.fillText(text, w / 2, y);
  };
  words('A NEW CHALLENGER', mid - 48 * u, 104 * u);
  words('APPROACHES', mid + 68 * u, 78 * u);
  return c;
}

const padDown = () => rawGamepads().some(p => p.buttons.some(b => b.pressed));

/** Returns { play({ alive, onFire }), burnNow(), stop() }. alive(): still on the screen it belongs to; onFire(): the fire starts. */
export function createBurn() {
  let stopNow = null, hurry = null;
  function play({ alive = () => true, onFire = () => {} } = {}) {
    stopNow?.();
    if (!motionOk()) return false;
    const k = Math.min(1, 1920 / innerWidth);                            // at most 1920 wide: quick to fill on a 4K screen
    const w = Math.max(1, Math.round(innerWidth * k)), h = Math.max(1, Math.round(innerHeight * k));
    const cv = canvasOf(w, h), g = cv.getContext('2d');
    if (!g) return false;
    cv.className = 'burn'; cv.setAttribute('aria-hidden', 'true');
    document.body.append(cv);
    const banner = paintBanner(w, h), sheet = canvasOf(w, h), sg = sheet.getContext('2d');
    const field = burnField(), mask = canvasOf(FIELD_W, FIELD_H), rim = canvasOf(FIELD_W, FIELD_H), fire = canvasOf(FIELD_W, FIELD_H);
    const layers = [mask, rim, fire].map(c => { const x = c.getContext('2d'); return { x, img: x.createImageData(FIELD_W, FIELD_H) }; });
    const r = rng(6007), embers = [];
    let t0 = null, last = 0, earlyAt = null, lit = false, raf = 0, held = padDown();

    const press = () => { if (earlyAt === null && t0 !== null) earlyAt = performance.now() - t0; };
    const listen = { capture: true, passive: true };                     // only listens: the press goes on to the launcher
    addEventListener('keydown', press, listen); addEventListener('pointerdown', press, listen);
    const stop = () => {
      cancelAnimationFrame(raf); clearTimeout(guard); cv.remove();
      removeEventListener('keydown', press, listen); removeEventListener('pointerdown', press, listen);
      if (stopNow === stop) stopNow = hurry = null;
    };
    const guard = setTimeout(stop, BURN.total + 1500);                   // a hidden window gets no frames: never left behind
    stopNow = stop; hurry = press;

    function burnSheet(front) {
      const [m, c, f] = layers.map(l => l.img.data);
      for (let i = 0, o = 0; i < field.length; i++, o += 4) {
        const b = burnAt(field[i], front);
        m[o + 3] = b.keep * 255;
        c[o] = 14; c[o + 1] = 5; c[o + 2] = 3; c[o + 3] = b.char * 235;
        f[o] = 255; f[o + 1] = 70 + 165 * b.glow; f[o + 2] = 12 + 130 * b.glow ** 3; f[o + 3] = b.glow * 255;
        if (b.glow > 0.8 && embers.length < 260 && r() < 0.012)
          embers.push({ x: (i % FIELD_W) / FIELD_W * w, y: Math.floor(i / FIELD_W) / FIELD_H * h, vx: (r() - 0.5) * 0.16, vy: -0.08 - r() * 0.3, sz: 1 + r() * 2.6, age: 0, life: 400 + r() * 700 });
      }
      layers.forEach(l => l.x.putImageData(l.img, 0, 0));
      sg.globalCompositeOperation = 'copy'; sg.drawImage(banner, 0, 0);
      sg.globalCompositeOperation = 'source-atop'; sg.drawImage(rim, 0, 0, w, h);
      sg.globalCompositeOperation = 'destination-in'; sg.drawImage(mask, 0, 0, w, h);
    }
    function frame(now) {
      t0 ??= now;
      const t = now - t0, dt = Math.min(50, t - last); last = t;
      const pad = padDown(); if (pad && !held) press(); held = pad;
      const ph = burnPhase(t, earlyAt);
      if (ph.done || !alive()) { stop(); return; }
      if (ph.burning && !lit) { lit = true; onFire(); }
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.clearRect(0, 0, w, h);
      const land = 1 - (1 - ph.slam) ** 3, sc = 1 + 1.3 * (1 - land);     // big and faint -> in place, then a short shake
      const jolt = t > BURN.slam && t < BURN.slam + 180 ? Math.sin(t * 0.09) * 7 * (1 - (t - BURN.slam) / 180) : 0;
      g.globalAlpha = land; g.setTransform(sc, 0, 0, sc, w / 2 * (1 - sc), h / 2 * (1 - sc) + jolt);
      if (ph.burning) { burnSheet(ph.front); g.drawImage(sheet, 0, 0); } else g.drawImage(banner, 0, 0);
      g.globalCompositeOperation = 'lighter';
      if (ph.burning) { g.filter = `blur(${Math.round(h / 120)}px)`; g.drawImage(fire, 0, 0, w, h); g.filter = 'none'; g.drawImage(fire, 0, 0, w, h); }
      const flash = t < BURN.slam ? 0 : Math.max(0, 1 - (t - BURN.slam) / 160);
      if (flash) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 0.35 * flash; g.fillStyle = '#ffd9a0'; g.fillRect(0, 0, w, h); }
      g.setTransform(1, 0, 0, 1, 0, 0);
      for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i]; e.age += dt;
        if (e.age >= e.life) { embers.splice(i, 1); continue; }
        e.x += (e.vx + Math.sin(e.age * 0.008 + e.sz * 9) * 0.05) * dt; e.y += e.vy * dt;
        const q = e.age / e.life;
        g.globalAlpha = 1 - q; g.fillStyle = q < 0.35 ? '#ffe2a8' : '#ff7a2c';
        g.beginPath(); g.arc(e.x, e.y, e.sz * (1 - q * 0.5), 0, 7); g.fill();
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return true;
  }
  return { play, burnNow: () => hurry?.(), stop: () => stopNow?.() };
}
