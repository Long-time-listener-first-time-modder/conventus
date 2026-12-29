// SPDX-License-Identifier: MIT
// Created fighters (Character Creation), bridge side. Spec: docs/design/specs/2026-12-09-created-characters-online-design.md.
// The mod lists the player's creations in sc6probe_creations.txt ("index<TAB>style<TAB>name") and sc6hook.dll exports
// each as creations/<i>.txt (canonical UE text of the game's FLuxProfileData, private fields removed) and
// creations/<i>.thumb ("W H\n" + raw BGRA, the game's picture). A pick travels as {name, data}: data = base64 of the
// raw-deflated text. For a match, creation_left/right.txt ("style <n>\n" + text) tell the DLL what to build.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { ROSTER } from '../../server/src/roster.js';
import { encodePng, encodePalettePng } from './gameart/png.js';

export const MAX_TEXT = 98304;      // bytes, inflated
export const MAX_DATA = 8192;       // base64 chars (the lobby server takes 16 KB messages)
export const MAX_THUMB = 12000;     // base64 chars of the small PNG

// ELuxFightStyle names 0..34 (the same table as rust-server/core/src/creation.rs)
export const STYLES = ['EFS_MITSURUGI', 'EFS_MINA', 'EFS_TAKI', 'EFS_MAXI', 'EFS_VOLDO', 'EFS_SOPHITIA', 'EFS_SIEG', 'EFS_IVY',
  'EFS_KILIK', 'EFS_XIANGHUA', 'EFS_YOSHIMITSU', 'EFS_NIGHTMARE', 'EFS_ASTAROTH', 'EFS_CERVANTES', 'EFS_RAPHAEL', 'EFS_TALIM',
  'EFS_TIRA', 'EFS_ZASALAMEL', 'EFS_YOSHIMITSU2', 'EFS_GROH', 'EFS_AZWEL', 'EFS_GERALT', 'EFS_LESSER_LIZARDMAN', 'EFS_EVIL_KILIK',
  'EFS_EVIL_GROH', 'EFS_BOSS_AZWEL', 'EFS_INFERNO', 'EFS_EDGEMASTER', 'EFS_2B', 'EFS_CASSANDRA', 'EFS_AMY', 'EFS_HILDA',
  'EFS_RAKSHA', 'EFS_SETSUKA', 'EFS_HWANG'];

/** the roster fighter a creation is built on (its fight style), or undefined */
export const fighterForStyle = style => ROSTER.find(c => c.gameId === style);

/** style number of a sync text (no STYLE = Mitsurugi, 0), or null for an unknown name */
export function styleOfText(t) {
  const m = /styleData=\((?:STYLE=([A-Z0-9_]+))?/.exec(t);
  if (!m || !m[1]) return 0;
  const i = STYLES.indexOf(m[1]);
  return i < 0 ? null : i;
}

/** The same shape rules as the lobby server and the DLL. */
export function validateSyncText(t) {
  if (typeof t !== 'string' || !t.length || Buffer.byteLength(t) > MAX_TEXT) return { ok: false, why: 'size' };
  if (!/^[\x20-\x7e]*$/.test(t)) return { ok: false, why: 'not plain text' };
  if (/thumbnailTextureParam=|authorId=|authorsName=|lastModified=/.test(t)) return { ok: false, why: 'private field' };
  let depth = 0, q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '"') { q = !q; continue; }
    if (q) continue;
    if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return { ok: false, why: 'unbalanced' };
    if (c === '/' && i > 0 && '=(,'.includes(t[i - 1])) {
      const p = /^[^,)]*/.exec(t.slice(i))[0];
      if (!p.startsWith('/Game/') || !/^[A-Za-z0-9_/.]+$/.test(p)) return { ok: false, why: 'bad path' };
    }
  }
  if (depth || q) return { ok: false, why: 'unbalanced' };
  const style = styleOfText(t);
  if (style === null) return { ok: false, why: 'unknown style' };
  return { ok: true, style };
}

export const packText = t => zlib.deflateRawSync(Buffer.from(t), { level: 9 }).toString('base64');
export function unpackText(b64) {
  if (typeof b64 !== 'string' || !b64.length || b64.length > MAX_DATA || !/^[A-Za-z0-9+/]+=*$/.test(b64)) throw new Error('bad data');
  return zlib.inflateRawSync(Buffer.from(b64, 'base64'), { maxOutputLength: MAX_TEXT }).toString('latin1');
}

const readText = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };

/** The player's creations that the DLL exported and that are built on a roster fighter. */
export function readCreations(modDir) {
  const list = readText(path.join(modDir, 'sc6probe_creations.txt'));
  if (!list) return [];
  const out = [];
  for (const line of list.split(/\r?\n/)) {
    const m = /^(\d+)\t(\d+)\t(.*)$/.exec(line);
    if (!m) continue;
    const index = Number(m[1]), style = Number(m[2]), f = fighterForStyle(style);
    if (!f || !fs.existsSync(path.join(modDir, 'creations', `${index}.txt`))) continue;
    out.push({ index, name: m[3].trim().slice(0, 32) || f.name, style, charId: f.id, dlc: !!f.dlc,
      thumb: fs.existsSync(path.join(modDir, 'creations', `${index}.thumb`)) });
  }
  return out;
}

function readThumb(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  const nl = buf.indexOf(10);
  const m = nl > 0 && /^(\d+) (\d+)$/.exec(buf.subarray(0, nl).toString('latin1'));
  if (!m) return null;
  const w = Number(m[1]), h = Number(m[2]);
  if (!w || !h || w > 1024 || h > 1024 || buf.length < nl + 1 + w * h * 4) return null;
  return { w, h, px: buf.subarray(nl + 1, nl + 1 + w * h * 4) };
}

/** the game keeps these pictures as linear light: shown as they are they come out far too dark */
const SRGB = Uint8Array.from({ length: 256 }, (_, i) => { const v = i / 255; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });

/** box-averaged BGRA region (sx, sy, sw, sh), linear -> RGBA ow x oh, as a screen shows it */
function scale({ w, px }, sx, sy, sw, sh, ow, oh) {
  const out = Buffer.alloc(ow * oh * 4);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const x0 = Math.floor(sx + x * sw / ow), x1 = Math.max(x0 + 1, Math.floor(sx + (x + 1) * sw / ow));
    const y0 = Math.floor(sy + y * sh / oh), y1 = Math.max(y0 + 1, Math.floor(sy + (y + 1) * sh / oh));
    let b = 0, g = 0, r = 0, a = 0, n = 0;
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      const i = (yy * w + xx) * 4; b += px[i]; g += px[i + 1]; r += px[i + 2]; a += px[i + 3]; n++;
    }
    const o = (y * ow + x) * 4;
    out[o] = SRGB[Math.round(r / n)]; out[o + 1] = SRGB[Math.round(g / n)]; out[o + 2] = SRGB[Math.round(b / n)]; out[o + 3] = a / n;
  }
  return out;
}

/** 160x160 PNG of the picture's upper square (the face and shoulders), or null */
export function thumbTile(buf) {
  const t = readThumb(buf);
  if (!t) return null;
  const s = Math.min(t.w, t.h);
  return encodePng(160, 160, scale(t, (t.w - s) / 2, 0, s, s, 160, 160));
}

/** the whole picture as a PNG at its own size (this PC's own fighter on the VS screen), or null */
export function thumbFull(buf) {
  const t = readThumb(buf);
  return t ? encodePng(t.w, t.h, scale(t, 0, 0, t.w, t.h, t.w, t.h)) : null;
}

/** the whole picture as a small 2:3 PNG (base64, <= MAX_THUMB chars) for the opponent's screen, or null */
export function thumbSmall(buf) {
  const t = readThumb(buf);
  if (!t) return null;
  // the sharpest that fits: few colours at a good size look far better than all colours at a tiny one
  for (const [ow, colors] of [[160, 40], [144, 40], [144, 32], [128, 32], [128, 24], [112, 24], [96, 24], [80, 16], [60, 16], [40, 16], [24, 16]]) {
    const oh = ow * 3 / 2;
    const b64 = encodePalettePng(ow, oh, scale(t, 0, 0, t.w, t.h, ow, oh), colors).toString('base64');
    if (b64.length <= MAX_THUMB) return b64;
  }
  return null;
}

/** one creation for a lock: {name, style, data, thumb?}, or null */
export function creationOf(modDir, index) {
  const c = readCreations(modDir).find(x => x.index === index);
  if (!c) return null;
  const text = readText(path.join(modDir, 'creations', `${index}.txt`));
  const v = validateSyncText(text);
  if (!v.ok || v.style !== c.style) return null;
  const data = packText(text);
  if (data.length > MAX_DATA) return null;
  let thumb = null;
  try { thumb = thumbSmall(fs.readFileSync(path.join(modDir, 'creations', `${index}.thumb`))); } catch {}
  return { name: c.name, style: c.style, data, ...(thumb ? { thumb } : {}) };
}

/** a match's creation build files for the DLL; a side whose data fails the checks (or whose style the text
 *  contradicts) falls back to its base fighter */
export function writeMatchCreations(modDir, players) {
  const r = { left: false, right: false, fallback: [], token: crypto.randomInt(1, 2 ** 31 - 1) };
  for (const side of [1, 2]) {
    const file = path.join(modDir, side === 1 ? 'creation_left.txt' : 'creation_right.txt');
    try { fs.rmSync(file, { force: true }); } catch {}
    const p = players.find(x => x.side === side);
    if (!p || p.char !== 'creation') continue;
    let text = null;
    try { text = unpackText(p.creation?.data); } catch {}
    const v = text === null ? { ok: false } : validateSyncText(text);
    if (!v.ok || v.style !== p.creation.style) { r.fallback.push(side); continue; }
    fs.writeFileSync(file, `style ${v.style}\n` + text);
    r[side === 1 ? 'left' : 'right'] = true;
  }
  return r;
}

/** The mod's build result for a match (sc6probe_creation_status.txt: "token <n>" then "L|R ok|refused|differs|missing"),
 *  or null until it is written for this token. expect = {left, right}: the sides the mod was asked to build; one it
 *  does not mention counts as missing (the build failed before it got there). ok = every expected side built. */
export function readCreationStatus(modDir, token, expect = {}) {
  const txt = readText(path.join(modDir, 'sc6probe_creation_status.txt'));
  const m = txt && /^token (\d+)\r?\n/.exec(txt);
  if (!m || Number(m[1]) !== token) return null;
  const sides = {};
  for (const [, s, res] of txt.matchAll(/^([LR]) ([a-z]+)\r?$/gm)) sides[s] = res;
  if (expect.left && !sides.L) sides.L = 'missing';
  if (expect.right && !sides.R) sides.R = 'missing';
  return { ok: Object.values(sides).every(r => r === 'ok'), sides };
}
