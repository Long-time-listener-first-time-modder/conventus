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
import { writeTexture, textureLayout } from '../src/gameart/texwrite.js';
import { buildPak } from '../src/gameart/pakwrite.js';
import { validatePack, isBarPath, createBarsStore, exportGamePictures, buildBarsPak, buildBarsPakAsync, readApplied, writeApplied, BARS_PAK, MODS_DIR } from '../src/healthbars.js';
import { barsMethods } from '../src/healthbars-agent.js';
import { writeZip } from '../src/themes.js';
import { barsOptions, barsCards, applyText, GAME_OWN } from '../../ui/healthbars.js';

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
  stamp = 'v2'; a.barsPrepare(); assert.equal(builds, 1); assert.equal(readApplied(a.barsStore().dir).stamp, 'v2');
  fs.rmSync(pakAt(a)); a.barsPrepare(); assert.equal(builds, 2); assert.ok(fs.existsSync(pakAt(a)));
  fs.rmSync(path.join(a.barsStore().dir, 'neon'), { recursive: true });
  a.barsPrepare(); assert.equal(fs.existsSync(pakAt(a)), false); assert.equal(readApplied(a.barsStore().dir), null);
  writeApplied(a.barsStore().dir, null); a.barsPrepare();                          // nothing applied: nothing happens
});

// ---------- the Options page ----------

test('Options > Health bars: picker rows, preview cards and the line after Apply', () => {
  const index = { applied: 'neon', packs: [{ id: 'neon', name: 'Neon', author: 'Kit' }, { id: 'gold', name: 'Gold', author: '' }],
    game: { state: 'ready', pictures: [{ name: 'T_LifeGauge_Fill', w: 16, h: 4, png: 'T_LifeGauge_Fill.png' }] } };
  assert.deepEqual(barsOptions(index), [{ value: GAME_OWN, label: "The game's own" }, { value: 'neon', label: 'Neon - Kit (in use)' }, { value: 'gold', label: 'Gold' }]);
  assert.equal(barsOptions({ packs: [] })[0].label, "The game's own (in use)");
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
