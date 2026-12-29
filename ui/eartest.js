// SPDX-License-Identifier: MIT
// The ear test (Options > Sound > Find my ear profile): which of the 50 ear profiles fits this person best. Four that differ as much as
// possible, each standing for a group of similar ones; the group chosen is split into four again, so three choices reach any profile (the
// tree is made by tools/ears_index.py). Footsteps walk behind the head from ear to ear, as in IDrinkLava's video for DSOAL, then across
// the front, where SOULCALIBUR's fight sounds come from. Pure logic and sound; app.js has the window.
import { RATE } from './ears.js';

/** tree: "irc_1002" or [example, node, node, ...]. same(): these all sound alike, so the example chosen before is good enough. */
export function createEarTest(tree) {
  const path = [tree]; let won = null;
  const at = () => path.at(-1), name = n => (typeof n === 'string' ? n : n[0]), deep = n => (typeof n === 'string' ? 0 : 1 + Math.max(...n.slice(1).map(deep)));
  return {
    options: () => won ? null : at().slice(1).map(name), step: () => path.length, total: () => path.length - 1 + deep(at()), winner: () => won,
    pick(i) { const n = won ? null : at()[i + 1]; if (!n) return; if (typeof n === 'string') won = n; else path.push(n); },
    same() { if (path.length > 1) won ??= name(at()); },
    back() { if (won) won = null; else if (path.length > 1) path.pop(); },
  };
}

const STEP = Math.round(RATE * 0.42);                    // a calm walk, and a rest before it starts again
export const PATH = [90, 135, 180, -135, -90, -45, 0, 45];
const TOP = 0.6;                                         // never louder than this
/** Footsteps (left foot, right foot) along PATH, a loop. ears = null: as the game mixes it, nearly all in the middle. */
export function renderPath(ears, steps) {
  const n = STEP * (PATH.length + 1), out = { left: new Float32Array(n), right: new Float32Array(n) }; let top = 0;
  PATH.forEach((a, k) => {
    const s = steps[k % steps.length], at = k * STEP, side = Math.sin(a / 180 * Math.PI) * 0.26;
    const r = ears ? ears.ear(a) : { left: [1 - side], right: [1 + side], delayLeft: 0, delayRight: 0 };
    for (const [h, d, o] of [[r.left, r.delayLeft, out.left], [r.right, r.delayRight, out.right]])
      for (let t = 0; t < h.length; t++) { const g = h[t] * (ears?.level ?? 1) * 0.6; if (g) for (let i = 0, p = at + d + t; i < s.length && p < n; i++, p++) o[p] += s[i] * g; }
  });
  for (const o of [out.left, out.right]) for (const v of o) top = Math.max(top, Math.abs(v));
  if (top > TOP) for (const o of [out.left, out.right]) for (let i = 0; i < n; i++) o[i] *= TOP / top;
  return out;
}
/** Soft footsteps made here, for when the game's own cannot be read: noise that fades in and out, heel and then toe. */
export function madeSteps() {
  return [[1, 0.07], [7, 0.085]].map(([seed, gap]) => {
    const n = Math.round(RATE * 0.3), o = new Float32Array(n), low = [0, 0, 0], k = 1 - Math.exp(-2 * Math.PI * 6000 / RATE), b = 1 - Math.exp(-2 * Math.PI * 150 / RATE); let z = seed, base = 0, warm = 0, top = 0;
    const part = t => (t < 0 ? 0 : Math.min(1, t / 0.012) ** 2 * Math.exp(-t / 0.035));
    for (let i = 0; i < n; i++) {
      z = z * 48271 % 2147483647; let v = z / 1073741824 - 1; const t = i / RATE;
      for (let j = 0; j < 3; j++) v = low[j] += (v - low[j]) * k;
      base += (v - base) * b; warm += (v - warm) * 0.08;   // no rumble, more middle than top
      o[i] = (v - base + warm * 2) * (part(t) + 0.6 * part(t - gap)) * Math.min(1, (n - 1 - i) / (RATE * 0.03)); top = Math.max(top, Math.abs(o[i]));
    }
    return o.map(v => v / top * 0.5);
  });
}
