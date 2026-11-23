// SC6 Netplay UI. Talks to the lobby server over WebSocket and to the local game bridge
// (the UE4SS mod inside SoulcaliburVI.exe) over ws://127.0.0.1:7462 when a match starts.
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const BRIDGE_URL = 'ws://127.0.0.1:7462';

const S = {
  ws: null, me: null, token: sessionStorage.getItem('sc6.token') ?? localStorage.getItem('sc6.token'), roster: [], lobby: null, lobbies: [],
  match: null, start: null, cursor: 0, locked: false, search: null, stats: null, screen: 'login', bridge: null,
};

// ---------- server connection ----------
function serverUrl() {
  const saved = localStorage.getItem('sc6.server');
  if (saved) return saved;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return location.host ? `${proto}://${location.host}/ws` : 'ws://localhost:7460/ws';
}

function connect() {
  const url = serverUrl();
  $('#server-url').value = url;
  const ws = new WebSocket(url);
  S.ws = ws;
  ws.onopen = () => { if (S.token) send({ t: 'resume', token: S.token }); };
  ws.onmessage = ev => { const m = JSON.parse(ev.data); (H[m.t] ?? (() => {}))(m); };
  ws.onclose = () => {
    if (S.ws !== ws) return;
    toast('Lost connection to the server. Reconnecting…');
    setTimeout(connect, 2000);
  };
}
const send = m => S.ws?.readyState === 1 && S.ws.send(JSON.stringify(m));

// ---------- message handlers ----------
const H = {
  hello(m) { S.roster = m.roster; },
  welcome(m) {
    S.me = m.player; S.token = m.token; sessionStorage.setItem('sc6.token', m.token); localStorage.setItem('sc6.token', m.token);
    $('.topbar').hidden = false; renderMe();
    if (S.screen === 'login') go('home');
  },
  error(m) {
    if (m.code === 'bad_session') { sessionStorage.removeItem('sc6.token'); S.token = null; return; }
    if (S.screen === 'login') { $('#login-err').textContent = m.message; return; }
    toast(m.message);
  },
  kicked(m) { sessionStorage.removeItem('sc6.token'); S.token = null; S.me = null; $('.topbar').hidden = true; go('login'); toast(m.reason); },
  stats(m) {
    S.stats = m;
    $('#presence').textContent = `${m.online} online · ${m.lobbies} lobbies · ${m.inMatch} matches in progress`;
  },
  profile(m) { if (m.player.id === S.me?.id) { S.me = m.player; renderMe(); } },
  'lobby.list'(m) { S.lobbies = m.lobbies; renderLobbies(); },
  'lobby.state'(m) {
    S.lobby = m.lobby;
    if (S.screen !== 'lobby' && !S.match) { $('#chat-log').innerHTML = ''; go('lobby'); }
    renderLobby();
  },
  'lobby.history'(m) { $('#chat-log').innerHTML = ''; m.chat.forEach(addChat); },
  'lobby.chat'(m) { addChat(m); },
  'lobby.left'(m) { S.lobby = null; if (m.reason) toast(m.reason); go('browser'); },
  'lobby.challenged'(m) {
    $('#challenge-text').textContent = `${m.from.username} (${m.from.tier}) challenges you to a match.`;
    const d = $('#challenge-dialog'); d.showModal();
    $('#ch-yes').onclick = () => { d.close(); send({ t: 'lobby.answer', playerId: m.from.id, accept: true }); };
    $('#ch-no').onclick = () => { d.close(); send({ t: 'lobby.answer', playerId: m.from.id, accept: false }); };
  },
  'lobby.declined'(m) { toast(`${m.by.username} declined.`); },
  'mm.status'(m) {
    S.search = m.searching ? { mode: m.mode, since: Date.now() } : null;
    renderSearch();
  },
  'mm.found'(m) {
    S.search = null; renderSearch();
    S.match = { id: m.matchId, mode: m.mode, side: m.side, opponent: m.opponent };
    S.locked = false; S.start = null;
    S.cursor = 0;
    go('select');
    buildGrid();
  },
  'cs.state'(m) {
    if (m.spectating) { S.spectate = m; if (S.screen !== 'select' && !S.match) { go('select'); buildGrid(); } }
    if (m.phase === 'connecting' && m.spectating) { renderSelect(m); return; }
    renderSelect(m);
  },
  'match.start'(m) { S.start = m; go('match'); renderVersus(); startBridge(m); },
  'match.peer'(m) { S.peer = m; S.bridge?.send?.({ t: 'peer', ...m }); setStatus('Opponent found on the network. Linking…'); },
  'match.playing'() { setStatus('Fight! Play the match in SOULCALIBUR VI.'); renderMatchActions('playing'); },
  'match.result'(m) {
    const won = m.winner === S.me.id;
    let txt = m.reason === 'disputed' ? 'Results did not agree. The match was not counted.'
      : m.reason === 'forfeit' ? (won ? 'Your opponent left. You win by forfeit.' : 'You left a ranked match and lost by forfeit.')
      : won ? 'Victory.' : 'Defeat.';
    if (m.deltas) {
      const d = m.deltas[S.me.id];
      txt += ` <span class="${d >= 0 ? 'delta-up' : 'delta-down'}">${d >= 0 ? '+' : ''}${d}</span> → ${m.player.rating} (${esc(m.player.tier)})`;
    }
    S.me = m.player; renderMe();
    setStatus(txt, true);
    renderMatchActions('done');
    S.bridge?.send?.({ t: 'end' });
  },
  'match.aborted'(m) {
    const why = { opponent_left: 'Your opponent left.', connect_timeout: 'Could not link with your opponent in time.' }[m.reason] ?? 'Match cancelled.';
    if (S.screen === 'select' || S.screen === 'match') { go('match'); renderVersus(); setStatus(why); renderMatchActions('done'); }
    else toast(why);
    S.bridge?.send?.({ t: 'end' });
  },
  leaderboard(m) {
    $('#lb-rows').innerHTML = m.top.map(p => `<tr><td>${p.rank}</td><td>${esc(p.username)}</td><td class="tier">${esc(p.tier)}</td><td>${p.rating}</td><td>${p.wins}–${p.losses}</td></tr>`).join('');
    $('#lb-empty').hidden = m.top.length > 0;
  },
  logged_out() {},
};

// ---------- navigation ----------
function go(name) {
  S.screen = name;
  $$('.screen').forEach(s => { s.hidden = s.id !== 'screen-' + name; });
  if (name === 'browser') send({ t: 'lobby.list' });
  if (name === 'leaderboard') send({ t: 'leaderboard' });
  if (name === 'home') { send({ t: 'profile' }); renderMe(); }
  if (name !== 'select' && name !== 'match') S.spectate = null;
}

document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go);
  const q = e.target.closest('[data-queue]'); if (q) send({ t: 'mm.queue', mode: q.dataset.queue });
});

// ---------- login ----------
let loginMode = 'login';
$$('.tab').forEach(t => t.onclick = () => {
  loginMode = t.dataset.mode;
  $$('.tab').forEach(x => { x.classList.toggle('is-on', x === t); x.setAttribute('aria-selected', x === t); });
  $('#login-submit').textContent = loginMode === 'login' ? 'Log in' : 'Create account';
  $('#login-form [name=password]').autocomplete = loginMode === 'login' ? 'current-password' : 'new-password';
  $('#login-err').textContent = '';
});
$('#login-form').onsubmit = e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const srv = String(f.get('server')).trim();
  if (srv && srv !== serverUrl()) { localStorage.setItem('sc6.server', srv); S.ws?.close(); connect(); setTimeout(() => $('#login-form').requestSubmit(), 600); return; }
  $('#login-err').textContent = '';
  send({ t: loginMode, username: f.get('username'), password: f.get('password') });
};

function logout(tell = true) {
  if (tell) send({ t: 'logout' });
  sessionStorage.removeItem('sc6.token'); localStorage.removeItem('sc6.token'); S.token = null; S.me = null; S.lobby = null; S.match = null;
  $('.topbar').hidden = true; go('login');
}

function renderMe() {
  const p = S.me; if (!p) return;
  $('#me-plate').innerHTML = `<b>${esc(p.username)}</b><small>${esc(p.id)} · ${esc(p.tier)} ${p.rating}</small>`;
  $('#profile-card').innerHTML = `
    <div class="pid" title="Your permanent player ID">${esc(p.id)}</div>
    <div class="pname">${esc(p.username)}</div>
    <dl>
      <dt>Tier</dt><dd class="tier">${esc(p.tier)}</dd>
      <dt>Rating</dt><dd>${p.rating}${p.rankedGames < 20 ? ' <small>(provisional)</small>' : ''}</dd>
      <dt>Wins / losses</dt><dd>${p.wins} / ${p.losses}</dd>
      <dt>Ranked games</dt><dd>${p.rankedGames}</dd>
      <dt>Casual games</dt><dd>${p.casualGames}</dd>
    </dl>
    <p class="hint" style="margin-top:16px">Share your ID so friends can find you.</p>
    <button class="btn" id="logout">Log out</button>`;
  $('#logout').onclick = () => logout();
}
$('#me-plate').onclick = () => go('home');

// ---------- lobby browser ----------
function renderLobbies() {
  const f = $('#lobby-filter').value.toLowerCase();
  const rows = S.lobbies.filter(l => !f || l.name.toLowerCase().includes(f) || (l.host.username ?? '').toLowerCase().includes(f));
  $('#lobby-rows').innerHTML = rows.map(l => `
    <tr>
      <td>${esc(l.name)}${l.locked ? '<span class="lock" title="Password">◆ locked</span>' : ''}</td>
      <td>${esc(l.host.username ?? '')}</td><td>${esc(l.region)}</td>
      <td>${l.players} / ${l.maxPlayers}</td>
      <td>${l.inMatch ? 'Match in progress' : 'Waiting'}</td>
      <td><button class="btn" data-join="${esc(l.id)}" data-locked="${l.locked}" ${l.players >= l.maxPlayers ? 'disabled' : ''}>Join</button></td>
    </tr>`).join('');
  $('#lobby-empty').hidden = rows.length > 0;
}
$('#lobby-filter').oninput = renderLobbies;
$('#refresh-lobbies').onclick = () => send({ t: 'lobby.list' });
$('#lobby-rows').onclick = e => {
  const b = e.target.closest('[data-join]'); if (!b) return;
  const password = b.dataset.locked === 'true' ? prompt('Lobby password') : undefined;
  if (password === null) return;
  send({ t: 'lobby.join', lobbyId: b.dataset.join, password });
};
$('#open-create').onclick = () => $('#create-dialog').showModal();
$('#create-dialog').onclose = () => {
  if ($('#create-dialog').returnValue !== 'ok') return;
  const f = new FormData($('#create-form'));
  send({ t: 'lobby.create', name: f.get('name'), maxPlayers: Number(f.get('maxPlayers')), region: f.get('region'), password: f.get('password') || undefined });
  $('#create-form').reset();
};
setInterval(() => { if (S.screen === 'browser') send({ t: 'lobby.list' }); }, 5000);

// ---------- lobby room ----------
function renderLobby() {
  const l = S.lobby; if (!l) return;
  $('#lobby-name').textContent = l.name;
  $('#lobby-meta').textContent = `${l.region} · ${l.members.length}/${l.maxPlayers}${l.locked ? ' · locked' : ''}`;
  const iAmHost = l.host.id === S.me.id;
  $('#member-list').innerHTML = l.members.map(m => `
    <li class="member"><span class="nm">${esc(m.username)}${m.host ? ' <span class="host">host</span>' : ''}<small>${esc(m.tier)} · ${m.rating}</small></span>
      ${m.id !== S.me.id && !l.matchId ? `<button class="btn" data-challenge="${esc(m.id)}">Challenge</button>` : ''}
      ${iAmHost && m.id !== S.me.id ? `<button class="btn" data-kick="${esc(m.id)}" title="Remove from lobby">✕</button>` : ''}
    </li>`).join('');
  const name = id => l.members.find(m => m.id === id)?.username ?? '?';
  $('#queue-list').innerHTML = l.queue.length ? l.queue.map(id => `<li>${esc(name(id))}</li>`).join('') : '<li class="hint">Nobody is queued. Join to play winner-stays.</li>';
  const inQ = l.queue.includes(S.me.id);
  $('#toggle-queue').textContent = inQ ? 'Leave the queue' : 'Join the queue';
  $('#toggle-queue').classList.toggle('btn-gilt', !inQ);
}
$('#member-list').onclick = e => {
  const c = e.target.closest('[data-challenge]'); if (c) { send({ t: 'lobby.challenge', playerId: c.dataset.challenge }); toast('Challenge sent.'); }
  const k = e.target.closest('[data-kick]'); if (k) send({ t: 'lobby.kick', playerId: k.dataset.kick });
};
$('#toggle-queue').onclick = () => send({ t: 'lobby.queue', join: !S.lobby.queue.includes(S.me.id) });
$('#leave-lobby').onclick = () => send({ t: 'lobby.leave' });
$('#chat-form').onsubmit = e => { e.preventDefault(); const t = $('#chat-text'); if (t.value.trim()) send({ t: 'lobby.chat', text: t.value }); t.value = ''; };

function addChat(m) {
  const log = $('#chat-log');
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  const p = document.createElement('p');
  const time = new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (m.system) { p.className = 'chat-line sys'; p.textContent = m.text; }
  else {
    p.className = 'chat-line' + (m.from === S.me?.id ? ' me' : '');
    p.innerHTML = `<b>${esc(m.name)}</b>${esc(m.text)}<time>${time}</time>`;
  }
  log.append(p);
  if (atBottom) log.scrollTop = log.scrollHeight;
}

// ---------- searching ----------
function renderSearch() {
  $('#searching').hidden = !S.search;
  if (S.search) $('#search-mode').textContent = S.search.mode === 'ranked' ? 'Searching for a ranked match' : 'Searching for a casual match';
}
setInterval(() => {
  if (!S.search) return;
  const s = Math.floor((Date.now() - S.search.since) / 1000);
  $('#search-time').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · ${S.stats?.queued?.[S.search.mode] ?? 1} searching`;
}, 500);
$('#cancel-search').onclick = () => send({ t: 'mm.cancel' });

// ---------- character select ----------
const gridCols = () => getComputedStyle($('#cs-grid')).gridTemplateColumns.split(' ').length || 8;
function gridItems() {
  return [...S.roster, { id: 'random', name: 'Random' }];
}
function initials(name) { return name === 'Random' ? '?' : name.replace(/[^A-Za-zØø0-9 ]/g, '').split(' ').map(w => w[0]).join('').slice(0, 2); }

function buildGrid() {
  const items = gridItems();
  $('#cs-grid').innerHTML = items.map((c, i) => `
    <button class="tile${c.id === 'random' ? ' random' : ''}" role="gridcell" data-i="${i}" data-id="${c.id}" aria-label="${esc(c.name)}">
      <span class="ini">${esc(initials(c.name))}</span>
      ${c.id !== 'random' ? `<img src="/portraits/${c.id}_icon.png" alt="" onerror="this.remove()">` : ''}
      <span class="lbl">${esc(c.name)}</span>
    </button>`).join('');
  $('#screen-select').classList.toggle('spectating', !S.match);
  $('#cs-lock').textContent = 'Confirm fighter';
}

$('#cs-grid').onclick = e => {
  const t = e.target.closest('.tile'); if (!t || !S.match) return;
  if (S.locked) return;
  S.cursor = Number(t.dataset.i); hover();
  if (e.detail >= 2) lock();
};
$('#cs-grid').onmouseover = e => {
  const t = e.target.closest('.tile'); if (!t || !S.match || S.locked) return;
  if (Number(t.dataset.i) !== S.cursor) { S.cursor = Number(t.dataset.i); hover(); }
};
$('#cs-lock').onclick = () => S.locked ? unlock() : lock();
function hover() { send({ t: 'cs.hover', matchId: S.match.id, charId: gridItems()[S.cursor].id }); markCursor(); }
function lock() { S.locked = true; send({ t: 'cs.lock', matchId: S.match.id, charId: gridItems()[S.cursor].id }); $('#cs-lock').textContent = 'Change fighter'; }
function unlock() { S.locked = false; send({ t: 'cs.unlock', matchId: S.match.id }); $('#cs-lock').textContent = 'Confirm fighter'; }
function markCursor() { $$('.tile').forEach((t, i) => t.classList.toggle('mine', i === S.cursor)); $$('.tile')[S.cursor]?.focus({ preventScroll: true }); }

document.addEventListener('keydown', e => {
  if (S.screen !== 'select' || !S.match) return;
  const n = gridItems().length;
  const cols = gridCols();
  const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
  if (mv && !S.locked) { e.preventDefault(); S.cursor = (S.cursor + mv + n) % n; hover(); }
  else if (e.key === 'Enter') { e.preventDefault(); S.locked ? null : lock(); }
  else if (e.key === 'Escape' && S.locked) { e.preventDefault(); unlock(); }
});

function nameOf(id) { if (!id) return ''; if (id === 'random') return 'Random'; return S.roster.find(r => r.id === id)?.name ?? id; }

function renderSelect(m) {
  $('#cs-mode').textContent = { ranked: 'Ranked match', casual: 'Casual match', lobby: 'Lobby match' }[m.mode] + (m.spectating ? ' · spectating' : '');
  const tEl = $('#cs-timer'); tEl.textContent = m.phase === 'select' ? m.secondsLeft : ''; tEl.classList.toggle('low', m.secondsLeft <= 10);
  $$('.tile').forEach(t => t.classList.remove('c1', 'c2', 'l1', 'l2'));
  for (const p of m.players) {
    const k = 'p' + p.side;
    const charId = p.pick ?? p.hover;
    $(`#cs-${k}-who`).innerHTML = `<b>${esc(p.username)}</b> · ${esc(p.tier)} ${p.rating}${p.id === S.me.id ? ' · you' : ''}`;
    $(`#cs-${k}-name`).textContent = nameOf(charId);
    const st = $(`#cs-${k}-state`); st.textContent = p.pick ? 'Ready' : 'Choosing…'; st.classList.toggle('locked', !!p.pick);
    const art = $(`#cs-${k}-art`);
    if (art.dataset.char !== charId) {
      art.dataset.char = charId ?? '';
      art.innerHTML = charId && charId !== 'random' ? `<span class="mono">${esc(initials(nameOf(charId)))}</span>` : '';
      art.style.backgroundImage = charId && charId !== 'random' ? `url(/portraits/${charId}.png)` : '';
    }
    const idx = gridItems().findIndex(c => c.id === charId);
    const tile = $$('.tile')[idx];
    if (tile) tile.classList.add('c' + p.side, ...(p.pick ? ['l' + p.side] : []));
  }
}

// ---------- versus / match ----------
function renderVersus() {
  const st = S.start;
  if (!st) return;
  for (const p of st.players) {
    $(`#vs-p${p.side}-char`).textContent = nameOf(p.char);
    $(`#vs-p${p.side}`).textContent = `${p.username} · ${p.tier}`;
  }
}
function setStatus(html, raw = false) { $('#match-status')[raw ? 'innerHTML' : 'textContent'] = html; }

function renderMatchActions(phase) {
  const box = $('#match-actions');
  if (phase === 'done') {
    box.innerHTML = `<button class="btn btn-gilt" id="m-again">${S.match?.mode === 'lobby' ? 'Back to lobby' : 'Search again'}</button><button class="btn" id="m-menu">Main menu</button>`;
    $('#m-again').onclick = () => {
      const mode = S.match?.mode; S.match = null; S.start = null;
      if (mode === 'lobby' && S.lobby) { go('lobby'); renderLobby(); } else { go('home'); if (mode) send({ t: 'mm.queue', mode }); }
    };
    $('#m-menu').onclick = () => { S.match = null; S.start = null; if (S.lobby) send({ t: 'lobby.leave' }); go('home'); };
    return;
  }
  if (phase === 'playing' && !S.bridge?.live) {
    // No game bridge: players report the result by hand.
    const opp = S.start.players.find(p => p.id !== S.me.id);
    box.innerHTML = `<button class="btn btn-gilt" id="r-me">I won</button><button class="btn" id="r-opp">${esc(opp.username)} won</button>`;
    $('#r-me').onclick = () => { send({ t: 'match.report', matchId: S.start.matchId, winner: S.me.id }); box.innerHTML = '<p class="hint">Result sent. Waiting for your opponent to confirm.</p>'; };
    $('#r-opp').onclick = () => { send({ t: 'match.report', matchId: S.start.matchId, winner: opp.id }); box.innerHTML = '<p class="hint">Result sent. Waiting for your opponent to confirm.</p>'; };
  }
}

// ---------- game bridge (UE4SS mod in the game process) ----------
function startBridge(start) {
  setStatus('Connecting to your game…');
  $('#match-actions').innerHTML = '';
  let opened = false;
  let ws;
  try { ws = new WebSocket(BRIDGE_URL); } catch { ws = null; }
  const fallback = () => {
    if (opened) return;
    S.bridge = { live: false };
    setStatus('SOULCALIBUR VI with the SC6 Netplay mod is not running on this PC. You can still link up to test the lobby flow.');
    $('#match-actions').innerHTML = '<button class="btn btn-gilt" id="m-link">Link without game (test)</button>';
    $('#m-link').onclick = () => { send({ t: 'match.ready', matchId: start.matchId }); setStatus('Waiting for your opponent to link…'); $('#match-actions').innerHTML = ''; };
  };
  if (!ws) return fallback();
  const timer = setTimeout(() => { ws.close(); fallback(); }, 1500);
  ws.onerror = () => { clearTimeout(timer); fallback(); };
  ws.onopen = () => {
    opened = true; clearTimeout(timer);
    S.bridge = { live: true, send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)) };
    const srv = new URL(serverUrl().replace(/^ws/, 'http'));
    S.bridge.send({ t: 'start', ...start, me: S.me.id, rendezvous: { host: srv.hostname, port: 7461 } });
    setStatus('Game found. Finding your opponent on the network…');
  };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.t === 'linked') { send({ t: 'match.ready', matchId: start.matchId }); setStatus(`Linked. Ping ${m.ping ?? '?'} ms. Waiting for your opponent…`); }
    if (m.t === 'result') send({ t: 'match.report', matchId: start.matchId, winner: start.players.find(p => p.side === m.winnerSide).id });
    if (m.t === 'status') setStatus(m.text);
  };
  ws.onclose = () => { if (S.bridge?.live) S.bridge.live = false; };
}

// ---------- utils ----------
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
let toastTimer;
function toast(text) { const t = $('#toast'); t.textContent = text; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500); }

connect();
