// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { musicTrack, ownsDlc, parseDlc, readOwned } from '../src/dlc.js';
import { ROSTER } from '../../server/src/roster.js';

test('parseDlc maps owned character DLC to roster ids', () => {
  const text = ['890530\t1\tSOULCALIBUR VI - DLC1: 2B', '920850\t0\tSOULCALIBUR VI - DLC3: Cassandra', '920860\t1\tSOULCALIBUR VI - Season Pass', ''].join('\n');
  assert.deepEqual(parseDlc(text, ROSTER), ['2b']);
});

test('ownsDlc: by Steam app id; a missing list owns nothing', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dlc-')), f = path.join(d, 'sc6hook_dlc.txt');
  try {
    assert.equal(ownsDlc(d, '874341'), false);
    fs.writeFileSync(f, '874340\t1\tDLC4\n874341\t0\tSOULCALIBUR VI - DLC3: Character Creation Set A\n'); assert.equal(ownsDlc(d, '874341'), false);
    fs.writeFileSync(f, '874341\t1\tSOULCALIBUR VI - DLC3: Character Creation Set A\r\n'); assert.equal(ownsDlc(d, '874341'), true);
    assert.equal(musicTrack(d), 'soulEdge'); fs.writeFileSync(f, '874343\t1\tDLC5\n'); assert.equal(musicTrack(d), 'soulCalibur2'); fs.writeFileSync(f, '874343\t0\tDLC5\n'); assert.equal(musicTrack(d), 'main');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('empty or missing file gives known:false', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6dlc-'));
  assert.deepEqual(readOwned(dir, ROSTER), { ids: [], known: false, store: {} });
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '');
  assert.deepEqual(readOwned(dir, ROSTER), { ids: [], known: false, store: {} });
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '1\t1\tSOULCALIBUR VI - DLC6: Setsuka\n');
  assert.deepEqual(readOwned(dir, ROSTER), { ids: ['setsuka'], known: true, store: { setsuka: '1' } });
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
  assert.ok(unknown.includes('amy') && unknown.includes('inferno') && unknown.includes('haohmaru'));
});

test('a DLC list written after start-up is noticed (ownedChange)', async () => {
  const { ownedChange } = await import('../src/dlc.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6dlc-'));
  const w = { text: null };
  assert.equal(ownedChange(dir, ROSTER, w), null, 'nothing yet, nothing to send');
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '1\t1\tSOULCALIBUR VI - DLC2: 2B\n');
  assert.deepEqual(ownedChange(dir, ROSTER, w), { t: 'owned', ids: ['2b'], known: true, store: { '2b': '1' } });
  assert.equal(ownedChange(dir, ROSTER, w), null, 'unchanged: sent once');
});

test('storeIds: the Steam app id of every DLC fighter, owned or not (for the Buy pop-up)', async () => {
  const { storeIds } = await import('../src/dlc.js');
  const text = ['1162202\t0\tSOULCALIBUR VI - DLC9: Haohmaru', '874345\t1\tSOULCALIBUR VI - DLC1: Tira',
    '874341\t0\tSOULCALIBUR VI - DLC3: Character Creation Set A', '1162206\t0\tSOULCALIBUR VI - DLC13: Hwang', 'x\t0\tSOULCALIBUR VI - DLC4: Amy', ''].join('\n');
  assert.deepEqual(storeIds(text, ROSTER), { haohmaru: '1162202', hwangseo: '1162206' });
});

test("the bridge opens the store page from the game's own DLC list, never an app id from the page", async () => {
  const { Agent } = await import('../src/agent.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6dlc-'));
  fs.writeFileSync(path.join(dir, 'sc6hook_dlc.txt'), '1162202\t0\tSOULCALIBUR VI - DLC9: Haohmaru\n');
  const opened = [], a = new Agent({ modDir: dir, log: () => {}, openUrl: u => opened.push(u) });
  a.toUi = m => opened.push(m.t);
  a.openStore('haohmaru');
  a.openStore('amy');                                       // not in the list: an error, nothing opened
  a.openStore('1162202; calc');
  assert.deepEqual(opened, ['steam://store/1162202', 'error', 'error']);
});
