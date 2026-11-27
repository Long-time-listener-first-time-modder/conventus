// Tournament messages and timers for the Hub (mixed into Hub.prototype by hub.js). Bracket rules live in tournament.js;
// this file owns calls (ready timers), matches, watchers, chat and the tn.* messages.
//
// A called set: both players press Ready within TN_CALL_MS -> an ordinary hub match (mode 'tournament') starts. Later
// games of the set go through the in-game rematch. A game that is aborted, voided, or whose rematch falls through
// calls the set again (the same timer doubles as the reconnect window).
import crypto from 'node:crypto';
import {
  createTournament, joinTournament, leaveTournament, checkIn, startTournament, recordGame, voidGame, forfeitSet,
  higherSeed, setOf, toJSON, TournamentError,
} from './tournament.js';

export const TN_CALL_MS = 120_000;
export const TN_RECONNECT_MS = 120_000;
const TN_KEEP_DONE_MS = 30 * 60_000;
const TN_CHAT_KEEP = 50;
const SP_CHUNK = 120;          // frames per relayed spectator packet
const SP_PEND_MAX = 4000;      // frames held while waiting for a gap to be filled
const SP_LATE_FRAMES = 600;    // a game further along than this (10 s): a new watcher joins at the next game
export const ORGANIZER_OPTIONS = ['Manual seeding', 'Kick player', 'Edit result', 'Private / invite only', 'Custom rules',
  'Rated tournament', 'Multi-day tournament'];

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

export const tournamentMethods = {
  _tn(id) {
    const T = this.tournaments.get(id);
    if (!T) throw new TournamentError('no_tournament', 'No such tournament.');
    return T;
  },

  // still in a running tournament (not eliminated): can't queue or play elsewhere
  _tnBusy(pid) {
    for (const T of this.tournaments.values()) {
      if (T.state !== 'running' || !T.entrants.some(e => e.id === pid)) continue;
      const losses = T.sets.filter(s => s.state === 'done' && s.loser === pid).length;
      if (losses < 2) return T;
    }
    return null;
  },

  _tnView(T) {
    const names = {};
    for (const e of T.entrants) names[e.id] = this._name(e.id);
    names[T.hostId] = this._name(T.hostId);
    const { hub, ...bracket } = toJSON(T);   // hub-only fields (calls, watchers) are summarised below
    return {
      ...bracket, names, chat: hub.chat, watchers: hub.watchers.length,
      calls: Object.fromEntries(Object.entries(hub.calls).map(([sid, c]) => [sid, { secondsLeft: Math.max(0, Math.ceil((c.deadline - this.now()) / 1000)), ready: Object.keys(c.ready) }])),
      organizer: ORGANIZER_OPTIONS.map(name => ({ name, status: 'In development' })),
    };
  },

  _tnPush(T) {
    const msg = { t: 'tn.state', tournament: this._tnView(T) };
    const to = new Set([T.hostId, ...T.entrants.map(e => e.id), ...T.hub.watchers]);
    for (const pid of to) this._toPlayer(pid, msg);
  },

  _tnCallMsg(T, s, pid) {
    const c = T.hub.calls[s.id];
    return { t: 'tn.call', id: T.id, setId: s.id, bestOf: s.bestOf, wins: s.wins, opponent: this._memberView(s.a === pid ? s.b : s.a),
      secondsLeft: Math.max(0, Math.ceil((c.deadline - this.now()) / 1000)) };
  },

  _tnCall(T, sets, ms = TN_CALL_MS) {
    for (const s of sets) {
      if (s.state === 'done') continue;
      s.state = 'called';
      s.matchId = null;
      T.hub.calls[s.id] = { deadline: this.now() + ms, ready: {} };
      for (const pid of [s.a, s.b]) this._toPlayer(pid, this._tnCallMsg(T, s, pid));
    }
  },

  _tnAfter(T, ready) {
    if (T.state === 'done') { T.hub.doneAt = this.now(); T.hub.calls = {}; }
    this._tnCall(T, ready);
    this._tnPush(T);
  },

  // a player logged in again: the bracket and any call waiting for them
  _tnResend(pid) {
    for (const T of this.tournaments.values()) {
      if (T.state === 'done' || !(T.entrants.some(e => e.id === pid) || T.hub.watchers.includes(pid))) continue;
      this._toPlayer(pid, { t: 'tn.state', tournament: this._tnView(T) });
      const s = setOf(T, pid);
      if (s && T.hub.calls[s.id]) this._toPlayer(pid, this._tnCallMsg(T, s, pid));
    }
  },

  // ---------- messages ----------
  on_tn_list(c) {
    const items = [...this.tournaments.values()].filter(T => T.state !== 'done' || this.now() - T.hub.doneAt < TN_KEEP_DONE_MS)
      .map(T => ({ id: T.id, name: T.name, host: this._name(T.hostId), count: T.entrants.length, size: T.size, state: T.state }));
    c.send({ t: 'tn.list', items });
  },

  on_tn_create(c, m) {
    if (this._tnBusy(c.playerId) || this._tnOpenFor(c.playerId)) throw new TournamentError('busy', 'You are already in a tournament.');
    const name = clean(m.name, 32) || `${this._name(c.playerId)}'s tournament`;
    const T = createTournament({ id: crypto.randomBytes(6).toString('base64url'), name, hostId: c.playerId, size: m.size });
    T.hub = { watchers: [], chat: [], calls: {}, doneAt: 0 };
    this.tournaments.set(T.id, T);
    joinTournament(T, { id: c.playerId, rating: this.accounts.get(c.playerId)?.rating ?? 0 });
    this._tnPush(T);
  },

  _tnOpenFor(pid) {
    for (const T of this.tournaments.values()) if (T.state === 'open' && T.entrants.some(e => e.id === pid)) return T;
    return null;
  },

  on_tn_join(c, m) {
    const T = this._tn(m.id);
    const other = this._tnBusy(c.playerId) ?? this._tnOpenFor(c.playerId);
    if (other && other !== T) throw new TournamentError('busy', 'You are already in a tournament.');
    joinTournament(T, { id: c.playerId, rating: this.accounts.get(c.playerId)?.rating ?? 0 });
    this._tnPush(T);
  },

  on_tn_leave(c, m) {
    const T = this._tn(m.id);
    leaveTournament(T, c.playerId);
    this._toPlayer(c.playerId, { t: 'tn.left', id: T.id });
    if (!T.entrants.length) { this.tournaments.delete(T.id); return; }
    if (T.hostId === c.playerId) T.hostId = T.entrants[0].id;   // the host left before Start: the next entrant hosts
    this._tnPush(T);
  },

  on_tn_checkin(c, m) { const T = this._tn(m.id); checkIn(T, c.playerId); this._tnPush(T); },

  on_tn_start(c, m) {
    const T = this._tn(m.id);
    if (T.hostId !== c.playerId) throw new TournamentError('not_host', 'Only the host can start the tournament.');
    const before = T.entrants.map(e => e.id);
    const ready = startTournament(T);
    for (const pid of before) if (!T.entrants.some(e => e.id === pid)) this._toPlayer(pid, { t: 'tn.dropped', id: T.id, reason: 'not_checked_in' });
    // entrants leave every other queue (casual / ranked / lobby rotation): one match at a time
    for (const e of T.entrants) this._leaveQueue(e.id);
    for (const l of this.lobbies.values()) {
      const q = l.queue.filter(p => !T.entrants.some(e => e.id === p));
      if (q.length !== l.queue.length) { l.queue = q; this._pushLobby(l); }
    }
    this.log(`tournament ${T.id} "${T.name}" started with ${T.entrants.length} players`);
    this._tnAfter(T, ready);
  },

  on_tn_ready(c, m) {
    const T = this._tn(m.id);
    const s = setOf(T, c.playerId), call = s && T.hub.calls[s.id];
    if (!call) throw new TournamentError('bad_phase', 'You have no match call.');
    if (this._inActiveMatch(c.playerId)) throw new TournamentError('busy', 'Finish your current match first.');
    call.ready[c.playerId] = true;
    if (!call.ready[s.a] || !call.ready[s.b]) return this._tnPush(T);
    delete T.hub.calls[s.id];
    s.state = 'playing';
    const mt = this._startMatch([s.a, s.b], 'tournament', null, { tournamentId: T.id, setId: s.id });
    s.matchId = mt.id;
    this._tnPush(T);
  },

  on_tn_chat(c, m) {
    const T = this._tn(m.id);
    const text = clean(m.text, 240);
    if (!text) return;
    T.hub.chat.push({ from: c.playerId, name: this._name(c.playerId), text, ts: this.now() });
    if (T.hub.chat.length > TN_CHAT_KEEP) T.hub.chat.shift();
    this._tnPush(T);
  },

  on_tn_watch(c, m) {
    const T = this._tn(m.id);
    if (!T.hub.watchers.includes(c.playerId)) T.hub.watchers.push(c.playerId);
    // setId: also follow that set's character select (cs.state, spectating); without it only the bracket
    T.hub.watchSet ??= {};
    if (typeof m.setId === 'string') T.hub.watchSet[c.playerId] = m.setId; else delete T.hub.watchSet[c.playerId];
    c.send({ t: 'tn.state', tournament: this._tnView(T) });
    const s = typeof m.setId === 'string' && T.sets.find(x => x.id === m.setId);
    const mt = s?.matchId && this.matches.get(s.matchId);
    if (mt && (mt.phase === 'connecting' || mt.phase === 'playing')) {
      // the replay runs at normal speed from frame 0: a game well under way would never catch up, so join the next one
      if ((mt.inputLog?.length ?? 0) > SP_LATE_FRAMES) c.send({ t: 'sp.wait', id: T.id, setId: s.id, matchId: mt.id });
      else this._tnSpecStart(mt, [c.playerId]);
    }
  },

  on_tn_unwatch(c, m) {
    const T = this._tn(m.id);
    T.hub.watchers = T.hub.watchers.filter(p => p !== c.playerId);
    if (T.hub.watchSet) delete T.hub.watchSet[c.playerId];
  },

  // ---------- hooks called from hub.js ----------
  // ---------- spectator input relay (stage 2) ----------
  // Both players' bridges send the confirmed inputs of their game (sp.in, UDP, after GGPO settled them: never on the
  // players' input path). The server keeps one log per match, in frame order, and sends it on to each spectator that
  // subscribed (sp.sub, repeated by the spectator with the next frame it needs). Nothing here ever goes to a player.
  _tnSpecStart(m, only = null) {
    m.specKeys ??= {};
    const players = m.players.map((p, j) => ({ ...this._memberView(p), side: j + 1, char: m.picks[p] }));
    let root = m; while (root.from && this.matches.get(root.from)) root = this.matches.get(root.from);
    const seriesId = root.id;
    for (const pid of only ?? this._tnWatchers(m)) {
      m.specKeys[pid] ??= crypto.randomBytes(9).toString('base64url');
      this._toPlayer(pid, { t: 'sp.start', matchId: m.id, mode: m.mode, key: m.specKeys[pid], seed: m.seed, stage: m.stage, players, setId: m.setId,
        seriesId, round: m.round ?? 0, kind: m.kind ?? 'same' });   // a rematch's seed comes from (seriesId, round) in the bridges (rematchSeed)
    }
  },

  _tnSpecEnd(m) {
    for (const pid of Object.keys(m.specKeys ?? {})) this._toPlayer(pid, { t: 'sp.end', matchId: m.id });
  },

  _spUdp(packet, endpoint) {
    const m = this.matches.get(packet.matchId);
    if (!m) return;
    if (packet.t === 'sp.in') {
      if (!m.players.includes(packet.playerId) || m.keys[packet.playerId] !== packet.key) return;
      if (!Array.isArray(packet.inputs) || !Number.isInteger(packet.from) || packet.from < 0) return;
      const log = (m.inputLog ??= []), pend = (m.inputPend ??= new Map());
      packet.inputs.forEach((x, k) => {
        const f = packet.from + k;
        if (f >= log.length && pend.size < SP_PEND_MAX && Array.isArray(x)) pend.set(f, [x[0] & 0xffff, x[1] & 0xffff]);
      });
      while (pend.has(log.length)) { const f = log.length; log.push(pend.get(f)); pend.delete(f); }
      if (typeof packet.sum === 'string') (m.inputSums ??= {})[packet.from + packet.inputs.length - 1] = packet.sum;
      return this._spFlush(m);
    }
    if (packet.t === 'sp.sub') {
      if (!m.specKeys?.[packet.playerId] || m.specKeys[packet.playerId] !== packet.key) return;
      const subs = (m.specSubs ??= {});
      const sub = (subs[packet.playerId] ??= { sent: 0 });
      sub.ep = { address: endpoint.address, port: endpoint.port };
      if (Number.isInteger(packet.have) && packet.have >= 0) sub.sent = Math.min(packet.have, m.inputLog?.length ?? 0);
      return this._spFlush(m);
    }
  },

  _spFlush(m) {
    const log = m.inputLog ?? [];
    for (const sub of Object.values(m.specSubs ?? {})) {
      while (sub.ep && sub.sent < log.length) {
        const end = Math.min(log.length, sub.sent + SP_CHUNK);
        this.udpSend?.(sub.ep, { t: 'sp.in', matchId: m.id, from: sub.sent, inputs: log.slice(sub.sent, end), sum: m.inputSums?.[end - 1] ?? null });
        sub.sent = end;
      }
    }
  },

  /** A tournament game finished (winner null = it did not count). Returns true when the set is decided. */
  _tnGameOver(m, winner) {
    this._tnSpecEnd(m);
    const T = this.tournaments.get(m.tournamentId), s = T?.sets.find(x => x.id === m.setId);
    if (!s || s.state !== 'playing' || s.matchId !== m.id) return true;
    const ready = winner ? recordGame(T, s.id, winner) : voidGame(T, s.id);
    if (s.state !== 'done' && !winner) this._tnCall(T, [s]);   // a void game is played again from a new call
    this._tnAfter(T, ready);
    return s.state === 'done';
  },

  /** The game of a running set ended without a game result (aborted, rematch fell through): call the set again. */
  _tnRecall(m) {
    this._tnSpecEnd(m);
    const T = this.tournaments.get(m.tournamentId), s = T?.sets.find(x => x.id === m.setId);
    if (!s || s.state === 'done' || s.matchId !== m.id) return;
    this._tnCall(T, [s], TN_RECONNECT_MS);
    this._tnPush(T);
  },

  _tnWatchers(m) {
    const T = m.tournamentId && this.tournaments.get(m.tournamentId);
    return T ? T.hub.watchers.filter(p => !m.players.includes(p) && T.hub.watchSet?.[p] === m.setId) : [];
  },

  _tickTournaments(now) {
    for (const T of [...this.tournaments.values()]) {
      if (T.state === 'done') { if (now - T.hub.doneAt > TN_KEEP_DONE_MS) this.tournaments.delete(T.id); continue; }
      if (T.state !== 'running') continue;
      for (const [sid, call] of Object.entries(T.hub.calls)) {
        if (now < call.deadline) continue;
        delete T.hub.calls[sid];
        const s = T.sets.find(x => x.id === sid);
        if (!s || s.state === 'done') continue;
        // one no-show forfeits; both no-show -> the higher seed advances
        const loser = call.ready[s.a] ? s.b : call.ready[s.b] ? s.a : (higherSeed(T, s.a, s.b) === s.a ? s.b : s.a);
        this.log(`tournament ${T.id}: set ${sid} - ${this._name(loser)} did not answer the call`);
        this._tnAfter(T, forfeitSet(T, sid, loser));
        if (T.state === 'done') break;
      }
    }
  },
};
