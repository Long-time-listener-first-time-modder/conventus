import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readZip, writeZip, createThemeStore } from '../src/themes.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6themes-'));
const PNG = Buffer.from('89504e470d0a1a0a0000', 'hex');
const themeZip = (json, extra = []) => writeZip([{ name: 'theme.json', data: Buffer.from(JSON.stringify(json)) }, ...extra]);

test('zip: what writeZip packs, readZip gives back', () => {
  const entries = [{ name: 'theme.json', data: Buffer.from('{"a":1}') }, { name: 'bg.png', data: Buffer.alloc(5000, 7) }];
  const back = readZip(writeZip(entries));
  assert.deepEqual(back.map(e => e.name), ['theme.json', 'bg.png']);
  assert.deepEqual(back[1].data, entries[1].data);
});

test('zip: garbage, folders and paths are refused', () => {
  assert.throws(() => readZip(Buffer.from('not a zip')));
  assert.throws(() => readZip(writeZip([{ name: '../evil.png', data: PNG }])), /name/);
  assert.throws(() => readZip(writeZip([{ name: 'sub/x.png', data: PNG }])), /name/);
  assert.throws(() => readZip(writeZip([{ name: 'a.png', data: Buffer.alloc(100) }]), { maxTotal: 50 }), /big/);
});

test('install stores a checked theme and lists it', () => {
  const dir = tmp(), store = createThemeStore(dir);
  const r = store.install(themeZip({ name: 'Sea', author: 'Me', values: { panel: '#102030', background: 'bg.png', text: 'nope' } },
    [{ name: 'bg.png', data: PNG }, { name: 'notes.txt', data: Buffer.from('x') }]));
  assert.equal(r.id, 'sea');
  assert.ok(r.warnings.some(w => /text/.test(w)));
  assert.deepEqual(store.list().map(t => [t.id, t.name, t.author]), [['sea', 'Sea', 'Me']]);
  assert.equal(store.get('sea').values.background, 'bg.png');
  assert.ok(store.file('sea', 'bg.png'));
  assert.equal(store.file('sea', 'notes.txt'), null);          // only files the theme uses are kept
  assert.equal(store.file('sea', '../sea/theme.json'), null);
});

test('install refuses a file with no theme.json or no name', () => {
  const store = createThemeStore(tmp());
  assert.throws(() => store.install(writeZip([{ name: 'bg.png', data: PNG }])), /theme\.json/);
  assert.throws(() => store.install(themeZip({ values: {} })), /name/);
  assert.throws(() => store.install(Buffer.from('nope')));
});

test('a .sc6theme dropped into the themes folder is listed; deleting it removes the file too', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'Forest.sc6theme'), themeZip({ name: 'Forest', values: {} }));
  const store = createThemeStore(dir);
  assert.deepEqual(store.list().map(t => t.id), ['forest']);
  store.remove('forest');
  assert.deepEqual(store.list(), []);
  assert.equal(fs.existsSync(path.join(dir, 'Forest.sc6theme')), false);
});

test('save (the editor) writes values and new files, keeps files still used, and export round-trips', () => {
  const store = createThemeStore(tmp());
  const a = store.save({ theme: { name: 'Mine', values: { music: 'm.ogg', background: 'bg.png' } },
    assets: { 'm.ogg': Buffer.from('OggS'), 'bg.png': PNG } });
  assert.equal(a.id, 'mine');
  const b = store.save({ id: 'mine', theme: { name: 'Mine', values: { music: 'm.ogg', panel: '#000000' } }, assets: {} });
  assert.equal(b.id, 'mine');
  assert.ok(store.file('mine', 'm.ogg'));
  assert.equal(store.file('mine', 'bg.png'), null);
  const again = createThemeStore(tmp()).install(store.exportZip('mine'));
  assert.equal(again.theme.values.panel, 'rgba(0,0,0,1)');
  assert.equal(again.theme.values.music, 'm.ogg');
});

test('built-in ids cannot be written or removed', () => {
  const store = createThemeStore(tmp());
  assert.equal(store.install(themeZip({ name: 'Dark', values: {} })).id, 'dark-2');
  assert.throws(() => store.remove('dark'));
  assert.throws(() => store.save({ id: 'default', theme: { name: 'X', values: {} }, assets: {} }));
});
