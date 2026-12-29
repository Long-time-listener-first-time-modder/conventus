// SPDX-License-Identifier: MIT
// Ring outs on Ruins of the Creators (src/ringedge.js), with a made-up edge file and a stand-in game.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { openSides, ringEdgeMethods, EDGE_FILE } from '../src/ringedge.js';
import { openPak } from '../src/gameart/pak.js';

const tri = (kind, pts, d) => { const b = Buffer.alloc(64); pts.forEach((p, i) => { p.forEach((v, k) => b.writeFloatLE(v, i * 16 + k * 4)); b.writeUInt32LE(i ? 0xffffffff : kind, i * 16 + 12); }); b.writeFloatLE(d, 60); return b; };
const wall = (x, z1, z2, kind = 0x300003c1) => tri(kind, [[x, 11.5, z1], [x, -5, z1], [x, -5, z2]], 9.75);
const edgeFile = () => {
  const tris = [wall(-9.75, -4.6, 4.6), wall(9.75, -4.6, 4.6), tri(0x300003c1, [[-4.4, 11.5, -9.8], [-4.4, -5, -9.8], [4.4, -5, -9.8]], 9.8),
    wall(9.75, -4.6, 4.6, 0x30000001), tri(0x300003c0, [[-15, -3, -15], [15, -3, 15], [15, -3, -15]], 3)];
  const head = Buffer.alloc(0x40); head.write('05014e4d', 'hex'); head.writeUInt32LE(tris.length, 0x2c);
  return Buffer.concat([head, ...tris]);
};
const kinds = b => Array.from({ length: 5 }, (_, i) => b.readUInt32LE(0x40 + i * 64 + 12).toString(16));

test('the left and right sides open, the stairs side and solid walls stay, the ground plane goes just under the floor', () => {
  const own = edgeFile(), out = openSides(own);
  assert.deepEqual(kinds(out), ['300003a1', '300003a1', '300003c1', '30000001', '300003a0']);
  assert.equal(out.readFloatLE(0x40 + 4 * 64 + 4), -0.5); assert.equal(out.readFloatLE(0x40 + 4 * 64 + 60), 0.5);
  assert.equal(out.length, own.length); assert.deepEqual(kinds(own)[0], '300003c1', 'the game\'s own bytes are not touched');
  assert.throws(() => openSides(Buffer.alloc(10))); assert.throws(() => openSides(Buffer.alloc(400)));
});

const rig = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6-edge-')), log = [];
  const a = { modDir: dir, gameDir: path.join(dir, 'game'), ringEdges: path.join(dir, 'data', 'ring-edge.json'), log: l => log.push(l), opened: 0, own: edgeFile(), stamp: 'v1', edgeStampFn: () => a.stamp,
    openGameFn: () => { a.opened++; return { file: p => (p === 'SoulcaliburVI/Content/Battle/stage/STG013_Hit.hit' ? a.own : null), close() {} }; }, stagesList: () => [{ code: 'STG001' }, { code: 'STG013' }] };
  a.edgeResult = crypto.createHash('sha256').update(openSides(a.own)).digest('hex');
  return Object.assign(a, ringEdgeMethods, { lines: log });
};
const codes = a => a.onlineStages().map(s => s.code);

test('the pak is made from the game\'s own file once, again after a game update, and put right when it was changed', () => {
  const a = rig(); a.edgePrepare(); a.edgePrepare(); assert.equal(a.opened, 1);
  const pk = openPak(a.edgePakPath(), null); assert.deepEqual(pk.read(EDGE_FILE), openSides(a.own)); assert.deepEqual([...pk.entries.keys()], [EDGE_FILE], 'the game\'s own file is not replaced'); pk.close();
  assert.ok(fs.existsSync(path.join(a.modDir, 'sc6probe_edge_on.txt')));
  a.stamp = 'v2'; a.edgePrepare(); assert.equal(a.opened, 2);
  fs.appendFileSync(a.edgePakPath(), 'x'); assert.equal(a.edgeOnDisk(), false); a.edgePrepare(); assert.equal(a.opened, 3); assert.equal(a.edgeOnDisk(), true);
});

test('another edge file than the known one: no pak, and the stage is not offered online', () => {
  const a = rig(); a.edgeResult = 'other'; a.edgePrepare();
  assert.equal(fs.existsSync(a.edgePakPath()), false); assert.equal(fs.existsSync(path.join(a.modDir, 'sc6probe_edge_on.txt')), false); assert.equal(a.edgeLoaded({ startMs: Date.now() }), false); assert.deepEqual(codes(a), ['STG001']);
  assert.match(a.lines.at(-1), /keeps its closed edges/);
});

test('online only while the running game says that it uses the open sides', () => {
  const a = rig(), f = path.join(a.modDir, 'sc6probe_edge.txt'); a.edgePrepare();
  assert.equal(a.edgeLoaded({ startMs: 1000 }), false); assert.deepEqual(codes(a), ['STG001']);
  fs.writeFileSync(f, 'open'); const at = fs.statSync(f).mtimeMs;
  assert.equal(a.edgeLoaded({ startMs: at - 20000 }), true, 'a change'); assert.equal(a.edgeLoaded({ startMs: at - 20000 }), false, 'no change'); assert.deepEqual(codes(a), ['STG001', 'STG013']);
  a.edgeLoaded({ startMs: at + 60000 }); assert.deepEqual(codes(a), ['STG001'], 'the file is from an earlier run');
});

test('the mod: Character Creation keeps the game\'s own edges, every other scene gets the open ones', () => {
  const lua = fs.readFileSync(new URL('../../game/ue4ss/SC6NetplayProbe/Scripts/main.lua', import.meta.url), 'utf8'), at = lua.indexOf("-- Ruins of the Creators' ring-out sides"); assert.ok(at > 0);
  const b = lua.slice(at, lua.indexOf('-- ---------- test bots', at));
  assert.match(b, /scene:find\("\^Creation"\) and OWN or OPEN/); assert.ok(b.includes(EDGE_FILE.replace('SoulcaliburVI/Content/', ''))); assert.match(b, /keepLoaded\(list\)/);
  // the gulls come from Gairyu Isle: loaded here and dropped again, that stage stops the game (MODLOG 2026-12-27)
  const g = lua.slice(lua.indexOf('local GULLS ='), at); assert.match(g, /if not keepLoaded\(\) then error/); assert.match(g, /BP_Seagull_C", GULLS \.\. "BP_ReservableTargetPoint\.BP_ReservableTargetPoint_C", FLOCK \}\) do local o = StaticFindObject\(p\); if valid\(o\) then keepLoaded\(o\)/);
});
