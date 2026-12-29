// SPDX-License-Identifier: MIT
// Spatial navigation for the d-pad / left stick / arrow keys: each direction goes to the nearest control that lies that
// way on screen (0.2.0-alpha test: on the login screen the pad's directions did not match where the buttons were).

const center = r => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });

/** Is rect r ahead of rect from in direction dir ('up' | 'down' | 'left' | 'right')? */
function ahead(from, r, dir) {
  const a = center(from), b = center(r);
  if (dir === 'down') return b.y > a.y + 1 && r.bottom > from.bottom;
  if (dir === 'up') return b.y < a.y - 1 && r.top < from.top;
  if (dir === 'right') return b.x > a.x + 1 && r.right > from.right;
  return b.x < a.x - 1 && r.left < from.left;
}

/** How far r is from `from` going `dir`: the gap along the direction, plus (weighted more) how far it is off to the side;
 *  a control straight ahead beats one closer but off to the side. */
function distance(from, r, dir) {
  const vertical = dir === 'up' || dir === 'down';
  const gap = dir === 'down' ? r.top - from.bottom : dir === 'up' ? from.top - r.bottom : dir === 'right' ? r.left - from.right : from.left - r.right;
  const [lo1, hi1, lo2, hi2] = vertical ? [from.left, from.right, r.left, r.right] : [from.top, from.bottom, r.top, r.bottom];
  const sideGap = Math.max(0, lo2 - hi1, lo1 - hi2);            // 0 when the two overlap side by side
  const a = center(from), b = center(r);
  const sideOff = vertical ? Math.abs(b.x - a.x) : Math.abs(b.y - a.y);
  return Math.max(0, gap) + sideGap * 4 + sideOff * 0.25;
}

/** Index of the nearest rect in `rects` going `dir` from `from`, or -1. wrap: up / down past the last control goes round
 *  to the far end (a vertical menu loops, as before). */
export function nearestInDirection(from, rects, dir, { wrap = true } = {}) {
  let best = -1, bestD = Infinity;
  rects.forEach((r, i) => {
    if (!r || !ahead(from, r, dir)) return;
    const d = distance(from, r, dir);
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best >= 0 || !wrap || (dir !== 'up' && dir !== 'down')) return best;
  // nothing further that way: the control at the other end, nearest to the same column
  const a = center(from);
  rects.forEach((r, i) => {
    if (!r || r === from) return;
    const b = center(r);
    if (Math.abs(b.y - a.y) < 2) return;                         // same row: not a wrap target
    const end = dir === 'down' ? b.y : -b.y;                       // down wraps to the top-most, up to the bottom-most
    const d = end * 10 + Math.abs(b.x - a.x);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

/** Up / down from a dropdown or slider, whose left / right change its value: first the controls beside it, in reading order.
 *  Index of the one to go to, or -1: nothing beside it on that side (nearestInDirection decides). */
export function rowStep(rects, cur, dir) {
  if (dir !== 'up' && dir !== 'down') return -1;
  const a = rects[cur], sign = dir === 'down' ? 1 : -1;
  let best = -1, bestD = Infinity;
  rects.forEach((r, i) => {
    const y = center(r).y, d = (r.left - a.left) * sign;
    if (i !== cur && y > a.top && y < a.bottom && d > 1 && d < bestD) { bestD = d; best = i; }
  });
  return best;
}

export const DIRS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/** B / Esc one level up: the control a region (data-back-to="selector, selector") hands focus back to, or null when the
 *  focus is already at the top level of the screen (then B leaves the screen). */
export function backTarget(el, visible = x => x.offsetParent !== null) {
  const region = el?.closest?.('[data-back-to]');
  if (!region) return null;
  for (const t of region.ownerDocument.querySelectorAll(region.dataset.backTo)) {
    if (t !== el && !t.contains(el) && !t.disabled && !t.hidden && visible(t)) return t;
  }
  return null;
}

/** A tab: the d-pad and the arrow keys pass over it, LB / RB (tabs) and LT / RT (the sections inside one) open it. */
export const isTab = el => !!el?.matches?.('[role=tab]');

/** The control a screen starts on: its marked one (data-autofocus), else the first that is not the Menu / return button. Only a screen with nothing else starts on that button. */
export function firstOption(list) {
  return list.find(x => x.matches('[data-autofocus]')) ?? list.find(x => !x.matches('.back')) ?? list[0] ?? null;
}

/** B / Esc on a screen with a Menu / return button: 'focus' highlights it, a second press on it is 'leave'. */
export const backStep = (el, back) => (el === back ? 'leave' : 'focus');
