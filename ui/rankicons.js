// SPDX-License-Identifier: MIT
// rankicons.js - the rank pictures (ui/ranks/, drawn from scratch by tools/art/rank_icons/; no game art), one fixed look.
// The server's rank names are "<Tier> <III|II|I>" ("Knight II", "Soul Sovereign III") on the ladder of
// rust-server/core/src/rating.rs: 7 tiers x 3 divisions.
//   rankIcon('Knight II')  -> the Knight emblem (frame and picture, ranks/emblem/knight-128.png) for list rows
//   rankBadge('Knight II') -> the Knight II badge (frame, corner letter, ribbon, 2 stars; ranks/small/knight-ii.png)
// A name that isn't a rank (placement, an older server's tier) gets no picture.
const TIERS = ['Initiate', 'Squire', 'Knight', 'Champion', 'Paladin', 'Warlord', 'Soul Sovereign'];
const DIVS = ['III', 'II', 'I'];
const slug = s => s.toLowerCase().replace(/ /g, '-');

export function rankTier(name) { const n = String(name ?? ''); return TIERS.find(t => n === t || n.startsWith(t + ' ')) ?? null; }
/** The division of a rank name ('II'), or null (a tier name alone, or no rank). */
export function rankDiv(name) {
  const t = rankTier(name); if (!t) return null;
  const d = String(name).slice(t.length).trim();
  return DIVS.includes(d) ? d : null;
}
export function rankIcon(name) {
  const t = rankTier(name); if (!t) return '';
  return `<img class="rank-ic" src="ranks/emblem/${slug(t)}-128.png" alt="" aria-hidden="true" draggable="false">`;
}
export function rankBadge(name) {
  const t = rankTier(name), d = rankDiv(name);
  if (!t || !d) return rankIcon(name);
  return `<img class="rank-badge" src="ranks/small/${slug(t)}-${d.toLowerCase()}.png" alt="${t} ${d}" draggable="false">`;
}
