// SPDX-License-Identifier: MIT
// Health bar packs (Options > Advanced > Health bars): pictures that take the place of the game's own health bar pictures.
// A pack is a folder in %LOCALAPPDATA%\SC6Netplay\healthbars\<id> (or a .sc6bars zip of the same files): bars.json plus
// PNGs. Applying one rebuilds those game pictures (Texture2D) from the pack's PNGs - same size and format, read from the
// player's own game files - and writes them into one plain pak, Content\Paks\~mods\zzz_ConventusHealthBars_P.pak, which
// the game loads at its next start, over its own pictures. Only this PC's game shows them: nothing goes to the opponent.
//
// bars.json: { "format": 1, "name": "Neon", "author": "...", "preview": "preview.png" (optional),
//              "pictures": { "<game picture name>": "<png in the pack>", ... },
//              "recolor": [{ "pictures": ["SG*", ...], "ramp": ["#000000", ..., "#ffffff"] }, ...] (optional),
//              "barColors": { "full": "#...", "high": "#...", "low": "#...", "danger": "#..." } (optional),
//              "iconFrame": "#..." (optional), "timerScale": 1.5 (optional) }
// recolor repaints the game's own fight pictures that the pack does not draw: each pixel's brightness picks a colour from
// the ramp (dark to bright); the first rule that names a picture counts. Masks are never recoloured.
// barColors: the game multiplies the life bar picture by a colour for 100 % / 30-100 % / 5-30 % / 0-5 % health. A pack
// with a coloured bar and no "full" / "high" gets white there, so that the bar looks as drawn.
// iconFrame repaints the square frame of the game's weapon icons (beside each fighter's name, also in menus) in one colour.
// The timer's pictures (TimeCount, TimeCountI) may be 2 to 4 times the game's size, for sharp digits. timerScale (1 to 2) shows the
// timer that much bigger; the mod does it (sc6probe_timer.txt, main.lua).
// "playerName" and "theme" (optional) dress Conventus's own in-game overlay: overlaystyle.js.
// A game picture name is the texture's own name (the file name without .uexp, any case), as the starter pack lists them.
import fs from 'node:fs';
import path from 'node:path';
import { openPak, pakIndexHead } from './gameart/pak.js';
import { findKey, artStamp } from './gameart/extract.js';
import { decodeTexture } from './gameart/texture.js';
import { encodePng } from './gameart/png.js';
import { decodePng, isPng, pngSize, PNG_MAX_SIDE } from './gameart/pngread.js';
import { writeTexture, textureLayout, growTexture } from './gameart/texwrite.js';
import { resize } from './gameart/texencode.js';
import { buildPak } from './gameart/pakwrite.js';
import { readZip, writeZip } from './themes.js';
import { cleanLook, packFonts, dropBadFonts, isLicence } from './overlaystyle.js';
import { themeId, sameName, nextVersion } from '../../ui/themes.js';

export const BARS_PAK = 'zzz_ConventusHealthBars_P.pak';
export const MODS_DIR = path.join('Content', 'Paks', '~mods');
export const PACK_FILE = 'bars.json';
export const BARS_LIMITS = { pictures: 4096, file: 32 << 20, total: 512 << 20 };   // the game has 3949 UI and HUD pictures to replace
/** Game pictures of the fight HUD (frame, life bar, guard gauge, timer, soul gauge, win markers): all of them sit in
 *  HUD/Cockpit/Images (seen in the real game files). The starter pack and the launcher's Game column are these. */
export const isBarPath = entry => /(?:^|\/)hud\/cockpit\/images\/[^/]+\.uexp$/i.test(entry);
const STARTER_MAX = 80;
/** What recolor rules may repaint: the fight HUD and the announcer's lettering and effects, never a mask (those steer
 *  how a gauge fills or an effect fades, they are not seen). */
const canRecolor = entry => /(?:^|\/)hud\/(?:cockpit\/images|announce\/texture)\/[^/]+\.uexp$/i.test(entry) && !/mask[^/]*$/i.test(entry);
const RECOLOR_MAX = 64;
const GLOB = /^[A-Za-z0-9_*][A-Za-z0-9_.*-]{0,95}$/, HEX = /^#[0-9a-f]{6}$/i;
/** the weapon icon beside each fighter's name (one 48x48 picture per weapon type, with its square frame drawn in) */
const WEAPON_ICON = /(?:^|\/)ui\/resource\/weaponicon\/ui_weapon_icon_[^/]+\.uexp$/i;
const LIFE_MATERIAL = /(?:^|\/)hud\/cockpit\/material\/m_lifegauge\.uexp$/i;
/** the colours in the game's M_LifeGauge (linear), by health: 100 %, 30-100 %, 5-30 %, 0-5 % */
export const GAME_TINTS = { full: [0.305689, 0.517401, 0.994792], high: [0.472493, 0.770865, 1.05], low: [1.05, 0.868, 0.3675], danger: [1.05, 0.5976, 0.472493] };
const EXE = path.join('Binaries', 'Win64', 'SoulcaliburVI.exe');
const PAKS = path.join('Content', 'Paks');
const PIC_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}$/;
const FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,63}\.png$/i;

// ---------- the pack file ----------

/** json + { file name: size } -> { ok, pack, errors }. Only known keys; every picture a PNG that the pack holds. */
export function validatePack(json, { files = {} } = {}) {
  const errors = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, errors: ['bars.json is not an object'] };
  if (json.format !== undefined && json.format !== 1) return { ok: false, errors: [`bars.json format ${json.format} is newer than this launcher`] };
  const name = typeof json.name === 'string' ? json.name.trim().slice(0, 40) : '';
  if (!name) return { ok: false, errors: ['the pack has no name'] };
  const pack = { format: 1, name, pictures: {} };
  if (typeof json.author === 'string' && json.author.trim()) pack.author = json.author.trim().slice(0, 40);
  const has = f => typeof f === 'string' && FILE_NAME.test(f) && !f.includes('..') && Object.hasOwn(files, f);
  const pics = json.pictures && typeof json.pictures === 'object' && !Array.isArray(json.pictures) ? json.pictures : {};
  let total = 0; const seen = new Set();
  for (const [k, f] of Object.entries(pics)) {
    if (seen.size >= BARS_LIMITS.pictures) { errors.push(`more than ${BARS_LIMITS.pictures} pictures: the rest were left out`); break; }
    if (!PIC_NAME.test(k)) { errors.push(`"${String(k).slice(0, 40)}" is not a game picture name`); continue; }
    if (!has(f)) { errors.push(`${k}: the pack has no PNG named ${String(f).slice(0, 64)}`); continue; }
    if (files[f] > BARS_LIMITS.file) { errors.push(`${f} is bigger than ${BARS_LIMITS.file >> 20} MB`); continue; }
    if (seen.has(k.toLowerCase())) { errors.push(`${k} is listed twice`); continue; }
    seen.add(k.toLowerCase()); pack.pictures[k] = f; total += files[f];
  }
  if (total > BARS_LIMITS.total) return { ok: false, errors: [`the pack's pictures add up to more than ${BARS_LIMITS.total >> 20} MB`] };
  if (json.preview !== undefined) { if (has(json.preview) && files[json.preview] <= BARS_LIMITS.file) pack.preview = json.preview; else errors.push('the preview picture is missing and was left out'); }
  if (json.recolor !== undefined) {
    const rules = [];
    for (const [i, x] of (Array.isArray(json.recolor) ? json.recolor : [null]).entries()) {
      if (i >= RECOLOR_MAX) { errors.push(`more than ${RECOLOR_MAX} recolour rules: the rest were left out`); break; }
      const names = x?.pictures, ramp = x?.ramp;
      if (Array.isArray(names) && names.length && names.length <= 256 && names.every(n => typeof n === 'string' && GLOB.test(n) && n.split('*').length <= 4)
        && Array.isArray(ramp) && ramp.length >= 2 && ramp.length <= 16 && ramp.every(c => typeof c === 'string' && HEX.test(c))) rules.push({ pictures: [...names], ramp: ramp.map(c => c.toLowerCase()) });
      else errors.push(`recolour rule ${i + 1} cannot be read and was left out`);
    }
    if (rules.length) pack.recolor = rules;
  }
  if (json.barColors !== undefined) {
    const c = {};
    for (const [k, v] of Object.entries(json.barColors && typeof json.barColors === 'object' ? json.barColors : {})) {
      if (Object.hasOwn(GAME_TINTS, k) && typeof v === 'string' && HEX.test(v)) c[k] = v.toLowerCase();
      else errors.push(`bar colour "${String(k).slice(0, 40)}" cannot be read and was left out`);
    }
    if (Object.keys(c).length) pack.barColors = c;
  }
  if (json.iconFrame !== undefined) {
    if (typeof json.iconFrame === 'string' && HEX.test(json.iconFrame)) pack.iconFrame = json.iconFrame.toLowerCase();
    else errors.push('the weapon icon frame colour cannot be read and was left out');
  }
  if (json.timerScale !== undefined) {
    if (typeof json.timerScale === 'number' && json.timerScale >= 1 && json.timerScale <= 2) pack.timerScale = json.timerScale;
    else errors.push('the timer\'s size cannot be read (a number from 1 to 2) and was left out');
  }
  Object.assign(pack, cleanLook(json, files, errors));
  if (!Object.keys(pack.pictures).length && !pack.recolor && !pack.barColors && !pack.iconFrame) return { ok: false, errors: errors.length ? errors : ['the pack changes no game picture'] };
  return { ok: true, pack, errors };
}

// ---------- the player's game files ----------

/** Opens every top-level pak of the game (not ~mods: those are mods, ours included). close() when done. */
export function openGame(gameDir) {
  const dir = path.join(gameDir, PAKS);
  const paks = fs.readdirSync(dir).filter(f => /\.pak$/i.test(f)).sort().map(f => path.join(dir, f));
  if (!paks.length) throw new Error('no pak files in ' + dir);
  let head = null;
  for (const p of paks) { try { head = pakIndexHead(p); break; } catch {} }
  const key = head && findKey(fs.readFileSync(path.join(gameDir, EXE)), head);
  if (!key) throw new Error('the pak key was not found in the game exe');
  const opened = [];
  try { for (const p of paks) { try { opened.push(openPak(p, key)); } catch {} } }
  finally { if (!opened.length) key.fill(0); }
  if (!opened.length) throw new Error('none of the game pak files could be read');
  // every UI and HUD texture candidate by its lower-case name; a later (patch) pak wins
  const byName = new Map();
  for (const pk of [...opened].reverse()) for (const n of pk.entries.keys()) {
    if (!/\.uexp$/i.test(n) || !/(^|\/)(ui|hud)\//i.test(n)) continue;
    const base = n.slice(n.lastIndexOf('/') + 1, -5).toLowerCase();
    const list = byName.get(base) ?? []; if (list.some(x => x.entry.toLowerCase() === n.toLowerCase())) continue;
    list.push({ pak: pk, entry: n }); byName.set(base, list);
  }
  const stem = e => e.entry.slice(0, -5);
  let all = null;
  return {
    byName,
    /** the texture's files: { uasset, uexp, ubulk } (ubulk null when it has none), from the pak that holds it */
    files(e) {
      const s = stem(e), get = ext => e.pak.read(s + ext);
      return { uasset: get('.uasset'), uexp: e.pak.read(e.entry), ubulk: get('.ubulk') };
    },
    /** any package by the path the game knows it by, without ending: { uasset, uexp } or null (a later pak wins) */
    package(p) {
      if (!all) { all = new Map(); for (const pk of opened) for (const n of pk.entries.keys()) if (/\.uexp$/i.test(n)) all.set((pk.mount.replace(/^(\.\.\/)+/, '') + n).replace(/^\/+/, '').slice(0, -5).toLowerCase(), { pak: pk, entry: n }); }
      const e = all.get(p.toLowerCase()); if (!e) return null;
      return { uasset: e.pak.read(stem(e) + '.uasset'), uexp: e.pak.read(e.entry), bulk: () => e.pak.read(stem(e) + '.ubulk') };
    },
    /** any file's bytes by its path in the game folder ("SoulcaliburVI/Content/..."), or null (a later pak wins) */
    file(p) {
      for (const pk of [...opened].reverse()) for (const n of pk.entries.keys()) if ((pk.mount.replace(/^(\.\.\/)+/, '') + n).replace(/^\/+/, '').toLowerCase() === p.toLowerCase()) return pk.read(n);
      return null;
    },
    /** the path the game knows the file by, under ../../../ (the pak's mount point plus its entry name) */
    gamePath(e, ext) { return (e.pak.mount.replace(/^(\.\.\/)+/, '') + stem(e) + ext).replace(/^\/+/, ''); },
    close() { for (const pk of opened) pk.close(); key.fill(0); },
  };
}

/** The health bar pictures of this game: [{ name, path, w, h, format }], decodable textures only, sorted by path. */
export function barPictures(game, { max = STARTER_MAX } = {}) {
  const out = [];
  for (const [base, list] of game.byName) for (const e of list) {
    if (!isBarPath(e.entry)) continue;
    try {
      const f = game.files(e); if (!f.uasset || !f.uexp) continue;
      const L = textureLayout(f.uexp, f.uasset.length);
      out.push({ name: e.entry.slice(e.entry.lastIndexOf('/') + 1, -5), key: base, path: e.entry.slice(0, -5), w: L.mips.find(m => m.where !== 'none').w, h: L.mips.find(m => m.where !== 'none').h, format: L.format, e });
    } catch {}                                     // not a texture, or one stored a way this cannot rewrite
  }
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out.slice(0, max);
}

/** One game picture as RGBA (its top mip), or null. */
export function gamePicture(game, e) {
  try { const f = game.files(e); return decodeTexture(f.uexp); } catch { return null; }
}

/**
 * The game's health bar pictures as PNGs in outDir (the launcher's "Game" column and the starter pack's source), with
 * index.json { stamp, pictures: [{ name, path, w, h, format, png }] }. Kept while the game files are unchanged.
 */
export function exportGamePictures({ gameDir, outDir, openGameFn = openGame, stampFn = artStamp }) {
  const stamp = stampFn(gameDir), idx = path.join(outDir, 'index.json');
  try { const j = JSON.parse(fs.readFileSync(idx, 'utf8')); if (j.stamp === stamp) return j; } catch {}
  const game = openGameFn(gameDir);
  try {
    fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
    const pictures = [];
    for (const p of barPictures(game)) {
      const img = gamePicture(game, p.e); if (!img) continue;
      const png = `${p.name}.png`;
      if (pictures.some(x => x.png.toLowerCase() === png.toLowerCase())) continue;   // same name twice: the first (by path)
      fs.writeFileSync(path.join(outDir, png), encodePng(img.w, img.h, img.rgba));
      pictures.push({ name: p.name, path: p.path, w: p.w, h: p.h, format: p.format, png });
    }
    const j = { stamp, pictures };
    fs.writeFileSync(idx, JSON.stringify(j, null, 1));
    return j;
  } finally { game.close(); }
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** A picture in the ramp's colours: brightness 0..255 runs over the evenly spaced stops; alpha stays. */
/** The weapon icon's square frame (two lines in its outer 4 px of 48) in one colour; the weapon and the alpha stay. */
export function frameIcon({ w, h, rgba }, hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), band = Math.max(1, Math.round(4 * Math.min(w, h) / 48));
  const out = Buffer.from(rgba);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (Math.min(x, y, w - 1 - x, h - 1 - y) >= band) continue;
    const i = (y * w + x) * 4; out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2];
  }
  return { w, h, rgba: out };
}

export function recolorPicture({ w, h, rgba }, ramp) {
  const stops = ramp.map(rgb), lut = Buffer.alloc(256 * 3), out = Buffer.from(rgba);
  for (let v = 0; v < 256; v++) {
    const t = v / 255 * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(t)), f = t - i;
    const n = Math.min(1, v / 15), fade = n * n * (3 - 2 * n);     // near-black stays black: glows are added over the fight
    for (let c = 0; c < 3; c++) lut[v * 3 + c] = Math.round((stops[i][c] + (stops[i + 1][c] - stops[i][c]) * f) * fade);
  }
  for (let o = 0; o < out.length; o += 4) {
    const v = Math.min(255, Math.round(rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114)) * 3;
    out[o] = lut[v]; out[o + 1] = lut[v + 1]; out[o + 2] = lut[v + 2];
  }
  return { w, h, rgba: out };
}

/** A coloured life bar picture as the game needs it to show it as drawn: the game brightens the picture (linear light to
 *  the power 0.52, measured in a fight with HDR off), which turns drawn colours pale, so the opposite is applied here. */
const AS_DRAWN = Uint8Array.from({ length: 256 }, (_, v) => {
  const s = v / 255, l = (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) ** (1 / 0.52);
  return Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055));
});
export function barAsDrawn({ w, h, rgba }) {
  const out = Buffer.from(rgba);
  for (let o = 0; o < out.length; o++) if ((o & 3) !== 3) out[o] = AS_DRAWN[out[o]];
  return { w, h, rgba: out };
}

/** How far the game slants the life bar: each row of VitalGauge is drawn this many of its own pixels further right than
 *  the row above (its ends lean that way). Measured in a fight on 2026-12-21: stripes drawn 5 px per 7 rows showed at
 *  1.43 px per row, the bar's square left end at 0.70, at 1080p, 1440p and 4K alike. */
export const LIFE_SLANT = 0.7;
/** A life bar picture moved the other way, row by row about its middle row, so that the game's slant shows it as drawn
 *  (upright stays upright; stripes keep the lean they were drawn with). Edge columns repeat past the ends. */
export function barUnslant({ w, h, rgba }, slant = LIFE_SLANT) {
  const out = Buffer.alloc(rgba.length), mid = (h - 1) / 2;
  for (let y = 0; y < h; y++) {
    const shift = slant * (y - mid);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(w - 1, Math.max(0, x + shift)), x0 = Math.floor(sx), x1 = Math.min(w - 1, x0 + 1), f = sx - x0;
      const a = (y * w + x0) * 4, b = (y * w + x1) * 4, o = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = Math.round(rgba[a + c] * (1 - f) + rgba[b + c] * f);
    }
  }
  return { w, h, rgba: out };
}

/** Pictures the first packs (Conventus's own, 2026-12-20) gave as a crop of the game picture, not at its size:
 *  name -> { from: [w, h], to: [w, h], at: [x, y] }. Such a crop goes back at its own place instead of being stretched
 *  over the whole picture (the soul gauge arcs came out about twice as big). */
export const KNOWN_CROPS = Object.fromEntries(['sgtame01', 'sgtame02', 'sgtame03', 'sgtame04'].map(n => [n, { from: [69, 89], to: [150, 150], at: [42, 25] }]));
/** a crop placed into a clear picture of the game's size */
export function placeCrop({ w, h, rgba }, to, at) {
  const out = Buffer.alloc(to[0] * to[1] * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = x + at[0], Y = y + at[1]; if (X < 0 || Y < 0 || X >= to[0] || Y >= to[1]) continue;
    rgba.copy(out, (Y * to[0] + X) * 4, (y * w + x) * 4, (y * w + x) * 4 + 4);
  }
  return { w: to[0], h: to[1], rgba: out };
}

// ---------- packs made by Conventus up to 2026-12-21: brought in line with the game when applied ----------
// The game cuts the timer's digits out of TimeCount every 32 px (measured in fights, 2026-12-22). The first packs drew them
// that way, but their plates 20 px above where the game draws the digits, a small infinity sign, the life bar's split 13 px
// left of the game's marker, and left the full soul gauge (SGMax*) and its swooshes to the game's flat-ended art. The packs
// of 2026-12-21 have all that right but drew the digits 31 px apart, so the game showed them cut with a slice of the next
// one. A later pack is known by its own full gauge or weapon icon frame.
const TIGHT_CX = [15, 44.5, 77.5, 108.5, 139.5, 169.5, 201, 232.5, 263, 294];   // the digit centres of those later packs
const pick = (pack, n) => Object.entries(pack.pictures ?? {}).find(([k]) => k.toLowerCase() === n)?.[1];
const clear = (w, h) => ({ w, h, rgba: Buffer.alloc(w * h * 4) });
const alphaBox = ({ w, h, rgba }, t = 8) => {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > t) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
};
const crop = (p, x, y, w, h) => { const o = clear(w, h); for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) { const sx = x + c, sy = y + r; if (sx >= 0 && sy >= 0 && sx < p.w && sy < p.h) p.rgba.copy(o.rgba, (r * w + c) * 4, (sy * p.w + sx) * 4, (sy * p.w + sx) * 4 + 4); } return o; };
const paste = (dst, src, x, y) => { for (let r = 0; r < src.h; r++) for (let c = 0; c < src.w; c++) { const X = x + c, Y = y + r; if (X >= 0 && Y >= 0 && X < dst.w && Y < dst.h) src.rgba.copy(dst.rgba, (Y * dst.w + X) * 4, (r * src.w + c) * 4, (r * src.w + c) * 4 + 4); } };
const scaled = (p, w, h) => ({ w, h, rgba: resize(p.rgba, p.w, p.h, w, h) });

/** How far apart a TimeCount strip draws its digits: 32 px (as the game cuts them), 31 (Conventus packs of 2026-12-21), or null. */
export function timerPitch(p) {
  if (!p || p.w !== 320 || p.h !== 42) return null;
  const col = x => { let a = 0; for (let y = 0; y < 42; y++) a += p.rgba[(y * 320 + x) * 4 + 3]; return a; };
  const near = x => Math.min(col(x - 1), col(x), col(x + 1));   // the gaps between the digits, at either spacing
  let on32 = 0, on31 = 0;
  for (let d = 6; d < 10; d++) { on32 += near(32 * d); on31 += near(Math.round((TIGHT_CX[d - 1] + TIGHT_CX[d]) / 2)); }
  return on32 < on31 ? 32 : on31 < on32 ? 31 : null;
}

/** The pictures such a pack needs instead (lower-case name -> {w,h,rgba}), or null for any other pack. read(file) -> PNG. */
export function oldPackFixes(pack, read) {
  const get = n => { const f = pick(pack, n); if (!f) return null; try { return decodePng(read(f)); } catch { return null; } };
  const strip = get('timecount'), pitch = pack.author === 'Conventus' ? timerPitch(strip) : null;
  if (!pitch) return null;
  const out = {};
  if (pitch === 31) {                                      // each digit's 31 px cell into the 32 px window the game cuts
    const tc = clear(320, 42);
    for (let d = 0; d < 10; d++) paste(tc, crop(strip, Math.round(TIGHT_CX[d] - 15.5), 0, 31, 42), 32 * d, 0);
    out.timecount = tc;
    return out;
  }
  if (pack.iconFrame || pick(pack, 'sgmax01')) return null;
  const inf = get('timecounti'), ib = inf && alphaBox(inf);
  if (ib) {                                                // the infinity sign at the game's size, centred
    const g = crop(inf, ib.x0, ib.y0, ib.x1 - ib.x0 + 1, ib.y1 - ib.y0 + 1), k = Math.min(46 / g.w, 26 / g.h);
    const big = scaled(g, Math.round(g.w * k), Math.round(g.h * k)), o = clear(inf.w, inf.h);
    paste(o, big, Math.round((inf.w - big.w) / 2), Math.round((inf.h - big.h) / 2)); out.timecounti = o;
  }
  const tb = get('timebase'), bb = tb && alphaBox(tb);
  if (bb) {                                                // the plate 20 px lower, round the digits; above the soul counts
    const ax = 92.5, ay = 91, drop = 20, k = Math.min(1, (168 - (ay + drop)) / (bb.y1 - ay));
    const sm = k < 1 ? scaled(tb, Math.round(tb.w * k), Math.round(tb.h * k)) : tb, o = clear(tb.w, tb.h);
    paste(o, sm, Math.round(ax - ax * k), Math.round(ay + drop - ay * k)); out.timebase = o;
  }
  const bar = get('vitalgauge');
  if (bar) {                                               // the split onto the game's marker: 13 px right
    const o = clear(bar.w, bar.h);
    paste(o, crop(bar, 0, 0, bar.w - 13, bar.h), 13, 0); if (bar.w > 22) paste(o, crop(bar, 9, 0, 13, bar.h), 0, 0);
    out.vitalgauge = o;
  }
  let arc = get('sgtame04');
  if (arc && arc.w === 69 && arc.h === 89) arc = placeCrop(arc, [150, 150], [42, 25]);
  if (arc && arc.w === 150 && arc.h === 150) {   // the full gauge: the pack's own arc and a glow
    out.sgmax01 = arc; out.sgmax02 = arc; out.sgmaxeff01 = out.sgmaxeff02 = arcGlow(arc);
    out.sgmaxeff031p = clear(148, 94); out.sgmaxeff032p = clear(148, 94);
  }
  return out;
}

/** a soft glow of a picture's shape, in a lighter take on its colour */
export function arcGlow({ w, h, rgba }) {
  let r = 0, g = 0, b = 0, n = 0; const al = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const a = rgba[i * 4 + 3] / 255; al[i] = a; r += rgba[i * 4] * a; g += rgba[i * 4 + 1] * a; b += rgba[i * 4 + 2] * a; n += a; }
  const col = [r, g, b].map(v => Math.min(255, Math.round((n ? v / n : 255) * 0.6 + 255 * 0.4)));
  let cur = al;
  for (let pass = 0; pass < 3; pass++) for (const horiz of [true, false]) {      // three box blurs: about a 6 px gaussian
    const nx = new Float32Array(w * h), R = 3;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let k = -R; k <= R; k++) { const X = horiz ? x + k : x, Y = horiz ? y : y + k; if (X >= 0 && Y >= 0 && X < w && Y < h) s += cur[Y * w + X]; c++; }
      nx[y * w + x] = s / c;
    }
    cur = nx;
  }
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { out[i * 4] = col[0]; out[i * 4 + 1] = col[1]; out[i * 4 + 2] = col[2]; out[i * 4 + 3] = Math.round(Math.min(1, cur[i] * 0.85 * 1.6) * 255); }
  return { w, h, rgba: out };
}

/** M_LifeGauge's .uexp with other bar colours ({ full, high, low, danger }: hex, any of them). Same size. */
export function tintMaterial(uexp, colors) {
  const out = Buffer.from(uexp), f32 = o => uexp.readFloatLE(o);
  for (const [k, hex] of Object.entries(colors)) {
    const was = GAME_TINTS[k], to = rgb(hex).map(v => (v /= 255, v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    let n = 0;
    for (let o = 0; o + 16 <= uexp.length; o++) {
      if (f32(o + 12) !== 1 || !was.every((v, i) => Math.abs(f32(o + i * 4) - v) < 0.0005)) continue;
      to.forEach((v, i) => out.writeFloatLE(v, o + i * 4)); n++;
    }
    if (!n) throw new Error('the game\'s bar colours were not found (has the game been updated?)');
  }
  return out;
}

/** does a picture have colour of its own, or is it grey like the game's life bar? */
function isColoured({ rgba }) {
  let n = 0, c = 0;
  for (let o = 0; o < rgba.length; o += 4) if (rgba[o + 3] > 127) { n++; if (Math.max(rgba[o], rgba[o + 1], rgba[o + 2]) - Math.min(rgba[o], rgba[o + 1], rgba[o + 2]) > 40) c++; }
  return c * 4 > n;
}

/**
 * The pak for a pack: every picture it names, rebuilt from its PNG. packDir holds the PNGs.
 * plus the game's own pictures its recolor rules name, and the life bar's colours.
 * -> { pak: Buffer|null, report: [{ name, ok, error?, resized?, w?, h?, from?, recolored? }] } (pak null when nothing worked)
 */
export function buildBarsPak(args) { const g = buildSteps(args); let s; do s = g.next(); while (!s.done); return s.value; }
/** The same, letting the launcher breathe between pictures (a big pack takes a while). */
export async function buildBarsPakAsync(args) {
  const g = buildSteps(args); let s;
  while (!(s = g.next()).done) await new Promise(r => setImmediate(r));
  return s.value;
}
/** extra: other files for the pak, by their path in the game: [{ name, data }] (the character creator's lettering, creatorui.js) */
function* buildSteps({ gameDir, pack, packDir, openGameFn = openGame, extra = [] }) {
  const game = openGameFn(gameDir), files = [...extra], report = [], done = new Set();
  let tint = { ...pack.barColors };
  const add = (e, f, t) => {
    files.push({ name: game.gamePath(e, '.uasset'), data: f.uasset }, { name: game.gamePath(e, '.uexp'), data: t.uexp });
    if (t.ubulk) files.push({ name: game.gamePath(e, '.ubulk'), data: t.ubulk });
  };
  try {
    const fixes = oldPackFixes(pack, f => fs.readFileSync(path.join(packDir, f)));
    const list = Object.entries(pack.pictures ?? {});
    for (const k of Object.keys(fixes ?? {})) if (!list.some(([n]) => n.toLowerCase() === k)) list.push([k, null]);
    for (const [name, file] of list) {
      yield;
      done.add(name.toLowerCase());
      const all = game.byName.get(name.toLowerCase()) ?? [], bars = all.filter(e => isBarPath(e.entry));
      const hits = bars.length ? bars : all;            // CockpitBase is also the name of a layout file: the picture wins
      if (!hits.length) { report.push({ name, ok: false, error: 'the game has no UI picture of that name' }); continue; }
      let pic;
      try { pic = fixes?.[name.toLowerCase()] ?? decodePng(fs.readFileSync(path.join(packDir, file))); }
      catch (e) { report.push({ name, ok: false, error: `${file}: ${e.message}` }); continue; }
      if (/^vitalgauge$/i.test(name) && isColoured(pic)) { tint = { full: '#ffffff', high: '#ffffff', ...tint }; pic = barAsDrawn(pic); }
      for (const e of hits) {
        try {
          const f = game.files(e);
          if (!f.uasset || !f.uexp) throw new Error('its files are incomplete in the game');
          let use = pic;
          const top0 = textureLayout(f.uexp, f.uasset.length).mips.find(m => m.where !== 'none'), crop = KNOWN_CROPS[name.toLowerCase()];
          if (crop && pic.w === crop.from[0] && pic.h === crop.from[1] && top0.w === crop.to[0] && top0.h === crop.to[1]) use = placeCrop(pic, crop.to, crop.at);
          if (/^vitalgauge$/i.test(name)) {                  // the game slants the bar: lean the picture back, at the game's size
            const top = textureLayout(f.uexp, f.uasset.length).mips.find(m => m.where !== 'none');
            use = barUnslant({ w: top.w, h: top.h, rgba: resize(pic.rgba, pic.w, pic.h, top.w, top.h) });
          }
          if (/^timecounti?$/i.test(name) && [2, 3, 4].some(k => use.w === top0.w * k && use.h === top0.h * k)) Object.assign(f, growTexture(f, use.w, use.h));
          const t = writeTexture({ uexp: f.uexp, ubulk: f.ubulk, uassetSize: f.uasset.length }, use);
          add(e, f, t);
          report.push({ name, ok: true, w: t.w, h: t.h, resized: use.w !== t.w || use.h !== t.h, from: use.w !== t.w || use.h !== t.h ? `${pic.w}x${pic.h}` : undefined });
        } catch (err) { report.push({ name, ok: false, error: err.message }); }
      }
    }
    const rules = (pack.recolor ?? []).map(r => ({ ramp: r.ramp, re: new RegExp('^(?:' + r.pictures.map(p => p.split(/\*+/).map(x => x.replace(/[.-]/g, '\\$&')).join('.*')).join('|') + ')$', 'i') }));
    if (rules.length) for (const [base, list] of game.byName) {
      const rule = !done.has(base) && rules.find(r => r.re.test(base));
      if (rule) for (const e of list) {
        if (!canRecolor(e.entry)) continue;
        yield;
        const name = e.entry.slice(e.entry.lastIndexOf('/') + 1, -5);
        try {
          const f = game.files(e);
          const t = writeTexture({ uexp: f.uexp, ubulk: f.ubulk, uassetSize: f.uasset.length }, recolorPicture(decodeTexture(f.uexp), rule.ramp));
          add(e, f, t); report.push({ name, ok: true, recolored: true, w: t.w, h: t.h });
        } catch (err) { if (err.message !== 'no texture data') report.push({ name, ok: false, error: err.message }); }   // a material or layout next to the pictures
      }
    }
    if (pack.iconFrame) for (const [base, list] of game.byName) {
      if (done.has(base) || !base.startsWith('ui_weapon_icon_')) continue;
      for (const e of list) {
        if (!WEAPON_ICON.test(e.entry)) continue;
        yield;
        const name = e.entry.slice(e.entry.lastIndexOf('/') + 1, -5);
        try {
          const f = game.files(e);
          const t = writeTexture({ uexp: f.uexp, ubulk: f.ubulk, uassetSize: f.uasset.length }, frameIcon(decodeTexture(f.uexp), pack.iconFrame));
          add(e, f, t); report.push({ name, ok: true, recolored: true, w: t.w, h: t.h });
        } catch (err) { report.push({ name, ok: false, error: err.message }); }
      }
    }
    if (Object.keys(tint).length) {
      const e = (game.byName.get('m_lifegauge') ?? []).find(x => LIFE_MATERIAL.test(x.entry));
      try {
        if (!e) throw new Error('the game\'s life bar material was not found');
        const f = game.files(e); add(e, f, { uexp: tintMaterial(f.uexp, tint), ubulk: f.ubulk });
      } catch (err) { report.push({ name: 'Life bar colours', ok: false, error: err.message }); }
    }
  } finally { game.close(); }
  return { pak: files.length ? buildPak(files) : null, report };
}

// ---------- the packs on this PC ----------

const SOURCE = '.source';
const STARTER_README = `Your own health bars

Each PNG here is one of the game's own health bar pictures, at the size the game uses.
1. Paint over the ones you want to change (keep the size; a different size is stretched to fit).
2. In the launcher: Options > Advanced > Health bars, pick this pack, press Apply.
Before you share the pack: delete the PNGs you did not change, and their lines in bars.json.
A preview.png (a screenshot of your bars in a fight) shows in the launcher when bars.json has "preview": "preview.png".
`;

export function createBarsStore(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const folder = id => path.join(dir, id);
  const safeId = id => typeof id === 'string' && /^[a-z0-9-]{1,44}$/.test(id);
  const sizes = id => { const o = {}; try { for (const n of fs.readdirSync(folder(id))) { const st = fs.statSync(path.join(folder(id), n)); if (st.isFile()) o[n] = st.size; } } catch {} return o; };
  const readPack = id => {
    if (!safeId(id)) return null;
    let j; try { j = JSON.parse(fs.readFileSync(path.join(folder(id), PACK_FILE), 'utf8')); } catch { return null; }
    const r = validatePack(j, { files: sizes(id) });
    return r.ok ? { ...r.pack, warnings: r.errors } : null;
  };
  const installed = () => {
    let ids = []; try { ids = fs.readdirSync(dir).filter(n => safeId(n) && fs.statSync(folder(n)).isDirectory()); } catch {}
    return ids.map(id => { const p = readPack(id); return p && { id, name: p.name, author: p.author ?? '', count: Object.keys(p.pictures).length }; }).filter(Boolean);
  };
  function freeId(name) {
    const base = themeId(name).replace(/^theme$/, 'bars'); let id = base;
    for (let n = 2; fs.existsSync(folder(id)); n++) id = `${base.slice(0, 38)}-${n}`;
    return id;
  }
  function write(id, json, files, source) {
    const f = folder(id), tmp = f + '.new';
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    for (const [n, d] of Object.entries(files)) fs.writeFileSync(path.join(tmp, n), d);
    fs.writeFileSync(path.join(tmp, PACK_FILE), JSON.stringify(json, null, 2));
    if (source) fs.writeFileSync(path.join(tmp, SOURCE), source);
    fs.rmSync(f, { recursive: true, force: true }); fs.renameSync(tmp, f);
  }
  function install(buf, { source = null, id: over = null } = {}) {
    const entries = readZip(buf, { maxTotal: BARS_LIMITS.total + (1 << 20) }), files = Object.fromEntries(entries.map(e => [e.name, e.data]));
    if (!files[PACK_FILE]) throw new Error('not a health bar pack (no bars.json inside)');
    let json; try { json = JSON.parse(files[PACK_FILE].toString('utf8')); } catch { throw new Error('bars.json is not valid JSON'); }
    delete files[PACK_FILE];
    const r = validatePack(json, { files: Object.fromEntries(Object.entries(files).map(([n, d]) => [n, d.length])) });
    if (!r.ok) throw new Error(r.errors[0]);
    const keep = new Set([...Object.values(r.pack.pictures), ...(r.pack.preview ? [r.pack.preview] : [])]);
    for (const n of keep) if (!isPng(files[n])) throw new Error(`${n} is not a PNG picture`);
    dropBadFonts(r.pack, n => files[n], r.errors);
    for (const n of [...packFonts(r.pack), ...Object.keys(files).filter(n => packFonts(r.pack).length && isLicence(n, files[n].length))]) keep.add(n);
    const list = installed().filter(p => p.id !== over);
    if (sameName(r.pack.name, list)) r.pack.name = nextVersion(r.pack.name, list.map(p => p.name));
    const id = over && safeId(over) ? over : freeId(r.pack.name);   // over: a newer copy of a pack, in its own folder
    write(id, r.pack, Object.fromEntries([...keep].map(n => [n, files[n]])), source);
    return { id, pack: r.pack, warnings: r.errors };
  }
  function scanDropped() {
    let names = []; try { names = fs.readdirSync(dir); } catch { return; }
    const known = new Set(names.filter(safeId).map(id => { try { return fs.readFileSync(path.join(folder(id), SOURCE), 'utf8'); } catch { return null; } }));
    for (const n of names) {
      if (!/\.sc6bars$/i.test(n) || known.has(n)) continue;
      try { install(fs.readFileSync(path.join(dir, n)), { source: n }); } catch {}
    }
  }
  return {
    dir,
    list() { scanDropped(); return installed().sort((a, b) => a.name.localeCompare(b.name)); },
    get: readPack,
    folder: id => (safeId(id) ? folder(id) : null),
    /** a file of the pack (a picture it uses), as a path, or null */
    file(id, name) {
      if (!safeId(id) || typeof name !== 'string' || !FILE_NAME.test(name) || name.includes('..')) return null;
      let j; try { j = JSON.parse(fs.readFileSync(path.join(folder(id), PACK_FILE), 'utf8')); } catch { return null; }   // asked once per picture: no full check
      if (!Object.values(j?.pictures ?? {}).includes(name) && j?.preview !== name) return null;
      const f = path.join(folder(id), name); return fs.existsSync(f) ? f : null;
    },
    /** how: { source } (a .sc6bars dropped in the folder), { id } (a newer copy of that pack, over it) */
    install: (buf, how) => install(buf, how),
    exportZip(id) {
      const p = readPack(id); if (!p) throw new Error('no such pack');
      const { warnings, ...json } = p, names = new Set([...Object.values(p.pictures), ...(p.preview ? [p.preview] : []), ...packFonts(p), ...Object.entries(sizes(id)).filter(([n, s]) => packFonts(p).length && isLicence(n, s)).map(([n]) => n)]);
      return writeZip([{ name: PACK_FILE, data: Buffer.from(JSON.stringify(json, null, 2)) }, ...[...names].map(n => ({ name: n, data: fs.readFileSync(path.join(folder(id), n)) }))]);
    },
    remove(id) {
      if (!safeId(id) || !fs.existsSync(folder(id))) throw new Error('no such pack');
      let source = null; try { source = fs.readFileSync(path.join(folder(id), SOURCE), 'utf8'); } catch {}
      fs.rmSync(folder(id), { recursive: true, force: true });
      if (source && /^[^\\/]+\.sc6bars$/i.test(source)) fs.rmSync(path.join(dir, source), { force: true });
    },
    /** A new pack folder holding the game's own pictures (from exportGamePictures' outDir), ready to paint over. */
    starter(gameIndex, picsDir, name = 'My health bars') {
      if (!gameIndex?.pictures?.length) throw new Error('no health bar pictures were found in the game files');
      const list = installed(); if (sameName(name, list)) name = nextVersion(name, list.map(p => p.name));
      const id = freeId(name), files = {}, pictures = {};
      for (const p of gameIndex.pictures) { files[p.png] = fs.readFileSync(path.join(picsDir, p.png)); pictures[p.name] = p.png; }
      files['README.txt'] = Buffer.from(STARTER_README.replace(/\n/g, '\r\n'));
      write(id, { format: 1, name, pictures }, files);
      return { id, name };
    },
  };
}

// ---------- what is applied ----------

/** applied.json in the packs folder: { id, stamp } (stamp: the game files the pak was built from), or null */
export function readApplied(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'applied.json'), 'utf8')); return j && typeof j.id === 'string' ? j : null; } catch { return null; } }
export function writeApplied(dir, v) {
  const f = path.join(dir, 'applied.json');
  if (!v) return fs.rmSync(f, { force: true });
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(v)); fs.renameSync(f + '.tmp', f);
}

export { pngSize, PNG_MAX_SIDE };
