// The spectator watch view in the launcher: while the game replays a tournament set, the game sits on the left (the game
// mod places its window, hook/dock.inc.c) and this column fills the strip on the right: names + score, the tournament
// chat with its box and emoji picker, Fullscreen and Stop watching. In fullscreen the column hides (the game mod draws a
// chat widget and the names/score bar over the game). The bridge owns the view; this sends spec-view and follows
// spec-view-state. Mouse, keyboard (Tab: switch, Esc: back from fullscreen, H: hide/show the score in fullscreen) and
// pad (d-pad / A; Back and Y are read by the mod).
import { dockLayout, watchBar, watchFor, watchKeys, EMOJI, insertAt } from './watch-view.js';

export function installWatch({ S, $, esc, toast, chatHtml, sendChat, stopWatching }) {
  const dlg = $('#watch');
  let view = null;                                   // null = not watching in the game; 'side' | 'full'
  let total = 0;                                     // chat lines seen (the bridge counts new ones while fullscreen)

  const msg = () => ({ t: 'spec-view', view, widget: watchFor(S.tn, S.me?.id).widget, total, bar: watchBar(S.tn, S.tnWatch) });
  const push = () => { if (view && S.bridge?.live) S.bridge.send(msg()); };

  function place() {                                 // the column's place: what the game leaves (physical px -> CSS px)
    const dpr = devicePixelRatio || 1, L = dockLayout(Math.round(innerWidth * dpr), Math.round(innerHeight * dpr));
    dlg.style.left = `${L.col.x / dpr}px`; dlg.style.width = `${L.col.w / dpr}px`;
  }
  function render() {
    if (!view) return;
    const b = watchBar(S.tn, S.tnWatch);
    $('#w-left').textContent = b.left; $('#w-right').textContent = b.right;
    $('#w-score').textContent = `${b.sl} – ${b.sr}`; $('#w-ft').textContent = `First to ${b.ft}`;
    $('#w-chat-log').innerHTML = chatHtml(S.tn);
    $('#w-chat-log').scrollTop = 1e9;
  }
  function show(v) {
    view = v;
    dlg.classList.toggle('full', v === 'full');
    dlg.inert = v === 'full';
    if (v === 'full' && dlg.contains(document.activeElement)) document.activeElement.blur();                        // invisible in fullscreen: no hidden button takes the pad's A
    if (v === 'side') { place(); if (!dlg.open) dlg.showModal(); render(); if (!dlg.contains(document.activeElement)) $('#w-full').focus(); }
    if (v === 'full' && !dlg.open) dlg.showModal();  // kept open but invisible: Tab / Esc still reach it
  }

  const api = {
    /** the game started replaying the watched set */
    start() {
      total = S.tnChatSeq;
      const f = watchFor(S.tn, S.me?.id);
      show(f.allowSide ? (view ?? 'side') : 'full');
      push();
    },
    /** watching ended (Stop watching, the set is over, a match of mine starts) */
    stop() { view = null; closePicker(); if (dlg.open) dlg.close(); },
    /** the bridge switched the view (Tab / the widget / Back in the game), or refused it (exclusive fullscreen) */
    onState(v, reason) {
      if (!view) return;
      if (reason === 'exclusive') { api.stop(); toast('The game is in exclusive fullscreen: it starts borderless again after a restart (Options → Game → Apply).'); return; }
      if (v === 'side' && !watchFor(S.tn, S.me?.id).allowSide) { view = 'full'; push(); return; }   // a Stream stays a clean feed
      if (v === 'side' || v === 'full') show(v);
    },
    /** a chat line or a tournament update */
    refresh() { total = S.tnChatSeq; render(); push(); },
    get view() { return view; },
  };

  const toggle = () => { if (!view) return; const next = view === 'side' ? 'full' : 'side'; if (next === 'side' && !watchFor(S.tn, S.me?.id).allowSide) return; show(next); push(); };
  $('#w-full').onclick = toggle;
  $('#w-stop').onclick = () => stopWatching();
  $('#w-chat-form').onsubmit = e => { e.preventDefault(); const txt = $('#w-chat-text').value.trim(); if (txt) sendChat(txt); $('#w-chat-text').value = ''; };
  dlg.addEventListener('cancel', e => { e.preventDefault(); if (view === 'full') toggle(); });   // Esc never closes the column
  dlg.addEventListener('keydown', e => {
    if (e.key === 'Escape' && pickerOpen()) { e.preventDefault(); e.stopPropagation(); closePicker(true); return; }
    const a = watchKeys(view, e.key);
    if (a === 'toggle' || (a === 'side' && view === 'full')) { e.preventDefault(); e.stopPropagation(); toggle(); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); }   // B in the column: stays (Stop watching is a button)
  });
  // fullscreen: the column is inert, so Tab / Esc (and the pad's B, sent as Esc) are caught before app.js closes dialogs
  addEventListener('keydown', e => {
    if (view !== 'full') return;
    if (e.key === 'Tab' || e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); toggle(); }
    else if (watchKeys(view, e.key) === 'score') { e.preventDefault(); e.stopImmediatePropagation(); if (S.bridge?.live) S.bridge.send({ t: 'spec-score' }); }
    else if (/^Arrow|^Enter$|^ $/.test(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }   // nothing to move to or press
  }, true);
  addEventListener('resize', () => { if (view === 'side') place(); });

  // ---------- emoji picker (also used by the tournament page's chat) ----------
  let pickFor = null;                                // the text field the picker writes into
  const picker = $('#emoji-picker');
  picker.innerHTML = EMOJI.map(x => `<button type="button" class="emoji" data-emoji="${esc(x)}">${esc(x)}</button>`).join('');
  const pickerOpen = () => !picker.hidden;
  function openPicker(btn, field) {
    pickFor = field;
    btn.closest('form').after(picker);              // under the chat box it belongs to (inside the dialog when watching)
    picker.hidden = false;
    picker.querySelector('.emoji').focus();
  }
  function closePicker(refocus) { if (picker.hidden) return; picker.hidden = true; if (refocus) pickFor?.focus(); }
  picker.addEventListener('click', e => {
    const b = e.target.closest('[data-emoji]'); if (!b || !pickFor) return;
    const f = pickFor, r = insertAt(f.value, f.selectionStart ?? f.value.length, f.selectionEnd ?? f.value.length, b.dataset.emoji, Number(f.maxLength) > 0 ? f.maxLength : 240);
    f.value = r.value; f.setSelectionRange?.(r.caret, r.caret);
  });
  picker.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(true); } });
  document.addEventListener('pointerdown', e => { if (pickerOpen() && !picker.contains(e.target) && !e.target.closest('.emoji-btn')) closePicker(false); });
  for (const btn of document.querySelectorAll('.emoji-btn')) {
    btn.onclick = () => { const f = btn.closest('form').querySelector('input'); if (pickerOpen() && pickFor === f) closePicker(true); else openPicker(btn, f); };
  }
  return api;
}
