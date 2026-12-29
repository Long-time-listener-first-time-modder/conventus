// SPDX-License-Identifier: MIT
// The screen setup: two or three pictures from the game, one slider each, so a new screen looks right without starting a fight.
// It opens by itself once for a screen with no saved values, and from Options > Game. The pictures follow the slider live
// (ui/picture-tone.js); nothing is saved before Done.
import { createPicture, gpu, uniforms } from './picture-tone.js';

const HDR = [
  { pic: 'dark-hdr', k: 'sh', title: 'Shadows', text: 'Move the slider until you can just make out the dark fighter on the left.' },
  { pic: 'fire-hdr', k: 'hi', title: 'Bright light', text: 'Make the fire as bright as you like, but keep its shapes visible.' },
  { pic: 'fire-hdr', k: 'hud', title: 'Health bars', text: 'Set the bars at the top so they are easy to read without glaring.', hud: true },
];
const SDR = [
  { pic: 'dark-sdr', k: 'shade', title: 'Shadows', text: 'Move the slider until you can just make out the dark fighter on the left.', min: 0, max: 100, step: 10 },
  { pic: 'fire-sdr', k: 'bright', title: 'Brightness', text: 'Lower it until you can see shapes in the fire. 100% is the game’s own picture.', min: 40, max: 130, step: 5 },
];
/** The steps with their slider ranges; sliders: the bridge's list (hdr.js SLIDERS). */
export const setupSteps = (hdr, sliders = []) => hdr ? HDR.map(s => { const r = sliders.find(x => x.k === s.k) ?? {}; return { ...s, min: r.min, max: r.max, step: 0.05 }; }) : SDR;
export const valueText = (k, v) => k === 'shade' ? (v ? v + '%' : 'Off') : k === 'bright' ? v + '%' : Number(v).toFixed(2);
/** What Done saves: the steps' values, and HDR on or off as the pictures were. */
export const setupProfile = (profile, hdr, values, can = true) => ({ ...profile, ...values, on: can ? hdr : profile.on });   // can: Windows' HDR is on
/** Open it by itself: only for a new screen, on the main menu, with nothing else open. */
export const setupDue = ({ state, screen, busy }) => !!state?.isNew && screen === 'home' && !busy;

const $ = s => document.querySelector(s);

/** open({ state, white, shade, from }) -> state: the bridge's hdr-state. save(profile), skip(). */
export function createScreenSetup({ save, skip, sound }) {
  const dlg = $('#screen-setup'), range = $('#ss-range'); let o = null, at = 0, steps = [], pic = null, run = 0, saved = false;
  const paint = () => pic?.draw(uniforms({ ...o.state.profile, ...o.values }, { hdr: o.hdr, white: o.white, hud: steps[at].hud }));
  function value() { const s = steps[at]; return o.values[s.k] ?? o.state.profile[s.k] ?? (s.k === 'shade' ? o.shade : 100); }
  function show(focus = true) {
    const s = steps[at], last = at === steps.length - 1;
    Object.assign(range, { min: s.min, max: s.max, step: s.step === 0.05 ? 0.01 : s.step }); range.value = value(); o.values[s.k] = Number(range.value);
    $('#ss-title').textContent = s.title; $('#ss-step').textContent = `Step ${at + 1} of ${steps.length}`; $('#ss-text').textContent = s.text; range.setAttribute('aria-label', s.title);
    $('#ss-out').textContent = valueText(s.k, o.values[s.k]);
    $('#ss-next').textContent = last ? 'Done' : 'Next'; $('#ss-back').hidden = !at; $('#ss-plain').hidden = !o.hdr || at > 0;
    $('#ss-note').textContent = last && o.white > 0 && o.hdr !== o.state.profile.on ? `The game restarts with HDR ${o.hdr ? 'on' : 'off'}.` : '';
    if (focus) range.focus();
    paint(); pic?.show(s.pic).catch(() => dlg.close());
  }
  async function begin(hdr) {
    const mine = ++run; pic?.close(); pic = null;
    const old = $('#ss-pic'), c = old.cloneNode(); old.replaceWith(c);          // a canvas keeps its first kind of picture
    o.hdr = hdr; o.values = {}; at = 0; steps = setupSteps(hdr, o.state.sliders); show();
    const p = await createPicture(c, { hdr, curve: o.state.profile.curve }).catch(() => null);
    if (mine !== run || !dlg.open) return p?.close();
    if (!p) return dlg.close();
    pic = p; show(false);
  }
  const next = () => { if (at < steps.length - 1) { at++; show(); } else { saved = true; save(setupProfile(o.state.profile, o.hdr, o.values, o.white > 0)); dlg.close(); } };
  const back = () => { if (at) { at--; show(); } else dlg.close(); };
  range.oninput = () => { const s = steps[at]; o.values[s.k] = Number(range.value); $('#ss-out').textContent = valueText(s.k, o.values[s.k]); paint(); };
  $('#ss-next').onclick = next; $('#ss-back').onclick = back; $('#ss-skip').onclick = () => { sound?.('cancel'); dlg.close(); }; $('#ss-plain').onclick = () => begin(false);
  dlg.addEventListener('cancel', e => { e.preventDefault(); back(); });       // B / Esc: one step back, on the first one out
  dlg.addEventListener('close', () => { run++; pic?.close(); pic = null; if (!saved) skip(); $(o.from ?? '#none')?.focus(); });
  // on the slider: left / right change it at once, A / Enter goes on (on the document: a controller's presses arrive there)
  document.addEventListener('keydown', e => {
    if (!dlg.open) return;
    if (e.key === 'Escape' && !e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); back(); return; }   // the pad's B (a real Esc: cancel, above)
    if (document.activeElement !== range) return;
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); e.stopImmediatePropagation(); range.value = Number(range.value) + d * steps[at].step; range.oninput(); sound?.('move'); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) next(); }
  }, true);
  return {
    supported: async () => !!(await gpu()),
    isOpen: () => dlg.open,
    open(opts) { o = { ...opts, values: {} }; saved = false; dlg.showModal(); return begin(opts.white > 0); },
  };
}
