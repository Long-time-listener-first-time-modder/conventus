// SPDX-License-Identifier: MIT
// The crimson moon's moving sky, its plan only (no DOM, tested in node): embers that each rise, sway and fade in their
// own way, and the path of a shooting star that crosses the sky from off screen and passes behind the moon.
export function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

// Embers blown up from a fire off screen (below, and in from the right edge): each one rides the air on its own smooth,
// winding path (a steady drift and rise plus two slow sways of its own size, pace and phase), at its own speed, with
// its own gentle flicker and its own hot core cooling at its own moment. The faster an ember flies, the sooner it burns
// out. Keyframes are evenly timed along the curve, so it never jerks or speeds up suddenly. Positions in vw / vh from
// where the ember starts (y up is negative).
export const EMBER_STEPS = 16;
export function emberPlan(n = 85, seed = 4711) {
  const r = rng(seed), out = [];
  for (let i = 0; i < n; i++) {
    const d = 3 + r() ** 1.3 * 13;                                    // 3-16 s across the screen
    const fast = (16 - d) / 13;                                       // 1 = fastest, 0 = slowest
    const burn = 0.95 - fast * (0.4 + r() * 0.15);                    // share of its flight it glows: fast ones die young
    const side = r() < 0.3;                                           // some blow in from the right edge, low down
    const x0 = side ? 100 + r() * 6 : r() * 115 - 5, y0 = side ? -r() * 35 : 0;
    const h = 45 + r() * 70, drift = -(r() * 55 - 10);                // how far up; mostly carried left, some right
    const ease = 0.8 + r() * 0.3;                                     // rises steadily, slowing a touch (or not) as it cools
    const sway = [0, 1].map(j => ({ ax: (2 + r() * 8) / (j * 1.5 + 1), ay: (1 + r() * 4) / (j * 1.5 + 1), f: (0.25 + r() * 0.5) * (j * 0.7 + 1), px: r() * 6.283, py: r() * 6.283 }));
    const pts = [];
    for (let k = 0; k <= EMBER_STEPS; k++) {
      const t = k / EMBER_STEPS;
      let x = drift * t, y = -h * t ** ease;
      for (const s of sway) { x += s.ax * (Math.sin(6.283 * s.f * t + s.px) - Math.sin(s.px)); y += s.ay * (Math.sin(6.283 * s.f * t + s.py) - Math.sin(s.py)); }
      pts.push({ t, x, y });
    }
    const peak = 0.6 + r() * 0.4, fadeIn = 0.03 + r() * 0.08;
    const alpha = [{ t: 0, o: 0 }, { t: fadeIn, o: peak }];
    for (let k = 1; k <= 3; k++) alpha.push({ t: fadeIn + (burn - fadeIn) * k / 4, o: peak * (0.6 + r() * 0.4) });   // a soft flicker
    alpha.push({ t: burn, o: 0 }, { t: 1, o: 0 });
    const coreEnd = fadeIn + (burn - fadeIn) * (0.4 + r() * 0.6);    // its bright core cools before it goes out
    out.push({ left: x0, bottom: -y0, d, delay: -r() * d, sz: 1.8 + r() ** 2 * 4.4, pts, alpha, peak, burn,
      coreHold: fadeIn + (coreEnd - fadeIn) * r() * 0.7, coreEnd });
  }
  return out;
}
export function meteorPath(w, h, r = Math.random) {
  const mx = w * 0.68, my = h * 0.3, mr = Math.min(w, h) * 0.17;
  const tx = mx + (r() - .5) * mr * 1.2, ty = my + (r() - .5) * mr * 1.2;      // through the moon (behind it)
  const ltr = r() < 0.5, ang = (12 + r() * 22) * Math.PI / 180;               // 12-34 degrees down
  const dx = Math.cos(ang) * (ltr ? 1 : -1), dy = Math.sin(ang);
  const L = Math.hypot(w, h);                                                  // starts and ends off screen
  return { x0: tx - dx * L, y0: ty - dy * L, x1: tx + dx * L, y1: ty + dy * L, deg: Math.atan2(dy, dx) * 180 / Math.PI,
    ms: 2600 + r() * 1800 };
}
