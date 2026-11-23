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
