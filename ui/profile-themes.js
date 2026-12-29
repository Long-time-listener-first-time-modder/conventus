// SPDX-License-Identifier: MIT
// profile-themes.js - the profile themes (ui/profile-themes/<folder>/: profile.json, banner.png 1200x160,
// plate.png 300x40, background.jpg 1920x1080) and the pure helpers around them. The lobby server keeps only each
// player's theme NUMBER (profileTheme: 1-16; missing, null or 0 = the plain look); every launcher draws it from its own
// copy. The numbers never change once released: a new theme takes the next one. The server has the same table
// (rust-server/core/src/profile_themes.rs); bridge/test/profile-themes.test.js checks the two match.

export const PROFILE_THEMES = [
  { n: 1, id: 'verdant-filigree', name: 'Verdant Filigree' },
  { n: 2, id: 'ash-filigree', name: 'Ash Filigree' },
  { n: 3, id: 'ember-wall', name: 'Ember Wall' },
  { n: 4, id: 'crest-crimson', name: 'Crest: Crimson' },
  { n: 5, id: 'crest-azure', name: 'Crest: Azure' },
  { n: 6, id: 'crest-jade', name: 'Crest: Jade' },
  { n: 7, id: 'crest-amber', name: 'Crest: Amber' },
  { n: 8, id: 'crest-amethyst', name: 'Crest: Amethyst' },
  { n: 9, id: 'plain-steel', name: 'Plain Steel' },
  { n: 10, id: 'holo-glass', name: 'Holo Glass' },
  { n: 11, id: 'candy-ribbon', name: 'Candy Ribbon' },
  { n: 12, id: 'sprinkle', name: 'Sprinkle' },
  { n: 13, id: 'bubble-garden', name: 'Bubble Garden' },
  { n: 14, id: 'serpent-knot', name: 'Serpent Knot' },
  { n: 15, id: 'street-paint', name: 'Street Paint' },
  { n: 16, id: 'hunters-leather', name: "Hunter's Leather" },
];

/** The theme a profileTheme value points to, or null for the plain look (0, null, missing, or a number this launcher
 *  doesn't know yet, e.g. a theme added in a newer version). */
export function themeOf(n) {
  const k = typeof n === 'string' && /^\d{1,4}$/.test(n) ? Number(n) : n;
  if (!Number.isInteger(k) || k <= 0) return null;
  return PROFILE_THEMES.find(t => t.n === k) ?? null;
}

/** Where a theme's files are (relative to the launcher page). */
export const themeFile = (t, file) => `profile-themes/${t.id}/${file}`;

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[0-9.]+%?\s*(,\s*[0-9.]+%?\s*){2,3}\))$/i;
const COLOR_KEYS = ['name', 'nameOutline', 'accent', 'text', 'muted', 'panel', 'border'];
const clamp01 = x => Math.min(1, Math.max(0, Number(x)));

/** A theme's profile.json, checked: only known keys, colours that are plain colour values, a name area inside the
 *  banner. Anything else is dropped (the page falls back to the launcher's own colours for it). */
export function readThemeJson(j) {
  const colors = {};
  for (const k of COLOR_KEYS) { const v = j?.colors?.[k]; if (typeof v === 'string' && COLOR.test(v.trim())) colors[k] = v.trim(); }
  const x = clamp01(j?.nameArea?.x ?? 0.06), w = Math.min(1 - x, clamp01(j?.nameArea?.w ?? 0.88));
  const ok = Number.isFinite(x) && Number.isFinite(w) && w > 0.05;   // a box too narrow (or outside): the usual one
  return { colors, nameArea: ok ? { x, w } : { x: 0.06, w: 0.88 } };
}

/** The page's CSS custom properties for a theme's colours (--pp-name, --pp-accent, ...). */
export function themeVars(colors) {
  return Object.fromEntries(Object.entries(colors ?? {}).filter(([k]) => COLOR_KEYS.includes(k)).map(([k, v]) => [`--pp-${k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}`, v]));
}

/** The player's own theme: the server's number once the lobby server keeps it, otherwise the one saved on this PC.
 *  A number the launcher doesn't know shows the plain look. */
export function myThemeNumber(me, local) {
  if (me && 'profileTheme' in me && me.profileTheme != null) return themeOf(me.profileTheme)?.n ?? 0;
  return themeOf(local)?.n ?? 0;
}

/** Biggest font size (px, whole numbers, from `max` down to `min`) at which `fits(size)` is true. */
export function fitSize(max, min, fits) {
  for (let s = Math.floor(max); s > min; s--) if (fits(s)) return s;
  return min;
}
