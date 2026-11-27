// Tournament bracket logic: double elimination, pure (no I/O, no clock). The whole tournament is one plain object, so it
// can be saved and loaded later (multi-day tournaments). The hub (hub.js) owns timers, matches and messages.
//
// Sets: W<r>-<i> winners side, L<r>-<i> losers side, GF grand final, GF2 bracket reset. A slot holds a player id, null
// (not decided yet) or 'BYE'. A set with a BYE in it finishes on its own; a set with two players is 'called'.

export const MIN_ENTRANTS = 4;
export const MAX_ENTRANTS = 16;
export const BYE = 'BYE';

export class TournamentError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function createTournament({ id, name, hostId, size = MAX_ENTRANTS }) {
  size = Math.max(MIN_ENTRANTS, Math.min(MAX_ENTRANTS, size | 0));
  return { id, name, hostId, size, state: 'open', entrants: [], seeds: {}, sets: [], champion: null };
}

export function joinTournament(T, { id, rating = 0 }) {
  if (T.state !== 'open') throw new TournamentError('closed', 'This tournament has already started.');
  if (T.entrants.some(e => e.id === id)) return;
  if (T.entrants.length >= T.size) throw new TournamentError('full', 'This tournament is full.');
  T.entrants.push({ id, rating, checkedIn: false });
}

export function leaveTournament(T, id) {
  if (T.state !== 'open') throw new TournamentError('closed', 'This tournament has already started.');
  T.entrants = T.entrants.filter(e => e.id !== id);
}

export function checkIn(T, id) {
  const e = T.entrants.find(x => x.id === id);
  if (!e) throw new TournamentError('not_entrant', 'You are not in this tournament.');
  e.checkedIn = true;
}

// standard seed order for a bracket of P: [1, P, P/2+1, P/2, ...] so seeds 1 and 2 meet only in the final
function seedOrder(P) {
  let o = [1, 2];
  while (o.length < P) { const m = o.length * 2; o = o.flatMap(s => [s, m + 1 - s]); }
  return o;
}

/** Locks the bracket. Entrants not checked in are dropped. Returns the sets called right away. */
export function startTournament(T) {
  if (T.state !== 'open') throw new TournamentError('closed', 'This tournament has already started.');
  const players = T.entrants.filter(e => e.checkedIn);
  if (players.length < MIN_ENTRANTS) throw new TournamentError('too_few', `At least ${MIN_ENTRANTS} checked-in players are needed.`);
  players.sort((a, b) => b.rating - a.rating);
  T.entrants = players;
  T.seeds = Object.fromEntries(players.map((e, i) => [e.id, i + 1]));
  T.state = 'running';

  const n = players.length, P = 2 ** Math.ceil(Math.log2(n)), k = Math.log2(P);
  const mk = (id, side, round, bestOf = 3) =>
    ({ id, side, round, a: null, b: null, bestOf, wins: {}, voids: 0, state: 'waiting', winner: null, loser: null, toW: null, toL: null });
  const W = [], L = [];
  for (let r = 1; r <= k; r++) W[r] = Array.from({ length: P / 2 ** r }, (_, i) => mk(`W${r}-${i + 1}`, 'W', r));
  const lr = 2 * (k - 1);
  for (let r = 1; r <= lr; r++) {
    const cnt = r === 1 ? P / 4 : r % 2 === 0 ? P / 2 ** (r / 2 + 1) : P / 2 ** ((r - 1) / 2 + 2);
    L[r] = Array.from({ length: cnt }, (_, i) => mk(`L${r}-${i + 1}`, 'L', r));
  }
  const GF = mk('GF', 'GF', 1, 5), GF2 = mk('GF2', 'GF', 2, 5);
  const to = (s, slot) => ({ set: s.id, slot });

  for (let r = 1; r <= k; r++) W[r].forEach((s, i) => {
    s.toW = r < k ? to(W[r + 1][i >> 1], i % 2 ? 'b' : 'a') : to(GF, 'a');
    if (r === 1) s.toL = to(L[1][i >> 1], i % 2 ? 'b' : 'a');
    else { const d = L[2 * (r - 1)], j = r % 2 === 0 ? d.length - 1 - i : i; s.toL = to(d[j], 'b'); }  // drop-in, order flipped every other round
  });
  for (let r = 1; r <= lr; r++) L[r].forEach((s, i) => {
    if (r === lr) s.toW = to(GF, 'b');
    else if (r % 2 === 1) s.toW = to(L[r + 1][i], 'a');
    else s.toW = to(L[r + 1][i >> 1], i % 2 ? 'b' : 'a');
  });
  T.sets = [...W.slice(1).flat(), ...L.slice(1).flat(), GF, GF2];

  const order = seedOrder(P), ready = [];
  W[1].forEach((s, i) => {
    const sa = order[2 * i], sb = order[2 * i + 1];
    s.a = sa <= n ? players[sa - 1].id : BYE;
    s.b = sb <= n ? players[sb - 1].id : BYE;
  });
  for (const s of W[1]) settle(T, s, ready);
  return ready;
}

const find = (T, id) => {
  const s = T.sets.find(x => x.id === id);
  if (!s) throw new TournamentError('no_set', 'No such set.');
  return s;
};

// a set whose two slots are filled: a BYE finishes it on its own, two players call it
function settle(T, s, ready) {
  if (s.a === null || s.b === null || s.state !== 'waiting') return;
  if (s.a === BYE || s.b === BYE) return finish(T, s, s.a === BYE ? s.b : s.a, ready);
  s.state = 'called';
  ready.push(s);
}

function place(T, dest, value, ready) {
  if (!dest) return;
  const s = find(T, dest.set);
  s[dest.slot] = value;
  settle(T, s, ready);
}

function finish(T, s, winner, ready) {
  s.state = 'done';
  s.winner = winner;
  s.loser = winner === s.a ? s.b : s.a;
  if (s.id === 'GF') {
    if (winner === s.a) return end(T, winner);
    const r = find(T, 'GF2');
    r.a = s.a; r.b = s.b;
    return settle(T, r, ready);
  }
  if (s.id === 'GF2') return end(T, winner);
  place(T, s.toW, winner, ready);
  place(T, s.toL, s.loser, ready);
}

function end(T, champion) { T.champion = champion; T.state = 'done'; }

function live(T, setId) {
  const s = find(T, setId);
  if (s.state !== 'called' && s.state !== 'playing') throw new TournamentError('bad_phase', 'This set is not running.');
  return s;
}

/** One game of a set is over. Returns the sets that became ready. */
export function recordGame(T, setId, winner) {
  const s = live(T, setId), ready = [];
  if (winner !== s.a && winner !== s.b) throw new TournamentError('bad_winner', 'Winner must be in the set.');
  s.wins[winner] = (s.wins[winner] ?? 0) + 1;
  if (s.wins[winner] >= Math.ceil(s.bestOf / 2)) finish(T, s, winner, ready);
  return ready;
}

/** A game that did not count (disputed / no contest). The second one in a set gives the set to the higher seed. */
export function voidGame(T, setId) {
  const s = live(T, setId), ready = [];
  if (++s.voids >= 2) finish(T, s, higherSeed(T, s.a, s.b), ready);
  return ready;
}

export function forfeitSet(T, setId, loserId) {
  const s = live(T, setId), ready = [];
  finish(T, s, loserId === s.a ? s.b : s.a, ready);
  return ready;
}

export const higherSeed = (T, a, b) => ((T.seeds[a] ?? 99) <= (T.seeds[b] ?? 99) ? a : b);

export const playerBusy = (T, pid) => T.sets.some(s => (s.state === 'called' || s.state === 'playing') && (s.a === pid || s.b === pid));

/** The running or called set a player is in, if any. */
export const setOf = (T, pid) => T.sets.find(s => (s.state === 'called' || s.state === 'playing') && (s.a === pid || s.b === pid)) ?? null;

export const toJSON = T => structuredClone(T);
export const fromJSON = obj => structuredClone(obj);
