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

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6ground-'));
const P = 'SoulcaliburVI/Content/Stage/STG010/BGBase/Textures/T_Soil_BC', M = 'SoulcaliburVI/Content/Stage/STG010/Meshes/MI_top';
const pixels = (format, size) => crypto.createHash('shake256', { outputLength: blockBytes(format, size) }).update(format + size).digest();
const info = over => ({ format: 1, stage: 'desert', name: 'Desert', textures: [{ path: P, size: 1024, format: 'PF_DXT1', file: 't00.bin' }], ...over });

test('ground.json: only stage textures in known formats', () => {
  assert.equal(checkGround(info()).textures.length, 1);
  const t = over => info({ textures: [{ ...info().textures[0], ...over }] });
  for (const bad of [t({ path: 'SoulcaliburVI/Content/Chara/X' }), t({ path: 'SoulcaliburVI/Content/Stage/../../x/y' }), t({ size: 1000 }), t({ format: 'PF_BC7' }), t({ file: '../x.bin' }),
    t({ like: P + 'longer' }), info({ stage: '../x' }), info({ format: 2 }), info({ textures: [] }), info({ renames: [{ path: M, from: 'aaaa', to: 'aaaaa' }] }), null]) assert.throws(() => checkGround(bad));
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
