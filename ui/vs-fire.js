// The VS screen's fire, before a match only (app.js renderVersus): each fighter's panel bursts in on a flare of flames and sparks, player 1 first, then player 2,
// then the VS slams in. The panels and the VS move in style.css (#screen-match.vs-fiery.vs-in, same times as VS_FIRE); this draws
// the flares on a canvas over the screen. The spectators' VS screen (watch.js) keeps its own, older animation.
// Nothing is drawn when motion is off (embers.js motionOk).
import { motionOk } from './embers.js';
import { rng } from './sky.js';

export const VS_FIRE = { p1: 120, p2: 420, vs: 780, flare: 1100 };   // ms after .vs-in; flare: how long one burns

/** One flare's particles, in panel units (x 0..1 across, y 0..1 down; speeds per second): flames that rise out of the
 *  panel's foot and swell, sparks thrown out from its middle that fall back. side: 1 bursts to the right, 2 to the left. */
export function flarePlan(side, seed = 3001 + side) {
  const r = rng(seed), out = side === 1 ? 1 : -1, p = [];
  for (let i = 0; i < 46; i++) p.push({ kind: 'flame', x: r(), y: 0.82 + r() * 0.2, vx: (r() - 0.5) * 0.25, vy: -0.45 - r() * 0.95, g: 0, sz: 0.1 + r() * 0.16, delay: r() * 260, life: 380 + r() * 420 });
  for (let i = 0; i < 64; i++) {
    const a = (r() - 0.5) * 2.2, v = 0.5 + r() * 1.3;
    p.push({ kind: 'spark', x: 0.5 - out * 0.2 + (r() - 0.5) * 0.3, y: 0.45 + r() * 0.4, vx: out * Math.cos(a) * v, vy: Math.sin(a) * v - 0.45, g: 1.5, sz: 0.0025 + r() * 0.004, delay: r() * 120, life: 350 + r() * 600 });
  }
  return p;
}

/** A soft round light, drawn many times over with 'lighter' to make flames. */
function glowSprite() {
  const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), g = c.getContext('2d');
  const l = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [o, col] of [[0, 'rgba(255,214,130,.85)'], [0.3, 'rgba(255,130,36,.5)'], [0.65, 'rgba(200,36,16,.18)'], [1, 'rgba(120,10,10,0)']]) l.addColorStop(o, col);
  g.fillStyle = l; g.fillRect(0, 0, 64, 64);
  return c;
}

/** Returns { play({ onFlare }), stop() }; onFlare(side) is called as each flare goes up (the fire sound). */
export function createVsFire(scr) {
  let stopNow = null;
  function play({ onFlare = () => {} } = {}) {
    stopNow?.();
    if (!motionOk()) return false;
    const cv = Object.assign(document.createElement('canvas'), { className: 'vs-fire' }), g = cv.getContext('2d');
    if (!g) return false;
    cv.setAttribute('aria-hidden', 'true'); scr.append(cv);
    const box = cv.getBoundingClientRect(), k = Math.min(1, 1920 / Math.max(1, box.width));
    cv.width = Math.max(1, Math.round(box.width * k)); cv.height = Math.max(1, Math.round(box.height * k));
    // where the panels stand when they are in place: layout boxes, so the burst-in's own scaling does not shift them
    const zoom = box.width / Math.max(1, cv.offsetWidth);
    const flares = [1, 2].map(side => {
      const el = scr.querySelector(`.vs-side.p${side}`), host = el.offsetParent;
      const left = el.offsetLeft + (host === scr ? 0 : host.offsetLeft), top = el.offsetTop + (host === scr ? 0 : host.offsetTop);
      return { side, at: VS_FIRE[`p${side}`], lit: false, x: left * zoom * k, y: top * zoom * k, w: el.offsetWidth * zoom * k, h: el.offsetHeight * zoom * k, plan: flarePlan(side) };
    });
    const glow = glowSprite(), end = VS_FIRE.p2 + VS_FIRE.flare;
    let t0 = null, raf = 0;
    const stop = () => { cancelAnimationFrame(raf); clearTimeout(guard); cv.remove(); if (stopNow === stop) stopNow = null; };
    const guard = setTimeout(stop, end + 1500);                          // a hidden window gets no frames: never left behind
    stopNow = stop;
    function frame(now) {
      t0 ??= now;
      const t = now - t0;
      if (t > end || scr.hidden) { stop(); return; }
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, cv.width, cv.height);
      g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      for (const f of flares) {
        const ft = t - f.at; if (ft < 0) continue;
        if (!f.lit) { f.lit = true; onFlare(f.side); }
        const burst = Math.max(0, 1 - ft / 420);                         // the flare itself: one big light behind the fighter
        if (burst) { const s = f.h * (0.8 + 0.7 * (1 - burst)); g.globalAlpha = burst; g.drawImage(glow, f.x + f.w / 2 - s, f.y + f.h * 0.6 - s, s * 2, s * 2); }
        for (const p of f.plan) {
          const a = ft - p.delay; if (a < 0 || a > p.life) continue;
          const s = a / 1000, q = a / p.life, x = f.x + p.x * f.w + p.vx * s * f.h, y = f.y + (p.y + p.vy * s + p.g * s * s / 2) * f.h;
          if (p.kind === 'flame') {
            const z = p.sz * f.h * (0.6 + 0.8 * q) * (1 - q * 0.5);
            g.globalAlpha = Math.min(1, q * 6) * (1 - q); g.drawImage(glow, x - z * 0.8, y - z * 1.4, z * 1.6, z * 2.8);
          } else {
            g.globalAlpha = 1 - q; g.strokeStyle = q < 0.4 ? '#ffe2a8' : '#ff8a3a'; g.lineWidth = Math.max(1, p.sz * f.h);
            g.beginPath(); g.moveTo(x, y); g.lineTo(x - p.vx * f.h * 0.022, y - (p.vy + p.g * s) * f.h * 0.022); g.stroke();
          }
        }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return true;
  }
  return { play, stop: () => stopNow?.() };
}
