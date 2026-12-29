// SPDX-License-Identifier: MIT
// The launcher's art cache, made on this PC from the player's own SOULCALIBUR VI files: each fighter's full-body art,
// a square tile cut from it, Random's art, the stage previews and each stage's arena shape. The pak key is found in the game's exe each time the
// cache is rebuilt and never written anywhere. Nothing here is uploaded or shipped.
import fs from 'node:fs';
import path from 'node:path';
import { openPak, pakIndexHead, validKey } from './pak.js';
import { decodeTexture } from './texture.js';
import { encodePng } from './png.js';
import { cropResize } from './resample.js';
import { estimateBackdrop, onBackdrop, removeBackdrop, glyphMask } from './backdrop.js';

const EXE = path.join('Binaries', 'Win64', 'SoulcaliburVI.exe');
const PAKS = path.join('Content', 'Paks');
// twice the biggest tile the select screen draws (92 CSS px, zoomed about 2x at 4K... the browser only ever shrinks it)
export const TILE = 320;
const OVERLAY_FONT_SRC = 'fot-fontaine.ufont', OVERLAY_FONT = 'overlay-font.otf';   // sc6hook.dll loads it from the art folder
// square tile = the game's own square face portrait (the one its Battle select menus show): UI/Resource/CreationStyleIcon/<code>,
// or DLC/NN/UI/texture/Creation/<code> for a DLC fighter
const ICON_PATH = /\/ui\/(?:resource\/creationstyleicon|texture\/creation)\/([^/]+)\.uexp$/;
// without that portrait: a crop of the full-body art around the face, as fractions of the art's width (x, y: top-left corner)
const TILE_DEFAULT = { x: 0.27, y: 0.06, s: 0.46 };
export const TILE_CROP = {};
/** Bumped when what extractArt writes changes, so an older cache is rebuilt. */
export const ART_VERSION = 6;   // 5: smooth 320 px tiles, the game's parchment taken out; 6: also from fighters that fill the frame

/** The game's arena shape pictures for a stage code, most exact first: STG011_R_V -> UI_SS_Type_Icon_011_R_V, _011_R,
 *  _011 (a variant without its own picture has its stage's shape). The game's unfinished placeholder (014_2, "STG014"
 *  printed on it) never matches. */
export function shapeNames(code) {
  const m = /^STG(\d{3})((?:_[A-Z])*)$/.exec(code);
  if (!m) return [];
  const parts = m[2].split('_').filter(Boolean), out = [];
  for (let n = parts.length; n >= 0; n--) out.push(`UI_SS_Type_Icon_${m[1]}${parts.slice(0, n).map(x => '_' + x).join('')}`);
  return out;
}

/** The arena shape picture (a dark brown disc, cream lines, a gold glow) as a white picture whose see-through follows
 *  the brightness: the launcher fills it with the theme's colour (a CSS mask), so the lines come out in the theme's
 *  colour, the glow as a faint tint of it and the dark disc as nothing. */
export function shapeMask(img) {
  const rgba = Buffer.alloc(img.w * img.h * 4, 255);
  for (let i = 0; i < img.w * img.h; i++) {
    const o = i * 4, lum = 0.2126 * img.rgba[o] + 0.7152 * img.rgba[o + 1] + 0.0722 * img.rgba[o + 2];
    const t = Math.min(1, Math.max(0, (lum - 45) / 170));
    rgba[o + 3] = Math.round(img.rgba[o + 3] * t ** 1.1);
  }
  return rgba;
}

const pakFiles = gameDir => fs.readdirSync(path.join(gameDir, PAKS)).filter(f => /\.pak$/i.test(f)).sort();

/** Pak names with size and mtime, plus the exe's: the cache is rebuilt when this changes (a game update). */
export function artStamp(gameDir) {
  const parts = [EXE, ...pakFiles(gameDir).map(f => path.join(PAKS, f))].map(rel => {
    const st = fs.statSync(path.join(gameDir, rel)); return `${path.basename(rel)}:${st.size}:${Math.round(st.mtimeMs)}`;
  });
  return parts.join('|');
}

/** The pak AES key from the exe: a 64-hex, 44-char base64 or 32-char text string, or eight `mov [rcx+N], imm32`. */
export function findKey(exe, head) {
  const tryKey = k => (k.length === 32 && validKey(k, head) ? k : null);
  for (let i = 0; i < exe.length - 60; i++) {           // mov dword [rcx], imm32; mov dword [rcx+4..0x1C], imm32
    if (exe[i] !== 0xC7 || exe[i + 1] !== 0x01) continue;
    const k = Buffer.alloc(32); exe.copy(k, 0, i + 2, i + 6);
    let j = i + 6, ok = true;
    for (let n = 1; n < 8 && ok; n++, j += 7) {
      if (exe[j] !== 0xC7 || exe[j + 1] !== 0x41 || exe[j + 2] !== n * 4) ok = false; else exe.copy(k, n * 4, j + 3, j + 7);
    }
    if (ok && tryKey(k)) return k;
  }
  const printable = b => b >= 0x20 && b < 0x7f;
  for (let i = 0, s = -1; i <= exe.length; i++) {
    if (i < exe.length && printable(exe[i])) { if (s < 0) s = i; continue; }
    if (s >= 0 && i - s >= 32) {
      const str = exe.subarray(s, i).toString('latin1');
      if (/^[0-9a-fA-F]{64}$/.test(str)) { const k = tryKey(Buffer.from(str, 'hex')); if (k) return k; }
      for (const m of str.matchAll(/[A-Za-z0-9+/]{43}=/g)) { const k = tryKey(Buffer.from(m[0], 'base64')); if (k) return k; }
      if (str.length <= 96) for (let o = 0; o + 32 <= str.length; o++) { const k = tryKey(Buffer.from(str.slice(o, o + 32), 'latin1')); if (k) return k; }
    }
    s = -1;
  }
  return null;
}

/**
 * codes: { fighterId: CharaCode } (e.g. { astaroth: '012' }); stages: ['STG003', 'STG014_V', ...].
 * Writes outDir/{fighters,tiles,stages,shapes}/*.png, random.png and index.json; returns the manifest.
 */
export async function extractArt({ gameDir, outDir, codes, stages }) {
  const paks = pakFiles(gameDir).map(f => path.join(gameDir, PAKS, f));
  if (!paks.length) throw new Error('no pak files in ' + path.join(gameDir, PAKS));
  let head = null;
  for (const p of paks) { try { head = pakIndexHead(p); break; } catch {} }
  const key = head && findKey(fs.readFileSync(path.join(gameDir, EXE)), head);
  if (!key) throw new Error('pak key not found in the game exe');
  const opened = [];
  try {
    // a pak that can't be read (other version or key, not a pak) only loses its own files
    for (const p of paks) { try { opened.push(openPak(p, key)); } catch {} }
    if (!opened.length) throw new Error('none of the game pak files could be read');
    const byBase = new Map(), icons = new Map();           // "ui_chara_2d_012.uexp" / "012" (face portrait) -> [pak, entry name]
    for (const pk of [...opened].reverse()) for (const name of pk.entries.keys()) {   // a later (patch) pak wins
      const lower = name.toLowerCase(), base = lower.slice(lower.lastIndexOf('/') + 1), m = ICON_PATH.exec(lower);
      if (!byBase.has(base)) byBase.set(base, [pk, name]);
      if (m && !icons.has(m[1])) icons.set(m[1], [pk, name]);
    }
    // one texture that can't be read (new format, damaged) only loses that art
    const decode = hit => { try { return hit ? decodeTexture(hit[0].read(hit[1])) : null; } catch { return null; } };
    const tex = base => decode(byBase.get(base.toLowerCase() + '.uexp'));
    const icon = code => decode(icons.get(code.toLowerCase()));
    const FULL = { x: 0, y: 0, s: 1 };
    for (const d of ['fighters', 'tiles', 'stages', 'shapes']) fs.mkdirSync(path.join(outDir, d), { recursive: true });
    const manifest = { stamp: artStamp(gameDir), tileVersion: ART_VERSION, fighters: {}, stages: {}, shapes: {}, random: null, missing: [] };
    // the tiles: each fighter's square face portrait, else a crop of the full art round the face, resized smoothly
    const tiles = [];   // { file, rgba, face (on the game's parchment), glyph ('dark' | 'light') }
    for (const [id, code] of Object.entries(codes)) {
      const img = tex(`UI_Chara_2D_${code}`);
      if (!img) { manifest.missing.push(id); continue; }
      fs.writeFileSync(path.join(outDir, 'fighters', `${id}.png`), encodePng(img.w, img.h, img.rgba));
      const face = icon(code), square = face && face.w === face.h;
      tiles.push({ file: `${id}.png`, rgba: square ? cropResize(face, FULL, TILE) : cropResize(img, TILE_CROP[id] ?? TILE_DEFAULT, TILE), face: square });
      manifest.fighters[id] = { full: `fighters/${id}.png`, tile: `tiles/${id}.png` };
    }
    const rnd = tex('UI_Chara_2D_random');
    if (rnd) { fs.writeFileSync(path.join(outDir, 'random.png'), encodePng(rnd.w, rnd.h, rnd.rgba)); manifest.random = 'random.png'; }
    const rndFace = icon('Random');
    if (rndFace && rndFace.w === rndFace.h) { tiles.push({ file: 'random.png', rgba: cropResize(rndFace, FULL, TILE), face: true, glyph: 'dark' }); manifest.randomTile = 'tiles/random.png'; }
    // Character Creation's compass (the created-fighters tile) and its card (the select screen's big picture)
    const crFace = icon('Creation');
    if (crFace && crFace.w === crFace.h) { tiles.push({ file: 'creation.png', rgba: cropResize(crFace, FULL, TILE), glyph: 'light' }); manifest.creationTile = 'tiles/creation.png'; }
    // the parchment all the portraits are painted on, found from the portraits themselves; taken out so the launcher's
    // theme shows through (Random's question mark and the compass become masks in the theme's colour)
    const backdrop = estimateBackdrop(tiles.filter(t => t.face).map(t => t.rgba), TILE);
    for (const t of tiles) {
      let rgba = t.rgba;
      if (backdrop && t.glyph && (t.glyph === 'light' || onBackdrop(t.rgba, backdrop))) { rgba = glyphMask(t.rgba, backdrop, { dark: t.glyph === 'dark' }); manifest[t.glyph === 'dark' ? 'randomGlyph' : 'creationGlyph'] = true; }
      else if (backdrop && t.face && onBackdrop(t.rgba, backdrop)) rgba = removeBackdrop(t.rgba, backdrop);
      fs.writeFileSync(path.join(outDir, 'tiles', t.file), encodePng(TILE, TILE, rgba));
    }
    const crCard = tex('UI_Chara_2D_creation');
    if (crCard) { fs.writeFileSync(path.join(outDir, 'creation.png'), encodePng(crCard.w, crCard.h, crCard.rgba)); manifest.creation = 'creation.png'; }
    for (const code of stages) {
      // the arena's shape (the game's stage select shows it beside the preview); none is not a missing picture
      const shape = shapeNames(code).map(tex).find(Boolean);
      if (shape) { fs.writeFileSync(path.join(outDir, 'shapes', `${code}.png`), encodePng(shape.w, shape.h, shapeMask(shape))); manifest.shapes[code] = `shapes/${code}.png`; }
      const img = tex(`UI_SS_Stage_Preview_${code.replace(/^STG/, '')}`);
      if (!img) { manifest.missing.push(code); continue; }
      fs.writeFileSync(path.join(outDir, 'stages', `${code}.png`), encodePng(img.w, img.h, img.rgba));
      manifest.stages[code] = `stages/${code}.png`;
    }
    fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(manifest, null, 1));
    return manifest;
  } finally {
    for (const pk of opened) pk.close();
    key.fill(0);
  }
}

/**
 * The game's title font (FOT-Fontaine: the serif of "REPLAY" and the fighter names) for the in-game overlay, copied to
 * outDir/overlay-font.otf (sc6hook.dll loads it when the game starts). Done when the launcher starts, before the game
 * runs, so even the first session's overlay has it; skipped while overlay-font.json's stamp matches the game files.
 * Returns the font's path; throws when the game files hold no such font.
 */
export function extractFont({ gameDir, outDir }) {
  const stamp = artStamp(gameDir), out = path.join(outDir, OVERLAY_FONT), stampFile = path.join(outDir, 'overlay-font.json');
  try { if (JSON.parse(fs.readFileSync(stampFile, 'utf8')).stamp === stamp && fs.existsSync(out)) return out; } catch {}
  const paks = pakFiles(gameDir).map(f => path.join(gameDir, PAKS, f));
  let head = null;
  for (const p of paks) { try { head = pakIndexHead(p); break; } catch {} }
  const key = head && findKey(fs.readFileSync(path.join(gameDir, EXE)), head);
  if (!key) throw new Error('pak key not found in the game exe');
  let font = null;
  try {
    for (const p of [...paks].reverse()) {                // a later (patch) pak wins
      let pk; try { pk = openPak(p, key); } catch { continue; }
      try {
        for (const name of pk.entries.keys())
          if (name.slice(name.lastIndexOf('/') + 1).toLowerCase() === OVERLAY_FONT_SRC) { try { font = pk.read(name); } catch {} break; }
      } finally { pk.close(); }
      if (font) break;
    }
  } finally { key.fill(0); }
  const magic = font ? font.readUInt32BE(0) : 0;
  if (![0x4F54544F, 0x00010000, 0x74727565].includes(magic)) throw new Error('the game title font was not found in the game files');   // OTTO, TrueType 1.0, 'true'
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(out, font);
  fs.writeFileSync(stampFile, JSON.stringify({ stamp }));
  return out;
}
