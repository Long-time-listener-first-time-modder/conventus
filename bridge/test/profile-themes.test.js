// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROFILE_THEMES, themeOf, themeFile, readThemeJson, themeVars, myThemeNumber, fitSize } from '../../ui/profile-themes.js';
import { installProfilePage } from '../../ui/profile-page.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ui = path.join(root, 'ui');

test('16 themes numbered 1-16, each with its files, and profile.json says the same number and name', () => {
  assert.equal(PROFILE_THEMES.length, 16);
  assert.deepEqual(PROFILE_THEMES.map(t => t.n), Array.from({ length: 16 }, (_, i) => i + 1));
  assert.equal(new Set(PROFILE_THEMES.map(t => t.id)).size, 16);
  for (const t of PROFILE_THEMES) {
    for (const f of ['profile.json', 'banner.png', 'plate.png', 'background.jpg']) assert.ok(fs.existsSync(path.join(ui, themeFile(t, f))), `${t.id}/${f}`);
    const j = JSON.parse(fs.readFileSync(path.join(ui, themeFile(t, 'profile.json')), 'utf8'));
    assert.equal(j.number, t.n, t.id); assert.equal(j.id, t.id); assert.equal(j.name, t.name);
    const r = readThemeJson(j);
    assert.equal(Object.keys(r.colors).length, 7, `${t.id}: every colour is a plain colour value`);
  }
  const folders = fs.readdirSync(path.join(ui, 'profile-themes')).filter(d => fs.statSync(path.join(ui, 'profile-themes', d)).isDirectory()).sort();
  assert.deepEqual(folders, PROFILE_THEMES.map(t => t.id).sort(), 'no theme folder without a number');
});

test('the lobby server has the same number table (rust-server/core/src/profile_themes.rs)', () => {
  const rs = fs.readFileSync(path.join(root, 'rust-server', 'core', 'src', 'profile_themes.rs'), 'utf8');
  const pairs = [...rs.matchAll(/\((\d+),\s*"([a-z0-9-]+)"\)/g)].map(m => [Number(m[1]), m[2]]);
  assert.deepEqual(pairs, PROFILE_THEMES.map(t => [t.n, t.id]));
});

test('themeOf: numbers 1-16 (or their digits) give a theme; 0, null, unknown or odd values are the plain look', () => {
  assert.equal(themeOf(7).id, 'crest-amber');
  assert.equal(themeOf('16').id, 'hunters-leather');
  for (const v of [0, null, undefined, 17, 999, -1, 1.5, 'crest-amber', {}, [], NaN, true]) assert.equal(themeOf(v), null, String(v));
});

test('readThemeJson keeps only plain colours and a name area inside the banner', () => {
  const r = readThemeJson({ colors: { name: '#fff', accent: 'rgba(1,2,3,0.5)', text: 'red;background:url(x)', panel: 'url(evil)', bogus: '#000' }, nameArea: { x: 5, w: 3 } });
  assert.deepEqual(r.colors, { name: '#fff', accent: 'rgba(1,2,3,0.5)' });
  assert.ok(r.nameArea.x >= 0 && r.nameArea.x + r.nameArea.w <= 1);
  assert.deepEqual(readThemeJson(null).nameArea, { x: 0.06, w: 0.88 });
  assert.deepEqual(themeVars({ nameOutline: '#000', accent: '#111', evil: '#222' }), { '--pp-name-outline': '#000', '--pp-accent': '#111' });
});

test('my theme: the number the server keeps wins; otherwise the one saved on this PC (an older lobby server)', () => {
  assert.equal(myThemeNumber({ profileTheme: 4 }, 9), 4);
  assert.equal(myThemeNumber({ profileTheme: null }, 9), 9);
  assert.equal(myThemeNumber({}, 9), 9);
  assert.equal(myThemeNumber({}, 0), 0);
  assert.equal(myThemeNumber({ profileTheme: 99 }, 9), 0, 'a number this launcher does not know: plain');
});

test('fitSize: the biggest size that fits', () => {
  assert.equal(fitSize(40, 9, s => s <= 23), 23);
  assert.equal(fitSize(40, 9, () => false), 9);
});

test('the profile page module loads (installProfilePage is a function)', () => {
  assert.equal(typeof installProfilePage, 'function');
});
