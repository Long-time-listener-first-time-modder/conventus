// SPDX-License-Identifier: MIT
// Ranked record rules - facade over the Rust core (rust-server/core/src/ranked.rs). Mutates the records passed in, like the JS original.
import { native } from './addon.js';
const C = native.rankedConsts();
export const { PLACEMENT_GAMES, RECENT_WINDOW, DC_EXTRA, COOLDOWN_MIN, COOLDOWN_RESET_CLEAN, PROTECT_GAMES } = C;
const copyInto = (rec, v) => { for (const k of Object.keys(rec)) if (!(k in v)) delete rec[k]; return Object.assign(rec, v); };
export function withRankedDefaults(rec) { return copyInto(rec, native.withRankedDefaults(rec)); }
export function reliability(rec) { return native.reliability(rec) ?? null; }
export function applyRankedResult(winRec, loseRec, { ladder = 'purist', forfeit = false, now = Date.now(), top10 = () => false } = {}) {
  const top = [winRec.id, loseRec.id].filter(id => top10(id));
  const r = native.applyRankedResult({ ...winRec }, { ...loseRec }, String(ladder), !!forfeit, now, top);
  copyInto(winRec, r.win); copyInto(loseRec, r.lose);
  return r.result;
}
