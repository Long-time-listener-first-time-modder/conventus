// SPDX-License-Identifier: MIT
// steamshortcut.js: Steam's binary shortcuts.vdf, read, add/update Conventus, write (installer "Add to Steam library")
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseVdf, writeVdf, addShortcut, hasShortcut, copyArt, shortcutAppId, gridFiles, SHORTCUT_NAME } from '../src/steamshortcut.js';

const EXE = 'C:\\Program Files\\Conventus\\app\\Conventus.exe';

test('the name sorts right under SOULCALIBUR VI', () => {
  assert.equal(SHORTCUT_NAME, 'SOULCALIBUR VI: Conventus Mod');
  const names = ['SOULCALIBUR VI', SHORTCUT_NAME, 'Soulstice'].sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
  assert.deepEqual(names, ['SOULCALIBUR VI', SHORTCUT_NAME, 'Soulstice']);
});

test('an empty or missing file gets one Conventus entry, and the bytes read back the same', () => {
  const buf = addShortcut(null, { exe: EXE });
  const root = parseVdf(buf);
  const list = root.shortcuts;
  assert.equal(Object.keys(list).length, 1);
  const e = list['0'];
  assert.equal(e.AppName, SHORTCUT_NAME);
  assert.equal(e.Exe, `"${EXE}"`);
  assert.equal(e.StartDir, '"C:\\Program Files\\Conventus\\app\\"');
  assert.equal(e.icon, EXE);
  assert.equal(e.appid, shortcutAppId(EXE, SHORTCUT_NAME));
  assert.ok(e.appid < 0, 'top bit set, stored as a signed int');
  assert.deepEqual(writeVdf(root), buf);
});

test('the entry gets its own icon file when there is one', () => {
  const ico = EXE.replace('.exe', '.ico');
  const old = addShortcut(null, { exe: EXE });
  assert.equal(parseVdf(addShortcut(old, { exe: EXE, icon: ico })).shortcuts['0'].icon, ico);
});

test('knows whether Conventus is in the library already', () => {
  assert.equal(hasShortcut(addShortcut(null, { exe: EXE }), EXE), true);
  assert.equal(hasShortcut(writeVdf({ shortcuts: { 0: { AppName: 'Other', Exe: '"C:\\o.exe"' } } }), EXE), false);
  assert.equal(hasShortcut(null, EXE), false);
  assert.equal(hasShortcut(Buffer.from([0, 1, 2]), EXE), false);
});

test('new artwork replaces the pictures an older version put in', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6-art-'));
  try {
    const art = path.join(dir, 'art'), config = path.join(dir, 'config'), files = gridFiles(shortcutAppId(EXE, SHORTCUT_NAME));
    fs.mkdirSync(art); fs.mkdirSync(path.join(config, 'grid'), { recursive: true });
    for (const f of Object.keys(files)) fs.writeFileSync(path.join(art, f), 'new ' + f);
    fs.writeFileSync(path.join(config, 'grid', files['cover.jpg']), 'old');
    copyArt(art, config, EXE);
    for (const [f, to] of Object.entries(files)) assert.equal(fs.readFileSync(path.join(config, 'grid', to), 'utf8'), 'new ' + f);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('other shortcuts are kept, and a second run updates instead of adding a duplicate', () => {
  const other = writeVdf({ shortcuts: { 0: { appid: -5, AppName: 'Other', Exe: '"C:\\o.exe"', tags: { 0: 'x' } } } });
  const once = addShortcut(other, { exe: EXE });
  const twice = addShortcut(once, { exe: EXE });
  const list = parseVdf(twice).shortcuts;
  assert.equal(Object.keys(list).length, 2);
  assert.equal(list['0'].AppName, 'Other');
  assert.deepEqual(list['0'].tags, { 0: 'x' });
  assert.equal(list['1'].AppName, SHORTCUT_NAME);
});

test('an old Conventus entry under another name is renamed, not doubled', () => {
  const old = writeVdf({ shortcuts: { 0: { appid: -7, AppName: 'Conventus', Exe: `"${EXE}"` } } });
  const list = parseVdf(addShortcut(old, { exe: EXE })).shortcuts;
  assert.equal(Object.keys(list).length, 1);
  assert.equal(list['0'].AppName, SHORTCUT_NAME);
});

test('a broken file is refused rather than overwritten', () => {
  assert.throws(() => addShortcut(Buffer.from([0, 1, 2]), { exe: EXE }));
});

test('artwork goes into Steam grid files named after the unsigned shortcut id', () => {
  const id = shortcutAppId(EXE, SHORTCUT_NAME) >>> 0;
  assert.deepEqual(gridFiles(shortcutAppId(EXE, SHORTCUT_NAME)), {
    'cover.jpg': `${id}p.jpg`, 'wide.jpg': `${id}.jpg`, 'hero.jpg': `${id}_hero.jpg`, 'logo.png': `${id}_logo.png`,
  });
});
