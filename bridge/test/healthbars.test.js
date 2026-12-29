// SPDX-License-Identifier: MIT
// Health bar packs: PNG reading, the game's texture formats written back, the plain ~mods pak, packs on this PC, the
// bridge's apply / prepare, and the Options page's helpers. Synthetic game files only (helpers/gameart-fixtures.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { makePak, makeUexp } from './helpers/gameart-fixtures.js';
import { openPak } from '../src/gameart/pak.js';
import { decodeTexture } from '../src/gameart/texture.js';
import { encodePng, encodePalettePng } from '../src/gameart/png.js';
import { decodePng } from '../src/gameart/pngread.js';
import { encodePixels, resize, formatSize } from '../src/gameart/texencode.js';
import { writeTexture, textureLayout, growTexture } from '../src/gameart/texwrite.js';
import { buildPak } from '../src/gameart/pakwrite.js';
import { validatePack, frameIcon, recolorPicture, barAsDrawn, barUnslant, LIFE_SLANT, placeCrop, KNOWN_CROPS, timerPitch, oldPackFixes, arcGlow, tintMaterial, GAME_TINTS, isBarPath, createBarsStore, exportGamePictures, buildBarsPak, buildBarsPakAsync, readApplied, writeApplied, BARS_PAK, MODS_DIR } from '../src/healthbars.js';
import { fontFamily, overlayStyle, OVERLAY_STYLE } from '../src/overlaystyle.js';
import { barsMethods, DEFAULT_PACK, MORE_PACKS, BARS_BUILD } from '../src/healthbars-agent.js';
import { readZip, writeZip } from '../src/themes.js';
import { barsTiles, barsCards, applyText, GAME_OWN } from '../../ui/healthbars.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6bars-'));
const KEY = crypto.createHash('sha256').update('bars test key').digest();
const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const i64 = v => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
const fstr = s => Buffer.concat([i32(s.length + 1), Buffer.from(s + '\0', 'latin1')]);

/** a w x h RGBA picture: a left-to-right red ramp, green by row, alpha clear on the left quarter */
function picture(w, h) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4; rgba[o] = Math.round(255 * x / Math.max(1, w - 1)); rgba[o + 1] = Math.round(255 * y / Math.max(1, h - 1)); rgba[o + 2] = 40; rgba[o + 3] = x < w / 4 ? 0 : 255;
  }
  return { w, h, rgba };
}
const clear = (w, h) => ({ w, h, rgba: Buffer.alloc(w * h * 4) });
const flat = (w, h, c) => { const rgba = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) rgba.set(c, i * 4); return { w, h, rgba }; };

// ---------- PNG ----------

/** hand-made PNG: colour type, depth, rows already packed, one filter per row (applied here) */
function rawPng(w, h, type, depth, rows, filters, extra = []) {
  const stride = rows[0].length, bpp = Math.max(1, ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type] * depth) >> 3);
  const out = [];
  rows.forEach((row, y) => {
    const f = filters[y % filters.length], prev = y ? rows[y - 1] : Buffer.alloc(stride), line = Buffer.alloc(stride + 1); line[0] = f;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c), pae = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      line[x + 1] = (row[x] - [0, a, b, (a + b) >> 1, pae][f]) & 255;
    }
    out.push(line);
  });
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, 'latin1'), d]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = type;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...extra.map(([t, d]) => chunk(t, d)), chunk('IDAT', zlib.deflateSync(Buffer.concat(out))), chunk('IEND', Buffer.alloc(0))]);
}

test('decodePng reads back an RGBA PNG exactly', () => {
  const p = picture(13, 7), d = decodePng(encodePng(p.w, p.h, p.rgba));
  assert.equal(d.w, 13); assert.equal(d.h, 7); assert.deepEqual(d.rgba, p.rgba);
});

test('decodePng undoes every row filter (sub, up, average, paeth) on RGB', () => {
  const w = 5, h = 6, rows = [];
  for (let y = 0; y < h; y++) { const r = Buffer.alloc(w * 3); for (let x = 0; x < w * 3; x++) r[x] = (x * 37 + y * 91) & 255; rows.push(r); }
  const d = decodePng(rawPng(w, h, 2, 8, rows, [0, 1, 2, 3, 4]));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4;
    assert.deepEqual([...d.rgba.subarray(o, o + 4)], [rows[y][x * 3], rows[y][x * 3 + 1], rows[y][x * 3 + 2], 255]);
  }
});

test('decodePng: palette with tRNS, 16-bit RGBA, 1-bit grey', () => {
  const p = picture(8, 4), pal = decodePng(encodePalettePng(p.w, p.h, p.rgba, 32));
  assert.equal(pal.rgba[3], 0); assert.equal(pal.rgba[(4 * 7 + 3)], 255);          // clear left, solid right
  const row16 = Buffer.alloc(2 * 8); row16.writeUInt16BE(0xABCD, 0); row16.writeUInt16BE(0x1234, 2); row16.writeUInt16BE(0xFF00, 4); row16.writeUInt16BE(0x8000, 6);
  const d16 = decodePng(rawPng(1, 1, 6, 16, [row16.subarray(0, 8)], [0]));
  assert.deepEqual([...d16.rgba], [0xAB, 0x12, 0xFF, 0x80]);
  const g1 = decodePng(rawPng(8, 1, 0, 1, [Buffer.from([0b10100000])], [0]));
  assert.deepEqual([0, 1, 2, 3].map(i => g1.rgba[i * 4]), [255, 0, 255, 0]);
});

test('decodePng refuses what it cannot read, in plain words', () => {
  assert.throws(() => decodePng(Buffer.from('nope')), /not a PNG/);
  const ok = encodePng(2, 2, Buffer.alloc(16, 9));
  assert.throws(() => decodePng(ok.subarray(0, 40)), /cut short|damaged/);
  const inter = Buffer.from(ok); inter[28] = 1;                                     // interlace flag in IHDR
  assert.throws(() => decodePng(inter), /interlaced/);
});

// ---------- texture formats ----------

const maxErr = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

test('encodePixels: BGRA8 is exact; DXT1 / DXT5 of flat colours come back within 565 rounding', () => {
  const p = picture(8, 8);
  assert.deepEqual(decodeTexture(makeUexp('PF_B8G8R8A8', 8, 8, encodePixels('PF_B8G8R8A8', 8, 8, p.rgba))).rgba, p.rgba);
  for (const fmt of ['PF_DXT1', 'PF_DXT5']) {
    const f = flat(8, 4, [200, 40, 90, 255]), back = decodeTexture(makeUexp(fmt, 8, 4, encodePixels(fmt, 8, 4, f.rgba))).rgba;
    assert.ok(maxErr(back, f.rgba) <= 8, `${fmt} flat colour error ${maxErr(back, f.rgba)}`);
  }
});

test('encodePixels: DXT5 keeps clear and solid alpha exact and soft alpha close; DXT1 cuts out the clear pixels', () => {
  const w = 8, h = 8, rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { rgba[i * 4] = 250; rgba[i * 4 + 1] = 200; rgba[i * 4 + 2] = 20; rgba[i * 4 + 3] = [0, 255, 128, 64][i % 4]; }
  const d5 = decodeTexture(makeUexp('PF_DXT5', w, h, encodePixels('PF_DXT5', w, h, rgba))).rgba;
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3], b = d5[i * 4 + 3];
    if (a === 0 || a === 255) assert.equal(b, a); else assert.ok(Math.abs(a - b) <= 20, `alpha ${a} -> ${b}`);
  }
  const p = picture(64, 16), d1 = decodeTexture(makeUexp('PF_DXT1', 64, 16, encodePixels('PF_DXT1', 64, 16, p.rgba))).rgba;
  let sum = 0, n = 0;
  for (let i = 0; i < 64 * 16; i++) {
    assert.equal(d1[i * 4 + 3], p.rgba[i * 4 + 3] < 128 ? 0 : 255);
    if (p.rgba[i * 4 + 3]) for (let c = 0; c < 3; c++) { sum += Math.abs(d1[i * 4 + c] - p.rgba[i * 4 + c]); n++; }
  }
  assert.ok(sum / n < 6, `DXT1 ramp mean error ${(sum / n).toFixed(2)}`);
});

test('encodePixels pads odd sizes to whole blocks; formatSize matches', () => {
  assert.equal(encodePixels('PF_DXT5', 6, 3, flat(6, 3, [1, 2, 3, 4]).rgba).length, formatSize('PF_DXT5', 6, 3));
  assert.equal(formatSize('PF_DXT1', 6, 3), 2 * 1 * 8);
  assert.throws(() => formatSize('PF_BC7', 4, 4), /unsupported/);
});

test('resize: same size is a copy; shrinking averages; clear pixels do not darken the edge', () => {
  const p = picture(6, 3); assert.deepEqual(resize(p.rgba, 6, 3, 6, 3), p.rgba);
  const half = resize(flat(4, 4, [100, 150, 200, 255]).rgba, 4, 4, 2, 2);
  assert.deepEqual([...half.subarray(0, 4)], [100, 150, 200, 255]);
  const edge = Buffer.from([255, 0, 0, 255, 0, 0, 0, 0]);                         // red | clear black
  const one = resize(edge, 2, 1, 1, 1);
  assert.equal(one[0], 255); assert.equal(one[3], 128);
  const up = resize(flat(2, 2, [9, 9, 9, 255]).rgba, 2, 2, 5, 3);
  assert.equal(up.length, 5 * 3 * 4); assert.equal(up[0], 9);
});

/** a uexp with several mips: each { w, h, where: inline|ubulk|end|none } */
function multiMipUexp(format, mips, uassetSize = 100) {
  const parts = [Buffer.alloc(24, 0x11), i32(mips[0].w), i32(mips[0].h), i32(1), fstr(format), i32(0), i32(mips.length)];
  const bulk = [], tail = []; let bulkAt = 0;
  const headLen = () => Buffer.concat(parts).length;
  const fixups = [];
  for (const m of mips) {
    const size = formatSize(format, m.w, m.h), data = Buffer.alloc(size, 0x5A);
    parts.push(i32(1));
    if (m.where === 'inline') parts.push(i32(0x48), i32(size), i32(size), i64(0), data);
    else if (m.where === 'ubulk') { parts.push(i32(0x101), i32(size), i32(size), i64(bulkAt)); bulk.push(data); bulkAt += size; }
    else if (m.where === 'end') { fixups.push({ at: headLen() + 12, data }); parts.push(i32(0x01), i32(size), i32(size), i64(0)); tail.push(data); }
    else parts.push(i32(0x20), i32(0), i32(0), i64(0));
    parts.push(i32(m.w), i32(m.h));
  }
  parts.push(Buffer.alloc(8));
  let uexp = Buffer.concat(parts); let pos = uexp.length;
  for (const f of fixups) { uexp.writeBigInt64LE(BigInt(uassetSize + pos), f.at); pos += f.data.length; }
  uexp = Buffer.concat([uexp, ...tail]);
  return { uexp, ubulk: bulk.length ? Buffer.concat(bulk) : null };
}

test('textureLayout finds every mip, wherever it lives', () => {
  const { uexp } = multiMipUexp('PF_DXT5', [{ w: 16, h: 8, where: 'ubulk' }, { w: 8, h: 4, where: 'end' }, { w: 4, h: 2, where: 'inline' }, { w: 2, h: 1, where: 'none' }]);
  const L = textureLayout(uexp, 100);
  assert.equal(L.format, 'PF_DXT5'); assert.equal(L.w, 16); assert.equal(L.h, 8);
  assert.deepEqual(L.mips.map(m => [m.w, m.h, m.where]), [[16, 8, 'ubulk'], [8, 4, 'end'], [4, 2, 'inline'], [2, 1, 'none']]);
  assert.throws(() => textureLayout(makeUexp('PF_BC7', 4, 4, Buffer.alloc(16))), /unsupported pixel format/);
  const bad = makeUexp('PF_DXT1', 8, 8, Buffer.alloc(32)); bad.writeInt32LE(31, bad.indexOf('PF_') + 8 + 8 + 4 + 4 + 4);   // size on disk off by one
  assert.throws(() => textureLayout(bad), /mip 0 is 31 bytes/);
});

/** a UI texture as the game stores it (B8G8R8A8, one mip in the .uexp), with the numbers that count its bytes */
function uiTexture(w, h, headSize = 300) {
  const size = w * h * 4, head = Buffer.alloc(headSize, 0x11), px = Buffer.alloc(size, 7), pf = fstr('PF_B8G8R8A8');
  const before = 40 + 4 + 12 + pf.length + 8 + 4 + 12 + 8, tail = before + size;                     // where the pixels start and end in the .uexp
  const uexp = Buffer.concat([Buffer.alloc(40), i32(headSize + tail + 8), i32(w), i32(h), i32(1), pf, i32(0), i32(1), i32(1), i32(0x48), i32(size), i32(size), i64(headSize + before), px, i32(w), i32(h), Buffer.alloc(8), i32(0x9E2A83C1 | 0)]);
  head.writeBigInt64LE(BigInt(uexp.length - 4), 100); head.writeBigInt64LE(BigInt(headSize + uexp.length - 4), 200);
  return { uexp, uasset: head };
}
test('growTexture: a timer strip gets room for a bigger picture, and every count of its bytes follows', () => {
  const small = uiTexture(320, 42), big = growTexture(small, 960, 126);
  const want = uiTexture(960, 126), at = textureLayout(want.uexp, 300).mips[0].at;
  want.uexp.fill(0, at, at + 960 * 126 * 4);                                                                    // no pixels yet
  assert.deepEqual(big, want);
  const pic = picture(960, 126), t = writeTexture({ uexp: big.uexp, uassetSize: big.uasset.length }, pic);
  assert.equal(t.resized, false); assert.deepEqual(decodeTexture(t.uexp).rgba, pic.rgba);
  assert.throws(() => growTexture({ ...small, uasset: Buffer.alloc(300) }, 960, 126), /unknown way/);           // a package that counts otherwise: refused, never guessed
});

test('the timer size of a pack: 1 to 2, told to the mod at every start, gone with the pack', () => {
  const v = k => validatePack({ format: 1, name: 'T', pictures: { TimeCount: 'a.png' }, timerScale: k }, { files: { 'a.png': 10 } });
  assert.equal(v(1.55).pack.timerScale, 1.55);
  for (const bad of [0.5, 3, '2', null]) { const r = v(bad); assert.ok(r.ok); assert.equal(r.pack.timerScale, undefined); assert.equal(r.errors.length, 1); }
  const zip = new Map(readZip(fs.readFileSync(DEFAULT_PACK)).map(e => [e.name, e.data])), j = JSON.parse(zip.get('bars.json')), tc = decodePng(zip.get(j.pictures.TimeCount));
  assert.deepEqual([tc.w, tc.h], [960, 126]); assert.ok(j.timerScale > 1);
  const dir = tmp(), f = path.join(dir, 'sc6probe_timer.txt'), store = { dir, get: id => (id === 'big' ? { timerScale: 1.5 } : {}) };
  const a = { ...barsMethods, modDir: dir, barsStore: () => store, barsBuildApplied() {} };
  writeApplied(dir, { id: 'big', stamp: '' }); a.barsPrepare(); assert.equal(fs.readFileSync(f, 'utf8'), '1.5');
  writeApplied(dir, { id: 'plain', stamp: '' }); a.barsPrepare(); assert.equal(fs.existsSync(f), false);
});

test('writeTexture rewrites every mip in place: same lengths, new pixels, .uasset untouched', () => {
  const src = multiMipUexp('PF_B8G8R8A8', [{ w: 8, h: 4, where: 'ubulk' }, { w: 4, h: 2, where: 'inline' }, { w: 2, h: 1, where: 'inline' }]);
  const pic = flat(8, 4, [10, 20, 30, 255]);
  const t = writeTexture({ uexp: src.uexp, ubulk: src.ubulk, uassetSize: 100 }, pic);
  assert.equal(t.uexp.length, src.uexp.length); assert.equal(t.ubulk.length, src.ubulk.length);
  assert.equal(t.resized, false); assert.equal(t.format, 'PF_B8G8R8A8');
  assert.deepEqual([...t.ubulk.subarray(0, 4)], [30, 20, 10, 255]);               // BGRA
  const L = textureLayout(t.uexp, 100);
  for (const m of L.mips.filter(x => x.where !== 'ubulk')) assert.deepEqual([...t.uexp.subarray(m.at, m.at + 4)], [30, 20, 10, 255]);
  const one = makeUexp('PF_DXT5', 8, 8, Buffer.alloc(64)), w2 = writeTexture({ uexp: one }, picture(16, 16));
  assert.equal(w2.resized, true); assert.equal(decodeTexture(w2.uexp).w, 8);
  assert.throws(() => writeTexture({ uexp: src.uexp, uassetSize: 100 }, pic), /ubulk file that is missing/);
  const end = multiMipUexp('PF_DXT1', [{ w: 8, h: 8, where: 'inline' }, { w: 4, h: 4, where: 'end' }]);
  assert.throws(() => writeTexture({ uexp: end.uexp, uassetSize: 100 }, pic), /cannot rewrite yet/);   // refused, never guessed
});

// ---------- the pak ----------

test('buildPak writes a plain v4 pak that pak.js reads back, with the hashes the engine checks', () => {
  const p = path.join(tmp(), 'm.pak'), files = [{ name: 'SC/Content/UI/A.uasset', data: Buffer.from('asset') }, { name: 'SC/Content/UI/A.uexp', data: Buffer.alloc(3000, 7) }];
  const buf = buildPak(files); fs.writeFileSync(p, buf);
  assert.equal(buf[buf.length - 45], 0); assert.equal(buf.readUInt32LE(buf.length - 44), 0x5A6F12E1); assert.equal(buf.readInt32LE(buf.length - 40), 4);
  const ixOff = Number(buf.readBigInt64LE(buf.length - 36)), ixLen = Number(buf.readBigInt64LE(buf.length - 28));
  assert.deepEqual(buf.subarray(buf.length - 20), crypto.createHash('sha1').update(buf.subarray(ixOff, ixOff + ixLen)).digest());
  const pk = openPak(p, null);
  try {
    assert.equal(pk.mount, '../../../');
    assert.deepEqual([...pk.entries.keys()], files.map(f => f.name));
    for (const f of files) assert.deepEqual(pk.read(f.name), f.data);
    const e = pk.entries.get(files[1].name);
    assert.equal(e.enc, 0); assert.equal(e.comp, 0);
  } finally { pk.close(); }
  const enc = path.join(tmp(), 'e.pak'); makePak(enc, { x: Buffer.from('x') }, KEY);
  assert.throws(() => openPak(enc, Buffer.alloc(32, 1)), /bad key/);              // an encrypted pak still needs its key
});

// ---------- packs ----------

test('validatePack keeps only known keys and pictures the pack holds', () => {
  const files = { 'a.png': 10, 'b.png': 20, 'shot.png': 5 };
  const r = validatePack({ name: ' Neon ', author: 'Me', pictures: { T_Life: 'a.png', 'bad name/x': 'b.png', T_Soul: 'missing.png', t_life: 'b.png' }, preview: 'shot.png', script: 'x' }, { files });
  assert.ok(r.ok); assert.deepEqual(r.pack, { format: 1, name: 'Neon', author: 'Me', pictures: { T_Life: 'a.png' }, preview: 'shot.png' });
  assert.equal(r.errors.length, 3);
  assert.equal(validatePack({ name: 'x', pictures: {} }, { files }).ok, false);
  assert.equal(validatePack({ pictures: { T: 'a.png' } }, { files }).ok, false);
  assert.match(validatePack({ format: 2, name: 'x' }).errors[0], /newer/);
  assert.equal(validatePack({ name: 'x', pictures: { T: '../a.png' } }, { files: { '../a.png': 1 } }).ok, false);
});

test('isBarPath: the fight HUD pictures (HUD/Cockpit/Images), not Libra of Soul map gauges or other HUD parts', () => {
  for (const n of ['VitalGauge', 'CockpitBase', 'SoulGaugeMask', 'TimeBase', 'WinMarkerLight']) assert.ok(isBarPath(`SoulcaliburVI/Content/HUD/Cockpit/Images/${n}.uexp`), n);
  assert.ok(!isBarPath('SoulcaliburVI/Content/HUD/Cockpit/CockpitBase.uexp'));       // the layout of the same name
  assert.ok(!isBarPath('SoulcaliburVI/Content/HUD/Announce/Texture/UI_BA_Bg.uexp'));
  assert.ok(!isBarPath('SoulcaliburVI/Content/UI/GameFlow/GameScenes/ShinEdgeMaster/WorldMenu/texture/UI_EM_Gauge_Bar.uexp'));
  assert.ok(!isBarPath('SoulcaliburVI/Content/HUD/Cockpit/Images/VitalGauge.uasset'));
});

const zipPack = (json, files) => writeZip([{ name: 'bars.json', data: Buffer.from(JSON.stringify(json)) }, ...Object.entries(files).map(([name, data]) => ({ name, data }))]);

test('packs on this PC: install, list, files, export, dropped files, delete', () => {
  const dir = tmp(), store = createBarsStore(dir), png = encodePng(2, 2, Buffer.alloc(16, 200));
  const r = store.install(zipPack({ name: 'Neon', author: 'Kit', pictures: { T_Life: 'life.png' } }, { 'life.png': png, 'extra.png': png }));
  assert.equal(r.id, 'neon');
  assert.deepEqual(store.list(), [{ id: 'neon', name: 'Neon', author: 'Kit', count: 1 }]);
  assert.ok(store.file('neon', 'life.png')); assert.equal(store.file('neon', 'extra.png'), null); assert.equal(store.file('neon', '../x'), null);
  assert.equal(fs.existsSync(path.join(dir, 'neon', 'extra.png')), false);         // only what bars.json uses is kept
  const again = store.install(zipPack({ name: 'Neon', pictures: { T_Life: 'life.png' } }, { 'life.png': png }));
  assert.equal(again.pack.name, 'Neon v1');                                     // as themes number a second copy
  assert.throws(() => store.install(zipPack({ name: 'X', pictures: { T: 'a.png' } }, { 'a.png': Buffer.from('not png') })), /not a PNG/);
  assert.throws(() => store.install(Buffer.from('nope')), /zip|theme/);
  const other = createBarsStore(tmp()), back = other.install(store.exportZip('neon'));
  assert.equal(back.pack.name, 'Neon'); assert.deepEqual(other.get(back.id).pictures, { T_Life: 'life.png' });
  assert.deepEqual(other.get(back.id).author, 'Kit');
  fs.writeFileSync(path.join(dir, 'gold.sc6bars'), zipPack({ name: 'Gold', pictures: { T_Soul: 's.png' } }, { 's.png': png }));
  assert.ok(store.list().some(p => p.name === 'Gold'));
  assert.equal(store.list().filter(p => p.name === 'Gold').length, 1);             // seen once, not on every list
  store.remove('gold'); assert.equal(fs.existsSync(path.join(dir, 'gold.sc6bars')), false);
  assert.throws(() => store.remove('../x'), /no such pack/);
});

test('a pack can hold every UI picture the game has (3949), checked fast, and stops at 4096', () => {
  const pack = n => { const names = Array.from({ length: n }, (_, i) => `P${i}`); return validatePack({ name: 'Big', pictures: Object.fromEntries(names.map(x => [x, x + '.png'])) }, { files: Object.fromEntries(names.map(x => [x + '.png', 100])) }); };
  const t = Date.now(), r = pack(3949); assert.deepEqual(r.errors, []); assert.equal(Object.keys(r.pack.pictures).length, 3949); assert.ok(Date.now() - t < 1000);
  const over = pack(4097); assert.equal(Object.keys(over.pack.pictures).length, 4096); assert.match(over.errors[0], /more than 4096/);
});

// ---------- the player's game (synthetic) ----------

const LIFE = 'SoulcaliburVI/Content/HUD/Cockpit/Images/T_LifeGauge_Fill', FRAME = 'SoulcaliburVI/Content/HUD/Cockpit/Images/T_LifeGauge_Frame', MENU = 'SoulcaliburVI/Content/UI/Menu/T_Logo', LAYOUT = 'SoulcaliburVI/Content/HUD/Cockpit/T_LifeGauge_Fill';
function fakeGame() {
  const gameDir = tmp();
  fs.mkdirSync(path.join(gameDir, 'Binaries', 'Win64'), { recursive: true }); fs.mkdirSync(path.join(gameDir, 'Content', 'Paks', '~mods'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'Binaries', 'Win64', 'SoulcaliburVI.exe'), Buffer.concat([Buffer.alloc(64, 0x90), Buffer.from(KEY.toString('hex'), 'latin1'), Buffer.alloc(8)]));
  const tex = (fmt, w, h) => makeUexp(fmt, w, h, Buffer.alloc(formatSize(fmt, w, h), 0x33));
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak'), {
    [LIFE + '.uasset']: Buffer.from('life asset'), [LIFE + '.uexp']: tex('PF_B8G8R8A8', 16, 4),
    [FRAME + '.uasset']: Buffer.from('frame asset'), [FRAME + '.uexp']: { data: tex('PF_DXT5', 16, 8), zlib: true },
    [LAYOUT + '.uasset']: Buffer.from('layout'), [LAYOUT + '.uexp']: Buffer.alloc(64, 1),
    [MENU + '.uasset']: Buffer.from('menu'), [MENU + '.uexp']: tex('PF_DXT1', 8, 8),
  }, KEY);
  return gameDir;
}

test('exportGamePictures: the health bar pictures as PNGs, kept while the game files are the same', () => {
  const gameDir = fakeGame(), out = path.join(tmp(), 'pics');
  const j = exportGamePictures({ gameDir, outDir: out });
  assert.deepEqual(j.pictures.map(p => [p.name, p.w, p.h, p.format]), [['T_LifeGauge_Fill', 16, 4, 'PF_B8G8R8A8'], ['T_LifeGauge_Frame', 16, 8, 'PF_DXT5']]);
  assert.equal(decodePng(fs.readFileSync(path.join(out, 'T_LifeGauge_Fill.png'))).w, 16);
  let opened = 0; exportGamePictures({ gameDir, outDir: out, openGameFn: () => { opened++; throw new Error('x'); } });
  assert.equal(opened, 0);
  const store = createBarsStore(tmp()), s = store.starter(j, out);
  const pk = store.get(s.id);
  assert.deepEqual(Object.keys(pk.pictures), ['T_LifeGauge_Fill', 'T_LifeGauge_Frame']);
  assert.ok(fs.existsSync(path.join(store.folder(s.id), 'README.txt')));
});

test('buildBarsPak: the pack\'s pictures in the game\'s formats, at the game\'s paths, other pictures untouched', async () => {
  const gameDir = fakeGame(), packDir = tmp(), fill = picture(16, 4);
  fs.writeFileSync(path.join(packDir, 'fill.png'), encodePng(16, 4, fill.rgba));
  fs.writeFileSync(path.join(packDir, 'frame.png'), encodePng(32, 16, flat(32, 16, [0, 200, 255, 255]).rgba));
  fs.writeFileSync(path.join(packDir, 'broken.png'), Buffer.from('x'));
  const pack = { name: 'Neon', pictures: { t_lifegauge_fill: 'fill.png', T_LifeGauge_Frame: 'frame.png', T_Nothing: 'fill.png', T_Logo: 'broken.png' } };
  const r = buildBarsPak({ gameDir, pack, packDir });
  const by = Object.fromEntries(r.report.map(x => [x.name, x]));
  assert.equal(r.report.length, 4);                     // a layout file of the same name as a picture is left alone
  assert.ok(by.t_lifegauge_fill.ok && !by.t_lifegauge_fill.resized);
  assert.ok(by.T_LifeGauge_Frame.ok && by.T_LifeGauge_Frame.resized); assert.equal(by.T_LifeGauge_Frame.from, '32x16');
  assert.match(by.T_Nothing.error, /no UI picture/); assert.match(by.T_Logo.error, /not a PNG/);
  const p = path.join(tmp(), 'out.pak'); fs.writeFileSync(p, r.pak);
  const pk = openPak(p, null);
  try {
    assert.deepEqual([...pk.entries.keys()].sort(), [LIFE + '.uasset', LIFE + '.uexp', FRAME + '.uasset', FRAME + '.uexp'].sort());
    assert.equal(pk.read(LIFE + '.uasset').toString(), 'life asset');
    assert.deepEqual(decodeTexture(pk.read(LIFE + '.uexp')).rgba, fill.rgba);
    const fr = decodeTexture(pk.read(FRAME + '.uexp'));
    assert.equal(fr.format, 'PF_DXT5'); assert.ok(maxErr(fr.rgba, flat(16, 8, [0, 200, 255, 255]).rgba) <= 8);
  } finally { pk.close(); }
  let turns = 0, run = true; const spin = () => { turns++; if (run) setImmediate(spin); }; setImmediate(spin);
  const same = await buildBarsPakAsync({ gameDir, pack, packDir }); run = false;                 // the same pak, with the launcher alive meanwhile
  assert.ok(same.pak.equals(r.pak)); assert.ok(turns >= 3, `${turns} turns`);
  assert.equal(buildBarsPak({ gameDir, pack: { name: 'x', pictures: { T_Nothing: 'fill.png' } }, packDir }).pak, null);
});

test('validatePack: recolour rules and bar colours, bad ones left out with a note', () => {
  const files = { 'a.png': 10 }, base = { name: 'X', pictures: { VitalGauge: 'a.png' } };
  const good = { ...base, recolor: [{ pictures: ['SG*', 'SoulFrame'], ramp: ['#000000', '#C49C48', '#ffffff'] }], barColors: { full: '#d9a441', high: '#d9a441', low: '#c8323c', danger: '#ff0000' } };
  const r = validatePack(good, { files });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pack.recolor, [{ pictures: ['SG*', 'SoulFrame'], ramp: ['#000000', '#c49c48', '#ffffff'] }]);
  assert.deepEqual(r.pack.barColors, good.barColors);
  const b = validatePack({ ...base, recolor: [{ pictures: ['../x'], ramp: ['#000000', '#ffffff'] }, { pictures: ['SG*'], ramp: ['red'] }, 5], barColors: { full: 'gold', nope: '#000000' } }, { files });
  assert.ok(b.ok); assert.equal(b.errors.length, 5); assert.equal(b.pack.recolor, undefined); assert.equal(b.pack.barColors, undefined);
  assert.ok(validatePack({ name: 'Only colours', recolor: good.recolor }, { files: {} }).ok);
});

test('recolorPicture: brightness picks the colour from the ramp, alpha stays', () => {
  const pic = { w: 4, h: 1, rgba: Buffer.from([0, 0, 0, 10, 128, 128, 128, 20, 255, 255, 255, 30, 52, 248, 255, 40]) };
  const out = recolorPicture(pic, ['#000000', '#896d32', '#caa65a', '#f0e6d1']);
  assert.deepEqual([...out.rgba.subarray(0, 4)], [0, 0, 0, 10]);
  assert.deepEqual([...out.rgba.subarray(8, 12)], [0xf0, 0xe6, 0xd1, 30]);
  assert.ok(maxErr(out.rgba.subarray(12, 16), Buffer.from([211, 181, 119, 40])) <= 2);         // as the pack's preview shows it
  assert.equal(pic.rgba[12], 52);
  assert.deepEqual([...recolorPicture({ w: 1, h: 1, rgba: Buffer.from([0, 0, 0, 255]) }, ['#402000', '#ffffff']).rgba], [0, 0, 0, 255]);   // glows sit on black: it must stay black
});

test('barAsDrawn: a coloured life bar is darkened by what the game brightens it (measured in a fight)', () => {
  const lin = v => (v /= 255, v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), srgb = l => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
  const game = v => srgb(lin(v) ** 0.52);
  assert.ok(Math.abs(game(217) - 235) < 2 && Math.abs(game(164) - 203) < 2 && Math.abs(game(65) - 128) < 2);   // art -> seen on screen, 2026-12-20
  const out = barAsDrawn(flat(1, 1, [217, 164, 65, 77])).rgba;
  for (const [i, v] of [217, 164, 65].entries()) assert.ok(Math.abs(game(out[i]) - v) <= 3, `${out[i]} shows as ${game(out[i])}, not ${v}`);
  assert.equal(out[3], 77);
});

test('barUnslant: rows move against the game\'s slant about the middle row, so the bar shows as drawn', () => {
  const w = 20, h = 5, rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(x === 10 ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * w + x) * 4);   // an upright line
  const out = barUnslant({ w, h, rgba }, 1).rgba, at = (x, y) => out[(y * w + x) * 4];
  assert.equal(at(10, 2), 255);                                  // the middle row stays
  assert.equal(at(8, 4), 255); assert.equal(at(12, 0), 255);     // lower rows to the left, upper to the right: the game's slant puts them back upright
  assert.equal(at(10, 4), 0);
  const flatBar = flat(30, 6, [217, 164, 65, 200]);
  assert.deepEqual([...barUnslant(flatBar).rgba], [...flatBar.rgba]);   // even colour stays as it was, ends included
  assert.equal(LIFE_SLANT, 0.7);
});

test('known crops: the first packs\' 69x89 soul gauge arcs go back at their place in the game\'s 150x150 picture', () => {
  const crop = flat(69, 89, [10, 200, 30, 255]), out = placeCrop(crop, [150, 150], [42, 25]), at = (x, y) => [...out.rgba.subarray((y * 150 + x) * 4, (y * 150 + x) * 4 + 4)];
  assert.equal(out.w, 150); assert.deepEqual(at(42, 25), [10, 200, 30, 255]); assert.deepEqual(at(110, 113), [10, 200, 30, 255]);
  assert.deepEqual(at(41, 25), [0, 0, 0, 0]); assert.deepEqual(at(111, 113), [0, 0, 0, 0]); assert.deepEqual(at(42, 114), [0, 0, 0, 0]);
  assert.deepEqual(KNOWN_CROPS.sgtame04, { from: [69, 89], to: [150, 150], at: [42, 25] });
  const gameDir = fakeGame(), packDir = tmp(), I = 'SoulcaliburVI/Content/HUD/Cockpit/Images/SGTame01';
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk1-WindowsNoEditor.pak'), { [I + '.uasset']: Buffer.from('t'), [I + '.uexp']: makeUexp('PF_B8G8R8A8', 150, 150, Buffer.alloc(150 * 150 * 4, 7)) }, KEY);
  fs.writeFileSync(path.join(packDir, 'arc.png'), encodePng(69, 89, crop.rgba)); fs.writeFileSync(path.join(packDir, 'big.png'), encodePng(75, 75, flat(75, 75, [1, 2, 3, 255]).rgba));
  const r = buildBarsPak({ gameDir, pack: { name: 'A', pictures: { SGTame01: 'arc.png' } }, packDir }), p = path.join(tmp(), 'o.pak'); fs.writeFileSync(p, r.pak);
  const pk = openPak(p, null); const tex = decodeTexture(pk.read(I + '.uexp')); pk.close();
  assert.deepEqual([...tex.rgba], [...out.rgba]); assert.equal(r.report[0].resized, false);
  const r2 = buildBarsPak({ gameDir, pack: { name: 'B', pictures: { SGTame01: 'big.png' } }, packDir });
  assert.equal(r2.report[0].resized, true); assert.equal(r2.report[0].from, '75x75');                 // any other size: stretched, as before
});

test('older Conventus packs: the timer strip gives them away, and the plate, bar and full gauge are brought in line', () => {
  const TIGHT = [15, 44.5, 77.5, 108.5, 139.5, 169.5, 201, 232.5, 263, 294];
  const strip = at => { const p = clear(320, 42); for (let d = 0; d < 10; d++) for (let y = 4; y < 38; y++) for (let x = Math.round(at(d)) - 11; x <= Math.round(at(d)) + 11; x++) p.rgba.set([200, 40, 40, 255], (y * 320 + x) * 4); return p; };
  const old = strip(d => 32 * d + 15.5), tight = strip(d => TIGHT[d]);
  assert.equal(timerPitch(old), 32); assert.equal(timerPitch(tight), 31); assert.equal(timerPitch(clear(10, 10)), null); assert.equal(timerPitch(clear(320, 42)), null);
  const pics = { 'tc.png': old, 'ti.png': (() => { const p = clear(50, 30); for (let y = 6; y < 24; y++) for (let x = 7; x < 43; x++) p.rgba.set([1, 2, 3, 255], (y * 50 + x) * 4); return p; })(),
    'tb.png': (() => { const p = clear(186, 182); for (let y = 20; y < 162; y++) for (let x = 31; x < 155; x++) p.rgba.set([9, 9, 9, 255], (y * 186 + x) * 4); return p; })(),
    'arc.png': flat(69, 89, [200, 50, 50, 255]), 'bar.png': (() => { const p = flat(690, 21, [100, 100, 100, 255]); for (let y = 0; y < 21; y++) p.rgba.set([255, 255, 255, 255], (y * 690 + 469) * 4); return p; })() };
  const read = f => encodePng(pics[f].w, pics[f].h, pics[f].rgba);
  const pack = { name: 'Old', author: 'Conventus', pictures: { TimeCount: 'tc.png', TimeCountI: 'ti.png', TimeBase: 'tb.png', SGTame04: 'arc.png', VitalGauge: 'bar.png' } };
  assert.equal(oldPackFixes({ ...pack, author: 'Someone' }, read), null);                      // only Conventus's own packs
  assert.equal(oldPackFixes({ ...pack, pictures: { ...pack.pictures, TimeCount: 'x.png' } }, f => (f === 'x.png' ? read('tc.png').subarray(0, 10) : read(f))), null);
  const fx = oldPackFixes(pack, read), a = (p, x, y) => p.rgba[(y * p.w + x) * 4 + 3];
  assert.equal(fx.timecount, undefined);                                                       // the game cuts the digits 32 apart: right as they are
  const ib = [0, 49].map(x => a(fx.timecounti, x, 15)); assert.deepEqual(ib, [0, 0]); assert.equal(a(fx.timecounti, 3, 15), 255);   // 46 wide now
  assert.equal(a(fx.timebase, 92, 30), 0); assert.ok(a(fx.timebase, 92, 160) > 0); assert.equal(a(fx.timebase, 92, 172), 0);         // lower, above the soul counts
  assert.equal(fx.vitalgauge.rgba[(10 * 690 + 482) * 4], 255); assert.equal(fx.vitalgauge.rgba[(10 * 690 + 469) * 4], 100);         // split on the marker
  assert.equal(fx.sgmax01.w, 150); assert.equal(a(fx.sgmax01, 50, 30), 255); assert.equal(a(fx.sgmax01, 20, 30), 0);
  assert.ok(a(fx.sgmaxeff01, 40, 30) > 0 && a(fx.sgmaxeff01, 5, 5) === 0); assert.equal(a(fx.sgmaxeff031p, 70, 40), 0);
  assert.equal(oldPackFixes({ ...pack, pictures: { ...pack.pictures, SGMax01: 'arc.png' } }, read), null);   // a later pack draws its own full gauge: nothing to bring in line
  assert.equal(oldPackFixes({ ...pack, iconFrame: '#aa8844' }, read), null);
  // the packs of 2026-12-21 drew the digits 31 px apart: the game showed them cut, with a slice of the next digit
  pics['tight.png'] = tight;
  const t31 = { ...pack, iconFrame: '#aa8844', pictures: { ...pack.pictures, TimeCount: 'tight.png', SGMax01: 'arc.png' } }, f31 = oldPackFixes(t31, read);
  assert.deepEqual(Object.keys(f31), ['timecount']);                                           // the digits only
  for (let d = 0; d < 10; d++) {                                                              // each whole and centred in the game's 32 px window
    const on = [...Array(32).keys()].filter(x => a(f31.timecount, 32 * d + x, 20) > 0);
    assert.equal(on.length, 23, `digit ${d}`); assert.ok(Math.abs((on[0] + on.at(-1)) / 2 - 15.5) <= 1, `digit ${d}`);
  }
  assert.equal(oldPackFixes({ ...t31, author: 'Someone' }, read), null);
});

test('the bundled Conventus Gilt: every timer digit sits whole in the window the game cuts', () => {
  const zip = new Map(readZip(fs.readFileSync(new URL('../src/healthbars-packs/conventus-gilt.sc6bars', import.meta.url))).map(e => [e.name, e.data]));
  const pack = JSON.parse(zip.get('bars.json')), fx = oldPackFixes(pack, f => zip.get(f)), tc = fx?.timecount ?? decodePng(zip.get(pack.pictures.TimeCount));
  assert.equal(timerPitch(tc), 32);
});

const tintBytes = t => { const b = Buffer.alloc(16); t.forEach((v, i) => b.writeFloatLE(v, i * 4)); b.writeFloatLE(1, 12); return b; };
const lifeMaterial = () => Buffer.concat([Buffer.alloc(7, 9), ...['full', 'high', 'full', 'high', 'low', 'low', 'danger', 'danger', 'danger', 'low', 'full', 'high'].flatMap(k => [tintBytes(GAME_TINTS[k]), Buffer.alloc(5, 7)])]);

test('tintMaterial: the four bar colours are rewritten everywhere, nothing else, same size', () => {
  const m = lifeMaterial(), out = tintMaterial(m, { full: '#ffffff', high: '#ffffff', danger: '#ff0000' });
  assert.equal(out.length, m.length);
  const at = (b, t) => { let n = 0, i = -1; const x = tintBytes(t); while ((i = b.indexOf(x, i + 1)) >= 0) n++; return n; };
  assert.equal(at(out, [1, 1, 1]), 6); assert.equal(at(out, [1, 0, 0]), 3); assert.equal(at(out, GAME_TINTS.low), 3);
  assert.equal(at(out, GAME_TINTS.full), 0);
  assert.deepEqual([...out.subarray(0, 7)], [...m.subarray(0, 7)]);
  assert.throws(() => tintMaterial(Buffer.alloc(200), { full: '#ffffff' }), /bar colours/);
});

test('buildBarsPak: recolours by rule (painted pictures and masks stay) and frees a coloured bar from the game\'s tint', () => {
  const gameDir = fakeGame(), packDir = tmp(), I = 'SoulcaliburVI/Content/HUD/Cockpit/Images/', MAT = 'SoulcaliburVI/Content/HUD/Cockpit/Material/M_LifeGauge', FAR = 'SoulcaliburVI/Content/UI/Libra/SGFar';
  const grey = (w, h) => makeUexp('PF_B8G8R8A8', w, h, Buffer.alloc(w * h * 4, 255)), files = {};
  for (const n of [I + 'SGTame01', I + 'SGMax01', I + 'SGMask', I + 'VitalGauge', FAR]) { files[n + '.uasset'] = Buffer.from(n); files[n + '.uexp'] = grey(4, 4); }
  files[MAT + '.uasset'] = Buffer.from('mat'); files[MAT + '.uexp'] = lifeMaterial();
  files[I + 'SGGlow_Mat.uasset'] = Buffer.from('m'); files[I + 'SGGlow_Mat.uexp'] = Buffer.alloc(300, 1);   // a material next to the pictures: passed over
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk1-WindowsNoEditor.pak'), files, KEY);
  fs.writeFileSync(path.join(packDir, 'p.png'), encodePng(4, 4, flat(4, 4, [0, 0, 255, 255]).rgba));
  fs.writeFileSync(path.join(packDir, 'gold.png'), encodePng(4, 4, flat(4, 4, [217, 164, 65, 255]).rgba));
  fs.writeFileSync(path.join(packDir, 'grey.png'), encodePng(4, 4, flat(4, 4, [90, 90, 90, 255]).rgba));
  const build = pack => { const r = buildBarsPak({ gameDir, pack, packDir }), p = path.join(tmp(), 'o.pak'); fs.writeFileSync(p, r.pak); const pk = openPak(p, null); const get = n => (pk.entries.has(n) ? pk.read(n) : null); const o = { r, tame: get(I + 'SGTame01.uexp'), max: get(I + 'SGMax01.uexp'), mask: get(I + 'SGMask.uexp'), far: get(FAR + '.uexp'), bar: get(I + 'VitalGauge.uexp'), mat: get(MAT + '.uexp') }; pk.close(); return o; };
  const recolor = [{ pictures: ['sgtame*'], ramp: ['#000000', '#102030'] }, { pictures: ['SG*'], ramp: ['#000000', '#ff0000'] }];
  const a = build({ name: 'A', pictures: { SGMax01: 'p.png', VitalGauge: 'gold.png' }, recolor });
  assert.deepEqual([...decodeTexture(a.tame).rgba.subarray(0, 4)], [0x10, 0x20, 0x30, 255]);    // the first rule that names it
  assert.deepEqual([...decodeTexture(a.max).rgba.subarray(0, 4)], [0, 0, 255, 255]);            // painted: kept as painted
  assert.deepEqual([...decodeTexture(a.bar).rgba], [...barAsDrawn(flat(4, 4, [217, 164, 65, 255])).rgba]);
  assert.equal(a.mask, null); assert.equal(a.far, null);
  assert.ok(a.mat.equals(tintMaterial(lifeMaterial(), { full: '#ffffff', high: '#ffffff' })));
  assert.ok(a.r.report.every(x => x.ok), JSON.stringify(a.r.report));
  const b = build({ name: 'B', pictures: { VitalGauge: 'grey.png' } });
  assert.equal(b.mat, null); assert.equal(decodeTexture(b.bar).rgba[0], 90);                     // a grey bar is used like the game's own
  const line = flat(4, 4, [90, 90, 90, 255]); for (let y = 0; y < 4; y++) line.rgba.set([200, 200, 200, 255], (y * 4 + 1) * 4);
  fs.writeFileSync(path.join(packDir, 'line.png'), encodePng(4, 4, line.rgba));
  const d = build({ name: 'D', pictures: { VitalGauge: 'line.png' } });
  assert.deepEqual([...decodeTexture(d.bar).rgba], [...barUnslant(line).rgba]);                 // leant back against the game's slant
  assert.notDeepEqual([...decodeTexture(d.bar).rgba], [...line.rgba]);
  const c = build({ name: 'C', pictures: { VitalGauge: 'grey.png' }, barColors: { low: '#ff0000' } });
  assert.ok(c.mat.equals(tintMaterial(lifeMaterial(), { low: '#ff0000' })));
});

test('iconFrame: the weapon icons\' frame in the pack\'s colour, the weapon kept, only the weapon icons', () => {
  assert.equal(validatePack({ name: 'F', iconFrame: '#C49C48' }, { files: {} }).pack.iconFrame, '#c49c48');
  const bad = validatePack({ name: 'F', iconFrame: 'gold', barColors: { low: '#ff0000' } }, { files: {} });
  assert.equal(bad.pack.iconFrame, undefined); assert.match(bad.errors[0], /weapon icon frame/);
  assert.equal(validatePack({ name: 'F', iconFrame: 'gold' }, { files: {} }).ok, false);
  const pic = flat(48, 48, [145, 133, 106, 255]), f = frameIcon(pic, '#c49c48');
  const at = (p, x, y) => [...p.rgba.subarray((y * 48 + x) * 4, (y * 48 + x) * 4 + 4)];
  assert.deepEqual(at(f, 1, 20), [196, 156, 72, 255]); assert.deepEqual(at(f, 44, 44), [196, 156, 72, 255]);
  assert.deepEqual(at(f, 4, 20), [145, 133, 106, 255]); assert.deepEqual(at(f, 24, 24), [145, 133, 106, 255]);
  const gameDir = fakeGame(), packDir = tmp(), W = 'SoulcaliburVI/Content/UI/Resource/WeaponIcon/UI_Weapon_Icon_011', O = 'SoulcaliburVI/Content/UI/Menu/UI_Weapon_Icon_Big';
  const files = {};
  for (const n of [W, O]) { files[n + '.uasset'] = Buffer.from(n); files[n + '.uexp'] = makeUexp('PF_B8G8R8A8', 48, 48, Buffer.alloc(48 * 48 * 4, 200)); }
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk1-WindowsNoEditor.pak'), files, KEY);
  const r = buildBarsPak({ gameDir, pack: { name: 'F', pictures: {}, iconFrame: '#ff0000' }, packDir }), p = path.join(tmp(), 'o.pak'); fs.writeFileSync(p, r.pak);
  const pk = openPak(p, null), icon = decodeTexture(pk.read(W + '.uexp'));
  assert.equal(pk.entries.has(O + '.uexp'), false); pk.close();
  assert.deepEqual(at(icon, 2, 2), [255, 0, 0, 200]); assert.deepEqual(at(icon, 24, 24), [200, 200, 200, 200]);
  assert.ok(r.report.every(x => x.ok), JSON.stringify(r.report));
});

// ---------- the bridge: apply and prepare ----------

function fakeAgent(over = {}) {
  const gameDir = fakeGame(), barsDir = tmp(), logs = [];
  const a = Object.assign(Object.create(barsMethods), { gameDir, barsDir, match: null, gameState: () => 'missing', log: l => logs.push(l), logs, ...over });
  const store = a.barsStore(), d = path.join(store.dir, 'neon'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'fill.png'), encodePng(16, 4, flat(16, 4, [255, 0, 0, 255]).rgba));
  fs.writeFileSync(path.join(d, 'bars.json'), JSON.stringify({ name: 'Neon', pictures: { T_LifeGauge_Fill: 'fill.png' } }));
  return a;
}
const pakAt = a => path.join(a.gameDir, MODS_DIR, BARS_PAK);

test('barsApply puts the pak in ~mods, remembers the pack, and the game\'s own takes it away again', async () => {
  const a = fakeAgent();
  const r = await a.barsApply('neon');
  assert.ok(r.ok, r.message); assert.equal(r.applied, 'neon'); assert.equal(r.restarted, false);
  assert.ok(fs.existsSync(pakAt(a))); assert.equal(fs.existsSync(pakAt(a) + '.new'), false);
  assert.equal(readApplied(a.barsStore().dir).id, 'neon');
  const off = await a.barsApply(null);
  assert.ok(off.ok); assert.equal(fs.existsSync(pakAt(a)), false); assert.equal(readApplied(a.barsStore().dir), null);
  assert.match((await a.barsApply('gone')).message, /not on this PC/);
});

test('barsApply: never during a match; a running game is restarted around the swap', async () => {
  const busy = fakeAgent({ match: { id: 'm' } });
  assert.match((await busy.barsApply('neon')).message, /Finish the match/);
  assert.equal(fs.existsSync(pakAt(busy)), false);
  let sawPak = null;
  const a = fakeAgent({ gameState: () => 'ready', closeGameFn: async () => {}, hdrRestart: async closed => { sawPak = fs.existsSync(pakAt(a)); await closed(); } });
  const r = await a.barsApply('neon');
  assert.ok(r.ok); assert.equal(r.restarted, true); assert.equal(sawPak, false);    // put in place only once the game was closed
  assert.ok(fs.existsSync(pakAt(a)));
  const later = fakeAgent({ gameState: () => 'ready' });                           // no way to close it: from its next start
  assert.match((await later.barsApply('neon')).message, /next time the game starts/);
});

test('barsApply: waits while Windows still has the old pak locked after the game closed', async () => {
  const a = fakeAgent({ barsRetryMs: 1 });
  await a.barsApply('neon');
  let locked = 3; const rm = fs.rmSync;
  fs.rmSync = (f, o) => { if (f === pakAt(a) && locked-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return rm(f, o); };
  try { assert.deepEqual((({ ok, applied }) => ({ ok, applied }))(await a.barsApply(null)), { ok: true, applied: null }); } finally { fs.rmSync = rm; }
  assert.equal(fs.existsSync(pakAt(a)), false); assert.equal(readApplied(a.barsStore().dir), null);
  const b = fakeAgent({ barsRetryMs: 1, barsRetries: 3 }); await b.barsApply('neon');          // never let go: says so, and nothing is half changed
  fs.rmSync = (f, o) => { if (f === pakAt(b)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return rm(f, o); };
  try { assert.match((await b.barsApply(null)).message, /file open/); } finally { fs.rmSync = rm; }
  assert.equal(readApplied(b.barsStore().dir).id, 'neon');
});

test('barsPrepare rebuilds after a game update and drops a pak whose pack is gone', async () => {
  const a = fakeAgent();
  let stamp = 'v1'; a.barsStampFn = () => stamp;
  await a.barsApply('neon');
  let builds = 0; a.barsBuildFn = args => { builds++; return buildBarsPak(args); };
  a.barsPrepare(); assert.equal(builds, 0);                                       // same game files: nothing to do
  stamp = 'v2'; a.barsPrepare(); assert.equal(builds, 1); assert.equal(readApplied(a.barsStore().dir).stamp, 'v2' + BARS_BUILD);
  writeApplied(a.barsStore().dir, { id: 'neon', stamp: 'v2' }); a.barsPrepare(); assert.equal(builds, 2);   // made by an older launcher: made again
  a.barsPrepare(); assert.equal(builds, 2);
  fs.rmSync(pakAt(a)); a.barsPrepare(); assert.equal(builds, 3); assert.ok(fs.existsSync(pakAt(a)));
  fs.rmSync(path.join(a.barsStore().dir, 'neon'), { recursive: true });
  a.barsPrepare(); assert.equal(fs.existsSync(pakAt(a)), false); assert.equal(readApplied(a.barsStore().dir), null);
  writeApplied(a.barsStore().dir, null); a.barsPrepare();                          // nothing applied: nothing happens
});

// ---------- the in-game overlay's look from a pack ----------

/** the smallest font file fontFamily reads: a name table with one Windows family name */
function fakeFont(family) {
  const str = Buffer.from(family, 'utf16le').swap16(), name = Buffer.alloc(18 + str.length), head = Buffer.alloc(12 + 16);
  name.writeUInt16BE(1, 2); name.writeUInt16BE(18, 4);
  [3, 1, 0x409, 1, str.length, 0].forEach((v, i) => name.writeUInt16BE(v, 6 + i * 2)); str.copy(name, 18);
  head.writeUInt32BE(0x00010000, 0); head.writeUInt16BE(1, 4); head.write('name', 12, 'latin1'); head.writeUInt32BE(28, 20); head.writeUInt32BE(name.length, 24);
  return Buffer.concat([head, name]);
}
const LOOK = {
  playerName: { font: 'name.ttf', fill: ['#FFF4D6', '#c49c48'], outline: '#4e3e1d', plate: '#100e0d', border: '#c49c48' },
  theme: { panel: 'rgba(15,14,12,0.72)', title: '#c49c48', text: 'rgba(255,250,237,1)', muted: 'rgba(255,250,237,0.5)', selected: '#e8c35a', fontFile: 'name.ttf', panelShape: 'cut', panelCorner: 10, cornerMarks: 'off', borderWidth: 2 },
};

test('validatePack: player name and overlay theme, bad values left out with a note', () => {
  const files = { 'a.png': 10, 'name.ttf': 900, 'big.ttf': 5 << 20 }, base = { name: 'X', pictures: { T: 'a.png' } };
  const r = validatePack({ ...base, ...LOOK }, { files });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.pack.playerName, { ...LOOK.playerName, fill: ['#fff4d6', '#c49c48'] });
  assert.equal(r.pack.theme.title, 'rgba(196,156,72,1)'); assert.equal(r.pack.theme.fontFile, 'name.ttf'); assert.equal(r.pack.theme.panelShape, 'cut');
  const b = validatePack({ ...base, playerName: { font: 'big.ttf', fill: ['red'], plate: 5, nope: 1 }, theme: { panel: 'x', panelShape: 'star', fontFile: '../x.ttf', music: 'a.mp3' } }, { files });
  assert.ok(b.ok); assert.equal(b.errors.length, 8, b.errors.join('\n')); assert.equal(b.pack.playerName, undefined); assert.equal(b.pack.theme, undefined);
  for (const bad of [5, [], 'x', null]) assert.ok(validatePack({ ...base, playerName: bad, theme: bad }, { files }).ok);
});

test('fontFamily reads the Windows family name, and nothing from a damaged file', () => {
  const f = fakeFont('Cinzel Deco'); assert.equal(fontFamily(f), 'Cinzel Deco');
  for (let n = 0; n < f.length; n++) assert.doesNotThrow(() => fontFamily(f.subarray(0, n)));
  assert.equal(fontFamily(Buffer.from('not a font at all')), null); assert.equal(fontFamily(fakeFont('A'.repeat(32))), null);   // Windows: 31 letters at most
});

test('a pack keeps its fonts and their licence when installed and shared; a broken font is dropped with a note', () => {
  const png = encodePng(2, 2, Buffer.alloc(16, 200)), store = createBarsStore(tmp()), json = { name: 'Gilt', pictures: { T: 'a.png' }, ...LOOK };
  const r = store.install(zipPack(json, { 'a.png': png, 'name.ttf': fakeFont('Gilt Face'), 'name-font-license.txt': Buffer.from('OFL'), 'other.txt': Buffer.from('x') }));
  assert.deepEqual(fs.readdirSync(store.folder(r.id)).sort(), ['a.png', 'bars.json', 'name-font-license.txt', 'name.ttf']);
  const other = createBarsStore(tmp()), back = other.install(store.exportZip(r.id));
  assert.deepEqual(back.pack.playerName, r.pack.playerName); assert.ok(fs.existsSync(path.join(other.folder(back.id), 'name-font-license.txt')));
  const bad = store.install(zipPack({ ...json, name: 'Bad' }, { 'a.png': png, 'name.ttf': Buffer.from('junk junk junk') }));
  assert.equal(bad.pack.playerName.font, undefined); assert.equal(bad.pack.theme.fontFile, undefined); assert.match(bad.warnings.join(), /name\.ttf.*font/);
  assert.equal(fs.existsSync(path.join(store.folder(bad.id), 'name.ttf')), false);
});

test('overlayStyle: plain values for the game overlay; nothing for a pack without a look', () => {
  const fonts = { 'name.ttf': 'Gilt Face' }, pack = validatePack({ name: 'X', pictures: { T: 'a.png' }, ...LOOK }, { files: { 'a.png': 1, 'name.ttf': 1 } }).pack;
  assert.equal(overlayStyle({ name: 'X', pictures: {} }, 'x', fonts), null);
  const s = overlayStyle(pack, 'gilt', fonts);
  assert.equal(s.panel, '0f0e0cb8'); assert.equal(s.title, 'c49c48ff'); assert.equal(s.selected, 'e8c35aff');
  assert.equal(s.hint, '87847dff');                                                  // quiet text: half way between the text and the panel
  assert.equal(s.plate, '100e0db8'); assert.deepEqual(s.nameFill, ['fff4d6ff', 'c49c48ff']); assert.equal(s.nameOutline, '4e3e1dff');
  assert.equal(s.font, 'gilt\\name.ttf'); assert.equal(s.face, 'Gilt Face'); assert.equal(s.nameFace, 'Gilt Face');
  assert.deepEqual([s.shape, s.corner, s.marks, s.line, s.paint], ['cut', 10, 0, 2, 0]);                                    // brush strokes only for a pack that asks for them
  const t = overlayStyle({ theme: { title: 'rgba(1,2,3,1)' } }, 'x', {});
  assert.equal(t.face, undefined); assert.equal(t.nameFill, undefined); assert.equal(t.marks, 1);
  assert.equal(overlayStyle({ theme: { buttonFinish: 'painted' } }, 'x', {}).paint, 1);
});

test('barsApply writes the overlay look next to the packs, barsPrepare keeps it right, the game\'s own removes it', async () => {
  const a = fakeAgent(), dir = a.barsStore().dir, at = path.join(dir, OVERLAY_STYLE), d = path.join(dir, 'neon');
  await a.barsApply('neon'); assert.equal(fs.existsSync(at), false);                 // a pack without a look
  fs.writeFileSync(path.join(d, 'name.ttf'), fakeFont('Gilt Face'));
  fs.writeFileSync(path.join(d, 'bars.json'), JSON.stringify({ name: 'Neon', pictures: { T_LifeGauge_Fill: 'fill.png' }, ...LOOK }));
  a.barsPrepare(); assert.equal(JSON.parse(fs.readFileSync(at, 'utf8')).face, 'Gilt Face');
  await a.barsApply(null); assert.equal(fs.existsSync(at), false);
  await a.barsApply('neon'); assert.equal(JSON.parse(fs.readFileSync(at, 'utf8')).nameFont, 'neon\\name.ttf');
  fs.rmSync(d, { recursive: true }); a.barsPrepare(); assert.equal(fs.existsSync(at), false);
  fs.writeFileSync(at, '{}'); a.barsPrepare(); assert.equal(fs.existsSync(at), false);   // nothing applied: a left-over look goes
});

// ---------- the pack the launcher ships with, on until the player chooses ----------

const defaultPack = () => { const f = path.join(tmp(), 'gilt.sc6bars'); fs.writeFileSync(f, zipPack({ name: 'Gilt', pictures: { T_LifeGauge_Fill: 'a.png' } }, { 'a.png': encodePng(16, 4, Buffer.alloc(256, 200)) })); return f; };

test('barsFirstUse: the shipped pack is put on once; the player\'s own choice and a deleted pack stay', async () => {
  const a = fakeAgent({ barsDefault: defaultPack() }), dir = a.barsStore().dir, id = () => readApplied(dir)?.id ?? null;
  await a.barsFirstUse(); assert.equal(id(), 'gilt'); assert.ok(fs.existsSync(pakAt(a)));
  await a.barsApply(null); await a.barsFirstUse(); assert.equal(id(), null);                    // the game's own, chosen in Options
  a.barsStore().remove('gilt'); await a.barsFirstUse(); assert.equal(a.barsStore().get('gilt'), null);
  const b = fakeAgent({ barsDefault: defaultPack() });                                          // a pack chosen before the launcher had one of its own
  fs.writeFileSync(path.join(b.barsStore().dir, 'applied.json'), '{"id":"neon","stamp":"x"}');
  await b.barsFirstUse(); assert.equal(readApplied(b.barsStore().dir).id, 'neon'); assert.ok(b.barsStore().get('gilt'), 'in the list, not on');
  const c = fakeAgent(); await c.barsFirstUse(); assert.equal(readApplied(c.barsStore().dir), null);   // no shipped pack (tests, the stand-in opponent)
});

test('barsRefreshDefault: a launcher update brings its own pack\'s new pictures; a player\'s pack of another name stays', async () => {
  const f = defaultPack(), a = fakeAgent({ barsDefault: f }), dir = a.barsStore().dir;
  await a.barsFirstUse(); assert.equal(readApplied(dir).id, 'gilt');
  fs.writeFileSync(f, zipPack({ name: 'Gilt', pictures: { T_LifeGauge_Fill: 'a.png' } }, { 'a.png': encodePng(16, 4, Buffer.alloc(256, 90)) }));   // the launcher was updated
  let builds = 0; a.barsBuildFn = args => { builds++; return buildBarsPak(args); };
  await a.barsFirstUse(); a.barsPrepare();
  assert.equal(decodePng(fs.readFileSync(path.join(dir, 'gilt', 'a.png'))).rgba[0], 90); assert.equal(builds, 1);   // new pictures, the pak made again
  assert.deepEqual(a.barsStore().list().map(p => p.id), ['gilt', 'neon']);
  await a.barsFirstUse(); a.barsPrepare(); assert.equal(builds, 1);                                                  // once
  const b = fakeAgent({ barsDefault: f }), d2 = b.barsStore().dir;                                                   // installed by a launcher before the check
  b.barsStore().install(fs.readFileSync(defaultPack())); fs.writeFileSync(path.join(d2, '.chosen'), '');
  await b.barsFirstUse(); assert.equal(decodePng(fs.readFileSync(path.join(d2, 'gilt', 'a.png'))).rgba[0], 90);
  const c = fakeAgent({ barsDefault: f }), d3 = c.barsStore().dir;                                                   // the player's own pack in that folder
  c.barsStore().install(zipPack({ name: 'Gilt Mine', pictures: { T_LifeGauge_Fill: 'a.png' } }, { 'a.png': encodePng(16, 4, Buffer.alloc(256, 7)) }));
  fs.renameSync(path.join(d3, 'gilt-mine'), path.join(d3, 'gilt')); fs.writeFileSync(path.join(d3, '.chosen'), '');
  await c.barsFirstUse(); assert.equal(decodePng(fs.readFileSync(path.join(d3, 'gilt', 'a.png'))).rgba[0], 7);
});

test('barsFirstUse: game files not ready or a broken pack never stop the game start; tried again next time, installed once', async () => {
  const a = fakeAgent({ barsDefault: defaultPack(), barsBuildFn: () => { throw new Error('no game files'); } }), dir = a.barsStore().dir;
  await a.barsFirstUse(); assert.equal(readApplied(dir), null); assert.match(a.logs.join('\n'), /no game files/);
  a.barsBuildFn = undefined; await a.barsFirstUse(); assert.equal(readApplied(dir).id, 'gilt');
  assert.deepEqual(a.barsStore().list().map(p => p.id).sort(), ['gilt', 'neon']);
  const b = fakeAgent({ barsDefault: path.join(dir, 'missing.sc6bars') }); await b.barsFirstUse(); assert.equal(readApplied(b.barsStore().dir), null);
});

test('the default pack (Conventus Moonlit) is whole: no warnings, its look, font and font licence', () => {
  const s = createBarsStore(tmp()), r = s.install(fs.readFileSync(DEFAULT_PACK));
  assert.equal(r.pack.name, 'Conventus Moonlit'); assert.deepEqual(r.warnings, []); assert.ok(r.pack.theme && r.pack.playerName?.font);
  assert.ok(fs.readdirSync(s.folder(r.id)).some(n => /licen[sc]e/i.test(n)));
});

test('Moonlit as the default: a new player gets it on; whoever had Gilt keeps what is on and finds Moonlit in the list; a deleted Gilt stays away', async () => {
  const start = async prep => { const a = fakeAgent({ barsDefault: DEFAULT_PACK, barsMore: MORE_PACKS, barsBuildFn: () => ({ pak: Buffer.from('pak'), report: [] }) }), s = a.barsStore(); await prep?.(s); await a.barsFirstUse(); return [readApplied(s.dir)?.id ?? null, s.list().map(p => p.id).filter(i => /^conventus/.test(i)).sort()]; };
  const both = ['conventus-gilt', 'conventus-moonlit'], chose = s => fs.writeFileSync(path.join(s.dir, '.chosen'), '');
  assert.deepEqual(await start(), ['conventus-moonlit', both]);
  assert.deepEqual(await start(s => { s.install(fs.readFileSync(MORE_PACKS[0]), { id: 'conventus-gilt' }); writeApplied(s.dir, { id: 'conventus-gilt', stamp: '' }); chose(s); }), ['conventus-gilt', both]);
  assert.deepEqual(await start(chose), [null, ['conventus-moonlit']]);
});

// ---------- the Options page ----------

test('Options > Advanced > Health bars: picker rows, preview cards and the line after Apply', () => {
  const index = { applied: 'neon', packs: [{ id: 'neon', name: 'Neon', author: 'Kit' }, { id: 'gold', name: 'Gold', author: '' }],
    game: { state: 'ready', pictures: [{ name: 'T_LifeGauge_Fill', w: 16, h: 4, png: 'T_LifeGauge_Fill.png' }] } };
  assert.deepEqual(barsTiles(index).map(t => [t.id, t.inUse]), [[GAME_OWN, false], ['neon', true], ['gold', false]]);
  assert.deepEqual(barsCards(index, '', null), [{ name: 'T_LifeGauge_Fill', game: '/healthbars/game/T_LifeGauge_Fill.png', pack: null, size: '16x4', note: '' }]);
  const cards = barsCards(index, 'neon', { pictures: { t_lifegauge_fill: 'a b.png', T_Other: 'o.png' } });
  assert.equal(cards[0].pack, '/healthbars/neon/a%20b.png'); assert.equal(cards[0].game, '/healthbars/game/T_LifeGauge_Fill.png');
  assert.match(cards[1].note, /Not one of/);
  assert.equal(applyText({ ok: true, message: 'Applied.', report: [{ name: 'A', ok: true, resized: true, from: '32x8', w: 16, h: 4 }, { name: 'B', ok: false, error: 'x' }] }),
    "Applied. Stretched to the game's size: A (32x8 to 16x4). Not used: B (x).");
});

// ---------- the bridge's /healthbars requests, over HTTP ----------

test('/healthbars: index, game pictures, starter, apply, install, delete; changes only from the launcher page', async () => {
  const http = await import('node:http');
  let opened = null;
  const a = fakeAgent({ ownOrigins: () => ['http://127.0.0.1:1'], openFolder: d => { opened = d; } });
  const srv = http.createServer((req, res) => a.serveBars(req, res, new URL(req.url, 'http://x')));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`, own = { origin: 'http://127.0.0.1:1' };
  const get = async p => { const r = await fetch(base + p); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  const post = async (p, body, headers = own) => { const r = await fetch(base + p, { method: 'POST', body, headers }); return { status: r.status, body: await r.json() }; };
  try {
    let ix = (await get('/healthbars/index.json')).body;
    assert.deepEqual(ix.packs.map(p => p.id), ['neon']); assert.equal(ix.applied, null);
    for (let i = 0; i < 50 && ix.game.state === 'preparing'; i++) { await new Promise(r => setTimeout(r, 20)); ix = (await get('/healthbars/index.json')).body; }
    assert.equal(ix.game.state, 'ready'); assert.deepEqual(ix.game.pictures.map(p => p.name), ['T_LifeGauge_Fill', 'T_LifeGauge_Frame']);
    assert.equal(decodePng((await get('/healthbars/game/T_LifeGauge_Fill.png')).body).w, 16);
    assert.equal((await get('/healthbars/game/index.json')).status, 404);
    assert.equal((await get('/healthbars/neon/fill.png')).status, 200);
    assert.equal((await get('/healthbars/neon/bars.json')).body.name, 'Neon');
    assert.equal((await get('/healthbars/neon/..%2Fbars.json')).status, 404);
    assert.equal((await post('/healthbars/apply', JSON.stringify({ id: 'neon' }), {})).status, 403);
    const ap = await post('/healthbars/apply', JSON.stringify({ id: 'neon' }));
    assert.equal(ap.status, 200); assert.equal(ap.body.applied, 'neon'); assert.ok(fs.existsSync(pakAt(a)));
    assert.equal((await get('/healthbars/index.json')).body.applied, 'neon');
    assert.match((await post('/healthbars/neon/delete')).body.error, /in use/);
    const st = await post('/healthbars/starter');
    assert.equal(st.body.name, 'My health bars'); assert.equal((await get(`/healthbars/${st.body.id}/bars.json`)).body.pictures.T_LifeGauge_Frame, 'T_LifeGauge_Frame.png');
    await post(`/healthbars/folder?id=${st.body.id}`); assert.equal(opened, a.barsStore().folder(st.body.id));
    const zip = (await get('/healthbars/neon.sc6bars')).body;
    const ins = await post('/healthbars/install', zip);
    assert.equal(ins.body.pack.name, 'Neon v1');
    assert.equal((await post('/healthbars/install', Buffer.from('junk'))).status, 400);
    assert.equal((await post(`/healthbars/${ins.body.id}/delete`)).body.ok, true);
    assert.equal((await post('/healthbars/apply', JSON.stringify({ id: null }))).body.applied, null);
    assert.equal(fs.existsSync(pakAt(a)), false);
  } finally { srv.close(); }
});

test('the other shipped packs join the list once, unchosen; a deleted one stays away; a newer copy replaces the old', async () => {
  const f = defaultPack(), a = fakeAgent({ barsMore: [f] }), s = a.barsStore();
  await a.barsFirstUse(); assert.ok(s.get('gilt')); assert.equal(readApplied(s.dir), null);
  fs.writeFileSync(f, zipPack({ name: 'Gilt 2', pictures: { T_LifeGauge_Fill: 'a.png' } }, { 'a.png': readZip(fs.readFileSync(f)).find(e => e.name === 'a.png').data }));
  await a.barsFirstUse(); assert.equal(s.get('gilt').name, 'Gilt 2');
  s.remove('gilt'); await a.barsFirstUse(); assert.equal(s.get('gilt'), null);
});

test('Conventus Moonlit: a whole pack, the same pictures and look as Conventus Gilt', () => {
  const [g, m] = [MORE_PACKS[0], DEFAULT_PACK].map(p => { const s = createBarsStore(tmp()); return s.get(s.install(fs.readFileSync(p)).id); });
  assert.equal(m.name, 'Conventus Moonlit'); assert.deepEqual(Object.keys(m.pictures).sort(), Object.keys(g.pictures).sort()); assert.deepEqual(m.theme, g.theme);
});
