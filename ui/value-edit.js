// SPDX-License-Identifier: MIT
// Value controls in the launcher (dropdowns, sliders, colours): left / right change a dropdown or slider at once, up / down move
// on. A colour has a neighbour beside it: A / Enter starts changing it, then left / right step it and A or B ends (pure).

/** What a key does on a focused value control: nav (move focus as usual) | start | step (dir) | confirm | none.
 *  kind: 'select' | 'range' | 'color'; editing: a colour being changed */
export function valueKey(editing, key, kind = 'color') {
  const go = key === 'Enter' || key === ' ', dir = { ArrowLeft: -1, ArrowRight: 1 }[key];
  if (kind !== 'color') return dir ? { action: 'step', dir } : go ? { action: kind === 'select' ? 'confirm' : 'none' } : { action: 'nav' };
  if (!editing) return go ? { action: 'start' } : { action: 'nav' };
  if (dir) return { action: 'step', dir };
  if (go || key === 'Tab' || key === 'Escape') return { action: 'confirm' };
  return { action: 'none' };
}
export const valueKind = el => (el.tagName === 'SELECT' ? 'select' : el.type);

/** Where a dropdown at i of n goes: round past the end, but a held button (repeat) stops there. */
export const stepIndex = (i, n, dir, repeat) => (repeat ? Math.min(n - 1, Math.max(0, i + dir)) : (i + dir + n) % n);

/** A focused control whose value is changed with left / right. */
export const isValueControl = el => !!el && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el.type === 'range' || el.type === 'color')));

/** A mouse press on a dropdown at x: -1 on the left chevron, 1 on the right one, 0 in the middle (opens the list). */
export const chevronSide = (x, left, width, zone = 36) => (x - left < zone ? -1 : left + width - x < zone ? 1 : 0);

/** A direction held on the pad presses again: after 0.38 s, every 0.11 s; a slider runs faster after 1.4 s. held, since: ms */
export const holdRepeats = (held, since, slider) => held > 380 && since >= (slider && held > 1400 ? 45 : 110);
