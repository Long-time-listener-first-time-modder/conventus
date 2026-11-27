// Tournament mode screens: list, tournament lobby + bracket, match call. Installed by app.js with its helpers.
import { bracketColumns, roundName, myStatus } from './tournament-view.js';

export function installTournament({ S, H, $, send, esc, go, toast, gameProblem, onScreen, srvRendezvous }) {
  S.tn = null; S.tnList = []; S.tnCall = null; S.tnWant = false; S.tnWatch = null;
  let callTimer = null, specEndTimer = null;

  const wrap = (name, before) => { const orig = H[name]; H[name] = m => { before(m); orig?.(m); }; };

  Object.assign(H, {
    'tn.list'(m) { S.tnList = m.items; renderList(); },
    'tn.state'(m) {
      S.tn = m.tournament;
      if (S.tnWant) { S.tnWant = false; go('tournament'); }
      if (S.screen === 'tournament') render();
      if (S.tnCall && !S.tn.calls?.[S.tnCall.setId]) closeCall();   // the call was answered or timed out
    },
    'tn.call'(m) { S.tnCall = { ...m, until: Date.now() + m.secondsLeft * 1000, sent: false }; openCall(); },
    'tn.left'() { S.tn = null; if (S.screen === 'tournament') go('tournaments'); },
    'tn.dropped'() { toast('You did not check in before the start, so you are not in this tournament.'); },
    // in-game spectating: the server hands out the watched set's match (each game of the set); the bridge replays it
    'sp.start'(m) {
      if (S.tnWatch !== m.setId || S.match) return;
      clearTimeout(specEndTimer);
      if (!S.bridge?.live) { toast('Start SOULCALIBUR VI with the Conventus mod to watch the fight in the game.'); return; }
      S.bridge.send({ ...m, t: 'spectate', me: S.me.id, rendezvous: srvRendezvous() });
      toast('Watching in the game, about 2 seconds behind the players.');
    },
    'sp.end'() {
      // the replay runs a little behind the players and the next game of the set brings a new sp.start; if none
      // comes within a minute, stop the replay
      clearTimeout(specEndTimer);
      specEndTimer = setTimeout(() => S.bridge?.send?.({ t: 'spectate-end' }), 60_000);
    },
    'sp.wait'() { toast('This fight is already well under way. You will watch from the next game of the set.'); },
  });
  wrap('mm.found', closeCall);
  // a match of the set ended: back to the bracket once the series is over (app.js endSeries asks backTarget)
  onScreen('tournaments', () => send({ t: 'tn.list' }));
  onScreen('tournament', () => render());

  // ---------- list ----------
  function renderList() {
    const rows = S.tnList.map(t => `<tr><td>${esc(t.name)}</td><td>${esc(t.host)}</td><td>${t.count}/${t.size}</td>
      <td>${t.state === 'open' ? 'Open' : t.state === 'running' ? 'Running' : 'Finished'}</td>
      <td><button class="btn" data-tn-open="${esc(t.id)}" data-tn-state="${t.state}">${t.state === 'open' ? 'Join' : 'Watch'}</button></td></tr>`).join('');
    $('#tn-rows').innerHTML = rows;
    $('#tn-empty').hidden = S.tnList.length > 0;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-tn-open]');
    if (b) { S.tnWant = true; send({ t: b.dataset.tnState === 'open' ? 'tn.join' : 'tn.watch', id: b.dataset.tnOpen }); }
    const w = e.target.closest('[data-tn-watch]');
    if (w) watchSet(w.dataset.tnWatch);
  });
  $('#tn-refresh').onclick = () => send({ t: 'tn.list' });
  $('#tn-open-create').onclick = () => $('#tn-create-dialog').showModal();
  $('#tn-create-form').onsubmit = e => {
    if (e.submitter?.value !== 'ok') return;
    const f = new FormData(e.target);
    S.tnWant = true;
    send({ t: 'tn.create', name: f.get('name'), size: Number(f.get('size')) });
  };

  // ---------- tournament lobby + bracket ----------
  $('#tn-back').onclick = () => {
    const t = S.tn;
    if (t && t.state === 'open' && t.entrants.some(x => x.id === S.me?.id)) send({ t: 'tn.leave', id: t.id });
    else if (t) send({ t: 'tn.unwatch', id: t.id });
    if (S.tnWatch) { S.tnWatch = null; S.bridge?.send?.({ t: 'spectate-end' }); }
    go('tournaments');
  };
  $('#tn-chat-form').onsubmit = e => {
    e.preventDefault();
    const txt = $('#tn-chat-text').value.trim();
    if (txt && S.tn) send({ t: 'tn.chat', id: S.tn.id, text: txt });
    $('#tn-chat-text').value = '';
  };
  $('#tn-action').onclick = () => {
    const t = S.tn; if (!t) return;
    const st = myStatus(t, S.me?.id);
    if (st.kind === 'spectator' && t.state === 'open') { S.tnWant = true; send({ t: 'tn.join', id: t.id }); }
    else if (st.kind === 'open' && !st.checkedIn) send({ t: 'tn.checkin', id: t.id });
    else if (st.kind === 'called') openCall();
  };
  $('#tn-start').onclick = () => S.tn && send({ t: 'tn.start', id: S.tn.id });

  function statusLine(t, st) {
    if (t.state === 'done') return `Finished. Champion: ${esc(t.names[t.champion] ?? '?')}`;
    return {
      spectator: t.state === 'open' ? 'Join to take part, or stay and watch.' : 'Spectating. Pick a live set to watch it.',
      open: st.checkedIn ? 'Checked in. Waiting for the host to start.' : 'Check in so the host can start with you.',
      called: 'Your match is called. Press Ready.',
      playing: 'Your match is on.',
      waiting: 'Waiting for your next opponent.',
      eliminated: 'You are out. You can stay and watch.',
      champion: 'You won the tournament!',
    }[st.kind];
  }

  function render() {
    const t = S.tn; if (!t) return;
    const me = S.me?.id, st = myStatus(t, me);
    $('#tn-name').textContent = t.name;
    $('#tn-meta').textContent = `${t.entrants.length}/${t.size} · ${t.state === 'open' ? 'Check-in' : t.state === 'running' ? 'Running' : 'Finished'} · double elimination`;
    $('#tn-status').innerHTML = statusLine(t, st);
    $('#tn-entrants').innerHTML = t.entrants.map(e => `<li>${t.seeds?.[e.id] ? `<b>${t.seeds[e.id]}</b> ` : ''}${esc(t.names[e.id] ?? e.id)}${e.id === t.hostId ? ' <span class="pill">host</span>' : ''}${t.state === 'open' ? (e.checkedIn ? ' <span class="ok">✓ checked in</span>' : ' <span class="hint">not checked in</span>') : ''}</li>`).join('');
    const act = $('#tn-action');
    const label = st.kind === 'spectator' && t.state === 'open' ? 'Join' : st.kind === 'open' && !st.checkedIn ? 'Check in' : st.kind === 'called' ? 'Ready' : '';
    act.hidden = !label; act.textContent = label;
    $('#tn-start').hidden = !(t.state === 'open' && t.hostId === me);
    $('#tn-organizer').innerHTML = t.organizer.map(o => `<button class="btn" disabled aria-disabled="true">${esc(o.name)} <small>${esc(o.status)}</small></button>`).join('');
    $('#tn-chat-log').innerHTML = (t.chat ?? []).map(c => `<p><b>${esc(c.name)}</b> ${esc(c.text)}</p>`).join('');
    $('#tn-chat-log').scrollTop = 1e9;
    renderBracket(t, me);
  }

  function setHtml(s, me) {
    const row = p => `<div class="tn-p${p.won ? ' won' : ''}${p.id === me ? ' me' : ''}"><span>${esc(p.name)}</span><b>${p.wins}</b></div>`;
    const tag = s.live ? `<button class="btn tn-live" data-tn-watch="${esc(s.id)}">LIVE · Watch</button>` : s.called ? '<span class="hint">called</span>' : '';
    return `<div class="tn-set${s.live ? ' is-live' : ''}" title="${esc(s.id)} · best of ${s.bestOf}">${row(s.a)}${row(s.b)}${tag}</div>`;
  }
  function renderBracket(t, me) {
    if (t.state === 'open') { $('#tn-bracket').innerHTML = '<p class="empty">The bracket appears when the host starts the tournament.</p>'; return; }
    const c = bracketColumns(t);
    const col = (side, rounds) => rounds.map((r, i) => `<div class="tn-col"><h4>${roundName(side, i + 1, rounds.length)}</h4>${r.filter(s => !s.hidden).map(s => setHtml(s, me)).join('')}</div>`).join('');
    $('#tn-bracket').innerHTML = `<div class="tn-side"><h3>Winners</h3><div class="tn-cols">${col('W', c.W)}</div></div>
      <div class="tn-side"><h3>Losers</h3><div class="tn-cols">${col('L', c.L)}</div></div>
      <div class="tn-side"><h3>Grand final</h3><div class="tn-cols">${c.GF.map(s => `<div class="tn-col"><h4>${roundName('GF', s.id === 'GF2' ? 2 : 1)}</h4>${setHtml(s, me)}</div>`).join('')}</div></div>`;
  }

  function watchSet(setId) {
    if (!S.tn) return;
    S.tnWatch = setId;
    send({ t: 'tn.watch', id: S.tn.id, setId });
    if (!S.bridge?.live) toast('Watching this set in the launcher. Start the game with the Conventus mod to watch the fight itself.');
  }

  // ---------- match call ----------
  function openCall() {
    const c = S.tnCall; if (!c) return;
    const d = $('#tn-call-dialog');
    $('#tn-call-text').textContent = `Your match: vs ${c.opponent?.username ?? '?'} · best of ${c.bestOf}`;
    const btn = $('#tn-call-ready');
    btn.disabled = c.sent; btn.textContent = c.sent ? 'Waiting for your opponent…' : 'Ready';
    if (!d.open) d.showModal();
    setTimeout(() => btn.focus(), 0);
    clearInterval(callTimer);
    const tickCall = () => { $('#tn-call-time').textContent = `${Math.max(0, Math.ceil((c.until - Date.now()) / 1000))} s to answer`; };
    tickCall(); callTimer = setInterval(tickCall, 500);
  }
  function closeCall() { clearInterval(callTimer); S.tnCall = null; const d = $('#tn-call-dialog'); if (d?.open) d.close(); }
  $('#tn-call-ready').onclick = () => {
    const c = S.tnCall; if (!c) return;
    const why = gameProblem(); if (why) { toast(why); return; }
    c.sent = true; send({ t: 'tn.ready', id: c.id }); openCall();
  };
  // controller / arrows: left and right move between the panels and bracket columns as they sit on screen
  // (up and down are the launcher's own list order)
  document.addEventListener('keydown', e => {
    if (S.screen !== 'tournament' || $('dialog[open]') || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const el = document.activeElement;
    if (el?.tagName === 'INPUT' || el?.tagName === 'SELECT') return;
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const box = x => x.getBoundingClientRect();
    const from = el && el !== document.body ? box(el) : { left: 0, right: 0, top: 0, bottom: 0 };
    const cx = (from.left + from.right) / 2, cy = (from.top + from.bottom) / 2;
    let best = null, bestScore = Infinity;
    for (const c of $('#screen-tournament').querySelectorAll('button:not([disabled]), input, summary')) {
      if (c === el || c.offsetParent === null) continue;
      const r = box(c), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
      if ((x - cx) * dir <= 4) continue;
      const score = Math.abs(x - cx) + 2 * Math.abs(y - cy);
      if (score < bestScore) { bestScore = score; best = c; }
    }
    if (best) { e.preventDefault(); best.focus(); }
  });
  $('#tn-call-later').onclick = () => { $('#tn-call-dialog').close(); clearInterval(callTimer); };
}
