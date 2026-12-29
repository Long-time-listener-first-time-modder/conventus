// SPDX-License-Identifier: MIT
// The in-game overlay in a health bar pack's look (bars.json "playerName" and "theme"): the checks, and the small file
// sc6hook.dll reads when the game starts (hook/overlay.inc.c ov_load_style). "theme" uses a launcher theme's names and
// values (ui/themes.js), so a pack's look can dress the launcher too. Without the file the overlay has its own look.
import fs from 'node:fs';
import path from 'node:path';
import { validateTheme, parseColor, fullValues, isFont } from '../../ui/themes.js';

export const OVERLAY_STYLE = 'overlay.json';             // in the packs folder, next to applied.json
const FONT_MAX = 4 << 20, LICENCE_MAX = 256 << 10;
const FONT_FILE = /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,63}\.(?:ttf|otf)$/i, HEX = /^#[0-9a-f]{6}$/i;
/** a font's licence text in a pack: kept, so that it travels with the font */
export const isLicence = (name, size) => /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,63}\.txt$/i.test(name) && /licen[sc]e|ofl/i.test(name) && size <= LICENCE_MAX;
const SKIP = new Set(['font', 'layout', 'scene', 'dim']);   // a launcher theme's other settings: not for a pack (yet)

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

/** bars.json's "playerName" and "theme" with only usable values: { playerName?, theme? }; notes go to errors. */
export function cleanLook(json, files, errors) {
  const out = {}, note = k => errors.push(`${k} cannot be read and was left out`);
  const font = f => typeof f === 'string' && FONT_FILE.test(f) && !f.includes('..') && Object.hasOwn(files, f) && files[f] <= FONT_MAX;
  if (json.playerName !== undefined) {
    const p = {};
    if (!isObj(json.playerName)) note('playerName');
    else for (const [k, v] of Object.entries(json.playerName)) {
      if (k === 'font' && font(v)) p.font = v;
      else if (k === 'fill' && Array.isArray(v) && v.length >= 1 && v.length <= 5 && v.every(c => typeof c === 'string' && HEX.test(c))) p.fill = v.map(c => c.toLowerCase());
      else if (['outline', 'plate', 'border'].includes(k) && typeof v === 'string' && HEX.test(v)) p[k] = v.toLowerCase();
      else note(`playerName "${String(k).slice(0, 40)}"`);
    }
    if (Object.keys(p).length) out.playerName = p;
  }
  if (json.theme !== undefined) {
    if (!isObj(json.theme)) note('theme');
    else {
      const t = {};
      for (const [k, v] of Object.entries(json.theme)) {
        if (k === 'fontFile') { if (font(v)) t.fontFile = v; else note('theme "fontFile"'); continue; }
        const c = SKIP.has(k) ? undefined : validateTheme({ name: 'x', values: { [k]: v } }, { files: {} }).theme.values[k];   // no files: pictures, sounds and music are refused
        if (c === undefined) note(`theme "${String(k).slice(0, 40)}"`); else t[k] = c;
      }
      if (Object.keys(t).length) out.theme = t;
    }
  }
  return out;
}

/** The fonts a pack names. */
export const packFonts = pack => [...new Set([pack.playerName?.font, pack.theme?.fontFile].filter(Boolean))];

/** Takes fonts Windows could not use out of a pack (in place). read(name) -> Buffer. */
export function dropBadFonts(pack, read, errors) {
  for (const f of packFonts(pack)) {
    let ok = false; try { ok = !!fontFamily(read(f)); } catch {}
    if (ok) continue;
    errors.push(`${f} is not a font Windows can use and was left out`);
    if (pack.playerName?.font === f) delete pack.playerName.font;
    if (pack.theme?.fontFile === f) delete pack.theme.fontFile;
  }
}

/** A TrueType / OpenType file's Windows family name (what CreateFont asks for), or null. */
export function fontFamily(b) {
  if (!isFont(b)) return null;
  try {
    const n = b.readUInt16BE(4);
    for (let i = 0; i < n; i++) {
      const r = 12 + i * 16;
      if (b.toString('latin1', r, r + 4) !== 'name') continue;
      const at = b.readUInt32BE(r + 8), count = b.readUInt16BE(at + 2), strings = at + b.readUInt16BE(at + 4);
      let found = null;
      for (let k = 0; k < count; k++) {
        const e = at + 6 + k * 12;
        if (b.readUInt16BE(e) !== 3 || b.readUInt16BE(e + 6) !== 1) continue;           // Windows, family name
        const len = b.readUInt16BE(e + 8), s = strings + b.readUInt16BE(e + 10);
        if (!len || len % 2 || s + len > b.length) continue;
        const name = Buffer.from(b.subarray(s, s + len)).swap16().toString('utf16le');
        if (!found || b.readUInt16BE(e + 4) === 0x409) found = name;                    // English wins
      }
      return found && found.length <= 31 ? found : null;
    }
  } catch {}
  return null;
}

const two = n => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const hex = ({ r, g, b, a = 1 }) => two(r) + two(g) + two(b) + two(a * 255);
const mix = (c, over, a) => ({ r: over.r + (c.r - over.r) * a, g: over.g + (c.g - over.g) * a, b: over.b + (c.b - over.b) * a });

/** What the DLL reads: rrggbbaa colours, sizes at 1080p, fonts as a path under the packs folder plus their family name.
 *  fonts: { file: family }. null when the pack has no look of its own. */
export function overlayStyle(pack, id, fonts) {
  if (!pack.theme && !pack.playerName) return null;
  const v = fullValues({ values: pack.theme ?? {} }), c = k => parseColor(v[k]), o = {};
  const panel = c('panel'), text = c('text'), muted = c('muted'), border = c('border');
  for (const [k, from] of [['panel', 'panel'], ['border', 'border'], ['title', 'title'], ['text', 'text'], ['button', 'button'], ['selected', 'selected'], ['selectedText', 'selectedText'], ['hot', 'highlight']]) if (pack.theme) o[k] = hex(c(from));
  if (pack.theme) {
    o.hint = hex(mix(muted, panel, muted.a)); o.dim = hex(mix(text, panel, 0.42));
    Object.assign(o, { shape: v.panelShape, corner: v.panelCorner, marks: v.cornerMarks === 'on' ? 1 : 0, line: v.borderWidth, paint: v.buttonFinish === 'painted' ? 1 : 0 });
  }
  const p = pack.playerName ?? {}, put = (file, a, b) => { if (file && fonts[file]) { o[a] = `${id}\\${file}`; o[b] = fonts[file]; } };
  put(pack.theme?.fontFile, 'font', 'face'); put(p.font, 'nameFont', 'nameFace');
  if (p.fill) o.nameFill = p.fill.map(x => hex(parseColor(x)));
  if (p.outline) o.nameOutline = hex(parseColor(p.outline));
  if (p.plate) o.plate = hex({ ...parseColor(p.plate), a: panel.a });
  if (p.border) o.plateBorder = hex({ ...parseColor(p.border), a: border.a });
  return o;
}

/** Writes (or, for a pack without a look or no pack, removes) the overlay's style file. */
export function writeOverlayStyle(dir, id, pack) {
  const file = path.join(dir, OVERLAY_STYLE), fonts = {};
  if (pack) for (const f of packFonts(pack)) { try { const n = fontFamily(fs.readFileSync(path.join(dir, id, f))); if (n) fonts[f] = n; } catch {} }
  const s = pack && overlayStyle(pack, id, fonts);
  if (!s) return fs.rmSync(file, { force: true });
  const text = JSON.stringify(s);
  try { if (fs.readFileSync(file, 'utf8') === text) return; } catch {}
  fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file);
}
