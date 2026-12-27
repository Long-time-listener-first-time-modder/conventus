// One highlight at a time: the controller / keyboard and the mouse never each have their own. While the keys or the pad
// steer (body.pad-nav, the state the launcher starts in) nothing lights up under the mouse; while the mouse steers, the
// focus goes along with it, so a control lit up earlier goes dark and the pad carries on from what the mouse pointed at.

/** The keyboard's keys and the controller press each stands for: WASD moves, K / L the tabs, < / > the sections inside one, Backspace back. */
const KEY_AS = { w: 'ArrowUp', a: 'ArrowLeft', s: 'ArrowDown', d: 'ArrowRight', k: 'TabPrev', l: 'TabNext', ',': 'ZonePrev', '<': 'ZonePrev', '.': 'ZoneNext', '>': 'ZoneNext', backspace: 'Escape' };
const lower = e => String(e.key ?? '').toLowerCase();
/** What a key press means to the launcher: a controller press, 'none' (the arrow keys: WASD took their place), or null: as it
 *  is. In a text field the keys type, and up / down leave the field. */
export function launcherKey(e, typing) {
  if (!e.isTrusted || e.ctrlKey || e.altKey || e.metaKey || typing) return null;
  return KEY_AS[lower(e)] ?? (/^Arrow/.test(e.key) ? 'none' : null);
}

const STEER = new Set([...Object.keys(KEY_AS), 'tab', 'enter', 'escape', 'pageup', 'pagedown', 'home', 'end']);
const IN_TEXT = new Set(['tab', 'escape']);              // the rest belong to the text being typed

/** Does this key press take over from the mouse? The pad's own presses come as made-up events and are not the keyboard's. */
export const keySteers = (e, typing) => e.isTrusted && !e.ctrlKey && !e.altKey && !e.metaKey && (typing ? IN_TEXT : STEER).has(lower(e));

const CONTROL = 'button, input, select, summary, a[href], .bars-card';
/** The control the focus goes to when the mouse points at t, or null. A lobby's row stands for its button. Not the fighter
 *  and stage grid (it has its own cursor), and not the gallery (its focused tile is the chosen one, which stays chosen on
 *  the way to its buttons). */
export function pointedControl(t) {
  const el = t?.closest?.(CONTROL) ?? t?.closest?.('.lobbies tbody tr')?.querySelector('button');
  return !el || el.disabled || el.closest('#cs-grid, .gal-tile') ? null : el;
}
