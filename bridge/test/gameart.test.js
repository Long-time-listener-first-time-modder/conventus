// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { makePak, makeUexp, dxt5Block } from './helpers/gameart-fixtures.js';
import { openPak } from '../src/gameart/pak.js';
import { decodeTexture } from '../src/gameart/texture.js';
import { encodePng } from '../src/gameart/png.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6art-'));
const KEY = crypto.createHash('sha256').update('test key').digest();

test('openPak lists entries and reads stored and zlib entries back', () => {
  const p = path.join(tmp(), 'a.pak');
  const big = Buffer.alloc(5000, 7); big.write('hello', 100);
  makePak(p, { 'Game/A.uasset': Buffer.from('stored bytes 123'), 'Game/B.uexp': { data: big, zlib: true } }, KEY);
  const pk = openPak(p, KEY);
  try {
    assert.equal(pk.mount, '../../../');
    assert.deepEqual([...pk.entries.keys()], ['Game/A.uasset', 'Game/B.uexp']);
    assert.equal(pk.read('Game/A.uasset').toString(), 'stored bytes 123');
    assert.deepEqual(pk.read('Game/B.uexp'), big);
    assert.equal(pk.read('Game/missing'), null);
  } finally { pk.close(); }
});

test('openPak with the wrong key fails clearly', () => {
  const p = path.join(tmp(), 'a.pak');
  makePak(p, { 'x': Buffer.from('x') }, KEY);
  assert.throws(() => openPak(p, Buffer.alloc(32, 1)), /bad key/);
});

test('decodeTexture: DXT5 block colours and alpha', () => {
  // 8x8 = 4 blocks: red opaque, green opaque, blue half-alpha, white transparent
  const data = Buffer.concat([dxt5Block(255, 0, 0xF800, 0), dxt5Block(255, 0, 0x07E0, 0), dxt5Block(128, 0, 0x001F, 0), dxt5Block(0, 0, 0xFFFF, 0)]);
  const t = decodeTexture(makeUexp('PF_DXT5', 8, 8, data));
  assert.equal(t.w, 8); assert.equal(t.h, 8); assert.equal(t.format, 'PF_DXT5');
  const px = (x, y) => [...t.rgba.slice((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
  assert.deepEqual(px(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(5, 1), [0, 255, 0, 255]);
  assert.deepEqual(px(2, 6), [0, 0, 255, 128]);
  assert.deepEqual(px(7, 7), [255, 255, 255, 0]);
});

test('decodeTexture: BGRA8 is swapped to RGBA', () => {
  const t = decodeTexture(makeUexp('PF_B8G8R8A8', 1, 2, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])));
  assert.deepEqual([...t.rgba], [3, 2, 1, 4, 7, 6, 5, 8]);
});

test('decodeTexture refuses formats it cannot read', () => {
  assert.throws(() => decodeTexture(makeUexp('PF_BC7', 4, 4, Buffer.alloc(16))), /unsupported pixel format PF_BC7/);
});

test('encodePng writes a PNG with the right size', () => {
  const png = encodePng(3, 2, Buffer.alloc(3 * 2 * 4, 200));
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.slice(12, 16).toString(), 'IHDR');
  assert.equal(png.readUInt32BE(16), 3); assert.equal(png.readUInt32BE(20), 2);
});

// ---------- Task 2: key finder + art extractor ----------
import { findKey, extractArt, artStamp, extractFont, shapeNames, shapeMask } from '../src/gameart/extract.js';
import { pakIndexHead } from '../src/gameart/pak.js';

// ten face portraits (16 x 16, BGRA) on one shared grainy parchment, each with a face in the middle, and Random's
// dark question mark on the same parchment
const PARCHMENT_CODES = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`f${i}`, String(100 + i)]));
function parchmentIcons(T, tex) {
  let seed = 11; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const N = 16, bg = Array.from({ length: N * N }, () => { const g = Math.round((rnd() - 0.5) * 12); return [72 + g, 107 + g, 120 + g]; });   // B, G, R
  const icon = paint => { const b = Buffer.alloc(N * N * 4); for (let p = 0; p < N * N; p++) { const x = p % N, y = (p - x) / N; b.set([...(paint(x, y) ?? bg[p]), 255], p * 4); } return b; };
  const files = {};
  Object.values(PARCHMENT_CODES).forEach((code, i) => {
    const face = [[160, 185, 225], [35, 30, 40], [120, 185, 205]][i % 3];
    files[`SoulcaliburVI/Content/UI/Resource/CreationStyleIcon/${code}.uexp`] = makeUexp('PF_B8G8R8A8', N, N, icon((x, y) => (x >= 5 + (i % 2) && x < 11 && y >= 4 && y < 13 ? face : null)));
    files[T + code + '.uexp'] = tex;
  });
  files['SoulcaliburVI/Content/UI/Resource/CreationStyleIcon/Random.uexp'] = makeUexp('PF_B8G8R8A8', N, N, icon((x, y) => (x >= 7 && x < 9 && y >= 4 && y < 12 ? [30, 45, 70] : null)));
  return files;
}

function fakeGame(opts = {}) {
  const root = tmp(), bin = path.join(root, 'Binaries', 'Win64'), paks = path.join(root, 'Content', 'Paks');
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(paks, { recursive: true });
  const exe = Buffer.concat([crypto.randomBytes(5000), Buffer.from('\0' + KEY.toString('hex') + '\0', 'latin1'), crypto.randomBytes(3000)]);
  fs.writeFileSync(path.join(bin, 'SoulcaliburVI.exe'), opts.noKey ? crypto.randomBytes(8000) : exe);
  const T = 'SoulcaliburVI/Content/UI/GameFlow/GameScenes/BattleSetup/texture/UI_Chara_2D/UI_Chara_2D_';
  const S = 'SoulcaliburVI/Content/UI/GameFlow/GameScenes/BattleSetup/texture/UI_SS_Type_Icon/UI_SS_Type_Icon_';
  const tex = makeUexp('PF_DXT5', 8, 8, Buffer.concat([0, 1, 2, 3].map(() => dxt5Block(255, 0, 0xF800, 0))));
  makePak(path.join(paks, 'pakchunk0-WindowsNoEditor.pak'), {
    [T + '012.uasset']: Buffer.from('u'), [T + '012.uexp']: { data: tex, zlib: true },
    [T + 'random.uexp']: tex,
    ...(opts.icons ? {
      'SoulcaliburVI/Content/UI/Resource/CreationStyleIcon/012.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 200)),
      'SoulcaliburVI/Content/UI/Resource/CreationStyleIcon/Random.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 50)),
      'SoulcaliburVI/Content/UI/Resource/CreationStyleIcon/Creation.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 77)),
      [T + 'creation.uexp']: tex,
      'SoulcaliburVI/Content/UI/Resource/Other/012.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 9)),
      'SoulcaliburVI/Content/DLC/01/UI/texture/Creation/060.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 120)),
      [T + '060.uexp']: tex,
    } : {}),
    'SoulcaliburVI/Content/DLC/01/UI/texture/BattleSetup/UI_SS_Stage_Preview_003.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 9)),
    ...(opts.shapes ? {   // arena shapes: 003, 006 and 006_R have their own; 014 only the game's unfinished placeholder (014_2)
      [S + '003.uexp']: makeUexp('PF_B8G8R8A8', 2, 2, Buffer.from([220, 230, 240, 255, 0, 20, 40, 200, 220, 230, 240, 100, 0, 0, 0, 0])),
      [S + '006.uexp']: makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 200)),
      [S + '006_R.uexp']: makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 150)),
      'SoulcaliburVI/Content/DLC/01/UI/texture/BattleSetup/UI_SS_Type_Icon_014_2.uexp': makeUexp('PF_B8G8R8A8', 2, 2, Buffer.alloc(16, 255)),
    } : {}),
    ...(opts.parchment ? parchmentIcons(T, tex) : {}),
    ...(opts.noFont ? {} : { 'SoulcaliburVI/Content/Font/FOT-Fontaine.ufont': Buffer.concat([Buffer.from('OTTO'), Buffer.alloc(60, 7)]) }),
  }, KEY);
  return root;
}

test('findKey finds a 64-hex key string in the exe and returns null without one', () => {
  const root = fakeGame(), head = pakIndexHead(path.join(root, 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak'));
  assert.deepEqual(findKey(fs.readFileSync(path.join(root, 'Binaries', 'Win64', 'SoulcaliburVI.exe')), head), KEY);
  assert.equal(findKey(crypto.randomBytes(9000), head), null);
});

test('extractArt writes full art, tiles, stage previews and a manifest; lists what is missing', async () => {
  const gameDir = fakeGame(), outDir = tmp();
  const m = await extractArt({ gameDir, outDir, codes: { astaroth: '012', kilik: '00C' }, stages: ['STG003', 'STG099'] });
  assert.deepEqual(m.fighters, { astaroth: { full: 'fighters/astaroth.png', tile: 'tiles/astaroth.png' } });
  assert.deepEqual(m.stages, { STG003: 'stages/STG003.png' });
  assert.equal(m.random, 'random.png');
  assert.deepEqual(m.missing.sort(), ['STG099', 'kilik']);
  assert.equal(m.stamp, artStamp(gameDir));
  for (const f of ['fighters/astaroth.png', 'tiles/astaroth.png', 'stages/STG003.png', 'random.png', 'index.json'])
    assert.ok(fs.existsSync(path.join(outDir, f)), f);
  const tile = fs.readFileSync(path.join(outDir, 'tiles/astaroth.png'));
  assert.equal(tile.readUInt32BE(16), 320); assert.equal(tile.readUInt32BE(20), 320);
});

test('shapeNames: the stage\'s own arena shape first, then without its variant letters; nothing for other codes', () => {
  assert.deepEqual(shapeNames('STG003'), ['UI_SS_Type_Icon_003']);
  assert.deepEqual(shapeNames('STG006_R'), ['UI_SS_Type_Icon_006_R', 'UI_SS_Type_Icon_006']);
  assert.deepEqual(shapeNames('STG011_R_V'), ['UI_SS_Type_Icon_011_R_V', 'UI_SS_Type_Icon_011_R', 'UI_SS_Type_Icon_011']);
  assert.deepEqual(shapeNames('random'), []);
  assert.deepEqual(shapeNames('STG014_2'), []);
});

test('shapeMask: white, see-through by brightness (lines solid, the dark disc gone), the picture\'s own see-through kept', () => {
  const m = shapeMask({ w: 4, h: 1, rgba: Buffer.from([255, 255, 255, 255, 40, 30, 0, 207, 120, 110, 80, 255, 255, 255, 255, 60]) });
  for (let i = 0; i < 4; i++) assert.deepEqual([...m.slice(i * 4, i * 4 + 3)], [255, 255, 255]);
  assert.equal(m[3], 255);                                   // cream line: solid
  assert.equal(m[7], 0);                                     // the dark brown disc: gone
  assert.ok(m[11] > 60 && m[11] < 160, String(m[11]));       // the gold glow: a faint tint
  assert.equal(m[15], 60);                                   // its own see-through kept
});

test('extractArt writes each stage\'s arena shape (a variant without its own uses its stage\'s); none is not missing', async () => {
  const outDir = tmp();
  const m = await extractArt({ gameDir: fakeGame({ shapes: true }), outDir, codes: {}, stages: ['STG003', 'STG006_R', 'STG006_V', 'STG014', 'STG099'] });
  assert.deepEqual(m.shapes, { STG003: 'shapes/STG003.png', STG006_R: 'shapes/STG006_R.png', STG006_V: 'shapes/STG006_V.png' });
  assert.deepEqual(m.missing.sort(), ['STG006_R', 'STG006_V', 'STG014', 'STG099']);   // previews only
  const png = fs.readFileSync(path.join(outDir, 'shapes/STG003.png'));
  assert.equal(png.readUInt32BE(16), 2); assert.equal(png.readUInt32BE(20), 2);
  assert.notDeepEqual(fs.readFileSync(path.join(outDir, 'shapes/STG006_R.png')), fs.readFileSync(path.join(outDir, 'shapes/STG006_V.png')));
  const none = await extractArt({ gameDir: fakeGame(), outDir: tmp(), codes: {}, stages: ['STG003'] });
  assert.deepEqual(none.shapes, {});                         // an older game or other files: no shapes, the rest as before
});

test("extractArt takes the square tiles from the game's own face portraits (CreationStyleIcon), else crops the full art", async () => {
  const withIcons = tmp(), without = tmp();
  const m = await extractArt({ gameDir: fakeGame({ icons: true }), outDir: withIcons, codes: { astaroth: '012', '2b': '060' }, stages: [] });
  await extractArt({ gameDir: fakeGame(), outDir: without, codes: { astaroth: '012' }, stages: [] });
  const a = fs.readFileSync(path.join(withIcons, 'tiles/astaroth.png')), b = fs.readFileSync(path.join(without, 'tiles/astaroth.png'));
  assert.equal(a.readUInt32BE(16), 320); assert.equal(a.readUInt32BE(20), 320);
  assert.notDeepEqual(a, b);                                  // the portrait, not the crop of the full art
  assert.notDeepEqual(fs.readFileSync(path.join(withIcons, 'tiles/2b.png')), a);   // a DLC fighter's, from DLC/NN/UI/texture/Creation
  assert.equal(m.randomTile, 'tiles/random.png');
  assert.ok(fs.existsSync(path.join(withIcons, 'tiles/random.png')));
  assert.equal(fs.existsSync(path.join(without, 'tiles/random.png')), false);
  // Character Creation's compass (the created-fighters tile) and its card
  assert.equal(m.creationTile, 'tiles/creation.png');
  assert.equal(m.creation, 'creation.png');
  assert.ok(fs.existsSync(path.join(withIcons, 'tiles/creation.png')) && fs.existsSync(path.join(withIcons, 'creation.png')));
});

test('extractFont copies the game title font (FOT-Fontaine) for the overlay, reuses it while the game files match, fails without one', () => {
  const gameDir = fakeGame(), outDir = tmp();
  const out = extractFont({ gameDir, outDir });
  assert.equal(out, path.join(outDir, 'overlay-font.otf'));
  assert.equal(fs.readFileSync(out).subarray(0, 4).toString('latin1'), 'OTTO');
  fs.writeFileSync(out, 'OTTOmarker');                       // a second call with the same game files leaves it alone
  extractFont({ gameDir, outDir });
  assert.equal(fs.readFileSync(out, 'utf8'), 'OTTOmarker');
  assert.throws(() => extractFont({ gameDir: fakeGame({ noFont: true }), outDir: tmp() }), /title font was not found/);
});

test('extractArt fails clearly when the exe holds no key', async () => {
  await assert.rejects(extractArt({ gameDir: fakeGame({ noKey: true }), outDir: tmp(), codes: {}, stages: [] }), /key not found/);
});

test('artStamp changes when a pak changes', () => {
  const g = fakeGame(), before = artStamp(g);
  const pak = path.join(g, 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak');
  fs.utimesSync(pak, new Date(), new Date(Date.now() + 5000));
  assert.notEqual(artStamp(g), before);
});

// ---------- review 5: one bad texture / pak only loses that art ----------
test('decodeTexture refuses absurd sizes instead of allocating them', () => {
  assert.throws(() => decodeTexture(makeUexp('PF_DXT5', 100000, 100000, Buffer.alloc(16))), /bad texture size/);
  assert.throws(() => decodeTexture(makeUexp('PF_DXT5', 64, 64, Buffer.alloc(16))), /truncated/);
});

test('extractArt: a broken texture and an unreadable extra pak only lose that art', async () => {
  const gameDir = fakeGame(), outDir = tmp();
  const T = 'SoulcaliburVI/Content/UI/GameFlow/GameScenes/BattleSetup/texture/UI_Chara_2D/UI_Chara_2D_';
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk1-WindowsNoEditor.pak'), { [T + '00C.uexp']: makeUexp('PF_BC7', 8, 8, Buffer.alloc(64)) }, KEY);
  fs.writeFileSync(path.join(gameDir, 'Content', 'Paks', 'pakchunk2-WindowsNoEditor.pak'), Buffer.alloc(100, 7));   // not a pak
  const m = await extractArt({ gameDir, outDir, codes: { astaroth: '012', kilik: '00C' }, stages: [] });
  assert.deepEqual(Object.keys(m.fighters), ['astaroth']);
  assert.ok(m.missing.includes('kilik'));
});

test("extractArt takes the game's parchment out from behind the face portraits, and makes Random's question mark a mask", async () => {
  const out = tmp();
  const m = await extractArt({ gameDir: fakeGame({ parchment: true }), outDir: out, codes: PARCHMENT_CODES, stages: [] });
  assert.equal(m.tileVersion, 6);
  const { decodePng } = await import('../src/gameart/pngread.js');
  for (const id of Object.keys(PARCHMENT_CODES)) {
    const t = decodePng(fs.readFileSync(path.join(out, `tiles/${id}.png`)));
    assert.equal(t.w, 320);
    assert.ok(t.rgba[3] < 10 && t.rgba[(320 * 320 - 1) * 4 + 3] < 10, `${id}: the parchment is still in the corners`);
    assert.equal(t.rgba[(160 * 320 + 160) * 4 + 3], 255, `${id}: the face went see-through`);
  }
  assert.equal(m.randomGlyph, true);
  const r = decodePng(fs.readFileSync(path.join(out, 'tiles/random.png')));
  assert.equal(r.rgba[(160 * 320 + 160) * 4 + 3], 255);    // the question mark: solid
  assert.ok(r.rgba[(20 * 320 + 20) * 4 + 3] < 10);          // the parchment: nothing
  // without enough portraits to find the parchment, the tiles stay as the game has them
  const few = await extractArt({ gameDir: fakeGame({ icons: true }), outDir: tmp(), codes: { astaroth: '012' }, stages: [] });
  assert.equal(few.randomGlyph, undefined);
});
