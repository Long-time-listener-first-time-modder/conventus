// news.js - Upcoming tournaments: the panel under the profile on the main menu. It shows one announcement at a time and
// moves to the next every few seconds (paused while the pointer or focus is on it), and Announce opens a short form.
// The server (rust-server/core/src/hub/news.rs) keeps them, refuses web addresses, and drops each 6 hours after its start.
import { newsWhen, newsDays, newsStart } from './tournament-view.js';
import { chatText } from './chatfilter.js';
import { lobbyOrigin } from './avatar.js';

const TURN_MS = 7000;

export function installNews({ S, H, $, send, esc, toast, onScreen }) {
  S.news = [];
  let at = 0, timer = null, paused = false, editing = null, supported = true, pending = null;
  const card = $('#news-card');

  const iconHtml = it => it.tournament?.icon
    ? `<img class="tn-icon" src="${esc(`${lobbyOrigin()}/tn-icon/${encodeURIComponent(it.tournament.id)}?v=${encodeURIComponent(it.tournament.icon)}`)}" alt="">` : '';
  function itemHtml(it) {
    const size = it.size ? `${esc(it.size)} players` : '';
    const tn = it.tournament;
    const state = tn ? (tn.state === 'open' ? `${esc(tn.count)}/${esc(tn.size)} joined` : tn.state === 'running' ? 'Running now' : 'Finished') : '';
    const open = tn ? `<button class="btn" type="button" data-news-open="${esc(tn.id)}" data-state="${esc(tn.state)}">${tn.state === 'open' ? 'Join' : 'Watch'}</button>` : '';
    const mine = it.mine ? `<button class="btn" type="button" data-news-edit="${esc(it.id)}">Edit</button><button class="btn" type="button" data-news-remove="${esc(it.id)}">Remove</button>` : '';
    return `<div class="news-item">${iconHtml(it)}<div class="news-text">
      <b class="news-name">${esc(chatText(it.name))}</b>
      <span class="news-when">${esc(newsWhen(it.startsAt))}</span>
      <span class="hint">${[size, state].filter(Boolean).join(' · ')}</span>
      ${it.about ? `<p class="news-about">${esc(chatText(it.about))}</p>` : ''}
      <span class="hint">Announced by ${esc(it.byName)}</span></div>
      ${open || mine ? `<div class="news-btns">${open}${mine}</div>` : ''}</div>`;
  }
  function render() {
    if (!card) return;
    card.hidden = !supported;
    const list = S.news;
    if (at >= list.length) at = 0;
    $('#news-body').innerHTML = list.length ? itemHtml(list[at])
      : '<p class="hint">No tournaments announced yet. Planning one? Announce it here.</p>';
    $('#news-dots').textContent = list.length > 1 ? `${at + 1} / ${list.length}` : '';
    $('#news-prev').hidden = $('#news-next').hidden = list.length < 2;
  }
  function step(d) { if (S.news.length) { at = (at + d + S.news.length) % S.news.length; render(); } }
  function restart() { clearInterval(timer); timer = setInterval(() => { if (!paused && S.screen === 'home' && S.news.length > 1) step(1); }, TURN_MS); }
  if (card) {
    card.addEventListener('pointerenter', () => { paused = true; });
    card.addEventListener('pointerleave', () => { paused = false; });
    card.addEventListener('focusin', () => { paused = true; });
    card.addEventListener('focusout', () => { paused = card.matches(':hover'); });
  }

  H['news.list'] = m => {
    supported = true;
    const cur = S.news[at]?.id;
    S.news = Array.isArray(m.items) ? m.items : [];
    const keep = S.news.findIndex(x => x.id === cur);
    at = keep >= 0 ? keep : 0;
    if (pending && $('#news-dialog').open) { $('#news-dialog').close(); toast(pending); }
    pending = null;
    render();
  };
  // an older lobby server has no news: hide the panel instead of showing an error
  const origErr = H.error;
  H.error = m => {
    if (String(m?.re ?? '').startsWith('news.') && m.code === 'unknown') { supported = false; render(); return; }
    if (m?.re === 'news.submit' && $('#news-dialog').open) { pending = null; $('#news-err').textContent = m.message; return; }
    origErr?.(m);
  };
  onScreen('home', () => { send({ t: 'news.list' }); render(); restart(); });

  $('#news-prev').onclick = () => { step(-1); restart(); };
  $('#news-next').onclick = () => { step(1); restart(); };
  $('#news-body').addEventListener('click', e => {
    const o = e.target.closest('[data-news-open]');
    if (o) { S.tnWant = true; send({ t: o.dataset.state === 'open' ? 'tn.join' : 'tn.watch', id: o.dataset.newsOpen }); return; }
    const r = e.target.closest('[data-news-remove]');
    if (r) { send({ t: 'news.remove', id: r.dataset.newsRemove }); return; }
    const ed = e.target.closest('[data-news-edit]');
    if (ed) openForm(S.news.find(x => x.id === ed.dataset.newsEdit));
  });

  // ---------- the form ----------
  function fillSelects() {
    $('#news-day').innerHTML = newsDays().map(d => `<option value="${d.value}">${esc(d.label)}</option>`).join('');
    const base = new Date(2000, 0, 1);
    $('#news-hour').innerHTML = Array.from({ length: 24 }, (_, h) => {
      base.setHours(h, 0, 0, 0);
      return `<option value="${h}">${esc(base.toLocaleTimeString([], { hour: 'numeric' }))}</option>`;
    }).join('');
  }
  function openForm(item) {
    editing = item ?? null;
    fillSelects();
    const f = $('#news-form');
    f.reset();
    $('#news-err').textContent = '';
    const d = item ? new Date(item.startsAt) : new Date(Date.now() + 86_400_000);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    f.elements.name.value = item?.name ?? '';
    f.elements.about.value = item?.about ?? '';
    if ([...$('#news-day').options].some(o => o.value === day)) f.elements.day.value = day;
    f.elements.hour.value = String(item ? d.getHours() : 19);
    f.elements.minute.value = String(item ? Math.floor(d.getMinutes() / 15) * 15 : 0).padStart(2, '0');
    f.elements.size.value = String(item?.size ?? 0);
    // link the tournament you run on this server (Creator, acting Creator or Mod), so the news has Join / Watch
    const t = S.tn, me = S.me?.id;
    const mine = t && t.state !== 'done' && (t.hostId === me || t.acting === me || (t.roles?.mods ?? []).includes(me));
    $('#news-link-row').hidden = !mine;
    if (mine) { $('#news-link-text').textContent = `Link my tournament: ${t.name}`; f.elements.link.checked = !!item?.tournament || !item; }
    $('#news-dialog-title').textContent = item ? 'Change the announcement' : 'Announce a tournament';
    const dlg = $('#news-dialog');
    if (!dlg.open) dlg.showModal();
    setTimeout(() => f.elements.name.focus(), 0);
  }
  $('#news-add').onclick = () => openForm(null);
  $('#news-form').onsubmit = e => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const f = new FormData(e.target);
    const startsAt = newsStart(f.get('day'), f.get('hour'), f.get('minute'));
    if (startsAt < Date.now()) { $('#news-err').textContent = 'That time has already passed today. Pick a later one.'; return; }
    const msg = { t: 'news.submit', name: String(f.get('name') ?? '').trim(), startsAt, size: Number(f.get('size')) || 0, about: String(f.get('about') ?? '').trim() };
    if (editing) msg.id = editing.id;
    if (!$('#news-link-row').hidden && f.get('link') === 'on' && S.tn) msg.tournamentId = S.tn.id;
    $('#news-err').textContent = '';
    pending = editing ? 'Announcement changed.' : 'Announced. It shows on the main menu for everyone on this server.';
    send(msg);   // the server answers with the new list (news.list, closes the form) or an error (shown in the form)
  };
  $('#news-cancel').onclick = () => $('#news-dialog').close();
  render();
}
