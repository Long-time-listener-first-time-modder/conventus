// SPDX-License-Identifier: MIT
// Customized Nightmare's claw (src/clawfix.js), with made-up skeletons and a stand-in game.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { clawBody, clawFiles, clawMethods, CLAW_FILE, BODY_FILE, ARM_FILE, PARTS } from '../src/clawfix.js';
import { openPak } from '../src/gameart/pak.js';

const C = 'SoulcaliburVI/Content/', enc = s => Buffer.from([...s].map(c => c.charCodeAt(0) + 0x40));
/** bones: [name, x] -> a skeleton file as the game writes it */
const skeleton = bones => {
  const n = bones.length, mats = 0x20 + 0x70 * n, names = mats + 64 * n, b = Buffer.alloc(names); let at = names; const tail = [];
  b.write('NMD\x03', 'latin1'); b.writeUInt16LE(n, 10); b.writeUInt32LE(mats, 0x10); b.writeUInt32LE(names, 0x14);
  bones.forEach(([name, x], i) => { b.writeFloatLE(x, 0x20 + 0x70 * i + 0x10); b.writeUInt32LE(at, 0x20 + 0x70 * i + 0x30); b.writeFloatLE(-x, mats + 64 * i); const t = Buffer.concat([enc(name), Buffer.from('@')]); tail.push(t); at += t.length; });
  return Buffer.concat([b, ...tail]);
};
const FINGERS = ['OYA3_R', 'OYA2_R', 'OYA1_R', 'HITO3_R', 'HITO2_R', 'HITO1_R', 'NAKA3_R', 'NAKA2_R', 'NAKA1_R', 'OYA3_R__prot_x50'];
const body = skeleton([['TE_R', 1], ...FINGERS.map(f => [f, 2]), ['OYA2_L', 3], ['KUSU2_R', 4]]), arm = skeleton([['KUSU2_R', 9], ['OYA2_L', 9], ...FINGERS.map(f => [f, 9]), ['TE_R', 9]]);
const pos = (b, i) => b.readFloatLE(0x20 + 0x70 * i + 0x10), mat = (b, i) => b.readFloatLE(b.readUInt32LE(0x10) + 64 * i);

test('the shared body gets the claw\'s thumb, index and middle finger, nothing else', () => {
  const own = Buffer.from(body), out = clawBody(body, arm);
  assert.deepEqual(Array.from({ length: 13 }, (_, i) => pos(out, i)), [1, ...FINGERS.map(() => 9), 3, 4]);
  assert.deepEqual(Array.from({ length: 13 }, (_, i) => mat(out, i)), [-1, ...FINGERS.map(() => -9), -3, -4]);
  assert.equal(out.length, own.length); assert.deepEqual(body, own, 'the game\'s own bytes are not touched');
  assert.throws(() => clawBody(Buffer.alloc(10), arm)); assert.throws(() => clawBody(body, skeleton([['TE_R', 1]])), /finger/);
});

const uexp = Buffer.from('..' + ARM_FILE.replace(C, '') + '\0..');
const game = { [BODY_FILE]: body, [ARM_FILE]: arm };
for (const p of PARTS) { game[p + '.uasset'] = Buffer.from('names ' + p); game[p + '.uexp'] = uexp; }

test('only Nightmare\'s two claw arms point to the new body, which the game sorts with its shared bodies', () => {
  const files = clawFiles(p => game[p] ?? null), by = Object.fromEntries(files.map(f => [f.name, f.data]));
  assert.deepEqual(Object.keys(by).sort(), [CLAW_FILE, ...PARTS.flatMap(p => [p + '.uasset', p + '.uexp'])].sort());
  assert.ok(CLAW_FILE.includes(BODY_FILE) && CLAW_FILE !== BODY_FILE, 'the game looks for the shared body\'s path inside the name');
  for (const p of PARTS) { assert.equal(by[p + '.uexp'].length, uexp.length); assert.ok(by[p + '.uexp'].includes(CLAW_FILE.replace(C, ''))); assert.ok(!by[p + '.uexp'].includes(ARM_FILE.replace(C, ''))); }
  assert.throws(() => clawFiles(p => (p === ARM_FILE ? null : game[p])), /missing/);
});

const rig = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6-claw-')), lines = [];
  const a = { gameDir: path.join(dir, 'game'), clawFix: path.join(dir, 'data', 'claw.json'), log: l => lines.push(l), lines, opened: 0, stamp: 'v1', clawStampFn: () => a.stamp, files: game,
    openGameFn: () => { a.opened++; return { file: p => a.files[p] ?? null, close() {} }; } };
  a.clawResult = crypto.createHash('sha256').update(Buffer.concat(clawFiles(p => game[p]).map(f => f.data))).digest('hex');
  return Object.assign(a, clawMethods);
};

test('the pak is made once, again after a game update, and put right when it was changed', () => {
  const a = rig(); a.clawPrepare(); a.clawPrepare(); assert.equal(a.opened, 1);
  const pk = openPak(a.clawPakPath(), null); assert.deepEqual(pk.read(CLAW_FILE), clawBody(body, arm)); assert.equal(pk.entries.size, 5); pk.close();
  a.stamp = 'v2'; a.clawPrepare(); assert.equal(a.opened, 2);
  fs.appendFileSync(a.clawPakPath(), 'x'); a.clawPrepare(); assert.equal(a.opened, 3);
});

test('other game files than the known ones: no pak, and the game still starts', () => {
  const a = rig(); a.clawPrepare(); assert.ok(fs.existsSync(a.clawPakPath()));
  a.stamp = 'v2'; a.clawResult = 'other'; a.clawPrepare(); assert.equal(fs.existsSync(a.clawPakPath()), false); assert.match(a.lines.at(-1), /claw/);
  const b = rig(); b.clawFix = undefined; b.clawPrepare(); assert.equal(b.opened, 0, 'a launcher without a game leaves it alone');
});
