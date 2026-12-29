// SPDX-License-Identifier: MIT
// Tournament bracket logic - facade over the Rust core (rust-server/core/src/tournament.rs). Mutates T in place, like the original.
import { native } from './addon.js';
import { mergeInto } from './merge.js';

export const MIN_ENTRANTS = 4;
export const MAX_ENTRANTS = 16;
export const BYE = 'BYE';
export class TournamentError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
function run(T, r) {
  mergeInto(T, r.T);
  if (r.error) throw new TournamentError(r.error.code, r.error.message);
  return r.value;
}
const sets = (T, ids) => ids.map(id => T.sets.find(s => s.id === id));

export const createTournament = ({ id, name, hostId, size }) => native.tnCreate(id, name, hostId, size === undefined ? null : size === null ? 0 : size);
export const joinTournament = (T, { id, rating = 0 }) => { run(T, native.tnJoin(T, id, rating)); };
export const leaveTournament = (T, id) => { run(T, native.tnLeave(T, id)); };
export const checkIn = (T, id) => { run(T, native.tnCheckIn(T, id)); };
export const startTournament = T => sets(T, run(T, native.tnStart(T)));
export const recordGame = (T, setId, winner) => sets(T, run(T, native.tnRecordGame(T, setId, winner)));
export const voidGame = (T, setId) => sets(T, run(T, native.tnVoidGame(T, setId)));
export const forfeitSet = (T, setId, loserId) => sets(T, run(T, native.tnForfeitSet(T, setId, loserId)));
export const higherSeed = (T, a, b) => run(T, native.tnHigherSeed(T, a ?? null, b ?? null));
export const playerBusy = (T, pid) => run(T, native.tnPlayerBusy(T, pid));
export const setOf = (T, pid) => { const id = run(T, native.tnSetOf(T, pid)); return id ? T.sets.find(s => s.id === id) : null; };
export const toJSON = T => structuredClone(T);
export const fromJSON = obj => structuredClone(obj);
