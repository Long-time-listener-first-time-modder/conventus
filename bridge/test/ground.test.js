// SPDX-License-Identifier: MIT
// Ground textures (ground.js): the file format, the texture package built from the game's own headers, the pak, and
// building it again after a game update. Synthetic game files only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkGround, cookTexture, blockOf, blockBytes, mipSizes, writeGround, readGround, writeGroundPak, readGroundPak, groundSource, groundPaks, groundPak } from '../src/ground.js';
import { textureLayout } from '../src/gameart/texwrite.js';
import { openPak } from '../src/gameart/pak.js';
import { buildPak, writePakFiles } from '../src/gameart/pakwrite.js';
import { writeZip } from '../src/themes.js';
import { gameTexture } from './helpers/gameart-fixtures.js';
import { layerBlock, encodeBlocks, decodeBlocks, MUL_ONE } from '../src/groundlayers.js';
import { checkCatalog } from '../src/downloads.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6ground-'));
const P = 'SoulcaliburVI/Content/Stage/STG010/BGBase/Textures/T_Soil_BC', M = 'SoulcaliburVI/Content/Stage/STG010/Meshes/MI_top';
const pixels = (format, size) => crypto.createHash('shake256', { outputLength: blockBytes(format, size) }).update(format + size).digest();
const info = over => ({ format: 1, stage: 'desert', name: 'Desert', textures: [{ path: P, size: 1024, format: 'PF_DXT1', file: 't00.bin' }], ...over });

test('ground.json: only stage textures in known formats', () => {
  assert.equal(checkGround(info()).textures.length, 1);
  const t = over => info({ textures: [{ ...info().textures[0], ...over }] });
  for (const bad of [t({ path: 'SoulcaliburVI/Content/Chara/X' }), t({ path: 'SoulcaliburVI/Content/Stage/../../x/y' }), t({ size: 1000 }), t({ format: 'PF_BC7' }), t({ file: '../x.bin' }),
    t({ like: P + 'longer' }), info({ stage: '../x' }), info({ format: 3 }), info({ textures: [] }), info({ renames: [{ path: M, from: 'aaaa', to: 'aaaaa' }] }), null]) assert.throws(() => checkGround(bad));
});

test('a bigger picture goes into the game\'s own package: sizes, offsets and header in line', () => {
  for (const format of ['PF_DXT1', 'PF_DXT5', 'PF_BC5']) {
    const g = gameTexture(format, 256), data = pixels(format, 1024), f = cookTexture(g, { size: 1024, format, data });
    assert.equal(f.uexp.length - 4, f.uasset.readInt32LE(404)); assert.equal(f.uasset.readInt32LE(169), f.uasset.length + f.uexp.length - 4);
    assert.deepEqual(f.uexp.subarray(-12), g.uexp.subarray(-12)); assert.equal(f.uexp.readInt32LE(8), 1024);          // the imported size
    assert.equal(f.ubulk.length, mipSizes(format, 1024).filter(m => m.w >= 128).reduce((n, m) => n + m.bytes, 0));
    if (format !== 'PF_BC5') { const L = textureLayout(f.uexp, f.uasset.length); assert.deepEqual([L.w, L.mips.length, L.mips[0].where, L.mips.at(-1).where], [1024, 11, 'ubulk', 'inline']); }
    const b = blockOf(f); assert.ok(b.data.equals(data)); assert.equal(b.streamed, true);
    const all = cookTexture(g, { size: 1024, format, data, streamed: false }); assert.equal(all.ubulk, null); assert.ok(blockOf(all).data.equals(data));
  }
  const g = gameTexture('PF_DXT1', 256), data = pixels('PF_DXT1', 1024);
  assert.throws(() => cookTexture(g, { size: 1024, format: 'PF_BC5', data: pixels('PF_BC5', 1024) }), /PF_DXT1/);
  assert.throws(() => cookTexture(g, { size: 1024, format: 'PF_DXT1', data: data.subarray(8) }), /length/);
  const other = { uasset: Buffer.from(g.uasset), uexp: g.uexp }; other.uasset.writeInt32LE(5, 169);
  assert.throws(() => cookTexture(other, { size: 1024, format: 'PF_DXT1', data }), /header/);
});

test('a stage: file -> pak -> the same pak again from a changed game; a new name and its material', async () => {
  const dir = tmp(), N = P.replace('_BC', '_BX'), data = pixels('PF_DXT1', 1024);
  const game = { [P]: gameTexture('PF_DXT1', 256, 'T_Soil_BC'), [M]: { uasset: Buffer.from('xx T_Soil_BC xx'), uexp: Buffer.from('m') } }, read = p => game[p] ?? null;
  const j = info({ textures: [...info().textures, { path: N, like: P, size: 1024, format: 'PF_DXT1', file: 't01.bin' }], renames: [{ path: M, from: 'T_Soil_BC', to: 'T_Soil_BX' }] });
  const file = writeGround(j, () => data), r = readGround(file), out = path.join(dir, 'a.pak');
  await writeGroundPak(out, { ...r.info, source: groundSource(r.info, read) }, read, r.block);
  const k = openPak(out), a = k.read(P + '.uasset');
  assert.equal(k.entries.size, 8); assert.ok(a.includes('T_Soil_BC')); assert.ok(k.read(N + '.uasset').includes('T_Soil_BX')); assert.equal(k.entries.has(N + '.ubulk'), false);
  assert.equal(k.read(M + '.uasset').toString(), 'xx T_Soil_BX xx'); k.close();
  // a game update moved the header: the same pictures, the new header
  const was = readGroundPak(out); assert.deepEqual(was.info.source, groundSource(was.info, read));
  game[P] = gameTexture('PF_DXT1', 256, 'T_Soil_BC', 40); assert.notDeepEqual(was.info.source, groundSource(was.info, read));
  await writeGroundPak(path.join(dir, 'b.pak'), was.info, read, was.block); was.close();
  const now = readGroundPak(path.join(dir, 'b.pak')); assert.ok(now.block(now.info.textures[0]).equals(data)); assert.ok(now.block(now.info.textures[1]).equals(data)); now.close();
  delete game[M]; assert.equal(groundSource(r.info, read), null);
  await assert.rejects(writeGroundPak(path.join(dir, 'c.pak'), r.info, read, r.block), /not in this game/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.pak', 'b.pak']);                                   // nothing half-written stays
});

test('a damaged ground file is refused', () => {
  const data = pixels('PF_DXT1', 1024);
  assert.throws(() => readGround(writeZip([{ name: 'x.txt', data: Buffer.from('x') }])), /not a ground texture file/);
  assert.throws(() => readGround(writeZip([{ name: 'ground.json', data: Buffer.from(JSON.stringify(info())) }, { name: 't00.bin', data: data.subarray(9) }])), /damaged/);
});

test('the pak written file by file is the pak built in memory', async () => {
  const files = [{ name: 'a/b.uasset', data: Buffer.from('one') }, { name: 'a/b.uexp', data: Buffer.alloc(70000, 3) }], out = path.join(tmp(), 'x.pak');
  await writePakFiles(out, files); assert.ok(fs.readFileSync(out).equals(buildPak(files)));
});

test('our texture paks in the game folder, on and off', () => {
  const g = tmp(), mods = path.join(g, 'Content', 'Paks', '~mods'); fs.mkdirSync(mods, { recursive: true });
  for (const n of [groundPak('desert'), groundPak('cave') + '.off', groundPak('moon') + '.new', 'other_P.pak', 'zzz_ConventusHealthBars_P.pak']) fs.writeFileSync(path.join(mods, n), '');
  assert.deepEqual(groundPaks(g).map(p => [p.stage, p.on]).sort(), [['cave', false], ['desert', true]]);
  assert.deepEqual(groundPaks(path.join(g, 'nope')), []);
});

// ---------- layers over the game's own picture (groundlayers.js) ----------
const flat = (format, size, px) => encodeBlocks(format, size, Uint8Array.from({ length: size * size * 4 }, (_, i) => px[i & 3]));
const at = (d, format, size, i = 0) => [...decodeBlocks(format, size, d).subarray(i * 4, i * 4 + 4)];
const near = (a, b, by) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${a} is not ${b}`));

test('blocks: what is written is read back', () => {
  const px = new Uint8Array(64 * 64 * 4); for (let i = 0; i < 64 * 64; i++) { const x = i % 64, y = i >> 6; px.set([x * 3 + 20, 60 + y * 2, 40 + x, 255 - y * 3], i * 4); }
  for (const [format, chans] of [['PF_DXT1', [0, 1, 2]], ['PF_DXT5', [0, 1, 2, 3]], ['PF_BC5', [0, 1]]]) {
    const data = encodeBlocks(format, 64, px), back = decodeBlocks(format, 64, data); assert.equal(data.length, mipSizes(format, 64)[0].bytes);
    let e = 0; for (let i = 0; i < px.length; i += 4) for (const c of chans) e += (px[i + c] - back[i + c]) ** 2;
    assert.ok(Math.sqrt(e / (64 * 64 * chans.length)) < 5, format);
  }
});

test('a layer: the game\'s picture darkened or tinted by one part, ours laid on with the other', async () => {
  const game = flat('PF_DXT1', 64, [100, 120, 80, 255]), run = (mul, add, kind = 'colour') => layerBlock({ size: 512, format: 'PF_DXT1', kind }, { size: 64, format: 'PF_DXT1', data: game },
    { size: 512, format: 'PF_DXT1', data: flat('PF_DXT1', 512, [mul, mul, mul, 255]) }, { size: 256, format: 'PF_DXT1', data: flat('PF_DXT1', 256, add) });
  const same = await run(MUL_ONE, [0, 0, 0, 255]); assert.equal(same.length, blockBytes('PF_DXT1', 512)); near(at(same, 'PF_DXT1', 512, 70000), [100, 120, 80, 255], 5);
  near(at(await run(0, [40, 90, 30, 255]), 'PF_DXT1', 512, 900), [40, 90, 30, 255], 5);                   // all ours
  near(at(await run(MUL_ONE / 2, [40, 40, 40, 255]), 'PF_DXT1', 512, 900), [90, 100, 80, 255], 6);         // half and half
  near(at(same.subarray(-8), 'PF_DXT1', 4), [100, 120, 80, 255], 6);                                       // the smallest size too
});

test('a layer on a normal map: ours leans the surface, the result stays a direction', async () => {
  const b = (s, x, y) => ({ size: s, format: 'PF_BC5', data: flat('PF_BC5', s, [x, y, 0, 255]) });
  const d = await layerBlock({ size: 512, format: 'PF_BC5', kind: 'normal' }, b(64, 128, 128), b(256, MUL_ONE, MUL_ONE), b(512, 255, 255));
  const [x, y] = at(d, 'PF_BC5', 512, 5).map(v => v / 127.5 - 1); assert.ok(Math.hypot(x, y) < 0.96 && x > 0.6 && y > 0.6);
});

test('a stage made of layers: only our part in the file, the finished pictures in the pak, built again like any other', async () => {
  const dir = tmp(), g = gameTexture('PF_DXT1', 256), read = p => (p === P ? g : null), t = { ...info().textures[0], over: { kind: 'colour', mul: { size: 512, format: 'PF_DXT1' }, add: { size: 1024, format: 'PF_DXT1' } } };
  const j = info({ format: 2, textures: [t] }), parts = { 't00m.bin': flat('PF_DXT1', 512, [0, 0, 0, 255]), 't00a.bin': flat('PF_DXT1', 1024, [40, 90, 30, 255]) };
  const file = writeGround(j, (x, part) => parts[`t00${part}.bin`]), r = readGround(file), out = path.join(dir, 'a.pak');
  await writeGroundPak(out, { ...r.info, source: groundSource(r.info, read) }, read, r.block);
  const k = readGroundPak(out); assert.equal(k.info.format, 1); assert.equal(k.info.textures[0].over, undefined);
  const b = k.block(k.info.textures[0]); assert.equal(b.length, blockBytes('PF_DXT1', 1024)); near(at(b, 'PF_DXT1', 1024, 5000), [40, 90, 30, 255], 5);
  await writeGroundPak(path.join(dir, 'b.pak'), k.info, read, k.block); k.close();
  assert.throws(() => checkGround({ ...j, format: 1 })); assert.throws(() => checkGround(info({ format: 2, textures: [{ ...t, over: { ...t.over, kind: 'x' } }] }))); assert.throws(() => checkGround(info({ format: 2, textures: [{ ...t, over: { ...t.over, mul: { size: 3, format: 'PF_DXT1' } } }] })));
  assert.throws(() => readGround(writeZip([{ name: 'ground.json', data: Buffer.from(JSON.stringify(j)) }, { name: 't00m.bin', data: parts['t00m.bin'] }])), /damaged/);
});

test('the downloads list: a stage of layers has its own type, which older launchers leave out', () => {
  const p = { type: 'ground-layers', id: 'ruins', name: 'Ruins', version: 1, size: 10, sha256: 'a'.repeat(64), file: 'ruins.sc6ground', disk: 100 };
  const [c] = checkCatalog({ format: 1, packs: [p] }); assert.deepEqual([c.key, c.type, c.disk], ['ground/ruins', 'ground', 100]);
  assert.equal(checkCatalog({ format: 1, packs: [{ ...p, disk: undefined }] }).length, 0);
});
