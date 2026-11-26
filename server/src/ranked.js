// Ranked record: placement, disconnect penalties, demotion protection, titles and badges (ranked mode design).
import { rateMatch, rankFor } from './rating.js';
import { DEFAULT_FILTERS } from './filters.js';

export const PLACEMENT_GAMES = 5;
export const RECENT_WINDOW = 20;
export const DC_EXTRA = 10;
export const COOLDOWN_MIN = [5, 15, 60];
export const COOLDOWN_RESET_CLEAN = 10;
export const PROTECT_GAMES = 3;
const MILESTONES = [
  ['wins100', r => r.wins >= 100], ['streak10', r => r.winStreak >= 10], ['clean50', r => r.cleanStreak >= 50],
];

/** Fills in the ranked fields an older account record lacks (mutates and returns it). */
export function withRankedDefaults(rec) {
  const d = {
    placementLeft: Math.max(0, PLACEMENT_GAMES - (rec.rankedGames ?? 0)), protectLeft: 0, protectFloor: 0, peakRank: rankFor(rec.rating ?? 1500).index,
    titles: [], badges: [], shownTitle: null, shownBadges: [], recent: [], cooldownUntil: 0, cooldownStep: 0,
    cleanSinceCooldown: 0, cleanStreak: 0, winStreak: 0, filters: { ...DEFAULT_FILTERS },
  };
  for (const [k, v] of Object.entries(d)) if (rec[k] === undefined) rec[k] = v;
  return rec;
}

export function reliability(rec) {
  const recent = rec.recent ?? [];
  if (!recent.length) return null;
  return Math.round(100 * recent.filter(x => x === 'clean').length / recent.length);
}

function unlock(rec, id, out) {
  if (rec.titles.includes(id)) return;
  rec.titles.push(id); rec.badges.push(id); out.push(id);
}

/**
 * Rates one ranked match and updates both records (mutates them).
 * @param {object} winRec  @param {object} loseRec
 * @param {{forfeit:boolean, now:number, top10:(id:string)=>boolean}} o  forfeit = the loser left / lost the link
 */
export function applyRankedResult(winRec, loseRec, { forfeit = false, now = Date.now(), top10 = () => false } = {}) {
  const w = withRankedDefaults(winRec), l = withRankedDefaults(loseRec);
  const from = { w: rankFor(w.rating), l: rankFor(l.rating) };
  const r = rateMatch(w.rating, l.rating, true, w.rankedGames, l.rankedGames);
  const changes = {};
  const step = (rec, delta, won, dc, before) => {
    const ch = { from: before, unlocked: [] };
    let rating = rec.rating + delta;
    rec.recent.push(dc ? 'dc' : 'clean');
    if (rec.recent.length > RECENT_WINDOW) rec.recent.splice(0, rec.recent.length - RECENT_WINDOW);
    if (dc) {
      rec.cleanStreak = 0;
      if (rec.recent.filter(x => x === 'dc').length >= 2) {
        rating -= DC_EXTRA;
        rec.cooldownUntil = now + COOLDOWN_MIN[Math.min(rec.cooldownStep, COOLDOWN_MIN.length - 1)] * 60_000;
        rec.cooldownStep++;
        rec.cleanSinceCooldown = 0;
        ch.cooldownUntil = rec.cooldownUntil;
      }
    } else {
      rec.cleanStreak++;
      if (++rec.cleanSinceCooldown >= COOLDOWN_RESET_CLEAN) rec.cooldownStep = 0;
    }
    if (rec.protectLeft > 0) { rating = Math.max(rating, rec.protectFloor); rec.protectLeft--; }
    ch.delta = rating - rec.rating;
    rec.rating = rating;
    rec.rankedGames++;
    rec.placementLeft = Math.max(0, rec.placementLeft - 1);
    if (won) { rec.wins++; rec.winStreak++; } else { rec.losses++; rec.winStreak = 0; }
    const to = rankFor(rec.rating);
    ch.to = to;
    ch.promoted = to.index > before.index;
    ch.demoted = to.index < before.index;
    if (ch.promoted) { rec.protectLeft = PROTECT_GAMES; rec.protectFloor = to.min; }
    rec.peakRank = Math.max(rec.peakRank, to.index);
    if (rec.placementLeft === 0) unlock(rec, `tier:${to.tier}`, ch.unlocked);
    for (const [id, ok] of MILESTONES) if (ok(rec)) unlock(rec, id, ch.unlocked);
    if (top10(rec.id)) unlock(rec, 'top10', ch.unlocked);
    changes[rec.id] = ch;
    return ch.delta;
  };
  const deltaWin = step(w, r.deltaA, true, false, from.w);
  const deltaLose = step(l, r.deltaB, false, forfeit, from.l);
  return { deltaWin, deltaLose, changes };
}
