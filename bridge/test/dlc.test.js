import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDlc, readOwned } from '../src/dlc.js';
import { ROSTER } from '../../server/src/roster.js';

test('parseDlc maps owned character DLC to roster ids', () => {
  const text = ['890530\t1\tSOULCALIBUR VI - DLC1: 2B', '920850\t0\tSOULCALIBUR VI - DLC3: Cassandra', '920860\t1\tSOULCALIBUR VI - Season Pass', ''].join('\n');
  assert.deepEqual(parseDlc(text, ROSTER), ['2b']);
});

test('empty or missing file gives known:false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6dlc-'));
  assert.deepEqual(readOwned(dir, ROSTER), { ids: [], known: false });
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '');
  assert.deepEqual(readOwned(dir, ROSTER), { ids: [], known: false });
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '1\t1\tSOULCALIBUR VI - DLC6: Setsuka\n');
  assert.deepEqual(readOwned(dir, ROSTER), { ids: ['setsuka'], known: true });
});

test('Steam DLC names that shorten the fighter name still match (DLC13: Hwang = Hwangseo)', () => {
  const text = '1162206\t1\tSOULCALIBUR VI - DLC13: Hwang\n874345\t1\tSOULCALIBUR VI - DLC1: Tira\n874341\t1\tSOULCALIBUR VI - DLC3: Character Creation Set A\n';
  assert.deepEqual(parseDlc(text, ROSTER), ['hwangseo']);
});

test('overlay fighter list follows the same rules as the server (Purist: no Inferno; unowned DLC out; no game id out)', async () => {
  const { pickable } = await import('../src/dlc.js');
  const ids = o => pickable(ROSTER, o).map(c => c.id);
  const purist = ids({ mode: 'ranked', ladder: 'purist', owned: { ids: ['2b'], known: true } });
  assert.ok(!purist.includes('inferno'));
  assert.ok(purist.includes('2b') && !purist.includes('amy') && !purist.includes('haohmaru'));
  assert.ok(ids({ mode: 'ranked', ladder: 'nhb', owned: { ids: [], known: true } }).includes('inferno'));
  const unknown = ids({ mode: 'casual', owned: { ids: [], known: false } });
  assert.ok(unknown.includes('amy') && unknown.includes('inferno') && !unknown.includes('haohmaru'));
});

test('a DLC list written after start-up is noticed (ownedChange)', async () => {
  const { ownedChange } = await import('../src/dlc.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6dlc-'));
  const w = { text: null };
  assert.equal(ownedChange(dir, ROSTER, w), null, 'nothing yet, nothing to send');
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '1\t1\tSOULCALIBUR VI - DLC2: 2B\n');
  assert.deepEqual(ownedChange(dir, ROSTER, w), { t: 'owned', ids: ['2b'], known: true });
  assert.equal(ownedChange(dir, ROSTER, w), null, 'unchanged: sent once');
});
