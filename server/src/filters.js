// Ranked search filters (ranked mode design, 2026-11-26). Filters are hard rules and mutual.

/** minBars 0 = any (else 1-4); ctype = the opponent's ('any'|'wired'|'wifi'); maxPing 0 = any (else 40-300, step 20);
 *  rankUp 0-5 ranks above mine (0 = my rank and below). */
export const DEFAULT_FILTERS = Object.freeze({ minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 });
