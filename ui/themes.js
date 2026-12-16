// Launcher themes: the named values a theme may set, the two built-in themes, and the checks a theme file must pass.
// Pure (no DOM): the launcher applies themes with it and the bridge checks installed / saved themes with it.
// A theme is { format: 1, name, author, values: { key: value } }; files it names live next to its theme.json.

export const LIMITS = { image: 8 << 20, sound: 4 << 20, music: 20 << 20, total: 40 << 20 };
const EXT = { image: ['png', 'jpg', 'jpeg', 'webp'], sound: ['ogg', 'mp3', 'wav'], music: ['ogg', 'mp3', 'wav'] };

/** kind: color (any alpha) | font | choice | number | file (ext group: image / sound / music) */
export const TOKENS = [
  { key: 'panel', kind: 'color', label: 'Panel', def: 'rgba(16,15,14,0.68)' },
  { key: 'button', kind: 'color', label: 'Button', def: 'rgba(62,55,38,0.47)' },
  { key: 'buttonHover', kind: 'color', label: 'Button (pointed at)', def: 'rgba(103,92,65,0.62)' },
  { key: 'selected', kind: 'color', label: 'Selected item', def: 'rgba(196,156,72,1)' },
  { key: 'selectedText', kind: 'color', label: 'Selected item text', def: 'rgba(18,14,22,1)' },
  { key: 'highlight', kind: 'color', label: 'Highlighted text', def: 'rgba(255,70,54,1)' },
  { key: 'border', kind: 'color', label: 'Border', def: 'rgba(146,130,95,0.55)' },
  { key: 'text', kind: 'color', label: 'Text', def: 'rgba(236,230,214,1)' },
  { key: 'muted', kind: 'color', label: 'Quiet text', def: 'rgba(236,230,214,0.68)' },
  { key: 'title', kind: 'color', label: 'Titles', def: 'rgba(196,156,72,1)' },
  { key: 'outline', kind: 'color', label: 'Text outline', def: 'rgba(12,9,14,0.9)' },
  { key: 'glow', kind: 'color', label: 'Text glow', def: 'rgba(255,220,150,0)' },
  { key: 'font', kind: 'font', label: 'Font', def: 'game' },
  { key: 'scene', kind: 'choice', label: 'Background', def: 'crimson',
    choices: [['crimson', 'Crimson moon'], ['campfire', 'Moonlit campfire'], ['image', 'My picture'], ['none', 'Plain']] },
  { key: 'dim', kind: 'number', label: 'Darken background', def: 0, min: 0, max: 0.9, step: 0.05 },
  { key: 'background', kind: 'file', ext: 'image', label: 'Background picture' },
  { key: 'music', kind: 'file', ext: 'music', label: 'Menu music' },
  { key: 'soundMove', kind: 'file', ext: 'sound', label: 'Sound: move', sfx: 'move' },
  { key: 'soundDecide', kind: 'file', ext: 'sound', label: 'Sound: select', sfx: 'decide' },
  { key: 'soundCancel', kind: 'file', ext: 'sound', label: 'Sound: back', sfx: 'cancel' },
  { key: 'soundTab', kind: 'file', ext: 'sound', label: 'Sound: tab', sfx: 'tab' },
  { key: 'soundTick', kind: 'file', ext: 'sound', label: 'Sound: countdown', sfx: 'tick' },
  { key: 'soundFire', kind: 'file', ext: 'sound', label: 'Sound: fire', sfx: 'fire' },
];
const BY_KEY = Object.fromEntries(TOKENS.map(t => [t.key, t]));

/** look: 'game' = the token-driven style (style.css body[data-look="game"]); 'dark' = the launcher's original style */
export const BUILTIN = {
  default: { id: 'default', builtin: true, look: 'game', format: 1, name: 'Default', author: 'Conventus', values: {} },
  dark: { id: 'dark', builtin: true, look: 'dark', format: 1, name: 'Dark', author: 'Conventus', values: { scene: 'crimson' } },
};

const byte = s => { const n = Number(s); return Number.isInteger(n) && n >= 0 && n <= 255 ? n : NaN; };
/** '#rgb' | '#rrggbb' | '#rrggbbaa' | 'rgb(r,g,b)' | 'rgba(r,g,b,a)' -> { r, g, b, a } or null */
export function parseColor(s) {
  if (typeof s !== 'string') return null;
  s = s.trim();
  let m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (m) {
    let h = m[1]; if (h.length === 3) h = [...h].map(c => c + c).join('');
    const n = i => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? Math.round(n(6) / 255 * 100) / 100 : 1 };
  }
  m = s.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(\d*\.?\d+)\s*)?\)$/i);
  if (!m) return null;
  const [r, g, b] = [byte(m[1]), byte(m[2]), byte(m[3])], a = m[4] === undefined ? 1 : Number(m[4]);
  if ([r, g, b].some(Number.isNaN) || !(a >= 0 && a <= 1)) return null;
  return { r, g, b, a };
}
export const formatColor = ({ r, g, b, a }) => `rgba(${r},${g},${b},${Math.round(a * 100) / 100})`;

const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,47}$/;
const GAME_FONT = "'SC6 Game Serif', 'FOT-Fontaine', Georgia, 'Times New Roman', serif";
/** A theme's font as a CSS font-family: 'game' = the game's title serif (from the player's files), else an installed font. */
export function fontStack(name) {
  if (name === 'game' || typeof name !== 'string' || !FONT_NAME.test(name)) return GAME_FONT;
  return `'${name}', ${GAME_FONT}`;
}

const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,63}$/;
export function fileOk(name, group, size) {
  if (typeof name !== 'string' || !FILE_NAME.test(name) || name.includes('..')) return false;
  const ext = name.split('.').pop().toLowerCase();
  return EXT[group].includes(ext) && Number.isFinite(size) && size <= LIMITS[group];
}

function cleanValue(t, v, files) {
  switch (t.kind) {
    case 'color': { const c = parseColor(v); return c ? formatColor(c) : undefined; }
    case 'font': return typeof v === 'string' && (v === 'game' || FONT_NAME.test(v)) ? v : undefined;
    case 'choice': return t.choices.some(([id]) => id === v) ? v : undefined;
    case 'number': return typeof v === 'number' && v >= t.min && v <= t.max ? v : undefined;
    case 'file': return files && Object.hasOwn(files, v) && fileOk(v, t.ext, files[v]) ? v : undefined;
  }
}

/** Checks a parsed theme.json. files: { name: bytes } of the files beside it. Returns { ok, theme, errors }. */
export function validateTheme(json, { files } = {}) {
  const errors = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, theme: null, errors: ['theme.json is not an object'] };
  const name = typeof json.name === 'string' ? json.name.trim().slice(0, 40) : '';
  if (!name) errors.push('the theme has no name');
  const author = typeof json.author === 'string' ? json.author.trim().slice(0, 40) : '';
  const values = {};
  const src = json.values && typeof json.values === 'object' ? json.values : {};
  for (const [k, v] of Object.entries(src)) {
    const t = Object.hasOwn(BY_KEY, k) ? BY_KEY[k] : null;
    if (!t) { errors.push(`unknown setting "${k}" ignored`); continue; }
    const c = cleanValue(t, v, files);
    if (c === undefined) errors.push(`setting "${k}" has an unusable value and was ignored`); else values[k] = c;
  }
  if (files) {
    const total = Object.values(files).reduce((a, b) => a + b, 0);
    if (total > LIMITS.total) errors.push('the theme is bigger than 40 MB');
  }
  const ok = !!name && !(files && Object.values(files).reduce((a, b) => a + b, 0) > LIMITS.total);
  return { ok, theme: { format: 1, name, author, values }, errors };
}

export function fullValues(theme) {
  const v = {};
  for (const t of TOKENS) if (t.def !== undefined) v[t.key] = t.def;
  return { ...v, ...(theme?.values ?? {}) };
}

/** CSS custom properties for a theme (body[data-look="game"] rules read them). */
export function themeVars(theme) {
  const v = fullValues(theme), out = {};
  for (const t of TOKENS) if (t.kind === 'color') out['--t-' + t.key] = v[t.key];
  out['--t-font'] = fontStack(v.font);
  out['--t-dim'] = String(v.dim);
  return out;
}

/** A folder-safe id from a theme name; never a built-in's id. */
export function themeId(name) {
  let id = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!id) id = 'theme';
  if (Object.hasOwn(BUILTIN, id)) id += '-2';
  return id;
}

// ---------- editor helpers: a pad / keyboard changes a colour by stepping through swatches ----------
export const SWATCHES = ['#c49c48', '#e6c36f', '#ece6d6', '#ffffff', '#a99f88', '#675c41', '#3e3726', '#120e16', '#000000',
  '#7a1414', '#c8323b', '#e0703a', '#d9b44a', '#6fbf73', '#2e7d5b', '#3d7be0', '#1e3a6e', '#6b4bb8', '#b84b9a', '#5a6378']
  .map(h => fromHex(h, 1));
export function colorHex(c) { const p = parseColor(c) ?? { r: 0, g: 0, b: 0 }; return '#' + [p.r, p.g, p.b].map(n => n.toString(16).padStart(2, '0')).join(''); }
export function fromHex(hex, a = 1) { const p = parseColor(hex) ?? { r: 0, g: 0, b: 0 }; return formatColor({ ...p, a }); }
export function nextSwatch(c, dir) {
  const p = parseColor(c) ?? { r: 0, g: 0, b: 0, a: 1 }, n = SWATCHES.length;
  let best = 0, bd = Infinity;
  SWATCHES.forEach((s, i) => { const q = parseColor(s), d = (q.r - p.r) ** 2 + (q.g - p.g) ** 2 + (q.b - p.b) ** 2; if (d < bd) { bd = d; best = i; } });
  return fromHex(colorHex(SWATCHES[(best + dir + n) % n]), p.a);
}
