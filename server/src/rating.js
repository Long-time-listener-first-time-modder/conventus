// Elo rating for ranked play, plus display tiers (the mod's own tier names).

export const TIERS = [
  { min: 0,    name: 'Initiate',   short: 'I' },
  { min: 1300, name: 'Squire',     short: 'S' },
  { min: 1450, name: 'Knight',     short: 'K' },
  { min: 1600, name: 'Champion',   short: 'C' },
  { min: 1750, name: 'Paladin',    short: 'P' },
  { min: 1900, name: 'Warlord',    short: 'W' },
  { min: 2100, name: 'Soul Sovereign', short: 'SS' },
];

export function tierFor(rating) {
  let t = TIERS[0];
  for (const tier of TIERS) if (rating >= tier.min) t = tier;
  return t;
}

// 21 ranks: each tier split into III -> II -> I (ranked mode design, 2026-11-26).
const RANK_MINS = [
  ['Initiate', 0, 1100, 1200], ['Squire', 1300, 1350, 1400], ['Knight', 1450, 1500, 1550],
  ['Champion', 1600, 1650, 1700], ['Paladin', 1750, 1800, 1850], ['Warlord', 1900, 1965, 2030],
  ['Soul Sovereign', 2100, 2200, 2300],
];
export const RANKS = RANK_MINS.flatMap(([tier, ...mins]) =>
  mins.map((min, d) => ({ min, tier, division: ['III', 'II', 'I'][d], name: `${tier} ${['III', 'II', 'I'][d]}` })))
  .map((r, index) => ({ index, ...r }));

export function rankFor(rating) {
  let r = RANKS[0];
  for (const rank of RANKS) if (rating >= rank.min) r = rank;
  return r;
}

export function expectedScore(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

/** K factor: provisional players move faster. */
export function kFactor(gamesPlayed) {
  return gamesPlayed < 20 ? 40 : 20;
}

/**
 * @returns {{a:number,b:number,deltaA:number,deltaB:number}} new ratings, A won if aWon.
 */
export function rateMatch(ra, rb, aWon, gamesA = 99, gamesB = 99) {
  const ea = expectedScore(ra, rb);
  const sa = aWon ? 1 : 0;
  const deltaA = Math.round(kFactor(gamesA) * (sa - ea));
  const deltaB = Math.round(kFactor(gamesB) * ((1 - sa) - (1 - ea)));
  return { a: ra + deltaA, b: rb + deltaB, deltaA, deltaB };
}
