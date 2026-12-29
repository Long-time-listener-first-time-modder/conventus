// SPDX-License-Identifier: MIT
// The lobby's Button check: a fightstick drawn in the theme's colours whose buttons light up while held, each labelled
// with the game button it presses (Options > Controls, ui/binds.js), plus the lever and the four game buttons A B K G.
// The markup and the class changes are pure (strings and a state object) so the tests run without a browser.
import { PHYS, STICK_ROWS, maskLabel, normalizeBinds, padsState, GAME_BITS, numpad } from './binds.js';
import { padIcon } from './pad-icons.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The stick's markup for these bindings: the lever on the left, the eight buttons in two rows, then the game's A B K G. */
export function stickHtml(v) {
  const b = normalizeBinds(v);
  const btn = key => {
    const m = b.map[key], label = maskLabel(m);
    return `<div class="bc-btn${m ? '' : ' bc-none'}" data-k="${key}"><b class="bc-act">${esc(label || '-')}</b><span class="bc-key">${padIcon(key)}</span></div>`;
  };
  return `<div class="bc-board">`
    + `<div class="bc-lever" data-dir="5"><div class="bc-gate"></div><div class="bc-ball"></div><span class="bc-src">${b.stick ? 'D-pad + left stick' : 'D-pad only'}</span></div>`
    + `<div class="bc-buttons">${STICK_ROWS.map((row, i) => `<div class="bc-row bc-row${i}">${row.map(btn).join('')}</div>`).join('')}</div>`
    + `</div>`
    + `<div class="bc-game" aria-label="Game buttons">${Object.keys(GAME_BITS).map(k => `<span class="bc-lamp" data-g="${k}">${k}</span>`).join('')}</div>`;
}

const LEVER = { 1: [-1, 1], 2: [0, 1], 3: [1, 1], 4: [-1, 0], 5: [0, 0], 6: [1, 0], 7: [-1, -1], 8: [0, -1], 9: [1, -1] };

/** What the board shows for one moment: lit buttons, the lever's direction and offset, lit game buttons, the hint. */
export function boardView(pads, v) {
  const b = normalizeBinds(v), s = padsState(pads, b), dir = numpad(s.dir);
  const lit = PHYS.filter(p => s.down[p.key]).map(p => p.key);
  const game = Object.entries(GAME_BITS).filter(([, bit]) => s.game & bit).map(([k]) => k);
  let hint;
  if (!s.connected) hint = 'No controller found yet. Connect one and press any button.';
  else if (!b.on) hint = 'Your bindings are off (Options > Controls): in a fight the game uses its own button settings, not these.';
  else if (s.stickMoved) hint = 'Left stick ignored: it is switched off in Options > Controls, so only the d-pad moves you.';
  else hint = 'Press a button: it lights with the game button it presses. View or Esc closes.';
  return { lit, game, dir, lever: LEVER[dir], hint, connected: s.connected };
}

/** Applies a boardView to the dialog's elements (the DOM half, kept tiny). */
export function paintBoard(root, view) {
  root.querySelectorAll('.bc-btn').forEach(el => el.classList.toggle('on', view.lit.includes(el.dataset.k)));
  root.querySelectorAll('.bc-lamp').forEach(el => el.classList.toggle('on', view.game.includes(el.dataset.g)));
  const lever = root.querySelector('.bc-lever');
  if (lever) {
    lever.dataset.dir = view.dir;
    lever.style.setProperty('--dx', view.lever[0]);
    lever.style.setProperty('--dy', view.lever[1]);
  }
  const hint = root.querySelector('.bc-hint');
  if (hint && hint.textContent !== view.hint) hint.textContent = view.hint;
}
