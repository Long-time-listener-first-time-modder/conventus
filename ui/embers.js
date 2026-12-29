// SPDX-License-Identifier: MIT
// Drifting embers (ui/sky.js plans each one's winding path, speed, flicker and cooling core): fills a box with them and
// moves them with Web Animations on transform / opacity only, so the graphics card does it and nothing is repainted.
// Used by the crimson moon background (scene.js) and the watch VS screen (watch.js). None when motion is off.
export const motionOk = () => !document.body.classList.contains('lowfx') && !matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Puts `plan`'s embers in `box` (once per box size); `cls` is added to each, e.g. 'near' for big blurred ones. */
export function fillEmbers(box, plan, cls = '') {
  const size = `${box.clientWidth}x${box.clientHeight}`;
  if (box.childElementCount && box.dataset.size === size) return;   // repainted for a new size: new paths
  box.dataset.size = size;
  box.innerHTML = plan.map(e => `<i${cls ? ` class="${cls}"` : ''} style="left:${e.left.toFixed(2)}%;bottom:calc(${e.bottom.toFixed(2)}% - 10px);--sz:${e.sz.toFixed(2)}px"></i>`).join('');
  if (!motionOk() || !box.firstElementChild?.animate) return;
  const vw = box.clientWidth / 100, vh = box.clientHeight / 100;   // the plan is in percent of the box
  [...box.children].forEach((el, i) => {
    const e = plan[i];
    const opts = { duration: e.d * 1000, delay: e.delay * 1000, iterations: Infinity, easing: 'linear' };
    el.animate(e.pts.map(p => ({ offset: p.t, transform: `translate(${(p.x * vw).toFixed(0)}px, ${(p.y * vh).toFixed(0)}px)` })), opts);
    el.animate(e.alpha.map(a => ({ offset: a.t, opacity: +a.o.toFixed(2) })), opts);
    el.animate([{ offset: 0, opacity: 1 }, { offset: e.coreHold, opacity: 1 }, { offset: Math.max(e.coreHold + 0.02, e.coreEnd), opacity: 0 }, { offset: 1, opacity: 0 }],
      { ...opts, pseudoElement: '::before' });
  });
}
