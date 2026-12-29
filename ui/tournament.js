// SPDX-License-Identifier: MIT
// Tournament mode screens: list, tournament lobby + bracket, match call. Installed by app.js with its helpers.
import { bracketColumns, roundName, myStatus, tagLabel, panels, roleMenu, people, creationSetting, followSet, obsState,
  applyDelta, applyMe, isBig, roundCount, liveRound, searchSets, filterPeople, boardCards, lockedForMe, roleGuide, bracketExport } from './tournament-view.js';
import { installWatch } from './watch.js';
import { watchBar, watchFor, fightQueue } from './watch-view.js';
import { chatText } from './chatfilter.js';
import { avatarHtml, lobbyOrigin } from './avatar.js';
import { installCommentary } from './commentary.js';

export function installTournament({ S, H, $, send, esc, go, toast, gameProblem, onScreen, srvRendezvous }) {
  S.tn = null; S.tnList = []; S.tnCall = null; S.tnWant = false; S.tnWatch = null; S.tnPanel = 'players';
  S.tnChatSeq = 0;                                   // chat lines received (the bridge counts the unread ones from it)
  // the watch view: the chat column beside the spectated game, or fullscreen (watch.js)
  const watch = installWatch({ S, $, esc, toast });
  S.watch = watch;                                   // the lobby's Watch uses the same column (app.js)
  // commentary: the Commentary tab (commentators, Stream Techs) and the volume in the watch column (commentary.js)
  const comm = S.commentary = installCommentary({ S, $, esc, toast, send, srvRendezvous });
  const tnFights = fightQueue();                     // the game on screen and the set's next ones that wait for it
  let tnBar = null;                                  // the score as it was when the game on screen began (no spoiler)
  const tnSrc = {
    kind: 'tournament', placeholder: 'Say something to the tournament',
    bar: () => tnBar ?? watchBar(S.tn, S.tnWatch), chatHtml: () => chatHtml(S.tn), seq: () => S.tnChatSeq,
    sendChat: txt => { if (S.tn) send({ t: 'tn.chat', id: S.tn.id, text: txt }); },
    get widget() { return watchFor(S.tn, S.me?.id).widget; }, get allowSide() { return watchFor(S.tn, S.me?.id).allowSide; },
    stop: () => stopWatching(),
  };
  S.onSpecViewState = (v, reason) => watch.onState(v, reason);
  S.watchStop = () => { if (!watch.view) return; if (watch.kind === 'tournament') { clearTimeout(specEndTimer); tnFights.clear(); tnBar = null; S.tnWatch = null; comm.watchStop(); } watch.stop(); };   // the bridge ends the replay itself
  const pushSpecChat = () => { if (watch.kind === 'tournament') watch.refresh(); };
  function stopWatching() {
    clearTimeout(specEndTimer); tnFights.clear(); tnBar = null;
    if (S.tnWatch && S.tn) send({ t: 'tn.watch', id: S.tn.id });   // still watching the tournament, not this set
    S.tnWatch = null; comm.watchStop(); watch.stop(); S.bridge?.send?.({ t: 'spectate-end' });
  }
  let callTimer = null, specEndTimer = null;

  let tnSet = null;                                  // the set of the game on screen
  function playTnFight({ m, bar }) {
    clearTimeout(specEndTimer);
    tnSet = m.setId; tnBar = bar;
    S.bridge.send({ ...m, t: 'spectate', me: S.me.id, rendezvous: srvRendezvous() });
    watch.start(tnSrc);
    comm.watchStart();                               // the commentary in this game: on at 70 % for viewers
  }
  /** The set's next game, which waited for the replay on screen, starts now (false = none waits). */
  S.watchNext = () => {
    const nx = watch.kind === 'tournament' ? tnFights.take() : null;
    if (!nx) return false;
    playTnFight(nx.msg);
    if (nx.over) S.bridge?.send?.({ t: 'spec-final', matchId: nx.id });
    return true;
  };
  /** The replay has played out: the next game of the set; if none comes within a minute, stop the replay. */
  S.onTnSpecDone = () => {
    if (watch.kind !== 'tournament' || S.watchNext()) return;
    tnBar = null; watch.refresh();
    clearTimeout(specEndTimer);
    specEndTimer = setTimeout(() => { if (watch.kind !== 'tournament') return; watch.stop(); S.bridge?.send?.({ t: 'spectate-end' }); }, 60_000);
  };

  const syncAsked = {};
  function onTn(t) {
    S.tn = t;
    const f = followSet(S.tn);                      // a Stream / Commentator follows the set on stream in the game
    if (f && S.tnWatch !== f) S.tnWatch = f;
    pushSpecChat();                                 // the Stream Tech may have switched this Stream's chat
    comm.onState(S.tn);                             // who receives the commentary, who is on air
    // the Stream Tech's launcher keeps its OBS overlay page current on every update, on any screen
    if ((S.tn.me?.roles ?? []).includes('tech') && S.bridge?.live) S.bridge.send({ t: 'obs', state: obsState(S.tn, S.tn.name) });
    if (S.tnWant) { S.tnWant = false; go('tournament'); }
    if (S.screen === 'tournament') render();
    if (S.tnCall && !S.tn.calls?.[S.tnCall.setId]) closeCall();   // the call was answered or timed out
  }

  const wrap = (name, before) => { const orig = H[name]; H[name] = m => { before(m); orig?.(m); }; };

  Object.assign(H, {
    'tn.list'(m) { S.tnList = m.items; renderList(); },
    'tn.state'(m) { onTn(m.tournament); },
    // big tournaments: only what changed (tn.delta), and the viewer's own roles / staff data (tn.me)
    'tn.delta'(m) {
      const n = applyDelta(S.tn, m);
      if (n) { onTn(n); return; }
      // another tournament, or an update missed: ask for the whole one (at most once a second per tournament)
      if (Date.now() - (syncAsked[m.id] ?? 0) > 1000) { syncAsked[m.id] = Date.now(); send({ t: 'tn.sync', id: m.id }); }
    },
    'tn.me'(m) { const n = applyMe(S.tn, m); if (n) onTn(n); },
    'tn.rtc'(m) { comm.onRtc(m); },                 // commentary voice signalling (commentary.js)
    'tn.voiceKey'(m) { comm.onVoiceKey(m); },
    'tn.call'(m) { S.tnCall = { ...m, until: Date.now() + m.secondsLeft * 1000, sent: false }; openCall(); },
    'tn.left'(m) {
      if (m.reason === 'kicked') toast('An organizer removed you from the tournament.');
      if (m.reason === 'dropped') toast('You dropped out. Your sets go to your opponents.');
      comm.stop(); S.tn = null; if (S.screen === 'tournament') go('tournaments');
    },
    // a chat line: just that line, not the whole tournament (tournament roles)
    'tn.line'(m) {
      if (!S.tn || S.tn.id !== m.id) return;
      S.tn.chat = [...(S.tn.chat ?? []), m.line].slice(-50);
      S.tnChatSeq++;
      if (S.screen === 'tournament') renderChat(S.tn);
      pushSpecChat();
    },
    'tn.dropped'() { toast('You did not check in before the start, so you are not in this tournament.'); },
    // in-game spectating: the server hands out the watched set's match (each game of the set); the bridge replays it
    'sp.start'(m) {
      if (m.lobbyId) return S.onLobbySpec?.('start', m);       // a lobby's game (app.js)
      if (S.tnWatch !== m.setId || S.match) return;
      if (!S.bridge?.live) { toast('Start SOULCALIBUR VI with the Conventus mod to watch the fight in the game.'); return; }
      const follows = watch.kind === 'tournament' && tnSet === m.setId;
      if (tnFights.offer(m.matchId, { m, bar: watchBar(S.tn, m.setId) }, follows) === 'wait') return;
      playTnFight({ m, bar: watchBar(S.tn, m.setId) });
      toast('Watching in the game, a little behind the players.');
    },
    'sp.end'(m) {
      if (watch.kind === 'lobby') return S.onLobbySpec?.('end', m);
      // over for the players; the replay is behind them: the bridge says when it has played out (spec-done)
      if (tnFights.end(m.matchId)) S.bridge?.send?.({ t: 'spec-final', matchId: m.matchId });
    },
    'sp.wait'(m) { if (m.lobbyId) return S.onLobbySpec?.('wait', m); toast('This fight is already well under way. You will watch from the next game of the set.'); },
  });
  wrap('mm.found', closeCall);
  wrap('error', m => { if (m.re === 'tn.code' || m.re === 'tn.join') S.tnWant = false; });
  // a match of the set ended: back to the bracket once the series is over (app.js endSeries asks backTarget)
  onScreen('tournaments', () => send({ t: 'tn.list' }));
  onScreen('tournament', () => render());

  // ---------- list ----------
  function renderList() {
    const icon = t => t.icon ? `<img class="tn-icon" src="${esc(`${lobbyOrigin()}/tn-icon/${encodeURIComponent(t.id)}?v=${encodeURIComponent(t.icon)}`)}" alt="">` : '';
    const rows = S.tnList.map(t => `<tr><td class="tn-name-cell">${icon(t)}${esc(t.name)}${t.size >= 50 ? ' <span class="pill">Large</span>' : ''}</td><td>${esc(t.host)}</td><td>${esc(t.count)}/${esc(t.size)}</td>
      <td>${t.state === 'open' ? 'Open' : t.state === 'running' ? 'Running' : 'Finished'}</td>
      <td><button class="btn" data-tn-open="${esc(t.id)}" data-tn-state="${esc(t.state)}">${t.state === 'open' ? 'Join' : 'Watch'}</button></td></tr>`).join('');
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
  $('#tn-code-form').onsubmit = e => {
    e.preventDefault();
    const code = $('#tn-code').value.trim();
    if (!code) return;
    S.tnWant = true; send({ t: 'tn.code', code }); $('#tn-code').value = '';
  };
  $('#tn-open-create').onclick = () => $('#tn-create-dialog').showModal();
  $('#tn-create-form').onsubmit = e => {
    if (e.submitter?.value !== 'ok') return;
    const f = new FormData(e.target);
    S.tnWant = true;
    send({ t: 'tn.create', name: f.get('name'), size: Number(f.get('size')), private: f.get('private') === 'on', allowCreations: f.get('allowCreations') === 'on' });
  };

  // ---------- tournament lobby + bracket ----------
  $('#tn-back').onclick = () => {
    const t = S.tn;
    if (t && t.state === 'open' && t.entrants.some(x => x.id === S.me?.id)) send({ t: 'tn.leave', id: t.id });
    else if (t) send({ t: 'tn.unwatch', id: t.id });
    if (S.tnWatch) { S.tnWatch = null; tnFights.clear(); tnBar = null; watch.stop(); S.bridge?.send?.({ t: 'spectate-end' }); }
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
  // drop out of a running cup: press twice (the first press asks), like the organizer's Disqualify
  let dropArmed = 0, dropTimer = null;
  $('#tn-drop').onclick = () => {
    if (!S.tn) return;
    if (Date.now() - dropArmed > 4000) {
      dropArmed = Date.now(); $('#tn-drop').textContent = 'Press again to drop out';
      clearTimeout(dropTimer); dropTimer = setTimeout(() => { dropArmed = 0; $('#tn-drop').textContent = 'Drop out'; }, 4000);
      return;
    }
    clearTimeout(dropTimer); dropArmed = 0; $('#tn-drop').textContent = 'Drop out';
    send({ t: 'tn.leave', id: S.tn.id });
  };
  // created fighters: the host's switch (before the start); everyone else sees the setting
  $('#tn-cr').onchange = e => { if (S.tn) send({ t: 'tn.settings', id: S.tn.id, allowCreations: e.target.checked }); };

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
    $('#tn-meta').textContent = `${t.entrants.length}/${t.size} · ${t.state === 'open' ? 'Check-in' : t.state === 'running' ? 'Running' : 'Finished'}${t.paused ? ' · PAUSED' : ''}${t.private ? ' · invite only' : ''} · double elimination`;
    $('#tn-status').innerHTML = statusLine(t, st);
    renderPeople(t, me);
    renderRoles(t, me);
    const act = $('#tn-action');
    const label = st.kind === 'spectator' && t.state === 'open' ? 'Join' : st.kind === 'open' && !st.checkedIn ? 'Check in' : st.kind === 'called' ? 'Ready' : '';
    act.hidden = !label; act.textContent = label;
    $('#tn-start').hidden = !(t.state === 'open' && t.hostId === me);
    $('#tn-drop').hidden = !(t.state === 'running' && ['called', 'playing', 'waiting'].includes(st.kind));
    const cs = creationSetting(t, me);
    $('#tn-cr').checked = cs.on; $('#tn-cr').disabled = !cs.canToggle; $('#tn-cr-text').textContent = cs.text;
    renderTabs(t);
    if (t.staff) renderOrganizer(t, me);
    if (t.crew) renderCrew(t);
    renderStreamPanel(t);
    renderChat(t);
    renderBracket(t, me);
    if ($('#tn-person-dialog').open) openPerson(personId);
    if ($('#tn-set-dialog').open) openSet(setId, true);
  }

  // ---------- tournament roles: tags, tabs, organizer and crew panels ----------
  const tag = x => x && x !== 'spectator' && x !== 'player' ? `<span class="tn-tag ${esc(x)}">${esc(tagLabel(x))}</span>` : '';
  const nm = (t, id) => esc(t.names?.[id] ?? id ?? '?');
  const chatHtml = t => (t?.chat ?? []).map(c => `<p class="chat-line${c.tag === 'system' ? ' sys' : ''}">${tag(c.tag)}<b>${esc(c.name)}</b> ${esc(c.tag === 'system' ? c.text : chatText(c.text))}</p>`).join('');
  S.onChatFilter = () => { if (S.tn) renderChat(S.tn); };      // Options > Filter chat switched (app.js)
  function renderChat(t) {
    $('#tn-chat-log').innerHTML = chatHtml(t);
    $('#tn-chat-log').scrollTop = 1e9;
  }
  function renderTabs(t) {
    const list = panels(t);
    if (!list.includes(S.tnPanel)) S.tnPanel = 'players';
    const label = { players: 'Players', organizer: 'Organizer', crew: 'Stream crew', stream: 'Stream', commentary: 'Commentary' };
    $('#tn-tabs').innerHTML = list.length > 1 ? list.map(p => `<button class="btn" role="tab" data-tn-tab="${p}" aria-selected="${p === S.tnPanel}">${label[p]}</button>`).join('') : '';
    for (const p of ['players', 'organizer', 'crew', 'stream', 'commentary']) $(`#tn-panel-${p}`).hidden = p !== S.tnPanel;
    if (S.tnPanel === 'commentary') { comm.render(); comm.listMics(); }
  }
  // "Your role": each role the viewer holds, what it is for, and a button to the tab with its tools
  function renderRoles(t, me) {
    const list = roleGuide(t, me), tabs = panels(t);
    $('#tn-roles').innerHTML = list.map(g => `<div class="tn-role">${g.tag === 'player' || g.tag === 'spectator' ? `<b>${esc(g.title)}</b>` : tag(g.tag)}
      <span class="hint">${esc(g.text)}</span>${g.tab && tabs.includes(g.tab) && S.tnPanel !== g.tab ? ` <button class="btn" data-tn-tab="${g.tab}">Open tools</button>` : ''}</div>`).join('');
  }
  function renderStreamPanel(t) {
    if (!(t.me?.roles ?? []).includes('stream')) return;
    const s = (t.sets ?? []).find(x => x.id === t.streamSet);
    $('#tn-stream-now').innerHTML = s ? `On stream now: <b>${nm(t, s.a)}</b> vs <b>${nm(t, s.b)}</b> <span class="hint">${esc(s.id)}</span>`
      : 'No set is on stream yet. Your game starts watching when the Stream Tech puts one on.';
    $('#tn-stream-chat').textContent = `Chat in your game window: ${(t.streamChat ?? []).includes(S.me?.id) ? 'on' : 'off'}. The Stream Tech decides.`;
  }
  function renderPeople(t, me) {
    const staff = !!t.staff;
    const all = people(t), q = $('#tn-people-q');
    q.hidden = all.length <= 24;
    const { shown, total } = filterPeople(all, q.hidden ? '' : q.value, 120);
    const more = $('#tn-people-more');
    more.hidden = total <= shown.length;
    more.textContent = `Showing ${shown.length} of ${total}. Type a name to find someone.`;
    $('#tn-entrants').innerHTML = shown.map(p => {
      const e = t.entrants.find(x => x.id === p.id);
      const seed = t.seeds?.[p.id] ? `<b>${esc(t.seeds[p.id])}</b> ` : '';
      const check = e && t.state === 'open' ? (e.checkedIn ? ' <span class="ok">✓</span>' : ' <span class="hint">not checked in</span>') : '';
      const dq = (t.dq ?? []).includes(p.id) ? ' <span class="hint">disqualified</span>' : '';
      const menu = (roleMenu(t, me, p.id).length || (staff && p.id !== me && p.id !== t.hostId)) ? ` <button class="btn" data-tn-person="${esc(p.id)}" aria-label="Roles and tools for ${esc(p.name)}">…</button>` : '';
      return `<li>${seed}${p.tags.map(tag).join('')}${avatarHtml(p, 'sm')}${esc(p.name)}${check}${dq}${menu}</li>`;
    }).join('');
  }
  function renderOrganizer(t, me) {
    const boss = t.hostId === me || t.acting === me;
    $('#tn-public').hidden = !boss;
    $('#tn-public').textContent = t.private ? 'Go public' : 'Make invite only';
    $('#tn-pause').hidden = t.state !== 'running';
    $('#tn-pause').textContent = t.paused ? 'Resume' : 'Pause';
    $('#tn-invites').innerHTML = (t.staff.invites ?? []).map(i => `<li><code>${esc(i.code)}</code> <span class="hint">${esc(i.used)}/${esc(i.uses)} used</span>
      <button class="btn" data-tn-copy="${esc(i.code)}">Copy</button><button class="btn" data-tn-revoke="${esc(i.code)}">Revoke</button></li>`).join('') || '<li class="hint">No codes yet.</li>';
    // the sets a Mod works on: running ones first; finished ones too when found by name or set id (a 500-player
    // bracket has a thousand)
    const sq = $('#tn-sets-q').value.trim().toLowerCase();
    const real = (t.sets ?? []).filter(s => s.a && s.b && s.a !== 'BYE' && s.b !== 'BYE');
    const hit = s => !sq || s.id.toLowerCase() === sq || [s.a, s.b].some(id => (t.names?.[id] ?? '').toLowerCase().includes(sq));
    const running = real.filter(s => (s.state === 'called' || s.state === 'playing') && hit(s));
    const finished = real.filter(s => s.state === 'done' && s.side !== 'GF' && hit(s) && (sq || real.length <= 64));
    const live = [...running, ...finished].slice(0, 60);
    $('#tn-sets-h').hidden = $('#tn-sets').hidden = $('#tn-sets-q').hidden = t.state !== 'running';
    $('#tn-sets-more').hidden = t.state !== 'running' || running.length + finished.length <= live.length;
    $('#tn-sets-more').textContent = `Showing ${live.length} of ${running.length + finished.length}. Type a name or a set (W2-3) to find it.`;
    $('#tn-sets').innerHTML = live.map(s => `<li><button class="btn" data-tn-set="${esc(s.id)}">${esc(s.id)}</button> ${nm(t, s.a)} ${esc(s.wins?.[s.a] ?? 0)}–${esc(s.wins?.[s.b] ?? 0)} ${nm(t, s.b)} <span class="hint">${s.state === 'done' ? 'done' : esc(s.state)}</span></li>`).join('');
    const order = seedOrder(t);
    $('#tn-seeds-h').hidden = $('#tn-seeds').hidden = t.state !== 'open';
    $('#tn-seeds-more').hidden = t.state !== 'open' || order.length <= 32;
    $('#tn-seeds-more').textContent = `Top 32 shown. Set anyone's seed from the … beside their name on the Players tab.`;
    $('#tn-seeds').innerHTML = order.slice(0, 32).map((id, i) => `<li><b>${i + 1}</b> ${nm(t, id)}${i ? ` <button class="btn" data-tn-seed-up="${i}" aria-label="Move ${nm(t, id)} up">↑</button>` : ''}</li>`).join('');
    $('#tn-log').innerHTML = (t.staff.log ?? []).slice(-15).reverse().map(l => {
      const when = new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const target = l.target && (t.names?.[l.target] ?? l.target);
      return `<li>${when} ${l.by ? nm(t, l.by) : 'Server'}: ${esc(l.action)}${target ? ' ' + esc(target) : ''}</li>`;
    }).join('');
    // the icon: tournaments of 50 players or more (the server checks the size and the role too)
    const iconOk = (t.size ?? 0) >= 50;
    $('#tn-icon-box').hidden = !iconOk;
    if (iconOk) {
      const img = $('#tn-icon-preview');
      img.hidden = !t.icon;
      if (t.icon) img.src = `${lobbyOrigin()}/tn-icon/${encodeURIComponent(t.id)}?v=${encodeURIComponent(t.icon)}`;
      $('#tn-icon-remove').hidden = !t.icon;
    }
    $('#tn-organizer').innerHTML = (t.organizer ?? []).filter(o => o.status !== 'Ready').map(o => `<button class="btn" disabled aria-disabled="true">${esc(o.name)} <small>${esc(o.status)}</small></button>`).join('');
  }
  const seedOrder = t => {
    const ids = t.entrants.map(e => e.id), manual = (t.manualSeeds ?? []).filter(id => ids.includes(id));
    return [...manual, ...ids.filter(id => !manual.includes(id))];
  };
  function renderCrew(t) {
    const r = t.roles ?? {};
    const crew = [...(r.streams ?? []).map(id => ['stream', id]), ...(r.commentators ?? []).map(id => ['commentator', id])];
    const chatOn = id => (t.streamChat ?? []).includes(id);
    $('#tn-crew').innerHTML = crew.map(([k, id]) => `<li>${tag(k)}${nm(t, id)}${k === 'stream' ? ` <button class="btn" data-tn-streamchat="${esc(id)}" data-on="${chatOn(id) ? 0 : 1}" title="The chat in this Stream's game window">Chat in game: ${chatOn(id) ? 'on' : 'off'}</button>` : ''}</li>`).join('') || '<li class="hint">No Streams or Commentators yet. Use … on the Players tab.</li>';
    // the multiview board: every running set's players, seeds, score, state; close (both at match point) and upset flags
    const pl = p => `${p.seed ? `<span class="hint">#${esc(p.seed)}</span> ` : ''}${esc(p.name)} <b>${esc(p.wins)}</b>`;
    const board = boardCards(t, 24);
    $('#tn-stream-more').hidden = board.total <= board.shown.length;
    $('#tn-stream-more').textContent = `Showing ${board.shown.length} of ${board.total} running sets: the one on stream, close ones, upsets, then the top seeds.`;
    $('#tn-stream-sets').innerHTML = board.shown.map(c => `<li class="tn-card${c.onStream ? ' on-stream' : ''}">
      <div class="tn-card-h"><b>${esc(c.id)}</b> ${esc(c.round)} <span class="hint">${esc(c.state)}</span>${c.close ? ' <span class="tn-flag">Close</span>' : ''}${c.upset ? ' <span class="tn-flag">Upset</span>' : ''}</div>
      <div>${pl(c.a)}</div><div>${pl(c.b)}</div>
      ${c.onStream ? '<span class="tn-tag stream">On stream</span>' : `<button class="btn" data-tn-stream="${esc(c.id)}">Put on stream</button>`}</li>`).join('') || '<li class="hint">No set is running.</li>';
    // OBS tools: the Stream Tech only (their launcher serves the overlay page and keeps it current)
    const tech = (t.me?.roles ?? []).includes('tech');
    $('#tn-obs').hidden = !tech;
    if (tech) {
      $('#tn-obs-url').textContent = `${location.origin.startsWith('http://127.0.0.1') || location.origin.startsWith('http://localhost') ? location.origin : 'http://127.0.0.1:7462'}/obs.html`;
    }
  }

  // person: roles to give or take, and (staff) kick / disqualify / mute
  let personId = null, setId = null, armed = null;
  function openPerson(id) {
    const t = S.tn; if (!t) return;
    personId = id;
    const me = S.me?.id, p = people(t).find(x => x.id === id) ?? { id, name: t.names?.[id] ?? id, tags: ['spectator'] };
    $('#tn-person-name').textContent = p.name;
    $('#tn-person-tags').textContent = p.tags.map(tagLabel).join(' · ');
    $('#tn-person-roles').innerHTML = roleMenu(t, me, id).map(r => `<button class="btn" data-tn-role="${r.role}" data-on="${!r.on}">${r.on ? 'Remove' : 'Make'} ${esc(tagLabel(r.role))}</button>`).join('');
    const tools = [];
    if (t.staff && id !== t.hostId && id !== me) {
      const inIt = t.entrants.some(e => e.id === id);
      if (t.state === 'open' && inIt) tools.push(['kick', 'Kick']);
      if (t.state === 'running' && inIt && !(t.dq ?? []).includes(id)) tools.push(['dq', 'Disqualify']);
      tools.push((t.staff.muted ?? []).includes(id) ? ['unmute', 'Unmute'] : ['mute', 'Mute in chat']);
    }
    const seedRow = t.staff && t.state === 'open' && t.entrants.some(e => e.id === id)
      ? `<label class="tn-seed-row">Seed <input type="number" id="tn-person-seed" min="1" max="${t.entrants.length}" value="${seedOrder(t).indexOf(id) + 1}"></label><button class="btn" data-tn-tool="seed">Set seed</button>` : '';
    $('#tn-person-tools').innerHTML = tools.map(([k, l]) => `<button class="btn" data-tn-tool="${k}">${armed === k + id ? `Press again: ${l.toLowerCase()}` : l}</button>`).join('') + seedRow;
    const d = $('#tn-person-dialog'); if (!d.open) { d.showModal(); setTimeout(() => d.querySelector('.btn')?.focus(), 0); }
  }
  $('#tn-person-close').onclick = () => { armed = null; $('#tn-person-dialog').close(); };
  $('#tn-person-roles').onclick = e => {
    const b = e.target.closest('[data-tn-role]'); if (!b || !S.tn) return;
    send({ t: 'tn.role', id: S.tn.id, player: personId, role: b.dataset.tnRole, on: b.dataset.on === 'true' });
  };
  $('#tn-person-tools').onclick = e => {
    const b = e.target.closest('[data-tn-tool]'); if (!b || !S.tn) return;
    const k = b.dataset.tnTool;
    if (k === 'seed') {
      const o = seedOrder(S.tn).filter(x => x !== personId);
      const n = Math.max(1, Math.min(o.length + 1, Math.round(Number($('#tn-person-seed').value) || 1)));
      o.splice(n - 1, 0, personId);
      send({ t: 'tn.mod', id: S.tn.id, tool: 'seeds', order: o });
      return;
    }
    if ((k === 'kick' || k === 'dq') && armed !== k + personId) { armed = k + personId; openPerson(personId); return; }   // press twice
    armed = null;
    if (k === 'mute' || k === 'unmute') send({ t: 'tn.mod', id: S.tn.id, tool: 'mute', player: personId, on: k === 'mute' });
    else { send({ t: 'tn.mod', id: S.tn.id, tool: k, player: personId }); $('#tn-person-dialog').close(); }
  };

  // set: score, winner, re-call, extra time
  function openSet(id, keep) {
    const t = S.tn; const s = t?.sets?.find(x => x.id === id); if (!s) return;
    setId = id;
    const need = Math.ceil(s.bestOf / 2), running = s.state === 'called' || s.state === 'playing';
    $('#tn-set-title').textContent = `${s.id} · best of ${s.bestOf}${s.state === 'done' ? ' · finished' : ''}`;
    $('#tn-set-a-name').textContent = t.names?.[s.a] ?? s.a; $('#tn-set-b-name').textContent = t.names?.[s.b] ?? s.b;
    for (const [k, p] of [['a', s.a], ['b', s.b]]) {
      const inp = $(`#tn-set-${k}`); inp.max = need; inp.disabled = !running;
      if (!keep) inp.value = s.wins?.[p] ?? 0;
    }
    const locked = lockedForMe(t, s, S.me?.id);
    const tools = locked ? [] : running ? [['score', 'Save score'], ['recall', 'Re-call'], ...(t.calls?.[s.id] ? [['extend', '+2 minutes']] : [])]
      : s.state === 'done' && s.side !== 'GF' ? [['winA', `Give set to ${t.names?.[s.a] ?? s.a}`], ['winB', `Give set to ${t.names?.[s.b] ?? s.b}`]].filter(([k]) => (k === 'winA' ? s.a : s.b) !== s.winner) : [];
    const html = tools.map(([k, l]) => `<button class="btn" data-tn-settool="${k}">${esc(l)}</button>`).join('')
      || `<p class="hint">${locked ? 'You play in this set, so another organizer changes it.' : 'Nothing to change here.'}</p>`;
    if (locked) for (const k of ['a', 'b']) $(`#tn-set-${k}`).disabled = true;
    const box = $('#tn-set-tools'), changed = box.dataset.html !== html;   // compare our own string (innerHTML is normalised)
    if (changed) { box.innerHTML = html; box.dataset.html = html; }
    const d = $('#tn-set-dialog');
    if (!d.open) { d.showModal(); setTimeout(() => d.querySelector('input:not([disabled]), .btn')?.focus(), 0); }
    else if (changed) setTimeout(() => $('#tn-set-close').focus(), 0);   // the tools changed: never leave focus on one a second press would use
  }
  $('#tn-set-close').onclick = () => $('#tn-set-dialog').close();
  $('#tn-set-tools').onclick = e => {
    const b = e.target.closest('[data-tn-settool]'); const t = S.tn; if (!b || !t) return;
    const s = t.sets.find(x => x.id === setId); const k = b.dataset.tnSettool;
    if (k === 'score') send({ t: 'tn.mod', id: t.id, tool: 'score', setId, a: Number($('#tn-set-a').value), b: Number($('#tn-set-b').value) });
    else if (k === 'winA' || k === 'winB') send({ t: 'tn.mod', id: t.id, tool: 'winner', setId, player: k === 'winA' ? s.a : s.b });
    else send({ t: 'tn.mod', id: t.id, tool: k, setId });
  };

  document.addEventListener('click', e => {
    const t = S.tn; if (!t) return;
    const q = sel => e.target.closest(sel);
    let b;
    if ((b = q('[data-tn-tab]'))) { S.tnPanel = b.dataset.tnTab; render(); $(`[data-tn-tab="${S.tnPanel}"]`)?.focus(); }
    else if ((b = q('[data-tn-person]'))) openPerson(b.dataset.tnPerson);
    else if ((b = q('[data-tn-set]'))) openSet(b.dataset.tnSet);
    else if ((b = q('[data-tn-copy]'))) navigator.clipboard?.writeText(b.dataset.tnCopy).then(() => toast('Code copied.'), () => toast(b.dataset.tnCopy));
    else if ((b = q('[data-tn-revoke]'))) send({ t: 'tn.invite.revoke', id: t.id, code: b.dataset.tnRevoke });
    else if ((b = q('[data-tn-stream]'))) send({ t: 'tn.stream', id: t.id, setId: b.dataset.tnStream });
    else if ((b = q('[data-tn-streamchat]'))) send({ t: 'tn.streamChat', id: t.id, player: b.dataset.tnStreamchat, on: b.dataset.on === '1' });
    else if ((b = q('[data-tn-seed-up]'))) {
      const o = seedOrder(t), i = Number(b.dataset.tnSeedUp);
      [o[i - 1], o[i]] = [o[i], o[i - 1]];
      send({ t: 'tn.mod', id: t.id, tool: 'seeds', order: o });
    }
  });
  $('#tn-public').onclick = () => S.tn && send({ t: 'tn.public', id: S.tn.id, on: !!S.tn.private });
  $('#tn-pause').onclick = () => S.tn && send({ t: 'tn.mod', id: S.tn.id, tool: S.tn.paused ? 'resume' : 'pause' });
  $('#tn-invite').onclick = () => S.tn && send({ t: 'tn.invite', id: S.tn.id, uses: Number($('#tn-invite-uses').value) });
  $('#tn-obs-copy').onclick = () => { const u = $('#tn-obs-url').textContent; navigator.clipboard?.writeText(u).then(() => toast('Address copied.'), () => toast(u)); };
  $('#tn-obs-folder').onclick = () => S.bridge?.live ? S.bridge.send({ t: 'obs-folder' }) : toast('Start the launcher with the game to open the assets folder.');

  function setHtml(s, me) {
    const row = p => `<div class="tn-p${p.won ? ' won' : ''}${p.id === me ? ' me' : ''}"><span>${avatarHtml(p, 'sm')}${esc(p.name)}</span><b>${esc(p.wins)}</b></div>`;
    const tag = s.live ? `<button class="btn tn-live" data-tn-watch="${esc(s.id)}">LIVE · Watch</button>` : s.called ? '<span class="hint">called</span>' : '';
    return `<div class="tn-set${s.live ? ' is-live' : ''}${S.tn?.streamSet === s.id ? ' on-stream' : ''}" title="${esc(s.id)} · best of ${esc(s.bestOf)}">${row(s.a)}${row(s.b)}${tag}</div>`;
  }
  // the bracket: whole for up to 32 players; bigger ones a side and two rounds at a time, with a search
  S.tnView = null;                                   // {side, round} of a big bracket, chosen by the viewer
  function renderBracket(t, me) {
    const big = isBig(t) && t.state !== 'open';
    $('#tn-find').hidden = !big;
    if (t.state === 'open') {
      $('#tn-sides').innerHTML = $('#tn-pager').innerHTML = '';
      $('#tn-bracket').innerHTML = `<p class="empty">The bracket appears when the host starts the tournament.${t.entrants.length > 32 ? ' Big brackets show a round at a time, with a search.' : ''}</p>`;
      return;
    }
    if (!big) {
      $('#tn-sides').innerHTML = $('#tn-pager').innerHTML = '';
      const c = bracketColumns(t);
      const col = (side, rounds) => rounds.map((r, i) => `<div class="tn-col"><h4>${roundName(side, i + 1, rounds.length)}</h4>${r.filter(s => !s.hidden).map(s => setHtml(s, me)).join('')}</div>`).join('');
      $('#tn-bracket').innerHTML = `<div class="tn-side"><h3>Winners</h3><div class="tn-cols">${col('W', c.W)}</div></div>
        <div class="tn-side"><h3>Losers</h3><div class="tn-cols">${col('L', c.L)}</div></div>
        <div class="tn-side"><h3>Grand final</h3><div class="tn-cols">${c.GF.map(s => `<div class="tn-col"><h4>${roundName('GF', s.id === 'GF2' ? 2 : 1)}</h4>${setHtml(s, me)}</div>`).join('')}</div></div>`;
      return;
    }
    const q = $('#tn-find').value.trim();
    if (q) {
      const found = searchSets(t, q, 40);
      $('#tn-sides').innerHTML = $('#tn-pager').innerHTML = '';
      $('#tn-bracket').innerHTML = found.length
        ? `<div class="tn-found">${found.map(s => `<div class="tn-found-row"><span class="hint">${esc(s.side === 'GF' ? roundName('GF', s.id === 'GF2' ? 2 : 1) : roundName(s.side, s.round, roundCount(t, s.side)))}</span>${setHtml(s, me)}</div>`).join('')}</div>`
        : '<p class="empty">No set with that name.</p>';
      return;
    }
    const v = S.tnView ?? liveRound(t, me);
    const c = bracketColumns(t);
    const side = v.side, rounds = side === 'GF' ? [] : side === 'W' ? c.W : c.L;
    const round = Math.max(1, Math.min(v.round, rounds.length || 1));
    $('#tn-sides').innerHTML = [['W', 'Winners'], ['L', 'Losers'], ['GF', 'Grand final']]
      .map(([k, l]) => `<button class="btn" role="tab" data-tn-side="${k}" aria-selected="${k === side}">${l}</button>`).join('');
    $('#tn-pager').innerHTML = side === 'GF' ? '' : `<button class="btn" data-tn-round="${round - 1}" ${round <= 1 ? 'disabled' : ''} aria-label="Earlier round">‹</button>
      <span>${esc(roundName(side, round, rounds.length))} <span class="hint">(${round} of ${rounds.length})</span></span>
      <button class="btn" data-tn-round="${round + 1}" ${round >= rounds.length ? 'disabled' : ''} aria-label="Later round">›</button>
      <button class="btn" data-tn-round="live">Now</button>`;
    if (side === 'GF') {
      $('#tn-bracket').innerHTML = `<div class="tn-cols">${c.GF.map(s => `<div class="tn-col"><h4>${roundName('GF', s.id === 'GF2' ? 2 : 1)}</h4>${setHtml(s, me)}</div>`).join('') || '<p class="empty">Not reached yet.</p>'}</div>`;
      return;
    }
    const col = i => rounds[i - 1] ? `<div class="tn-col"><h4>${roundName(side, i, rounds.length)}</h4>${rounds[i - 1].filter(s => !s.hidden).map(s => setHtml(s, me)).join('') || '<p class="hint">Byes only.</p>'}</div>` : '';
    $('#tn-bracket').innerHTML = `<div class="tn-cols">${col(round)}${col(round + 1)}</div>`;
  }
  $('#tn-find').addEventListener('input', () => S.tn && renderBracket(S.tn, S.me?.id));
  $('#tn-people-q').addEventListener('input', () => S.tn && renderPeople(S.tn, S.me?.id));
  $('#tn-sets-q').addEventListener('input', () => S.tn?.staff && renderOrganizer(S.tn, S.me?.id));
  document.addEventListener('click', e => {
    const t = S.tn; if (!t) return;
    const sd = e.target.closest('[data-tn-side]'), rd = e.target.closest('[data-tn-round]');
    if (sd) { S.tnView = { side: sd.dataset.tnSide, round: sd.dataset.tnSide === (S.tnView ?? liveRound(t, S.me?.id)).side ? (S.tnView?.round ?? 1) : 1 }; renderBracket(t, S.me?.id); $(`[data-tn-side="${S.tnView.side}"]`)?.focus(); }
    else if (rd) {
      const cur = S.tnView ?? liveRound(t, S.me?.id);
      S.tnView = rd.dataset.tnRound === 'live' ? null : { side: cur.side, round: Number(rd.dataset.tnRound) };
      renderBracket(t, S.me?.id);
      ($(`[data-tn-round="${rd.dataset.tnRound}"]:not([disabled])`) ?? $('[data-tn-round="live"]'))?.focus();
    }
  });

  // ---------- download the bracket (web pages, graphics) ----------
  function save(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  const fileName = (t, ext) => `${String(t.name || 'bracket').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'bracket'}.${ext}`;
  $('#tn-export').onclick = () => {
    const t = S.tn; if (!t) return;
    const pub = !t.private, base = `${lobbyOrigin()}/tournament/${encodeURIComponent(t.id)}`;
    $('#tn-export-live').hidden = !pub; $('#tn-export-private').hidden = pub;
    $('#tn-export-url').textContent = base; $('#tn-export-live-url').textContent = `${base}/live`;
    $('#tn-export-dialog').showModal();
    setTimeout(() => $('#tn-export-json').focus(), 0);
  };
  $('#tn-export-json').onclick = () => { const t = S.tn; if (t) { save(fileName(t, 'json'), bracketExport(t).json, 'application/json'); toast('Bracket saved.'); } };
  $('#tn-export-csv').onclick = () => { const t = S.tn; if (t) { save(fileName(t, 'csv'), bracketExport(t).csv, 'text/csv'); toast('Sets saved.'); } };
  const copy = id => { const u = $(id).textContent; navigator.clipboard?.writeText(u).then(() => toast('Address copied.'), () => toast(u)); };
  $('#tn-export-copy').onclick = () => copy('#tn-export-url');
  $('#tn-export-copy-live').onclick = () => copy('#tn-export-live-url');
  $('#tn-export-close').onclick = () => $('#tn-export-dialog').close();

  // ---------- the icon (tournaments of 50 players or more) ----------
  /** The picture shrunk to fit 96 x 96 as WebP (PNG when WebP is not possible), at most 10 KB, as base64. */
  async function iconData(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 96 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    for (const [type, q] of [['image/webp', 0.9], ['image/webp', 0.75], ['image/webp', 0.6], ['image/webp', 0.45], ['image/png']]) {
      const blob = await new Promise(r => c.toBlob(r, type, q));
      if (!blob || blob.type !== type || blob.size > 10 * 1024) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin);
    }
    return null;
  }
  $('#tn-icon-pick').onclick = () => $('#tn-icon-file').click();
  $('#tn-icon-file').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f || !S.tn) return;
    try {
      const data = await iconData(f);
      if (!data) { toast('That picture could not be made small enough. Try a simpler one.'); return; }
      send({ t: 'tn.icon', id: S.tn.id, data });
    } catch { toast('That picture could not be read.'); }
  };
  $('#tn-icon-remove').onclick = () => S.tn && send({ t: 'tn.icon', id: S.tn.id, data: null });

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
  // controller / arrows: app.js moves to the nearest control in each direction on every screen (spatial-nav.js)
  $('#tn-call-later').onclick = () => { $('#tn-call-dialog').close(); clearInterval(callTimer); };
}
