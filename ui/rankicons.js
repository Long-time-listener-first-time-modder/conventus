// rankicons.js - a small emblem per rank tier (Initiate .. Soul Sovereign), drawn as inline SVG in the theme's colours
// (stroke = currentColor, i.e. --t-selected; no game art). rankIcon('Knight II') -> the Knight emblem.
const SHIELD = 'M12 2 20 5v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z';
const TIERS = {
  'Initiate': '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/>',
  'Squire': `<path d="${SHIELD}"/>`,
  'Knight': `<path d="${SHIELD}"/><path d="M12 6v11M9 9h6"/>`,
  'Champion': `<path d="${SHIELD}"/><path d="M8 13l4-6 4 6M9.5 16h5"/>`,
  'Paladin': `<path d="${SHIELD}"/><path d="M12 5v14M7 10h10"/><circle cx="12" cy="10" r="2"/>`,
  'Warlord': '<path d="M4 4l16 16M20 4 4 20M4 4h4M4 4v4M20 4h-4M20 4v4M7 17l-3 3M17 17l3 3"/>',
  'Soul Sovereign': '<path d="M3 18h18L19 7l-4 4-3-6-3 6-4-4z"/><circle cx="12" cy="14" r="1.6"/><path d="M5 21h14"/>',
};
export function rankTier(name) { const n = String(name ?? ''); return Object.keys(TIERS).find(t => n === t || n.startsWith(t + ' ')) ?? null; }
export function rankIcon(name) {
  const t = rankTier(name); if (!t) return '';
  return `<svg class="rank-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${TIERS[t]}</svg>`;
}
