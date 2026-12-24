// The ear test (Options > Sound > Find my ear profile): which of the 50 ear profiles fits this person best, two at a time. After
// IDrinkLava's video for DSOAL: the right one carries a sound along the back of the head from ear to ear; SOULCALIBUR's fight
// sounds come from the front, so the path crosses the front as well. Pure logic and sound; app.js has the window.
import { RATE } from './ears.js';

/** Six very different profiles first, then the six most like the winner. pick('a' | 'b' | 'none'); 'none' drops both. */
export function createEarTest(index) {
  let queue = [...index.starters], best = null, pair = null, step = 0, second = false, flip = false;
  const seen = new Set(), unseen = list => list.filter(p => !seen.has(p) && !queue.includes(p));
  const take = () => { const p = queue.shift(); if (p) seen.add(p); return p ?? null; };
  function next() {
    pair = null;
    if (!queue.length && best && !second) { second = true; queue = unseen(index.near[best]).slice(0, 6); }
    if (!best) { if (queue.length < 2) queue.push(...unseen(index.profiles).slice(0, 6)); best = take(); }
    const other = take();
    if (!best || !other) return;
    step++; flip = !flip; pair = flip ? [best, other] : [other, best];       // the winner so far is not always on the same side
  }
  next();
  return {
    pair: () => pair, step: () => step, winner: () => pair ? null : best,
    total: () => step + queue.length + (second || !pair ? 0 : Math.min(6, index.profiles.length - seen.size - queue.length)),
    pick(which) { if (!pair) return; best = which === 'none' ? null : pair[which === 'a' ? 0 : 1]; next(); },
  };
}

const HIT = Math.round(RATE * 0.45);                     // one clash every 0.45 s
export const PATH = [90, 120, 150, 180, -150, -120, -90, -60, -40, -20, 0, 20, 40, 60];
/** out += in * a head response, from sample `at` on. */
function place(ears, angle, sound, at, gain, out) {
  const r = ears.ear(angle);
  for (const [h, d, o] of [[r.left, r.delayLeft, out.left], [r.right, r.delayRight, out.right]])
    for (let s = 0; s < h.length; s++) { const g = h[s] * gain * ears.level; if (g) for (let i = 0, p = at + d + s; i < sound.length && p < o.length; i++, p++) o[p] += sound[i] * g; }
}
const empty = n => ({ left: new Float32Array(n), right: new Float32Array(n) });
function limit(x) { let m = 0; for (const o of [x.left, x.right]) for (const v of o) m = Math.max(m, Math.abs(v)); if (m > 0.98) for (const o of [x.left, x.right]) for (let i = 0; i < o.length; i++) o[i] *= 0.98 / m; return x; }
/** The clash along PATH, a loop. */
export function renderPath(ears, clash) {
  const out = empty(HIT * PATH.length), s = clash.subarray(0, Math.min(clash.length, HIT - 256));
  PATH.forEach((a, k) => place(ears, a, s, k * HIT, 0.5, out)); return limit(out);
}
/** Two fighters trading blows, for the result; ears = null: as the game mixes it, nearly all in the middle. */
const FIGHT = [[0, -14, 1], [0.35, -12, .7], [0.8, 14, 1], [1.05, 16, .6], [1.6, 0, 1], [2.1, -30, .8], [2.3, 30, .8], [2.8, 4, 1]];
export function renderFight(ears, clash) {
  const out = empty(Math.round(RATE * 3.6)), s = clash.subarray(0, Math.round(RATE * 0.7));
  for (const [t, a, g] of FIGHT) { const at = Math.round(t * RATE);
    if (ears) place(ears, a, s, at, g * 0.5, out);
    else for (const [o, w] of [[out.left, 1 - a / 350], [out.right, 1 + a / 350]]) for (let i = 0; i < s.length && at + i < o.length; i++) o[at + i] += s[i] * g * 0.5 * w; }
  return limit(out);
}
/** A blade hit made here, for when the game's own cannot be read: a burst of noise and ringing partials. */
export function madeClash() {
  const n = Math.round(RATE * 0.42), o = new Float32Array(n), F = [523, 1187, 1911, 2790, 3727, 5113, 6840, 8420]; let z = 1;
  for (let i = 0; i < n; i++) { const t = i / RATE; z = z * 48271 % 2147483647;
    o[i] = (z / 1073741824 - 1) * 0.6 * Math.exp(-t * 90) + F.reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t + k) * Math.exp(-t * (9 + k * 3)) / (k + 3), 0) * 0.8; }
  for (let i = 0; i < 48; i++) o[i] *= i / 48; for (let i = 0; i < 960; i++) o[n - 1 - i] *= i / 960;
  return o.map(v => v * 0.6);
}
