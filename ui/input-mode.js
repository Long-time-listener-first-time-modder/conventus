// One highlight at a time: the controller / arrow keys and the mouse never each have their own. While the keys or the pad
// steer (body.pad-nav, the state the launcher starts in) nothing lights up under the mouse; while the mouse steers, the
// focus goes along with it, so a control lit up earlier goes dark and the pad carries on from what the mouse pointed at.

const STEER = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Escape', 'PageUp', 'PageDown', 'Home', 'End']);
const IN_TEXT = new Set(['Tab', 'Escape']);              // the rest belong to the text being typed

/** Does this key press take over from the mouse? The pad's own presses come as made-up events and are not the keyboard's. */
export const keySteers = (e, typing) => e.isTrusted && !e.ctrlKey && !e.altKey && !e.metaKey && (typing ? IN_TEXT : STEER).has(e.key);

const CONTROL = 'button, input, select, summary, a[href], .bars-card';
/** The control the focus goes to when the mouse points at t, or null. A lobby's row stands for its button. Not the fighter
 *  and stage grid (it has its own cursor), and not the gallery (its focused tile is the chosen one, which stays chosen on
 *  the way to its buttons). */
export function pointedControl(t) {
  const el = t?.closest?.(CONTROL) ?? t?.closest?.('.lobbies tbody tr')?.querySelector('button');
  return !el || el.disabled || el.closest('#cs-grid, .gal-tile') ? null : el;
}
