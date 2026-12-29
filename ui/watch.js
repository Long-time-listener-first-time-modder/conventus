// SPDX-License-Identifier: MIT
// The spectator watch view in the launcher: while the game replays a tournament set, the game sits on the left (the game
// mod places its window, hook/dock.inc.c) and this column fills the strip on the right: names + score, the tournament
// chat with its box and emoji picker, Fullscreen and Stop watching. In fullscreen the column hides (the game mod draws a
// chat widget and the names/score bar over the game). The bridge owns the view; this sends spec-view and follows
// spec-view-state. Mouse, keyboard (Tab: switch, Esc: back from fullscreen, H: hide/show the score in fullscreen) and
// pad (d-pad / A; Back and Y are read by the mod).
import { columnCss, stripsCss, skyCss, watchKeys, EMOJI, insertAt } from './watch-view.js';
import { fillEmbers } from './embers.js';
import { emberPlan } from './sky.js';

/** What is being watched (a tournament set or a lobby's game), given to start(): bar() {left, right, sl, sr, ft},
 *  chatHtml(), sendChat(text), seq() (chat lines received), widget, allowSide, stop() (Stop watching), placeholder. */
export function installWatch({ S, $, esc, toast }) {
  const dlg = $('#watch');
  let src = null;
  let view = null;                                   // null = not watching in the game; 'side' | 'full'
  let total = 0;                                     // chat lines seen (the bridge counts new ones while fullscreen)
  let waiting = false;                               // the fight is still loading: VS screen, no column (onWindow)
  let gameOn = false;                                // the game window is in front (side / full / show)
  const vs = $('#watch-vs');
  let vsTimer = null;
  function vsShow(on) {
    waiting = on;
    vs.hidden = !on;
    document.body.classList.toggle('vs-watching', on);   // the launcher's own sky (moon, stars, clouds) shows behind it
    // never a VS screen without end: a fight that does not come on screen in a minute stops the watch (2026-12-11:
    // a rematch round sat hidden for 150 s and looked like a hard lock)
    clearTimeout(vsTimer);
    if (on) vsTimer = setTimeout(() => { if (waiting) src?.stop(); }, 60000);
    if (on) { src.paintVs?.(); vs.classList.remove('vs-in'); void vs.offsetWidth; vs.classList.add('vs-in');
      // embers drifting up in front of the fighters: small ones, and a few big out-of-focus ones close to the eye
      fillEmbers($('#wvs-embers'), emberPlan(46, 1913).map(e => ({ ...e, sz: e.sz * 0.85 })));
      fillEmbers($('#wvs-embers-near'), emberPlan(9, 2207).map(e => ({ ...e, sz: 5 + e.sz * 1.5, d: e.d * 0.8 })), 'near'); $('#wvs-stop').focus({ preventScroll: true }); }
  }

  const msg = () => ({ t: 'spec-view', view, widget: src.widget, total, bar: src.bar() });
  const push = () => { if (view && S.bridge?.live) S.bridge.send(msg()); };

  function place() {                                 // the column's place: what the game leaves (physical px -> CSS px)
    const dpr = devicePixelRatio || 1, zoom = parseFloat(document.documentElement.style.zoom) || 1;
    const c = columnCss(Math.round(innerWidth * dpr), Math.round(innerHeight * dpr), dpr, zoom);
    dlg.style.left = `${c.left}px`; dlg.style.width = `${c.width}px`; dlg.style.height = `${c.height}px`;
    // the strips above / below the game: the name plate goes up there and the hints down there when they fit (an
    // ultrawide screen leaves none: everything stays in the column)
    const s = stripsCss(Math.round(innerWidth * dpr), Math.round(innerHeight * dpr), dpr, zoom);
    const fits = s.top >= 56 && s.bottom >= 56;
    const top = $('#w-top'), bot = $('#w-bottom'), bar = dlg.querySelector('.watch-bar'), hint = $('#w-hint');
    top.hidden = bot.hidden = !fits;
    dlg.classList.toggle('strips', fits);
    if (fits) document.body.style.setProperty('--w-sky', skyCss(s.top * dpr * zoom / Math.round(innerHeight * dpr)));
    if (fits) {
      // the dialog (a framed panel) is their containing block: left of it by the column's offset
      const bx = -c.left - dlg.clientLeft, by = -dlg.clientTop;   // from the dialog's padding box (its borders)
      Object.assign(top.style, { left: `${bx}px`, top: `${by}px`, width: `${s.width}px`, height: `${s.top}px` });
      Object.assign(bot.style, { left: `${bx}px`, top: `${by + s.bottomAt}px`, width: `${s.width}px`, height: `${s.bottom}px` });
      if (bar.parentNode !== top) top.append(bar);
      if (hint.parentNode !== bot) bot.append(hint);
    } else {
      if (bar.parentNode !== dlg) top.after(bar);
      if (hint.parentNode !== dlg) dlg.append(hint);
    }
  }
  function renderOthers() {                         // the other fights here, each with Watch (lobby; none for a tournament)
    const os = src.others?.() ?? [];
    $('#w-others').innerHTML = os.length
      ? `<li class="w-others-h">Also fighting</li>` + os.map(o => `<li><span>${esc(o.a)} <i>vs</i> ${esc(o.b)}</span><button class="btn" type="button" data-w-other="${esc(o.id)}">Watch</button></li>`).join('')
      : '';
  }
  function render() {
    if (!view) return;
    const b = src.bar();
    $('#w-left').textContent = b.left; $('#w-right').textContent = b.right;
    $('#w-score').textContent = `${b.sl} – ${b.sr}`; $('#w-ft').textContent = b.ft ? `First to ${b.ft}` : '';
    $('#w-chat-log').innerHTML = src.chatHtml();
    $('#w-chat-log').scrollTop = 1e9;
    renderOthers();
  }
  function show(v) {
    view = v;
    if (waiting) return;                             // the column opens once the fight is on screen (onWindow)
    dlg.classList.toggle('full', v === 'full');
    dlg.inert = v === 'full';
    if (v === 'full' && dlg.contains(document.activeElement)) document.activeElement.blur();                        // invisible in fullscreen: no hidden button takes the pad's A
    if (v === 'side') { place(); if (!dlg.open) dlg.showModal(); place(); render(); if (!dlg.contains(document.activeElement)) $('#w-full').focus(); }
    if (v === 'full' && !dlg.open) dlg.showModal();  // kept open but invisible: Tab / Esc still reach it
  }

  const api = {
    /** the game started replaying the watched set */
    start(what) {
      src = what;
      total = src.seq();
      $('#w-chat-text').placeholder = src.placeholder ?? 'Say something';
      if (!gameOn) { if (dlg.open) dlg.close(); vsShow(true); }   // loading: the VS screen first, the column after
      show(src.allowSide ? (view ?? 'side') : 'full');
      push();
    },
    /** watching ended (Stop watching, the set is over, a match of mine starts) */
    stop() { view = null; vsShow(false); closePicker(); if (dlg.open) dlg.close(); },
    /** the bridge moved the game window (app.js 'window'): in front = the fight is on screen, hidden = the next one loads */
    onWindow(state) {
      gameOn = ['show', 'side', 'full'].includes(state);
      if (!view) return;
      if (gameOn && waiting) { vsShow(false); show(view); push(); }
      else if (!gameOn && !waiting) { closePicker(); if (dlg.open) dlg.close(); vsShow(true); }
    },
    /** the bridge switched the view (Tab / the widget / Back in the game), or refused it (exclusive fullscreen) */
    onState(v, reason) {
      if (!view) return;
      if (reason === 'exclusive') { api.stop(); toast('The game is in exclusive fullscreen: it starts borderless again after a restart (Options → Game → Apply).'); return; }
      if (v === 'side' && !src.allowSide) { view = 'full'; push(); return; }   // a Stream stays a clean feed
      if (v === 'side' || v === 'full') show(v);
    },
    /** a chat line or a tournament update */
    refresh() { if (!view) return; total = src.seq(); render(); push(); },
    /** what is being watched: 'tournament' | 'lobby' | null */
    get kind() { return view ? src.kind : null; },
    get view() { return view; },
  };

  const toggle = () => { if (!view) return; const next = view === 'side' ? 'full' : 'side'; if (next === 'side' && !src.allowSide) return; show(next); push(); };
  $('#w-full').onclick = toggle;
  $('#w-stop').onclick = () => src?.stop();
  $('#wvs-stop').onclick = () => src?.stop();
  vs.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); src?.stop(); } });   // B / Esc on the VS screen
  $('#w-others').onclick = e => { const b = e.target.closest('[data-w-other]'); if (b) src?.watchOther?.(b.dataset.wOther); };
  $('#w-chat-form').onsubmit = e => { e.preventDefault(); const txt = $('#w-chat-text').value.trim(); if (txt) src?.sendChat(txt); $('#w-chat-text').value = ''; };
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
