// Value controls in the launcher (dropdowns, sliders, colours): the d-pad / arrows move between options like any other
// control; A / Enter starts changing the focused value, then left / right step it and A or B ends editing (pure; the
// value stays as set - the options screens have their own Apply).

/** What a key does on a focused value control: nav (move focus as usual) | start | step (dir) | confirm | none */
export function valueKey(editing, key) {
  if (!editing) return key === 'Enter' || key === ' ' ? { action: 'start' } : { action: 'nav' };
  if (key === 'ArrowLeft') return { action: 'step', dir: -1 };
  if (key === 'ArrowRight') return { action: 'step', dir: 1 };
  if (key === 'Enter' || key === ' ' || key === 'Tab' || key === 'Escape') return { action: 'confirm' };
  return { action: 'none' };
}

/** A focused control whose value is changed with left / right. */
export const isValueControl = el => !!el && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el.type === 'range' || el.type === 'color')));

/** A mouse press on a dropdown at x: -1 on the left chevron, 1 on the right one, 0 in the middle (opens the list). */
export const chevronSide = (x, left, width, zone = 36) => (x - left < zone ? -1 : left + width - x < zone ? 1 : 0);
