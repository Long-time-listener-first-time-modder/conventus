// Ranked search filters (ranked mode design, 2026-11-26). Filters are hard rules and mutual.

/** minBars 0 = any (else 1-4); ctype = the opponent's ('any'|'wired'|'wifi'); maxPing 0 = any (else 40-300, 10 ms grid);
 *  rankUp 0-5 ranks above mine (0 = my rank and below). */
export const DEFAULT_FILTERS = Object.freeze({ minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 });

const CTYPES = ['any', 'wired', 'wifi'];
const int = (v, d) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);

/** Clamps / snaps whatever a client sent to valid filters. */
export function normalizeFilters(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const minBars = Math.min(4, Math.max(0, int(f.minBars, 0)));
  const ctype = CTYPES.includes(f.ctype) ? f.ctype : 'any';
  let maxPing = int(f.maxPing, 0);
  maxPing = maxPing <= 0 ? 0 : Math.min(300, 10 * Math.round(Math.max(40, maxPing) / 10));   // 10 ms grid, 40-300
  const rankUp = Math.min(5, Math.max(0, int(f.rankUp, DEFAULT_FILTERS.rankUp)));
  return { minBars, ctype, maxPing, rankUp };
}

/** The in-game HUD's signal bars: 4 < 60 ms, 3 < 100, 2 < 150, else 1; one less (min 1) with stalls. */
export function barsFor(pingMs, stalls) {
  const bars = pingMs < 60 ? 4 : pingMs < 100 ? 3 : pingMs < 150 ? 2 : 1;
  return Math.max(1, bars - (stalls ? 1 : 0));
}

const oneWay = (me, opp) => opp.rankIndex <= me.rankIndex + me.filters.rankUp
  && (me.filters.ctype === 'any' || me.filters.ctype === opp.ctype);

/** Rank + connection-type filters, both ways. a/b = { rankIndex, ctype, filters }. */
export function staticPass(a, b) { return oneWay(a, b) && oneWay(b, a); }

const linkOk = (f, { ping, bars }) => (!f.maxPing || ping <= f.maxPing) && bars >= f.minBars;

/** Max-ping + min-bars filters, both ways, against a measured link { ping, bars }. */
export function linkPass(a, b, link) { return linkOk(a.filters, link) && linkOk(b.filters, link); }

/** The direct ping can't be below the difference of the two players' pings to the hub. */
export function pingLowerBound(a, b) { return Math.abs((a.hubRtt ?? 0) - (b.hubRtt ?? 0)); }
