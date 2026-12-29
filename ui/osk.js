// SPDX-License-Identifier: MIT
// On-screen keyboard: a controller can type in every text field of the launcher (login, chat, lobby name and password,
// search, server address, report note, theme name). A on a text field opens it; it writes into the field as you type,
// so B (or Esc, or a click outside the keys) closes it without losing anything. Mouse and keyboard work in it too.
//   d-pad / stick / arrows: move   A / Enter / click: press the key   B / Esc: close (the text stays)
//   X / Backspace: delete           Y: space                          LB / RB: move the text cursor
//   Start: done (and sends the field's form where that is what Enter does: login, chat)
import { nearestInDirection, DIRS } from './spatial-nav.js';

export const OSK_PAGES = {
  abc: [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
        ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
        ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '-'],
        ['z', 'x', 'c', 'v', 'b', 'n', 'm', '_', '.', '@']],
  sym: [['!', '?', '#', '$', '%', '&', '*', '(', ')', '='],
        ['+', '/', '\\', ':', ';', ',', "'", '"', '~', '^'],
        ['<', '>', '[', ']', '{', '}', '|', '`', '.', '@']],
};
// the bottom row: [key, label, width in key units]
export const OSK_FUNCS = [['shift', '⇧ Shift', 2], ['sym', '&123', 2], ['space', 'Space', 4], ['left', '◀', 1], ['right', '▶', 1], ['back', '⌫', 2], ['done', 'Done', 2]];

/** Text fields the keyboard types into. */
export function isTextField(el) {
  if (!el || el.disabled || el.readOnly) return false;
  if (el.tagName === 'TEXTAREA') return true;
  return el.tagName === 'INPUT' && ['text', 'password', 'search', 'url', 'email', 'tel', ''].includes(el.type ?? '');
}

/** Capitals now: Shift (the key, or LT held) or caps lock (L3) - both together give small letters, like a keyboard. */
export const oskUpper = st => !!st.caps !== !!(st.shift || st.held);

/** One key on the text: { value, caret, shift, sym, caps, held } -> the new state. max: the field's maxlength (0 = none). */
export function oskApply(st, key, max = 0) {
  let { value, caret, shift, sym, caps = false, held = false } = st;
  caret = Math.min(Math.max(0, caret ?? value.length), value.length);
  const insert = ch => { if (max > 0 && value.length >= max) return; value = value.slice(0, caret) + ch + value.slice(caret); caret += ch.length; };
  if (key === 'shift') shift = !shift;
  else if (key === 'sym') sym = !sym;
  else if (key === 'caps') caps = !caps;
  else if (key === 'space') insert(' ');
  else if (key === 'back') { if (caret > 0) { value = value.slice(0, caret - 1) + value.slice(caret); caret--; } }
  else if (key === 'left') caret = Math.max(0, caret - 1);
  else if (key === 'right') caret = Math.min(value.length, caret + 1);
  else if (typeof key === 'string' && [...key].length === 1) insert(oskUpper({ shift, caps, held }) ? key.toUpperCase() : key);
  return { value, caret, shift, sym, caps, held };
}

/** The field's name for the keyboard's heading. */
function fieldLabel(el) {
  const lab = el.closest('label');
  const own = lab ? [...lab.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').trim() : '';
  return own || el.getAttribute('aria-label') || el.placeholder || 'Text';
}

export function createOsk({ doc = document, onSound = () => {} } = {}) {
  const dlg = doc.createElement('dialog');
  dlg.className = 'frame osk'; dlg.id = 'osk';
  dlg.innerHTML = `<div class="osk-head"><span class="osk-label"></span><div class="osk-text" aria-live="polite"><span class="osk-pre"></span><i class="osk-caret"></i><span class="osk-post"></span></div></div>
    <div class="osk-keys"></div>
    <p class="osk-help">A type · B close · X delete · Y space · LB RB cursor · Start done</p>`;
  doc.body.append(dlg);
  const keysBox = dlg.querySelector('.osk-keys');
  let target = null, st = null;

  function renderKeys() {
    const page = st.sym ? OSK_PAGES.sym : OSK_PAGES.abc;
    const focusedKey = doc.activeElement?.dataset?.k, focusedIdx = [...keysBox.querySelectorAll('.osk-key')].indexOf(doc.activeElement);
    keysBox.innerHTML = page.map(row => `<div class="osk-row">${row.map(k => `<button type="button" class="btn osk-key" data-k="${k === '"' ? '&quot;' : k}">${oskUpper(st) && !st.sym ? k.toUpperCase() : k.replace('&', '&amp;').replace('<', '&lt;')}</button>`).join('')}</div>`).join('')
      + `<div class="osk-row osk-funcs">${OSK_FUNCS.map(([k, label, w]) => `<button type="button" class="btn osk-key osk-fn${(k === 'shift' && (st.shift || st.held || st.caps)) || (k === 'sym' && st.sym) ? ' is-on' : ''}" data-k="${k}" style="flex-grow:${w}">${k === 'sym' && st.sym ? 'abc' : k === 'shift' && st.caps ? '⇪ Caps' : label}</button>`).join('')}</div>`;
    // keep the highlight where it was (a function key by name; a letter by position, the page may have changed)
    const keys = [...keysBox.querySelectorAll('.osk-key')];
    const again = keys.find(b => b.dataset.k === focusedKey && b.classList.contains('osk-fn')) ?? (focusedIdx >= 0 ? keys[Math.min(focusedIdx, keys.length - 1)] : null);
    again?.focus({ preventScroll: true });
  }
  function renderText() {
    const shown = target?.type === 'password' ? '•'.repeat(st.value.length) : st.value;
    dlg.querySelector('.osk-pre').textContent = shown.slice(0, st.caret);
    dlg.querySelector('.osk-post').textContent = shown.slice(st.caret);
  }
  function write() {
    if (!target) return;
    if (target.value !== st.value) {
      target.value = st.value;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
    renderText();
  }
  function press(k, sound = true) {       // sound: false for a mouse click (the launcher's click sound plays)
    if (k === 'done') return close();
    if (k === 'enter') return close(true);
    const was = st;
    st = oskApply(st, k, target?.maxLength > 0 ? target.maxLength : 0);
    if (sound) onSound(k === 'back' ? 'cancel' : 'decide');
    write();
    if (st.shift !== was.shift || st.sym !== was.sym || st.caps !== was.caps) renderKeys();
  }
  function open(el) {
    if (!isTextField(el)) return false;
    target = el;
    let caret = el.value.length; try { if (el.selectionStart != null) caret = el.selectionStart; } catch {}
    st = { value: el.value, caret, shift: false, sym: false, caps: false, held: false };
    dlg.querySelector('.osk-label').textContent = fieldLabel(el);
    renderKeys(); renderText();
    if (!dlg.open) dlg.showModal();
    keysBox.querySelector('.osk-key')?.focus({ preventScroll: true });
    onSound('decide');
    return true;
  }
  /** Close; the text is already in the field. submit: Start / Enter also sends the field's form (login, chat), not a
   *  dialog's form (that would close the dialog as Cancel). */
  function close(submit = false) {
    if (!dlg.open) return;
    const el = target; target = null;
    dlg.close();
    if (!el) return;
    el.focus({ preventScroll: true });
    try { el.setSelectionRange(st.caret, st.caret); } catch {}
    const form = el.form;
    if (submit && form && form.getAttribute('method') !== 'dialog' && el.tagName !== 'TEXTAREA') form.requestSubmit();
  }
  function move(dir) {
    const keys = [...keysBox.querySelectorAll('.osk-key')];
    const cur = keys.indexOf(doc.activeElement);
    if (cur < 0) { keys[0]?.focus(); return; }
    const rects = keys.map((b, i) => (i === cur ? null : b.getBoundingClientRect()));
    let i = nearestInDirection(keys[cur].getBoundingClientRect(), rects, dir, { wrap: true });
    if (i < 0 && (dir === 'left' || dir === 'right')) {     // the row's other end
      const row = [...keys[cur].parentElement.children];
      i = keys.indexOf(dir === 'right' ? row[0] : row[row.length - 1]);
    }
    if (i >= 0 && i !== cur) { keys[i].focus({ preventScroll: true }); onSound('move'); }
  }
  /** A pad button while the keyboard is open (app.js padKey). */
  function padKey(key) {
    if (DIRS[key]) return move(DIRS[key]);
    if (key === 'Enter') { const k = doc.activeElement?.dataset?.k; if (k && dlg.contains(doc.activeElement)) press(k); return; }
    if (key === 'Escape') return close();
    if (key === 'PadX') return press('back');
    if (key === 'PadY') return press('space');
    if (key === 'TabPrev') return press('left');
    if (key === 'TabNext') return press('right');
    if (key === 'PadStart') return close(true);
    if (key === 'PadL3') return press('caps');
  }
  // a click on a key (mouse, or A through padKey above)
  keysBox.addEventListener('click', e => { const b = e.target.closest('.osk-key'); if (b) press(b.dataset.k, false); });
  // a click on the dim area around the keyboard closes it
  dlg.addEventListener('click', e => { if (e.target === dlg) { const r = dlg.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close(); } });
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });   // Esc: our close (focus back on the field)
  // the keyboard: typing goes straight into the field; arrows move over the keys; Enter / Space press the key
  addEventListener('keydown', e => {
    if (!dlg.open || !e.isTrusted) return;
    e.stopPropagation();                                       // the screen behind gets nothing while the keyboard is up
    if (DIRS[e.key]) { e.preventDefault(); move(DIRS[e.key]); return; }
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const k = doc.activeElement?.dataset?.k; if (k && dlg.contains(doc.activeElement)) press(k); return; }
    if (e.key === 'Backspace') { e.preventDefault(); press('back'); return; }
    if (e.key === 'Tab') return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const was = st;                                          // the real keyboard's own case
      st = { ...oskApply({ ...st, shift: false, caps: false, held: false }, e.key, target?.maxLength > 0 ? target.maxLength : 0), shift: was.shift, caps: was.caps, held: was.held };
      write();
    }
  }, { capture: true });

  /** LT held (app.js pollPads, every frame while the keyboard is open): Shift for as long as it is held. */
  function setHeld(on) { if (!st || !!st.held === !!on) return; st = { ...st, held: !!on }; renderKeys(); }

  return { open, close, padKey, setHeld, isOpen: () => dlg.open, element: dlg };
}
