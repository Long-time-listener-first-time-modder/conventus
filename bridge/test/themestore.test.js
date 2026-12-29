// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readZip, writeZip, createThemeStore } from '../src/themes.js';
import { sameName, nextVersion } from '../../ui/themes.js';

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

test('a new theme from the editor never replaces another one of the same name; editing one keeps its place', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6th-')), s = createThemeStore(dir), make = dim => ({ format: 1, name: 'My theme', values: { dim } });
  const a = s.save({ theme: make(0.1) }), b = s.save({ theme: make(0.2) }), c = s.save({ theme: make(0.3) });
  assert.deepEqual([a.id, b.id, c.id], ['my-theme', 'my-theme-v1', 'my-theme-v2']); assert.equal(b.theme.name, 'My theme v1');
  assert.equal(s.get('my-theme').values.dim, 0.1);
  assert.equal(s.save({ id: a.id, theme: make(0.5) }).id, 'my-theme'); assert.equal(s.list().length, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('overwriting the theme of the same name, only when told to: from a new theme, and by renaming another one', () => {
  const dir = tmp(), s = createThemeStore(dir), t = (name, values) => ({ name, values });
  const a = s.save({ theme: t('A', { background: 'a.png' }), assets: { 'a.png': PNG } }), b = s.save({ theme: t('B', { dim: 0.1 }) });
  assert.equal(s.save({ theme: t('B', { dim: 0.2 }), replace: b.id }).id, b.id); assert.equal(s.get(b.id).values.dim, 0.2); assert.equal(s.list().length, 2);
  const r = s.save({ id: a.id, theme: t('B', { background: 'a.png' }), replace: b.id });
  assert.ok(s.file(r.id, 'a.png'), 'it keeps its own picture'); assert.deepEqual(s.list().map(x => x.name), ['B']);
  assert.throws(() => s.save({ theme: t('C', {}), replace: 'default' })); assert.throws(() => s.save({ theme: t('C', {}), replace: '../x' }));
  const x = s.save({ theme: t('月', {}) }), y = s.save({ theme: t('火', {}) });   // different names, the same folder name
  assert.notEqual(x.id, y.id); assert.equal(y.theme.name, '火');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('same name and version numbers', () => {
  const list = [{ id: 'moon', name: 'Moon' }, { id: 'moon-v1', name: 'Moon v1' }, { id: 'moon-v9', name: 'moon V9' }, { id: 'sun', name: 'Sun v3 b' }], names = list.map(t => t.name);
  assert.equal(sameName(' moon ', list).id, 'moon'); assert.equal(sameName('Moon', list, 'moon'), null); assert.equal(sameName('', list), null); assert.equal(sameName('Moo', list), null);
  assert.equal(nextVersion('Moon', ['Moon']), 'Moon v1'); assert.equal(nextVersion('Moon', names), 'Moon v10'); assert.equal(nextVersion('Moon v1', ['Moon v1']), 'Moon v2');
  assert.equal(nextVersion('Sun', names), 'Sun v1');
  const long = 'x'.repeat(40), v1 = nextVersion(long, [long]); assert.ok(v1.length <= 40); assert.notEqual(nextVersion(long, [long, v1]), v1);
});

test('a theme folder copied in by hand is checked like an installed one (review 2026-12-21)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6th-hand-')), dir = path.join(root, 'themes');
  fs.mkdirSync(path.join(dir, 'handmade'), { recursive: true });
  fs.writeFileSync(path.join(root, 'secret.txt'), 'private');
  fs.writeFileSync(path.join(dir, 'handmade', 'theme.json'), JSON.stringify({ name: 'Hand', values: {
    background: '..' + path.sep + '..' + path.sep + 'secret.txt', dim: '"><img src=x onerror=alert(1)>',
    layout: { home: { x: '1px; background:url(https://evil.example/)' } } } }));
  try {
    const store = createThemeStore(dir), t = store.get('handmade');
    assert.ok(t, 'a theme with a name still lists');
    assert.equal(t.values.background, undefined, 'a path out of the folder');
    assert.equal(t.values.dim, undefined, 'markup in a number');
    assert.ok(!JSON.stringify(t.values.layout ?? {}).includes('url('), 'CSS in a layout value');
    assert.equal(store.file('handmade', '..' + path.sep + '..' + path.sep + 'secret.txt'), null);
    assert.equal(store.file('handmade', '../../secret.txt'), null);
    assert.ok(!store.exportZip('handmade').includes(Buffer.from('private')), 'the export carries the outside file');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
