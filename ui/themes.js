// SPDX-License-Identifier: MIT
// Launcher themes: the named values a theme may set, the two built-in themes, and the checks a theme file must pass.
// Pure (no DOM): the launcher applies themes with it and the bridge checks installed / saved themes with it.
// A theme is { format: 1, name, author, editedBy?, values: { key: value } }; files it names live next to its theme.json.

export const LIMITS = { image: 8 << 20, font: 8 << 20, sound: 4 << 20, music: 20 << 20, video: 100 << 20, total: 240 << 20 };
const EXT = { image: ['png', 'jpg', 'jpeg', 'webp'], sound: ['ogg', 'mp3', 'wav'], music: ['ogg', 'mp3', 'wav'], font: ['ttf', 'otf', 'woff', 'woff2'], video: ['mp4', 'webm'] };
const CORNERS = [['rounded', 'Rounded'], ['cut', 'Cut corners'], ['scoop', 'Scooped corners'], ['notch', 'Notched corners']];

/** kind: color (any alpha) | font | choice | number | file (ext group: image / sound / music / font / video) */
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
  { key: 'fontFile', kind: 'file', ext: 'font', label: 'Font file' },
  { key: 'scene', kind: 'choice', label: 'Background', def: 'crimson',
    choices: [['crimson', 'Crimson moon'], ['campfire', 'Moonlit campfire'], ['image', 'My picture'], ['video', 'My video'], ['none', 'Plain']] },
  { key: 'dim', kind: 'number', label: 'Darken background', def: 0, min: 0, max: 0.9, step: 0.05 },
  { key: 'background', kind: 'file', ext: 'image', label: 'Background picture' },
  { key: 'video16', kind: 'file', ext: 'video', label: 'Video 16:9', ratio: 16 / 9 },
  { key: 'video21', kind: 'file', ext: 'video', label: 'Video 21:9', ratio: 21 / 9 },
  { key: 'video48', kind: 'file', ext: 'video', label: 'Video 48:9', ratio: 48 / 9 },
  { key: 'panelShape', kind: 'choice', label: 'Panel shape', def: 'square', choices: [['square', 'Square'], ...CORNERS] },
  { key: 'panelCorner', kind: 'number', label: 'Panel corner size', def: 16, min: 4, max: 48, step: 2 },
  { key: 'cornerMarks', kind: 'choice', label: 'Corner marks', def: 'on', choices: [['on', 'On (square panels)'], ['off', 'Off']] },
  { key: 'buttonShape', kind: 'choice', label: 'Button shape', def: 'slanted', choices: [['slanted', 'Slanted'], ['square', 'Square'], ...CORNERS, ['pill', 'Pill'], ['pointed', 'Pointed ends']] },
  { key: 'buttonCorner', kind: 'number', label: 'Button corner size', def: 8, min: 2, max: 24, step: 1 },
  { key: 'buttonFinish', kind: 'choice', label: 'Button look', def: 'plain', choices: [['plain', 'Plain'], ['painted', 'Brush strokes']] },
  { key: 'borderWidth', kind: 'number', label: 'Border thickness', def: 1, min: 0, max: 5, step: 1 },
  { key: 'layout', kind: 'layout', label: 'Screen layout' },
  { key: 'music', kind: 'file', ext: 'music', label: 'Menu music' },
  { key: 'soundMove', kind: 'file', ext: 'sound', label: 'Sound: move', sfx: 'move' },
  { key: 'soundDecide', kind: 'file', ext: 'sound', label: 'Sound: select', sfx: 'decide' },
  { key: 'soundCancel', kind: 'file', ext: 'sound', label: 'Sound: back', sfx: 'cancel' },
  { key: 'soundTab', kind: 'file', ext: 'sound', label: 'Sound: tab', sfx: 'tab' },
  { key: 'soundTick', kind: 'file', ext: 'sound', label: 'Sound: countdown', sfx: 'tick' },
  { key: 'soundFire', kind: 'file', ext: 'sound', label: 'Sound: fire', sfx: 'fire' },
];
/** The blocks a theme may move and resize, per screen: [key, label, CSS selector inside the screen]. */
const HEAD = ['head', 'Heading', '.screen-head'];
export const LAYOUT = [
  ['title', 'Title', [['logo', 'Title', '.title'], ['sub', 'Subtitle', '.title-sub'], ['start', 'Press start', '#press-start'], ['boot', 'Loading bar', '#boot'], ['game', 'Game line', '#title-game']]],
  ['login', 'Log in', [['hero', 'Picture', '.login-hero'], ['card', 'Log in box', '#login-form']]],
  ['home', 'Home', [['menu', 'Menu', '.menu'], ['profile', 'Profile card', '#profile-card'], ['report', 'Send report', '#report-home']]],
  ['casual', 'Casual', [HEAD, ['menu', 'Menu', '.menu']]],
  ['ranked', 'Ranked', [HEAD, ['menu', 'Menu', '.menu']]],
  ['options', 'Options', [HEAD, ['panel', 'Options', '#options-form']]],
  ['browser', 'Lobbies', [HEAD, ['list', 'Lobby list', '.table-wrap']]],
  ['friends', 'Friends', [HEAD, ['requests', 'Requests', '#fr-in'], ['list', 'Friends', '.table-wrap:not(.fr-block)'], ['sent', 'Sent', '#fr-out'], ['blocked', 'Blocked', '#fr-blocked']]],
  ['lobby', 'Lobby', [HEAD, ['chat', 'Chat', '#lz-chat'], ['side', 'Players', '.lobby-side']]],
  ['leaderboard', 'Leaderboard', [HEAD, ['table', 'Table', '.table-wrap']]],
  ['select', 'Fighter select', [['p1', 'Player 1', '.cs-side.p1'], ['p2', 'Player 2', '.cs-side.p2']]],
  ['match', 'VS', [['mode', 'Match kind', '#vs-mode'], ['p1', 'Player 1', '.vs-side.p1'], ['vs', 'VS', '.vs-mid'], ['p2', 'Player 2', '.vs-side.p2'], ['panel', 'Status', '.match-panel']]],
];
const LAYOUT_KEYS = Object.fromEntries(LAYOUT.map(([s, , blocks]) => [s, new Set(blocks.map(b => b[0]))]));
const tenth = n => Math.round(n * 10) / 10;
/** A theme's layout with only known blocks and sane numbers: { screen: { block: { x, y, w?, h? } } } (x, y: how far the
 *  block is moved, in % of the window's width / height; w, h: its size in the same units). undefined when nothing is left. */
export function cleanLayout(l) {
  if (!l || typeof l !== 'object' || Array.isArray(l)) return undefined;
  const out = {}, num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
  for (const [s, blocks] of Object.entries(l)) {
    if (!Object.hasOwn(LAYOUT_KEYS, s) || !blocks || typeof blocks !== 'object') continue;
    for (const [b, p] of Object.entries(blocks)) {
      if (!LAYOUT_KEYS[s].has(b) || !p || !num(p.x, -100, 100) || !num(p.y, -100, 100)) continue;
      const q = { x: tenth(p.x), y: tenth(p.y) };
      if (num(p.w, 2, 100) && num(p.h, 2, 100)) { q.w = tenth(p.w); q.h = tenth(p.h); }
      (out[s] ??= {})[b] = q;
    }
  }
  return Object.keys(out).length ? out : undefined;
}
/** The CSS that moves and sizes the blocks (look.js puts it in a style element). */
export function layoutCss(l) {
  const lines = [];
  for (const [s, label, blocks] of LAYOUT) for (const [b, , sel] of blocks) {
    const p = l?.[s]?.[b]; if (!p) continue;
    const size = p.w ? ` width: ${p.w}vw !important; height: ${p.h}vh !important; max-width: none !important; max-height: none !important; flex: none !important; overflow: auto;` : '';
    lines.push(`body[data-look="game"] #screen-${s} ${sel} { translate: ${p.x}vw ${p.y}vh;${size} }`);
  }
  return lines.join('\n');
}

const BY_KEY = Object.fromEntries(TOKENS.map(t => [t.key, t]));

/** The default look: Moonlit, the colours of the painted sky, with brushed buttons. The shipped health bar pack (its "theme") and the in-game menus
 *  (hook/overlay.inc.c) use the same colours; bridge/test/themes.test.js keeps them the same. */
const MOONLIT = { panel: 'rgba(9,16,40,0.76)', border: 'rgba(168,176,200,0.5)', title: 'rgba(226,190,112,1)', text: 'rgba(246,243,236,1)',
  muted: 'rgba(210,218,238,0.78)', outline: 'rgba(4,7,20,0.92)', button: 'rgba(40,58,108,0.62)', buttonHover: 'rgba(66,90,150,0.78)',
  selected: 'rgba(228,188,98,1)', selectedText: 'rgba(10,10,20,1)', highlight: 'rgba(222,70,56,1)', glow: 'rgba(120,165,255,0.28)',
  font: 'Cinzel Decorative', panelShape: 'square', panelCorner: 16, cornerMarks: 'on', borderWidth: 1, buttonShape: 'slanted', buttonCorner: 8, buttonFinish: 'painted' };
/** The default before Moonlit: black and gold. */
const GILT = { panel: 'rgba(15,14,12,0.72)', border: 'rgba(196,156,72,0.6)', title: 'rgba(196,156,72,1)', text: 'rgba(255,250,237,1)', muted: 'rgba(255,250,237,0.68)',
  outline: 'rgba(6,5,5,0.9)', button: 'rgba(78,62,29,0.5)', buttonHover: 'rgba(127,101,47,0.62)', selected: 'rgba(232,195,90,1)', selectedText: 'rgba(8,7,6,1)',
  highlight: 'rgba(216,70,58,1)', glow: 'rgba(255,210,122,0.25)', font: 'Cinzel Decorative', panelShape: 'square', panelCorner: 16, cornerMarks: 'on', borderWidth: 1,
  buttonShape: 'slanted', buttonCorner: 8 };
/** look: 'game' = the token-driven style (style.css body[data-look="game"]); 'dark' = the launcher's original style */
export const BUILTIN = {
  default: { id: 'default', builtin: true, look: 'game', format: 1, name: 'Default', author: 'Conventus', values: MOONLIT },
  'conventus-gilt': { id: 'conventus-gilt', builtin: true, look: 'game', format: 1, name: 'Gilt', author: 'Conventus', values: GILT },
  'conventus-classic': { id: 'conventus-classic', builtin: true, look: 'game', format: 1, name: 'Classic', author: 'Conventus', values: {} },   // the default before Gilt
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

/** A font family name a theme may use: letters of any script, digits and a few signs; nothing that could end a CSS string. */
export const FONT_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.!&+-]{0,47}$/u;
const GAME_FONT = "'SC6 Game Serif', 'FOT-Fontaine', Georgia, 'Times New Roman', serif";
/** The family name the launcher gives the font file inside a theme (look.js loads it; nothing is installed in Windows). */
export const THEME_FONT = 'SC6 Theme Font';
/** A theme's font as a CSS font-family: 'game' = the game's title serif (from the player's files), else an installed font.
 *  packed: the theme carries its font file, which goes first. */
export function fontStack(name, packed = false) {
  if (packed) return `'${THEME_FONT}', ${fontStack(name)}`;
  if (name === 'game' || typeof name !== 'string' || !FONT_NAME.test(name)) return GAME_FONT;
  return `'${name}', ${GAME_FONT}`;
}

/** Capitals only, made for titles: small text (chat, hints, tables, fields) is set in the game's serif beside them. */
const TITLE_FONTS = ['Cinzel Decorative'];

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
    case 'layout': return cleanLayout(v);
    case 'file': return files && Object.hasOwn(files, v) && fileOk(v, t.ext, files[v]) ? v : undefined;
  }
}

/** Whether a file's first bytes are a font's (TrueType, OpenType, WOFF, WOFF2). */
export function isFont(b) {
  if (!b || b.length < 12) return false;
  return ['00010000', '4f54544f', '74727565', '774f4646', '774f4632'].includes([...b.slice(0, 4)].map(n => n.toString(16).padStart(2, '0')).join(''));
}

/** Whether a file's first bytes are an MP4's or a WebM's. */
export function isVideo(b) {
  if (!b || b.length < 12) return false;
  return String.fromCharCode(...b.slice(4, 8)) === 'ftyp' || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3);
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
    if (total > LIMITS.total) errors.push(`the theme is bigger than ${LIMITS.total >> 20} MB`);
  }
  const ok = !!name && !(files && Object.values(files).reduce((a, b) => a + b, 0) > LIMITS.total);
  const editedBy = typeof json.editedBy === 'string' ? json.editedBy.trim().slice(0, 40) : '';
  return { ok, theme: { format: 1, name, author, ...(editedBy && editedBy !== author ? { editedBy } : {}), values }, errors };
}

export function fullValues(theme) {
  const v = {};
  for (const t of TOKENS) if (t.def !== undefined) v[t.key] = t.def;
  return { ...v, ...(theme?.values ?? {}) };
}

/** Whether buttons and menu bars are painted with brush strokes. */
export const paintOn = theme => fullValues(theme).buttonFinish === 'painted';
/** Whether panels wear the gold corner marks: they are drawn for square corners only. */
export const marksOn = theme => { const v = fullValues(theme); return v.cornerMarks === 'on' && v.panelShape === 'square'; };
/** The theme's background video nearest to the window's shape (its width / height): a setting's key, or null. */
export function nearestVideo(values, ratio) {
  const off = t => Math.abs(Math.log(t.ratio / ratio));
  return TOKENS.filter(t => t.ratio && values?.[t.key]).sort((a, b) => off(a) - off(b))[0]?.key ?? null;
}
/** The theme editor's tabs, and the one a setting is on. */
export const EDITOR_TABS = [['colours', 'Colours'], ['font', 'Font'], ['background', 'Background'], ['shapes', 'Shapes'], ['layout', 'Layout'], ['sounds', 'Sounds']];
export function editorTab(t) {
  if (t.kind === 'color') return 'colours';
  if (/^font/.test(t.key)) return 'font';
  if (t.kind === 'layout') return 'layout';
  if (t.key === 'music' || t.sfx) return 'sounds';
  return t.key === 'scene' || t.key === 'dim' || t.key === 'background' || t.ratio ? 'background' : 'shapes';
}

/** CSS custom properties for a theme (body[data-look="game"] rules read them). */
export function themeVars(theme) {
  const v = fullValues(theme), out = {};
  for (const t of TOKENS) if (t.kind === 'color') out['--t-' + t.key] = v[t.key];
  out['--t-font'] = fontStack(v.font, !!v.fontFile);
  out['--t-bodyFont'] = TITLE_FONTS.includes(v.font) ? GAME_FONT : out['--t-font'];
  out['--t-kerning'] = TITLE_FONTS.includes(v.font) ? 'none' : 'auto';   // its pairs (OO, LL) are drawn into each other: hard to read in small text
  out['--t-dim'] = String(v.dim);
  // shapes: a corner size (border-radius) and what is done with the corner (corner-shape); the slant is a clip
  const K = { cut: 'bevel', scoop: 'scoop', notch: 'notch', pointed: 'bevel' }, slant = n => `polygon(${n}px 0, 100% 0, calc(100% - ${n}px) 100%, 0 100%)`;
  out['--t-borderW'] = v.borderWidth + 'px';
  out['--t-panelR'] = (v.panelShape === 'square' ? 0 : v.panelCorner) + 'px'; out['--t-panelK'] = K[v.panelShape] ?? 'round';
  out['--t-buttonR'] = (['slanted', 'square'].includes(v.buttonShape) ? 0 : ['pill', 'pointed'].includes(v.buttonShape) ? 999 : v.buttonCorner) + 'px';
  out['--t-buttonK'] = K[v.buttonShape] ?? 'round';
  out['--t-buttonClip'] = v.buttonShape === 'slanted' ? slant(v.buttonCorner) : 'none'; out['--t-itemClip'] = v.buttonShape === 'slanted' ? slant(v.buttonCorner * 2) : 'none';
  return out;
}

/** A folder-safe id from a theme name; never a built-in's id. */
export function themeId(name) {
  let id = String(name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!id) id = 'theme';
  if (Object.hasOwn(BUILTIN, id)) id += '-2';
  return id;
}

/** Who a saved theme is by. me: the account's name (null offline). A new theme is mine; a theme someone else made keeps its
 *  maker and gets me as its editor; my own theme stays mine (no editor). Offline, a new theme's maker is what was typed. */
export function credits({ isNew, author = '', editedBy = '', typed = '' }, me) {
  if (isNew) return { author: me ?? String(typed).trim().slice(0, 40) };
  if (!author) return { author: me ?? String(typed).trim().slice(0, 40) };
  if (!me || me === author) return editedBy && editedBy !== me ? { author, editedBy } : { author };
  return { author, editedBy: me };
}

const plainName = s => String(s ?? '').trim().toLowerCase();
/** The theme in list ([{ id, name }]) that already has this name (capitals do not matter), other than the one being edited; or null. */
export const sameName = (name, list, ownId = null) => list.find(t => t.id !== ownId && plainName(name) && plainName(t.name) === plainName(name)) ?? null;
/** 'Moon' -> 'Moon v1', then 'Moon v2', ...: one above the highest version among names; at most 40 characters. */
export function nextVersion(name, names) {
  const base = String(name).trim().replace(/\s+v\d{1,4}$/i, ''), own = plainName(base).slice(0, 34).trim();
  let top = 0;
  for (const n of [name, ...names]) { const m = String(n).trim().match(/^(.*?)\s+v(\d{1,4})$/i); if (m && plainName(m[1]).slice(0, 34).trim() === own) top = Math.max(top, Number(m[2])); }
  return `${base.slice(0, 34).trim()} v${top + 1}`;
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
