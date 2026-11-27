// Hub: all lobby / chat / matchmaking / character-select / match state.
// Transport-agnostic: index.js feeds it messages from WebSockets and UDP; tests feed it directly.
import crypto from 'node:crypto';
import { AccountError } from './accounts.js';
import { tierFor, rankFor } from './rating.js';
import { applyRankedResult } from './ranked.js';
import { normalizeFilters, barsFor, staticPass, linkPass, pingLowerBound } from './filters.js';
import { ROSTER, ROSTER_IDS } from './roster.js';
import { TournamentError } from './tournament.js';
import { tournamentMethods } from './tournament-hub.js';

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
// ranked search (ranked mode design 2026-11-26): pair -> test link (probe) -> match offer -> match
const OFFER_MS = 15_000;
const PROBE_MS = 2_000, PROBE_LINK_MS = 5_000, PROBE_SLACK_MS = 1_000;   // a probe result is due within 8 s
const PAIR_CACHE_MS = 600_000, DECLINE_BLOCK_MS = 600_000;
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const uid = (n = 6) => crypto.randomBytes(n).toString('base64url');
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

export class Hub {
  /** @param {import('./accounts.js').AccountStore} accounts */
  constructor(accounts, { now = () => Date.now(), random = Math.random, minVersion = null, downloadUrl = null, log = () => {}, offerMs = OFFER_MS } = {}) {
    this.log = log;
    this.offerMs = offerMs;         // how long a match offer waits for both answers
    this.minVersion = minVersion;     // pre-alpha: older launchers are turned away with downloadUrl
    this.downloadUrl = downloadUrl;
    this.accounts = accounts;
    this.now = now;
    this.random = random;
    this.conns = new Map();      // connId -> conn
    this.online = new Map();     // playerId -> connId
    this.lobbies = new Map();    // lobbyId -> lobby
    this.queues = { casual: [], ranked: [] }; // { playerId, since } (+ ranked: ctype, hubRtt, filters, busy)
    this.probes = new Map();     // probeId -> { id, players, keys, endpoints, results, deadline }
    this.offers = new Map();     // offerId -> { id, players, link, answers, deadline }
    this.pairInfo = new Map();   // pairKey -> { ping, bars, at }   measured test links
    this.blocks = new Map();     // pairKey -> until               declined / failed pairs
    this.matches = new Map();    // matchId -> match
    this.tournaments = new Map(); // tournamentId -> tournament (tournament.js + .hub: calls, watchers, chat)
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
      if (e instanceof AccountError || e instanceof HubError || e instanceof TournamentError) this._err(c, e.code, e.message, msg);
      else { console.error(e); this._err(c, 'server', 'Server error.', msg); }
    }
  }

  _name(pid) { return this.accounts.players.get(pid)?.username ?? pid; }
  _err(c, code, message, req) { c.send({ t: 'error', code, message, re: req?.t }); }
  _toPlayer(pid, obj) { const c = this.conns.get(this.online.get(pid)); if (c) c.send(obj); }

  // ---------- auth ----------
  on_ping(c, m) { c.send({ t: 'pong', ts: m.ts }); }
  on_register(c, m) { if (this._versionOk(c, m)) this._authed(c, this.accounts.register(m.username, m.password)); }
  on_login(c, m) { if (this._versionOk(c, m)) this._authed(c, this.accounts.login(m.username, m.password)); }
  on_resume(c, m) { if (this._versionOk(c, m)) this._authed(c, this.accounts.resume(m.token)); }

  _versionOk(c, m) {
    if (!this.minVersion) return true;
    if (typeof m.version === 'string' && compareVersions(m.version, this.minVersion) >= 0) return true;
    c.send({ t: 'error', code: 'outdated', url: this.downloadUrl, re: m.t, message: 'A newer pre-alpha build is out. Please install it.' });
    return false;
  }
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
    c.send({ t: 'welcome', token, player: this._profile(player.id), filters: this.accounts.players.get(player.id)?.filters });
    this._tnResend(player.id);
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

  _top10() {
    return [...this.accounts.players.values()].filter(p => p.rankedGames > 0 && !(p.placementLeft > 0))
      .sort((a, b) => b.rating - a.rating).slice(0, 10).map(p => p.id);
  }

  /** Shown title / badges: only ones the player unlocked; at most 3 badges. */
  on_profile_set(c, m) {
    const rec = this.accounts.players.get(c.playerId);
    if (!rec) return;
    if (m.shownTitle !== undefined) {
      if (m.shownTitle !== null && !rec.titles?.includes(m.shownTitle)) throw new HubError('locked', 'You have not unlocked that title yet.');
      rec.shownTitle = m.shownTitle;
    }
    if (Array.isArray(m.shownBadges)) rec.shownBadges = [...new Set(m.shownBadges)].filter(b => rec.badges?.includes(b)).slice(0, 3);
    this.accounts.saveSoon();
    c.send({ t: 'profile', player: this._profile(c.playerId), online: true });
  }

  on_leaderboard(c) {
    const top = [...this.accounts.players.values()]
      .filter(p => p.rankedGames > 0)
      .sort((a, b) => b.rating - a.rating).slice(0, 50)
      .map((p, i) => ({ rank: i + 1, id: p.id, username: p.username, rating: p.rating, tier: tierFor(p.rating).name, wins: p.wins, losses: p.losses,
        rankName: this.accounts.publicProfile(p.id).rank, shownTitle: p.shownTitle ?? null, shownBadges: p.shownBadges ?? [] }));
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
    if (m.join !== false && this._tnBusy(c.playerId)) throw new HubError('busy', 'You are playing in a tournament.');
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
    if (this._tnBusy(c.playerId)) throw new HubError('busy', 'You are playing in a tournament.');
    const rec = this.accounts.players.get(c.playerId);
    if (mode === 'ranked' && rec?.cooldownUntil > this.now()) {
      return c.send({ t: 'error', code: 'cooldown', until: rec.cooldownUntil, re: m.t,
        message: 'Ranked search is locked for a while after repeated disconnects.' });
    }
    if (c.lobbyId) this._leaveLobby(c);
    this._leaveQueue(c.playerId);
    const entry = { playerId: c.playerId, since: this.now() };
    if (mode === 'ranked') {
      const filters = normalizeFilters(m.filters ?? rec?.filters);
      if (rec) { rec.filters = filters; this.accounts.saveSoon(); }
      Object.assign(entry, {
        ctype: ({ wired: 'wired', wifi: 'wifi' })[String(m.ctype ?? '').toLowerCase().replace(/[^a-z]/g, '')] ?? 'unknown',   // the launcher says Wired / Wi-Fi
        hubRtt: Number.isFinite(m.hubRtt) && m.hubRtt >= 0 ? m.hubRtt : 0, filters, busy: null,
      });
    }
    this.queues[mode].push(entry);
    if (mode === 'ranked') this.log(`ranked: ${this._name(c.playerId)} searching (${entry.ctype}, hub rtt ${entry.hubRtt} ms, filters ${JSON.stringify(entry.filters)})`);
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
    const e = this.queues.ranked.find(x => x.playerId === pid);
    if (e?.busy) {
      if (this.probes.has(e.busy)) this._endProbe(this.probes.get(e.busy), false);
      else if (this.offers.has(e.busy)) this._endOffer(this.offers.get(e.busy), 'gone');
    }
    for (const k of Object.keys(this.queues)) this.queues[k] = this.queues[k].filter(x => x.playerId !== pid);
  }

  _inActiveMatch(pid) {
    for (const m of this.matches.values()) if (m.phase !== 'done' && m.players.includes(pid)) return m;
    return null;
  }

  /** Called every second by index.js. */
  tickMatchmaking() {
    const now = this.now();
    // casual: FIFO pairs
    while (this.queues.casual.length >= 2) {
      const [a, b] = this.queues.casual.splice(0, 2);
      this._startMatch([a.playerId, b.playerId], 'casual');
    }
    for (const p of [...this.probes.values()]) if (now > p.deadline) this._endProbe(p, true);
    for (const o of [...this.offers.values()]) if (now > o.deadline) this._offerTimeout(o);
    this._pairRanked(now);
    this._tickMatches(now);
    this._tickTournaments(now);
  }

  // ---------- ranked: filters -> test link -> offer ----------
  _rankedView(e) {
    const rating = this.accounts.get(e.playerId)?.rating ?? 1500;
    return { ...e, rating, rankIndex: rankFor(rating).index };
  }

  _freshPair(key, now) {
    const info = this.pairInfo.get(key);
    return info && now - info.at < PAIR_CACHE_MS ? info : null;
  }

  /** Oldest free searcher first; its candidates pass both players' filters, closest ping first, then rating. */
  _pairRanked(now) {
    const sorted = this.queues.ranked.slice().sort((x, y) => x.since - y.since);
    for (const e of sorted) {
      if (e.busy || !this.queues.ranked.includes(e)) continue;
      const A = this._rankedView(e);
      const cands = [];
      for (const o of sorted) {
        if (o === e || o.busy) continue;
        const B = this._rankedView(o);
        const key = pairKey(e.playerId, o.playerId);
        if ((this.blocks.get(key) ?? 0) > now || !staticPass(A, B)) continue;
        const limits = [A.filters.maxPing, B.filters.maxPing].filter(x => x > 0);
        const lb = pingLowerBound(A, B);
        if (limits.length && lb > Math.min(...limits)) continue;
        const cached = this._freshPair(key, now);
        if (cached && !linkPass(A, B, cached)) continue;
        cands.push({ o, cached, order: cached ? cached.ping : lb, diff: Math.abs(A.rating - B.rating) });
      }
      if (!cands.length) continue;
      cands.sort((x, y) => x.order - y.order || x.diff - y.diff);
      const best = cands[0];
      if (best.cached) this._offer(e, best.o, best.cached);
      else this._probe(e, best.o, now);
    }
  }

  _probe(ea, eb, now) {
    const p = { id: uid(8), players: [ea.playerId, eb.playerId], keys: {}, endpoints: {}, results: {},
      deadline: now + PROBE_LINK_MS + PROBE_MS + PROBE_SLACK_MS };
    for (const pid of p.players) p.keys[pid] = uid(12);
    ea.busy = eb.busy = p.id;
    this.probes.set(p.id, p);
    this.log(`ranked: test link ${p.id} ${this._name(ea.playerId)} <-> ${this._name(eb.playerId)}`);
    for (const pid of p.players) {
      this._toPlayer(pid, { t: 'mm.probe', probeId: p.id, peerId: p.players.find(x => x !== pid), key: p.keys[pid], ms: PROBE_MS });
    }
  }

  /** Ends a probe; failed = no usable result (timeout / no link): the pair is blocked for a while. */
  _endProbe(p, failed) {
    if (!this.probes.has(p.id)) return;
    this.probes.delete(p.id);
    if (failed) this.log(`ranked: test link ${p.id} failed (${Object.keys(p.endpoints).length}/2 reached the rendezvous)`);
    for (const pid of p.players) {
      const e = this.queues.ranked.find(x => x.playerId === pid);
      if (e?.busy === p.id) e.busy = null;
      this._toPlayer(pid, { t: 'mm.probe_end', probeId: p.id });
    }
    if (failed) this.blocks.set(pairKey(...p.players), this.now() + DECLINE_BLOCK_MS);
  }

  on_mm_probe_result(c, m) {
    const p = this.probes.get(m.probeId);
    if (!p || !p.players.includes(c.playerId)) return;
    if (m.failed || !Number.isFinite(m.ping)) return this._endProbe(p, true);
    p.results[c.playerId] = { ping: m.ping, lost: Number(m.lost) || 0, jitter: Number(m.jitter) || 0 };
    if (!p.players.every(x => p.results[x])) return;
    const rs = p.players.map(x => p.results[x]);
    const ping = Math.round(Math.max(...rs.map(r => r.ping)));     // the worse of the two sides
    const stalls = rs.some(r => r.lost > 0 || r.jitter > 30);
    const link = { ping, bars: barsFor(ping, stalls), at: this.now() };
    this.log(`ranked: test link ${p.id} ping ${ping} ms, ${link.bars} bars${stalls ? ' (stalls)' : ''}`);
    this.pairInfo.set(pairKey(...p.players), link);
    this._endProbe(p, false);
    const [ea, eb] = p.players.map(x => this.queues.ranked.find(e => e.playerId === x));
    if (ea && eb && linkPass(this._rankedView(ea), this._rankedView(eb), link)) this._offer(ea, eb, link);
  }

  _offer(ea, eb, link) {
    const o = { id: uid(8), players: [ea.playerId, eb.playerId], link, answers: {}, deadline: this.now() + this.offerMs,
      ctype: { [ea.playerId]: ea.ctype, [eb.playerId]: eb.ctype } };
    ea.busy = eb.busy = o.id;
    this.offers.set(o.id, o);
    this.log(`ranked: offer ${o.id} ${this._name(ea.playerId)} vs ${this._name(eb.playerId)}`);
    for (const pid of o.players) {
      const opp = o.players.find(x => x !== pid);
      this._toPlayer(pid, { t: 'mm.offer', offerId: o.id, opponent: this._profile(opp), ping: link.ping, bars: link.bars,
        ctypes: { me: o.ctype[pid], opp: o.ctype[opp] }, deadline: o.deadline, ms: this.offerMs });
    }
  }

  /** result: 'accepted' | 'declined' | 'timeout' | 'gone'. Players still queued go back to searching. */
  _endOffer(o, result) {
    this.offers.delete(o.id);
    this.log(`ranked: offer ${o.id} ${result}`);
    for (const pid of o.players) {
      const e = this.queues.ranked.find(x => x.playerId === pid);
      if (e?.busy === o.id) e.busy = null;
      this._toPlayer(pid, { t: 'mm.offer_end', offerId: o.id, result });
    }
    if (result === 'declined' || result === 'timeout') this.blocks.set(pairKey(...o.players), this.now() + DECLINE_BLOCK_MS);
  }

  on_mm_answer(c, m) {
    const o = this.offers.get(m.offerId);
    if (!o || !o.players.includes(c.playerId) || o.answers[c.playerId] !== undefined) return;
    o.answers[c.playerId] = m.accept === true;
    if (m.accept !== true) return this._endOffer(o, 'declined');
    if (o.players.every(p => o.answers[p])) {
      this._endOffer(o, 'accepted');
      this._startMatch(o.players.slice(), 'ranked');
    }
  }

  _offerTimeout(o) {
    this._endOffer(o, 'timeout');
    for (const pid of o.players) {
      if (o.answers[pid]) continue;   // the accepter keeps searching, with its place in the queue
      this.queues.ranked = this.queues.ranked.filter(x => x.playerId !== pid);
      this._toPlayer(pid, { t: 'mm.status', mode: 'ranked', searching: false, reason: 'timeout' });
    }
    this._broadcastStats();
  }

  // ---------- matches: character select -> connect -> play -> report ----------
  _startMatch(players, mode, lobby = null, extra = {}) {
    for (const pid of players) this._leaveQueue(pid);
    // random sides
    if (this.random() < 0.5) players = [players[1], players[0]];
    const m = {
      id: uid(8), mode, lobbyId: lobby?.id ?? null, players,
      phase: 'select', deadline: this.now() + SELECT_SECONDS * 1000,
      hover: {}, picks: {}, keys: {}, endpoints: {}, reports: {}, ready: {},
      seed: crypto.randomBytes(4).readUInt32LE(0), stage: 'random', ...extra,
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
    for (const pid of this._tnWatchers(m)) this._toPlayer(pid, { ...s, spectating: true });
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
    if (m.tournamentId) this._tnSpecStart(m);
  }

  /** UDP rendezvous packet: {matchId, playerId, key, local?:{ip,port}} from endpoint {address, port}. */
  onUdp(packet, endpoint) {
    if (packet?.t === 'sp.in' || packet?.t === 'sp.sub') return this._spUdp(packet, endpoint);   // spectator relay (tournament-hub.js)
    const probe = this.probes.get(packet?.matchId);
    if (probe) return this._probeUdp(probe, packet, endpoint);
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

  /** Probe rendezvous: like a match's, the peer endpoint goes out as 'probe.peer' (WebSocket + UDP). */
  _probeUdp(p, packet, endpoint) {
    if (!p.players.includes(packet.playerId) || p.keys[packet.playerId] !== packet.key) return;
    p.endpoints[packet.playerId] = { address: endpoint.address, port: endpoint.port, local: packet.local ?? null };
    this.udpSend?.(endpoint, { t: 'rv.ack', matchId: p.id });
    if (!p.players.every(x => p.endpoints[x])) return;
    for (const pid of p.players) {
      const other = p.players.find(x => x !== pid);
      const peer = { t: 'probe.peer', probeId: p.id, matchId: p.id, peer: p.endpoints[other], peerId: other };
      this._toPlayer(pid, peer);
      this.udpSend?.({ address: p.endpoints[pid].address, port: p.endpoints[pid].port }, peer);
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
    this.log(`match ${m.id} (${m.mode}): ${this._name(c.playerId)} reports ${this._name(msg.winner)} won`);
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
    this.log(`match ${m.id} (${m.mode}${m.round ? ' round ' + m.round : ''}) finished: ${reason}, winner ${winner ? this._name(winner) : 'none'}`);
    m.phase = 'done';
    m.finishedAt = this.now();
    // the in-game rematch offer starts at the result (an idle after-battle menu ends after REMATCH_WAIT_MS)
    if (reason === 'reported' && !m.lobbyId && (m.mode === 'casual' || m.mode === 'ranked')) m.rematchDeadline = m.finishedAt + REMATCH_WAIT_MS;
    const [a, b] = m.players;
    const pa = this.accounts.get(a), pb = this.accounts.get(b);
    let deltas = null, rankChanges = null;
    const friendly = m.mode === 'ranked' && (m.round ?? 0) >= RANKED_RATED_ROUNDS;
    if (winner && pa && pb && !friendly && m.mode !== 'tournament') {
      const aWon = winner === a;
      if (m.mode === 'ranked') {
        // the loser of a forfeit is the player who left / lost the link (penalties, ranked.js)
        const [w, l] = aWon ? [pa, pb] : [pb, pa];
        const r = applyRankedResult(w, l, { forfeit: reason === 'forfeit', now: this.now(), top10: id => this._top10().includes(id) });
        deltas = { [w.id]: r.deltaWin, [l.id]: r.deltaLose };
        rankChanges = r.changes;
      } else {
        pa.casualGames++; pb.casualGames++;
        (aWon ? pa : pb).wins++;
        (aWon ? pb : pa).losses++;
      }
      this.accounts.saveSoon();
    }
    // tournament: the game counts toward its set; the next game of an undecided set comes through the in-game rematch
    if (m.mode === 'tournament' && !this._tnGameOver(m, winner) && winner) m.rematchDeadline = m.finishedAt + REMATCH_WAIT_MS;
    for (const pid of m.players) this._toPlayer(pid, { t: 'match.result', matchId: m.id, winner, reason, deltas, friendly, setId: m.setId ?? null, rankChange: rankChanges?.[pid] ?? null, player: this._profile(pid) });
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
    if (m.mode !== 'tournament' && m.players.some(p => this._tnBusy(p))) return this._rematchOff(m, 'busy');   // a tournament set comes first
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
      ...(m.tournamentId ? { tournamentId: m.tournamentId, setId: m.setId } : {}),
    };
    this.matches.set(n.id, n);
    m.next = n.id; m.rematchDeadline = 0;
    if (n.tournamentId) { const s = this.tournaments.get(n.tournamentId)?.sets.find(x => x.id === n.setId); if (s) s.matchId = n.id; }
    for (const pid of n.players) this._toPlayer(pid, this._rematchedMsg(n, m, pid));
    if (n.tournamentId) this._tnSpecStart(n);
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
    if (m.tournamentId && !m.next) this._tnRecall(m);
  }

  _abortMatch(m, reason, leaver = null) {
    this.log(`match ${m.id} (${m.mode}) aborted: ${reason}${leaver ? ' by ' + this._name(leaver) : ''} in phase ${m.phase}`);
    // Leaving a tournament game after it started loses that game; the set is then called again (reconnect window).
    if (m.mode === 'tournament' && m.phase === 'playing' && leaver) {
      this._finishMatch(m, m.players.find(p => p !== leaver), 'forfeit');
      if (m.rematchDeadline && !m.next) this._rematchOff(m, 'left', leaver);
      return;
    }
    // Leaving a ranked match after it started counts as a loss.
    if (m.mode === 'ranked' && m.phase === 'playing' && leaver) {
      return this._finishMatch(m, m.players.find(p => p !== leaver), 'forfeit');
    }
    m.phase = 'done';
    for (const pid of m.players) this._toPlayer(pid, { t: 'match.aborted', matchId: m.id, reason });
    if (m.tournamentId) this._tnRecall(m);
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

/** Numeric x.y.z comparison; a suffix such as -prealpha is ignored. */
export function compareVersions(a, b) {
  const n = v => String(v).split('-')[0].split('.').map(x => parseInt(x, 10) || 0);
  const x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

export class HubError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

Object.assign(Hub.prototype, tournamentMethods);
