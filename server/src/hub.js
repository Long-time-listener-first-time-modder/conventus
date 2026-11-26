// Hub: all lobby / chat / matchmaking / character-select / match state.
// Transport-agnostic: index.js feeds it messages from WebSockets and UDP; tests feed it directly.
import crypto from 'node:crypto';
import { AccountError } from './accounts.js';
import { rateMatch, tierFor } from './rating.js';
import { ROSTER, ROSTER_IDS } from './roster.js';

const CHAT_MAX = 240;
const LOBBY_NAME_MAX = 32;
const SELECT_SECONDS = 45;
const CONNECT_SECONDS = 30;
const ROTATE_DELAY_MS = 6000; // let players see the result before the next lobby match
const LOST_WAIT_MS = 20_000;   // one side lost the link: how long the other side has to answer before it forfeits
const REPORT_WAIT_MS = 90_000;
const REMATCH_WAIT_MS = 170_000; // in-game rematch: how long the first player's pick waits for the other player's
                                  // (longer than the DLL's 150 s wait at frame 0, so a fight the games play is recorded)
const REMATCH_VOID_MS = 20_000;   // a rematch cancelled this soon after it started (opponent left while loading): void
const MATCH_MAX_MS = 30 * 60_000; // no match stays 'playing' longer than this (no contest)
const RANKED_RATED_ROUNDS = 3;    // a ranked series rates its first 3 matches; later in-game rematches are friendly // one result in: how long the other side has to report before it's a no contest
const CHAT_WINDOW_MS = 10_000, CHAT_MAX_IN_WINDOW = 8;

const uid = (n = 6) => crypto.randomBytes(n).toString('base64url');
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

export class Hub {
  /** @param {import('./accounts.js').AccountStore} accounts */
  constructor(accounts, { now = () => Date.now(), random = Math.random } = {}) {
    this.accounts = accounts;
    this.now = now;
    this.random = random;
    this.conns = new Map();      // connId -> conn
    this.online = new Map();     // playerId -> connId
    this.lobbies = new Map();    // lobbyId -> lobby
    this.queues = { casual: [], ranked: [] }; // { playerId, since }
    this.matches = new Map();    // matchId -> match
    this.udpSend = null;         // set by index.js: (endpoint, obj) => void
  }

  // ---------- connection lifecycle ----------
  connect(connId, send, remote = {}) {
    this.conns.set(connId, { id: connId, send, playerId: null, lobbyId: null, chatTimes: [], remote });
    send({ t: 'hello', roster: ROSTER, version: 1 });
  }

  disconnect(connId) {
    const c = this.conns.get(connId);
    if (!c) return;
    if (c.playerId) this._goOffline(c);
    this.conns.delete(connId);
  }

  _goOffline(c) {
    const pid = c.playerId;
    this._leaveQueue(pid);
    if (c.lobbyId) this._leaveLobby(c);
    for (const m of this.matches.values()) {
      if (m.players.includes(pid) && m.phase !== 'done') this._abortMatch(m, 'opponent_left', pid);
      else if (m.players.includes(pid) && m.rematchDeadline && !m.next && !m.rematchOff) this._rematchOff(m, 'left', pid);
    }
    if (this.online.get(pid) === c.id) this.online.delete(pid);
    c.playerId = null;
    this._broadcastStats();
  }

  // ---------- message routing ----------
  handle(connId, msg) {
    const c = this.conns.get(connId);
    if (!c || !msg || typeof msg.t !== 'string') return;
    try {
      const authFree = { register: 1, login: 1, resume: 1, ping: 1 };
      if (!authFree[msg.t] && !c.playerId) return this._err(c, 'not_logged_in', 'Log in first.', msg);
      const fn = this['on_' + msg.t.replace('.', '_')];
      if (!fn) return this._err(c, 'unknown', `Unknown message ${msg.t}`, msg);
      fn.call(this, c, msg);
    } catch (e) {
      if (e instanceof AccountError || e instanceof HubError) this._err(c, e.code, e.message, msg);
      else { console.error(e); this._err(c, 'server', 'Server error.', msg); }
    }
  }

  _err(c, code, message, req) { c.send({ t: 'error', code, message, re: req?.t }); }
  _toPlayer(pid, obj) { const c = this.conns.get(this.online.get(pid)); if (c) c.send(obj); }

  // ---------- auth ----------
  on_ping(c, m) { c.send({ t: 'pong', ts: m.ts }); }
  on_register(c, m) { this._authed(c, this.accounts.register(m.username, m.password)); }
  on_login(c, m) { this._authed(c, this.accounts.login(m.username, m.password)); }
  on_resume(c, m) { this._authed(c, this.accounts.resume(m.token)); }
  on_logout(c) { this._goOffline(c); c.send({ t: 'logged_out' }); }

  _authed(c, { player, token }) {
    if (c.playerId) this._goOffline(c);
    // One live connection per account: kick the older one.
    const prev = this.online.get(player.id);
    if (prev && prev !== c.id) {
      const pc = this.conns.get(prev);
      if (pc) { pc.send({ t: 'kicked', reason: 'Logged in from another place.' }); this._goOffline(pc); }
    }
    c.playerId = player.id;
    this.online.set(player.id, c.id);
    c.send({ t: 'welcome', token, player: this._profile(player.id) });
    this._broadcastStats();
  }

  _profile(pid) {
    const p = this.accounts.publicProfile(pid);
    if (!p) return null;
    return { ...p, tier: tierFor(p.rating).name };
  }

  on_profile(c, m) {
    const pid = m.playerId ?? c.playerId;
    const p = this._profile(pid);
    if (!p) throw new HubError('no_player', 'No such player.');
    c.send({ t: 'profile', player: p, online: this.online.has(pid) });
  }

  on_leaderboard(c) {
    const top = [...this.accounts.players.values()]
      .filter(p => p.rankedGames > 0)
      .sort((a, b) => b.rating - a.rating).slice(0, 50)
      .map((p, i) => ({ rank: i + 1, id: p.id, username: p.username, rating: p.rating, tier: tierFor(p.rating).name, wins: p.wins, losses: p.losses }));
    c.send({ t: 'leaderboard', top });
  }

  _broadcastStats() {
    const stats = {
      t: 'stats', online: this.online.size, lobbies: this.lobbies.size,
      queued: { casual: this.queues.casual.length, ranked: this.queues.ranked.length },
      inMatch: [...this.matches.values()].filter(m => m.phase !== 'done').length,
    };
    for (const c of this.conns.values()) if (c.playerId) c.send(stats);
  }

  // ---------- lobbies ----------
  _lobbySummary(l) {
    const host = this.accounts.get(l.host);
    return {
      id: l.id, name: l.name, host: { id: l.host, username: host?.username },
      players: l.members.length, maxPlayers: l.maxPlayers, locked: !!l.password,
      region: l.region, created: l.created, inMatch: !!l.matchId,
    };
  }

  _lobbyState(l) {
    return {
      ...this._lobbySummary(l),
      members: l.members.map(pid => ({ ...this._memberView(pid), host: pid === l.host })),
      queue: l.queue.slice(),
      matchId: l.matchId,
    };
  }

  _memberView(pid) {
    const p = this.accounts.get(pid);
    return { id: pid, username: p?.username, rating: p?.rating, tier: p ? tierFor(p.rating).name : '' };
  }

  _pushLobby(l) {
    const state = { t: 'lobby.state', lobby: this._lobbyState(l) };
    for (const pid of l.members) this._toPlayer(pid, state);
  }

  on_lobby_list(c) {
    const lobbies = [...this.lobbies.values()].map(l => this._lobbySummary(l))
      .sort((a, b) => b.created - a.created);
    c.send({ t: 'lobby.list', lobbies });
  }

  on_lobby_create(c, m) {
    if (c.lobbyId) this._leaveLobby(c);
    this._leaveQueue(c.playerId);
    const name = clean(m.name, LOBBY_NAME_MAX) || `${this.accounts.get(c.playerId).username}'s lobby`;
    const maxPlayers = Math.min(8, Math.max(2, Number(m.maxPlayers) || 8));
    const l = {
      id: uid(), name, host: c.playerId, members: [c.playerId], maxPlayers,
      password: m.password ? String(m.password).slice(0, 32) : null,
      region: clean(m.region, 8) || 'ANY', created: this.now(), queue: [], matchId: null, chat: [],
    };
    this.lobbies.set(l.id, l);
    c.lobbyId = l.id;
    this._pushLobby(l);
    this._systemChat(l, `${this.accounts.get(c.playerId).username} opened the lobby.`);
    this._broadcastStats();
  }

  on_lobby_join(c, m) {
    const l = this.lobbies.get(m.lobbyId);
    if (!l) throw new HubError('no_lobby', 'That lobby no longer exists.');
    if (l.members.includes(c.playerId)) return this._pushLobby(l);
    if (l.members.length >= l.maxPlayers) throw new HubError('lobby_full', 'Lobby is full.');
    if (l.password && l.password !== m.password) throw new HubError('bad_password', 'Wrong lobby password.');
    if (c.lobbyId) this._leaveLobby(c);
    this._leaveQueue(c.playerId);
    l.members.push(c.playerId);
    c.lobbyId = l.id;
    c.send({ t: 'lobby.history', chat: l.chat.slice(-50) });
    this._pushLobby(l);
    this._systemChat(l, `${this.accounts.get(c.playerId).username} joined.`);
  }

  on_lobby_leave(c) { if (c.lobbyId) this._leaveLobby(c); c.send({ t: 'lobby.left' }); }

  _leaveLobby(c) {
    const l = this.lobbies.get(c.lobbyId);
    c.lobbyId = null;
    if (!l) return;
    const pid = c.playerId;
    l.members = l.members.filter(x => x !== pid);
    l.queue = l.queue.filter(x => x !== pid);
    if (l.members.length === 0) { this.lobbies.delete(l.id); this._broadcastStats(); return; }
    if (l.host === pid) {
      l.host = l.members[0];
      this._systemChat(l, `${this.accounts.get(l.host).username} is now the host.`);
    }
    this._systemChat(l, `${this.accounts.get(pid)?.username} left.`);
    this._pushLobby(l);
  }

  on_lobby_kick(c, m) {
    const l = this._myLobby(c);
    if (l.host !== c.playerId) throw new HubError('not_host', 'Only the host can do that.');
    if (m.playerId === c.playerId || !l.members.includes(m.playerId)) return;
    const kc = this.conns.get(this.online.get(m.playerId));
    if (kc) { this._leaveLobby(kc); kc.send({ t: 'lobby.left', reason: 'Removed by host.' }); }
  }

  on_lobby_chat(c, m) {
    const l = this._myLobby(c);
    const text = clean(m.text, CHAT_MAX);
    if (!text) return;
    const now = this.now();
    c.chatTimes = c.chatTimes.filter(t => now - t < CHAT_WINDOW_MS);
    if (c.chatTimes.length >= CHAT_MAX_IN_WINDOW) throw new HubError('slow_down', 'You are sending messages too fast.');
    c.chatTimes.push(now);
    const entry = { from: c.playerId, name: this.accounts.get(c.playerId).username, text, ts: now };
    this._addChat(l, entry);
  }

  _systemChat(l, text) { this._addChat(l, { from: null, name: null, text, ts: this.now(), system: true }); }

  _addChat(l, entry) {
    l.chat.push(entry);
    if (l.chat.length > 200) l.chat.splice(0, l.chat.length - 200);
    for (const pid of l.members) this._toPlayer(pid, { t: 'lobby.chat', ...entry });
  }

  _myLobby(c) {
    const l = c.lobbyId && this.lobbies.get(c.lobbyId);
    if (!l) throw new HubError('no_lobby', 'You are not in a lobby.');
    return l;
  }

  // Winner-stays rotation: players join the lobby's queue; the first two play.
  on_lobby_queue(c, m) {
    const l = this._myLobby(c);
    if (m.join === false) l.queue = l.queue.filter(x => x !== c.playerId);
    else if (!l.queue.includes(c.playerId)) l.queue.push(c.playerId);
    this._pushLobby(l);
    this._tryLobbyMatch(l);
  }

  // Direct challenge between two lobby members.
  on_lobby_challenge(c, m) {
    const l = this._myLobby(c);
    if (!l.members.includes(m.playerId) || m.playerId === c.playerId) throw new HubError('bad_target', 'Player is not here.');
    if (l.matchId) throw new HubError('busy', 'A match is already running in this lobby.');
    this._toPlayer(m.playerId, { t: 'lobby.challenged', from: this._memberView(c.playerId) });
    this._systemChat(l, `${this.accounts.get(c.playerId).username} challenges ${this.accounts.get(m.playerId).username}!`);
  }

  on_lobby_answer(c, m) {
    const l = this._myLobby(c);
    if (!l.members.includes(m.playerId)) throw new HubError('bad_target', 'Challenger left.');
    if (!m.accept) {
      this._toPlayer(m.playerId, { t: 'lobby.declined', by: this._memberView(c.playerId) });
      return;
    }
    if (l.matchId) throw new HubError('busy', 'A match is already running in this lobby.');
    this._startMatch([m.playerId, c.playerId], 'lobby', l);
  }

  _tryLobbyMatch(l) {
    if (l.matchId || l.queue.length < 2) return;
    if (l.nextMatchAt && this.now() < l.nextMatchAt) return;
    const [a, b] = l.queue;
    this._startMatch([a, b], 'lobby', l);
  }

  // ---------- matchmaking ----------
  on_mm_queue(c, m) {
    const mode = m.mode === 'ranked' ? 'ranked' : 'casual';
    if (this._inActiveMatch(c.playerId)) throw new HubError('busy', 'Finish your current match first.');
    if (c.lobbyId) this._leaveLobby(c);
    this._leaveQueue(c.playerId);
    this.queues[mode].push({ playerId: c.playerId, since: this.now() });
    c.send({ t: 'mm.status', mode, searching: true, since: this.now() });
    this._broadcastStats();
    this.tickMatchmaking();
  }

  on_mm_cancel(c) {
    this._leaveQueue(c.playerId);
    c.send({ t: 'mm.status', searching: false });
    this._broadcastStats();
  }

  _leaveQueue(pid) {
    for (const k of Object.keys(this.queues)) this.queues[k] = this.queues[k].filter(e => e.playerId !== pid);
  }

  _inActiveMatch(pid) {
    for (const m of this.matches.values()) if (m.phase !== 'done' && m.players.includes(pid)) return m;
    return null;
  }

  /** Called every second by index.js. Ranked window widens the longer people wait. */
  tickMatchmaking() {
    const now = this.now();
    // casual: FIFO pairs
    while (this.queues.casual.length >= 2) {
      const [a, b] = this.queues.casual.splice(0, 2);
      this._startMatch([a.playerId, b.playerId], 'casual');
    }
    // ranked: closest rating within window
    const q = this.queues.ranked;
    const used = new Set();
    const window = e => 100 + 25 * Math.floor((now - e.since) / 5000);
    const rating = e => this.accounts.get(e.playerId)?.rating ?? 1500;
    const sorted = q.slice().sort((x, y) => x.since - y.since);
    for (const e of sorted) {
      if (used.has(e.playerId)) continue;
      let best = null, bestDiff = Infinity;
      for (const o of sorted) {
        if (o === e || used.has(o.playerId)) continue;
        const diff = Math.abs(rating(e) - rating(o));
        if (diff <= Math.min(window(e), window(o)) && diff < bestDiff) { best = o; bestDiff = diff; }
      }
      if (best) { used.add(e.playerId); used.add(best.playerId); this._startMatch([e.playerId, best.playerId], 'ranked'); }
    }
    if (used.size) this.queues.ranked = q.filter(e => !used.has(e.playerId));
    this._tickMatches(now);
  }

  // ---------- matches: character select -> connect -> play -> report ----------
  _startMatch(players, mode, lobby = null) {
    for (const pid of players) this._leaveQueue(pid);
    // random sides
    if (this.random() < 0.5) players = [players[1], players[0]];
    const m = {
      id: uid(8), mode, lobbyId: lobby?.id ?? null, players,
      phase: 'select', deadline: this.now() + SELECT_SECONDS * 1000,
      hover: {}, picks: {}, keys: {}, endpoints: {}, reports: {}, ready: {},
      seed: crypto.randomBytes(4).readUInt32LE(0), stage: 'random',
    };
    for (const pid of players) m.keys[pid] = uid(12);
    this.matches.set(m.id, m);
    if (lobby) { lobby.matchId = m.id; lobby.queue = lobby.queue.filter(p => !players.includes(p)); this._pushLobby(lobby); }
    for (const pid of players) {
      this._toPlayer(pid, { t: 'mm.found', matchId: m.id, mode, side: players.indexOf(pid) + 1, opponent: this._memberView(players.find(x => x !== pid)) });
    }
    this._pushSelect(m);
    this._broadcastStats();
    return m;
  }

  _selectState(m) {
    return {
      t: 'cs.state', matchId: m.id, mode: m.mode, phase: m.phase,
      secondsLeft: Math.max(0, Math.ceil((m.deadline - this.now()) / 1000)),
      players: m.players.map((pid, i) => ({ ...this._memberView(pid), side: i + 1, hover: m.hover[pid] ?? null, pick: m.picks[pid] ?? null })),
    };
  }

  _pushSelect(m) {
    const s = this._selectState(m);
    for (const pid of m.players) this._toPlayer(pid, s);
    if (m.lobbyId) { const l = this.lobbies.get(m.lobbyId); if (l) for (const pid of l.members) if (!m.players.includes(pid)) this._toPlayer(pid, { ...s, spectating: true }); }
  }

  _myMatch(c, matchId) {
    const m = this.matches.get(matchId);
    if (!m || !m.players.includes(c.playerId)) throw new HubError('no_match', 'No such match.');
    return m;
  }

  on_cs_hover(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'select' || m.picks[c.playerId]) return;
    if (msg.charId !== 'random' && !ROSTER_IDS.has(msg.charId)) return;
    m.hover[c.playerId] = msg.charId;
    this._pushSelect(m);
  }

  on_cs_lock(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'select') return;
    let id = msg.charId;
    if (id !== 'random' && !ROSTER_IDS.has(id)) throw new HubError('bad_char', 'Unknown character.');
    m.picks[c.playerId] = id;
    this._pushSelect(m);
    if (m.players.every(p => m.picks[p])) this._toConnect(m);
  }

  on_cs_unlock(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'select') return;
    delete m.picks[c.playerId];
    this._pushSelect(m);
  }

  _resolveRandom(id) {
    if (id !== 'random') return id;
    const pool = ROSTER.filter(r => !r.dlc && r.id !== 'inferno');
    return pool[Math.floor(this.random() * pool.length)].id;
  }

  _toConnect(m) {
    for (const p of m.players) m.picks[p] = this._resolveRandom(m.picks[p] ?? m.hover[p] ?? 'random');
    m.phase = 'connecting';
    m.deadline = this.now() + CONNECT_SECONDS * 1000;
    this._pushSelect(m);
    m.players.forEach((pid, i) => {
      this._toPlayer(pid, {
        t: 'match.start', matchId: m.id, mode: m.mode, side: i + 1, seed: m.seed, stage: m.stage,
        key: m.keys[pid], udp: true,
        players: m.players.map((p, j) => ({ ...this._memberView(p), side: j + 1, char: m.picks[p] })),
      });
    });
  }

  /** UDP rendezvous packet: {matchId, playerId, key, local?:{ip,port}} from endpoint {address, port}. */
  onUdp(packet, endpoint) {
    const m = this.matches.get(packet?.matchId);
    if (!m || !m.players.includes(packet.playerId) || m.keys[packet.playerId] !== packet.key) return;
    if (m.phase !== 'connecting' && m.phase !== 'playing') return;
    m.endpoints[packet.playerId] = { address: endpoint.address, port: endpoint.port, local: packet.local ?? null };
    this.udpSend?.(endpoint, { t: 'rv.ack', matchId: m.id });
    if (m.players.every(p => m.endpoints[p])) {
      for (const pid of m.players) {
        const other = m.players.find(x => x !== pid);
        const peer = { t: 'match.peer', matchId: m.id, peer: m.endpoints[other], peerId: other };
        this._toPlayer(pid, peer);
        const ep = m.endpoints[pid];
        this.udpSend?.({ address: ep.address, port: ep.port }, peer);
      }
    }
  }

  /** Client says the P2P link is up (both sides must say so). */
  on_match_ready(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'connecting') return;
    m.ready[c.playerId] = true;
    if (m.players.every(p => m.ready[p])) {
      m.phase = 'playing';
      m.playDeadline = this.now() + MATCH_MAX_MS;
      for (const pid of m.players) this._toPlayer(pid, { t: 'match.playing', matchId: m.id });
    }
  }

  /** Both clients report the winner. Agreement finalizes; disagreement voids a ranked match. */
  on_match_report(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'playing') throw new HubError('bad_phase', 'Match is not in progress.');
    if (!m.players.includes(msg.winner)) throw new HubError('bad_winner', 'Winner must be a player.');
    m.reports[c.playerId] = msg.winner;
    // a match never hangs: once one result is in, the other side has REPORT_WAIT_MS, else no contest
    if (!m.reportDeadline) m.reportDeadline = this.now() + REPORT_WAIT_MS;
    const reps = m.players.map(p => m.reports[p]);
    if (reps.every(Boolean)) {
      if (reps[0] === reps[1]) this._finishMatch(m, reps[0]);
      else this._finishMatch(m, null, 'disputed');
    }
  }

  // A player's launcher reports a disconnect while the match is in progress (its lobby connection is fine):
  //   who 'self'     - its own game was lost (crashed / closed): ranked forfeit, casual no contest
  //   who 'opponent' - the link to the opponent was lost. Both sides report -> no contest. Only one side reports and the
  //                    other stays silent for LOST_WAIT_MS -> the silent side forfeits (ranked) / no contest (casual).
  on_match_disconnect(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'playing') throw new HubError('bad_phase', 'Match is not in progress.');
    const other = m.players.find(p => p !== c.playerId);
    if (msg.who === 'self') {
      return m.mode === 'ranked' ? this._finishMatch(m, other, 'forfeit') : this._finishMatch(m, null, 'no_contest');
    }
    m.lost = m.lost ?? {};
    m.lost[c.playerId] = this.now();
    if (m.lost[other]) return this._finishMatch(m, null, 'no_contest');
    if (!m.lostDeadline) m.lostDeadline = this.now() + LOST_WAIT_MS;
  }

  _finishMatch(m, winner, reason = 'reported') {
    m.phase = 'done';
    m.finishedAt = this.now();
    // the in-game rematch offer starts at the result (an idle after-battle menu ends after REMATCH_WAIT_MS)
    if (reason === 'reported' && !m.lobbyId && (m.mode === 'casual' || m.mode === 'ranked')) m.rematchDeadline = m.finishedAt + REMATCH_WAIT_MS;
    const [a, b] = m.players;
    const pa = this.accounts.get(a), pb = this.accounts.get(b);
    let deltas = null;
    const friendly = m.mode === 'ranked' && (m.round ?? 0) >= RANKED_RATED_ROUNDS;
    if (winner && pa && pb && !friendly) {
      const aWon = winner === a;
      if (m.mode === 'ranked') {
        const r = rateMatch(pa.rating, pb.rating, aWon, pa.rankedGames, pb.rankedGames);
        pa.rating = r.a; pb.rating = r.b; pa.rankedGames++; pb.rankedGames++;
        deltas = { [a]: r.deltaA, [b]: r.deltaB };
      } else { pa.casualGames++; pb.casualGames++; }
      (aWon ? pa : pb).wins++;
      (aWon ? pb : pa).losses++;
      this.accounts.saveSoon();
    }
    for (const pid of m.players) this._toPlayer(pid, { t: 'match.result', matchId: m.id, winner, reason, deltas, friendly, player: this._profile(pid) });
    this._releaseLobby(m, winner);
    this._broadcastStats();
  }

  // ---------- in-game rematch (the game's own after-battle menu) ----------
  // Each player's launcher sends match.rematch once its player picks Rematch in the game. When both have, a new match
  // with the same players, sides and characters starts in phase 'playing' (the games restart the battle themselves;
  // the bridges agree on seed and stage between them). Not for lobby matches (their queue picks the next pair).
  // A player who leaves from the game's menu sends match.rematch_cancel; no answer in REMATCH_WAIT_MS ends it too.
  on_match_rematch(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'done' || m.lobbyId || m.rematchOff || !m.finishedAt) throw new HubError('bad_phase', 'This match cannot be rematched.');
    if (m.next) return this._toPlayer(c.playerId, this._rematchedMsg(this.matches.get(m.next), m, c.playerId));
    // kind 'change' (the overlay's OK after a stage/character change): both must send the same setup
    const kind = msg.kind === 'change' ? 'change' : 'same';
    let setup = null;
    if (kind === 'change') {
      const st = msg.setup?.stage, pk = msg.setup?.picks;
      if (typeof st !== 'string' || !/^STG\d{3}(_[A-Z])*$/.test(st) || !pk || !m.players.every(p => ROSTER_IDS.has(pk[p])))
        throw new HubError('bad_setup', 'Unknown stage or character.');
      setup = { stage: st, picks: Object.fromEntries(m.players.map(p => [p, pk[p]])) };
    }
    m.rematch = m.rematch ?? {};
    m.rematch[c.playerId] = { kind, setup };
    if (!m.rematchDeadline) throw new HubError('bad_phase', 'This match cannot be rematched.');   // only a reported casual / ranked result opens the window
    if (!m.players.every(p => m.rematch[p])) return;
    const [ra, rb] = m.players.map(p => m.rematch[p]);
    if (ra.kind !== rb.kind || JSON.stringify(ra.setup) !== JSON.stringify(rb.setup)) return this._rematchOff(m, 'mismatch');
    // both picked: only if both are still online and free (not queued, not in another match)
    const busy = m.players.some(p => !this.online.has(p) || this._inActiveMatch(p) || Object.values(this.queues).some(q => q.some(e => e.playerId === p)));
    if (busy) return this._rematchOff(m, 'busy');
    for (const p of m.players) this._leaveQueue(p);
    const n = {
      id: uid(8), mode: m.mode, lobbyId: null, players: m.players.slice(), round: (m.round ?? 0) + 1, from: m.id,
      phase: 'playing', deadline: this.now(), playDeadline: this.now() + MATCH_MAX_MS, hover: {}, picks: { ...(ra.setup?.picks ?? m.picks) }, keys: { ...m.keys }, endpoints: {}, reports: {}, ready: {},
      seed: crypto.randomBytes(4).readUInt32LE(0), stage: ra.setup?.stage ?? m.stage, kind: ra.kind,
    };
    this.matches.set(n.id, n);
    m.next = n.id; m.rematchDeadline = 0;
    for (const pid of n.players) this._toPlayer(pid, this._rematchedMsg(n, m, pid));
    this._broadcastStats();
  }

  // everything a launcher needs to start its bridge for the new match (same fields as match.start)
  _rematchedMsg(n, m, pid) {
    return { t: 'match.rematched', matchId: n.id, from: m.id, round: n.round, mode: n.mode, kind: n.kind ?? 'same',
      rated: n.mode !== 'ranked' || n.round < RANKED_RATED_ROUNDS,
      side: n.players.indexOf(pid) + 1, seed: n.seed, stage: n.stage, key: n.keys[pid], udp: true,
      players: n.players.map((p, j) => ({ ...this._memberView(p), side: j + 1, char: n.picks[p] })) };
  }

  on_match_rematch_cancel(c, msg) {
    const m = this._myMatch(c, msg.matchId);
    if (m.phase !== 'done' || m.rematchOff) return;
    if (m.next) {
      // both had picked, then one left before the new battle got going (its launcher had not heard of the new match
      // yet): the new match is void. Later than that a cancel changes nothing (leaving a fight is a disconnect).
      const n = this.matches.get(m.next);
      if (n && n.phase === 'playing' && !Object.keys(n.reports).length && this.now() - n.deadline < REMATCH_VOID_MS) this._finishMatch(n, null, 'no_contest');
      return;
    }
    this._rematchOff(m, 'left', c.playerId);
  }

  _rematchOff(m, reason, by = null) {
    m.rematchOff = reason; m.rematchDeadline = 0;
    for (const pid of m.players) if (pid !== by) this._toPlayer(pid, { t: 'match.rematch_off', matchId: m.id, reason });
  }

  _abortMatch(m, reason, leaver = null) {
    // Leaving a ranked match after it started counts as a loss.
    if (m.mode === 'ranked' && m.phase === 'playing' && leaver) {
      return this._finishMatch(m, m.players.find(p => p !== leaver), 'forfeit');
    }
    m.phase = 'done';
    for (const pid of m.players) this._toPlayer(pid, { t: 'match.aborted', matchId: m.id, reason });
    this._releaseLobby(m, null);
    this._broadcastStats();
  }

  _releaseLobby(m, winner) {
    const l = m.lobbyId && this.lobbies.get(m.lobbyId);
    if (!l) return;
    l.matchId = null;
    if (winner) {
      const loser = m.players.find(p => p !== winner);
      this._systemChat(l, `${this.accounts.get(winner).username} defeats ${this.accounts.get(loser).username}!`);
      // winner stays at the front, loser to the back
      if (l.members.includes(winner)) l.queue.unshift(winner);
      if (l.members.includes(loser)) l.queue.push(loser);
    }
    l.nextMatchAt = this.now() + ROTATE_DELAY_MS;
    this._pushLobby(l);
  }

  _tickMatches(now) {
    for (const l of this.lobbies.values()) if (l.nextMatchAt && now >= l.nextMatchAt) { l.nextMatchAt = 0; this._tryLobbyMatch(l); }
    for (const m of this.matches.values()) {
      if (m.phase === 'select') {
        if (now >= m.deadline) this._toConnect(m);
        else this._pushSelect(m);
      } else if (m.phase === 'connecting' && now >= m.deadline) {
        this._abortMatch(m, 'connect_timeout');
      } else if (m.phase === 'playing' && m.lostDeadline && now >= m.lostDeadline) {
        const reporter = Object.keys(m.lost)[0];             // the one that still answers; the other went silent
        if (m.mode === 'ranked') this._finishMatch(m, reporter, 'forfeit'); else this._finishMatch(m, null, 'no_contest');
      } else if (m.phase === 'playing' && m.reportDeadline && now >= m.reportDeadline) {
        this._finishMatch(m, null, 'no_contest');
      } else if (m.phase === 'playing' && m.playDeadline && now >= m.playDeadline) {
        this._finishMatch(m, null, 'no_contest');
      }
      if (m.phase === 'done' && m.rematchDeadline && now >= m.rematchDeadline) this._rematchOff(m, 'timeout');
      if (m.phase === 'done' && now - Math.max(m.deadline, m.finishedAt ?? 0) > 10 * 60_000) {
        if (m.rematchDeadline && !m.next && !m.rematchOff) this._rematchOff(m, 'timeout');
        this.matches.delete(m.id);
      }
    }
  }
}

export class HubError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
