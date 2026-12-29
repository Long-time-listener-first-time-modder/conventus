// SPDX-License-Identifier: MIT
// Ground textures (Options > Advanced > Ground textures; downloaded with downloads.js): larger pictures for the stage
// floors. A .sc6ground file holds one stage and only our own pictures: ground.json plus one block of compressed texture
// data per picture. The small package around each picture (.uasset and the start of the .uexp) comes from the player's
// own game files, and everything is written into one plain pak per stage in Content\Paks\~mods. Switched off, a pak is
// called .pak.off, which the game does not load. Only this PC's game shows the textures.
//
// ground.json: { "format": 1, "stage": "ostrheinsburg-castle", "name": "Ostrheinsburg Castle",
//   "textures": [{ "path": "SoulcaliburVI/Content/...", "size": 4096, "format": "PF_DXT1", "file": "t00.bin",
//                  "like": "<path>" (optional: the game's picture this new one is made after) }],
//   "renames": [{ "path": "<a material>", "from": "stage_rock01_mr", "to": "stage_rock01_mt" }] (optional) }
// A block holds every size from the full picture down to 1x1, largest first.
// Format 2: a texture may be a layer over the game's own picture instead (groundlayers.js): "over": { "kind": "colour" |
// "normal" | "data", "mul": { size, format }, "add": { size, format } }, one size each, in <file>m.bin and <file>a.bin. The
// pak holds the finished pictures, so it is a format 1 pak like the others.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openPak } from './gameart/pak.js';
import { writePakFiles } from './gameart/pakwrite.js';
import { MODS_DIR } from './healthbars.js';
import { readZip, writeZip } from './themes.js';
import { layerBlock } from './groundlayers.js';

export const GROUND_FILE = 'ground.json';
export const GROUND_MAX = 1 << 30;                                   // one stage, unpacked
const BLOCK = { PF_DXT1: 8, PF_DXT5: 16, PF_BC5: 16 };
const PATH = /^SoulcaliburVI\/Content\/(?:DLC\/\d\d\/)?Stage\/(?:[A-Za-z0-9_]+\/){1,6}[A-Za-z0-9_]+$/;
const NAME = /^[A-Za-z0-9_]{3,64}$/, STAGE = /^[a-z0-9-]{2,60}$/, FILE = /^[a-z0-9]{1,20}\.bin$/;
const STREAMED = 128;                                                // sizes from here up go into the .ubulk
const last = p => p.slice(p.lastIndexOf('/') + 1);

/** The sizes in a block, largest first: [{ w, bytes }]. */
export function mipSizes(format, size) {
  const out = [];
  for (let w = size; w >= 1; w >>= 1) out.push({ w, bytes: Math.max(1, w / 4) ** 2 * BLOCK[format] });
  return out;
}
const topBytes = p => mipSizes(p.format, p.size)[0].bytes, partFile = (t, k) => t.file.replace('.bin', `${k}.bin`);
export const blockBytes = (format, size) => mipSizes(format, size).reduce((n, m) => n + m.bytes, 0);

/** ground.json checked: only stage textures, known formats and sizes. Throws with the reason. */
export function checkGround(j) {
  const bad = m => { throw new Error('ground texture file: ' + m); };
  if (!j || ![1, 2].includes(j.format)) bad('made for another launcher version');
  if (!STAGE.test(j.stage ?? '')) bad('no stage');
  if (!Array.isArray(j.textures) || !j.textures.length || j.textures.length > 200) bad('no textures');
  const textures = j.textures.map(t => {
    if (!PATH.test(t?.path ?? '') || (t.like !== undefined && (!PATH.test(t.like) || last(t.like).length !== last(t.path).length))) bad('a path that is not a stage texture');
    if (!Object.hasOwn(BLOCK, t.format) || ![512, 1024, 2048, 4096, 8192].includes(t.size) || !FILE.test(t.file ?? '')) bad(`${last(t.path)} cannot be read`);
    const o = t.over, part = p => ({ size: p.size, format: p.format }), okPart = p => p && Object.hasOwn(BLOCK, p.format) && [256, 512, 1024, 2048, 4096].includes(p.size) && p.size <= t.size;
    if (o !== undefined && (j.format !== 2 || t.like || !['colour', 'normal', 'data'].includes(o?.kind) || (o.kind === 'normal') !== (t.format === 'PF_BC5') || !okPart(o.mul) || !okPart(o.add))) bad(`${last(t.path)} cannot be laid on`);
    return { path: t.path, size: t.size, format: t.format, file: t.file, ...(t.like ? { like: t.like } : {}), ...(o ? { over: { kind: o.kind, mul: part(o.mul), add: part(o.add) } } : {}) };
  });
  const renames = (Array.isArray(j.renames) ? j.renames : []).map(r => {
    if (!PATH.test(r?.path ?? '') || !NAME.test(r.from ?? '') || !NAME.test(r.to ?? '') || r.from.length !== r.to.length) bad('a material that cannot be changed');
    return { path: r.path, from: r.from, to: r.to };
  });
  return { format: j.format, stage: j.stage, name: String(j.name ?? j.stage).slice(0, 60), textures, renames, ...(j.source && typeof j.source === 'object' ? { source: j.source } : {}) };
}

const count = (buf, needle) => { let n = 0; for (let i = buf.indexOf(needle); i >= 0; i = buf.indexOf(needle, i + 1)) n++; return n; };
function replaceName(buf, from, to) {
  const out = Buffer.from(buf), a = Buffer.from(from, 'latin1'), b = Buffer.from(to, 'latin1');
  if (!count(out, a)) throw new Error(`${from} is not in the game file`);
  for (let i = out.indexOf(a); i >= 0; i = out.indexOf(a, i + 1)) b.copy(out, i);
  return out;
}

/** The game's texture package with other pixels in it: { uasset, uexp } + the block -> { uasset, uexp, ubulk }.
 *  streamed false keeps every size inside the .uexp (a texture under a new name, which the game does not stream). */
export function cookTexture({ uasset, uexp }, { size, format, data, streamed = true }) {
  const at = uexp.indexOf('PF_');
  if (at < 20) throw new Error('not a texture');
  const flen = uexp.readInt32LE(at - 4), have = uexp.subarray(at, at + flen - 1).toString('latin1');
  if (have !== format) throw new Error(`the game's picture is ${have}, not ${format}`);
  if (data.length !== blockBytes(format, size)) throw new Error('the texture data has the wrong length');
  const old = uexp.readInt32LE(at - 16), start = at + flen, head = Buffer.from(uexp.subarray(0, start)), props = head.subarray(0, at - 16);
  // the imported size among the properties: the game streams no more than it says
  const pair = v => { const b = Buffer.alloc(8); b.writeInt32LE(v); b.writeInt32LE(v, 4); return b; };
  let i = props.indexOf(pair(old)), imported = size;
  if (i < 0) for (const q of [size, 4096, 8192, 2048, 1024]) { i = props.indexOf(pair(q)); if (i >= 0) { imported = Math.max(size, q); break; } }
  if (i < 0) throw new Error('the picture\'s size was not found in the game file');
  pair(imported).copy(head, i);
  const mips = mipSizes(format, size), big = w => streamed && w >= STREAMED;
  const length = start + 8 + mips.reduce((n, m) => n + 32 + (big(m.w) ? 0 : m.bytes), 0) + 12, total = uasset.length + length;
  const out = Buffer.alloc(length), bulk = [];
  head.copy(out); let p = start, from = 0, bulkAt = 0;
  out.writeInt32LE(0, p); out.writeInt32LE(mips.length, p + 4); p += 8;
  for (const m of mips) {
    const px = data.subarray(from, from += m.bytes), sep = big(m.w), edge = Math.max(m.w, 4);
    out.writeInt32LE(1, p); out.writeUInt32LE(sep ? 0x501 : 0x48, p + 4); out.writeInt32LE(m.bytes, p + 8); out.writeInt32LE(m.bytes, p + 12);
    out.writeBigInt64LE(BigInt(sep ? bulkAt - (total - 4) : uasset.length + p + 24), p + 16); p += 24;
    if (sep) { bulk.push(px); bulkAt += m.bytes; } else { px.copy(out, p); p += m.bytes; }
    out.writeInt32LE(edge, p); out.writeInt32LE(edge, p + 4); p += 8;
  }
  uexp.copy(out, p, uexp.length - 12);
  if (uexp.readInt32LE(at - 20) !== uasset.length + uexp.length - 12) throw new Error('the game file is built another way');
  out.writeInt32LE(total - 12, at - 20); out.writeInt32LE(size, at - 16); out.writeInt32LE(size, at - 12);
  // the package's header knows where its bulk data starts and how long its one export is
  const asset = Buffer.from(uasset), BULK_AT = 169, lens = [];
  if (asset.length < 404 || asset.readInt32LE(BULK_AT) !== uasset.length + uexp.length - 4) throw new Error('the game file has another header');
  for (let q = 400; q < asset.length - 4; q++) if (uasset.readInt32LE(q) === uexp.length - 4) lens.push(q);
  if (lens.length !== 1) throw new Error('the game file has another header');
  asset.writeInt32LE(total - 4, BULK_AT); asset.writeInt32LE(length - 4, lens[0]);
  return { uasset: asset, uexp: out, ubulk: bulk.length ? Buffer.concat(bulk) : null };
}

/** The block inside a cooked texture (cookTexture's own output), to build it again after a game update. */
export function blockOf({ uasset, uexp, ubulk }) {
  const at = uexp.indexOf('PF_'), flen = uexp.readInt32LE(at - 4), size = uexp.readInt32LE(at - 16), format = uexp.subarray(at, at + flen - 1).toString('latin1');
  let p = at + flen + 8, bulkAt = 0, streamed = false; const parts = [];
  for (const m of mipSizes(format, size)) {
    const sep = (uexp.readUInt32LE(p + 4) & 0x100) !== 0; p += 24;
    if (sep) { parts.push(ubulk.subarray(bulkAt, bulkAt += m.bytes)); streamed = true; } else { parts.push(uexp.subarray(p, p + m.bytes)); p += m.bytes; }
    p += 8;
  }
  const data = Buffer.concat(parts);
  if (data.length !== blockBytes(format, size)) throw new Error('a texture in the pak is damaged');
  return { size, format, data, streamed };
}

const sha1 = f => crypto.createHash('sha1').update(f.uasset).update(f.uexp).digest('hex');
/** About how big a stage's pak becomes (its pixels plus a little for each texture's package). */
export const cookedSize = info => info.textures.reduce((n, t) => n + blockBytes(t.format, t.size) + 16384, 0) + info.renames.length * (256 << 10);

/** The game's packages a stage is made from: { path: hash }, or null when one is missing. Unchanged: the pak still fits. */
export function groundSource(info, readGame) {
  const out = {};
  for (const p of new Set([...info.textures.map(t => t.like ?? t.path), ...info.renames.map(r => r.path)])) {
    const f = readGame(p); if (!f?.uasset || !f.uexp) return null;
    out[p] = sha1(f);
  }
  return out;
}

/** a layer on the game's own picture -> the finished picture's block */
function laid(t, f, part) {
  const at = f.uexp.indexOf('PF_'), len = at < 20 ? 0 : f.uexp.readInt32LE(at - 4), format = f.uexp.subarray(at, at + len - 1).toString('latin1'), size = len && f.uexp.readInt32LE(at - 16);
  if (format !== t.format || !(size >= 4 && size <= t.size) || size & (size - 1)) throw new Error(`the game's ${last(t.path)} is another kind of picture`);
  const head = at + len + 8, bytes = topBytes({ format, size }), data = f.uexp.readUInt32LE(head + 4) & 0x100 ? f.bulk?.() : f.uexp.subarray(head + 24);
  if (!data || f.uexp.readInt32LE(head + 8) !== bytes || data.length < bytes) throw new Error(`the game's ${last(t.path)} could not be read`);
  return layerBlock({ ...t, kind: t.over.kind }, { size, format, data }, { ...t.over.mul, data: part(t, 'm') }, { ...t.over.add, data: part(t, 'a') });
}

async function* groundFiles(info, readGame, block) {
  const read = p => { const f = readGame(p); if (!f?.uasset || !f.uexp) throw new Error(`${last(p)} is not in this game`); return f; };
  for (const t of info.textures) {
    const own = read(t.like ?? t.path), f = cookTexture(own, { size: t.size, format: t.format, data: t.over ? await laid(t, own, block) : block(t), streamed: !t.like });
    if (t.like) f.uasset = replaceName(f.uasset, last(t.like), last(t.path));
    for (const e of ['uasset', 'uexp', 'ubulk']) if (f[e]) yield { name: `${t.path}.${e}`, data: f[e] };
  }
  for (const r of info.renames) {
    const f = read(r.path);
    yield { name: `${r.path}.uasset`, data: replaceName(f.uasset, r.from, r.to) }; yield { name: `${r.path}.uexp`, data: f.uexp };
  }
  yield { name: `SoulcaliburVI/Content/ConventusGround/${info.stage}.json`, data: Buffer.from(JSON.stringify({ ...info, format: 1, textures: info.textures.map(({ over, ...t }) => t) })) };   // our own note, for a rebuild
}
/** Writes a stage's pak. readGame(path) -> { uasset, uexp, bulk() } or null; block(texture) -> Buffer; a layer: block(texture, 'm' | 'a'). */
export const writeGroundPak = (out, info, readGame, block) => writePakFiles(out, groundFiles(info, readGame, block));

const parts = t => (t.over ? [['m', t.over.mul], ['a', t.over.add]].map(([k, p]) => [k, partFile(t, k), topBytes(p)]) : [[undefined, t.file, blockBytes(t.format, t.size)]]);
/** A .sc6ground file -> { info, block(texture, part) }. */
export function readGround(buf) {
  const files = new Map(readZip(buf, { maxTotal: GROUND_MAX, lazy: true }).map(e => [e.name, e]));
  let j; try { j = JSON.parse(files.get(GROUND_FILE).read().toString('utf8')); } catch { throw new Error('not a ground texture file'); }
  const info = checkGround(j);
  for (const t of info.textures) for (const [, name, bytes] of parts(t)) if (files.get(name)?.size !== bytes) throw new Error(`${last(t.path)} is damaged`);
  return { info, block: (t, k) => files.get(k ? partFile(t, k) : t.file).read() };
}
export const writeGround = (info, blocks) => writeZip([{ name: GROUND_FILE, data: Buffer.from(JSON.stringify(checkGround(info))) }, ...info.textures.flatMap(t => parts(t).map(([k, name]) => ({ name, data: blocks(t, k) })))]);

/** A pak written by writeGroundPak -> { info, block(texture), close() }. */
export function readGroundPak(file) {
  const pak = openPak(file);
  try {
    const note = [...pak.entries.keys()].find(n => /\/ConventusGround\/[a-z0-9-]+\.json$/.test(n));
    const info = checkGround(JSON.parse(pak.read(note).toString('utf8')));
    return { info, close: () => pak.close(), block: t => blockOf({ uasset: pak.read(t.path + '.uasset'), uexp: pak.read(t.path + '.uexp'), ubulk: pak.read(t.path + '.ubulk') }).data };
  } catch (e) { pak.close(); throw new Error('the texture pak cannot be read: ' + e.message); }
}

export const groundPak = stage => { if (!STAGE.test(stage)) throw new Error('bad stage'); return `zzz_ConventusGround_${stage}_P.pak`; };
export const groundDir = gameDir => path.join(gameDir, MODS_DIR);
/** our texture paks in the game folder: [{ stage, file, on }] */
export function groundPaks(gameDir) {
  let names = []; try { names = fs.readdirSync(groundDir(gameDir)); } catch {}
  return names.map(n => [n, n.match(/^zzz_ConventusGround_([a-z0-9-]{2,60})_P\.pak(\.off)?$/)]).filter(([, m]) => m).map(([n, m]) => ({ stage: m[1], file: path.join(groundDir(gameDir), n), on: !m[2] }));
}
