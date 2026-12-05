import test from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS, BUILTIN, parseColor, formatColor, validateTheme, themeVars, fontStack, themeId, fullValues, LIMITS }
  from '../../ui/themes.js';

test('parseColor reads hex and rgb(a), rejects anything else', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#67 5c41'), null);
  assert.deepEqual(parseColor('#675c41'), { r: 103, g: 92, b: 65, a: 1 });
  assert.deepEqual(parseColor('#675c4180'), { r: 103, g: 92, b: 65, a: 0.5 });
  assert.deepEqual(parseColor('rgba(103, 92, 65, .37)'), { r: 103, g: 92, b: 65, a: 0.37 });
  assert.deepEqual(parseColor('rgb(1,2,3)'), { r: 1, g: 2, b: 3, a: 1 });
  for (const bad of ['red', 'rgb(300,0,0)', 'rgba(1,2,3,2)', 'url(x)', 'rgb(1,2,3);}', '', null, 5]) assert.equal(parseColor(bad), null, String(bad));
});

test('formatColor writes rgba with a short alpha', () => {
  assert.equal(formatColor({ r: 103, g: 92, b: 65, a: 0.37 }), 'rgba(103,92,65,0.37)');
  assert.equal(formatColor({ r: 1, g: 2, b: 3, a: 1 }), 'rgba(1,2,3,1)');
});

test('the default theme is the in-game overlay style', () => {
  const v = fullValues(BUILTIN.default);
  assert.equal(v.panel, 'rgba(103,92,65,0.37)');
  assert.equal(v.button, 'rgba(62,55,38,0.47)');
  assert.equal(v.selected, 'rgba(196,156,72,1)');
  assert.equal(v.selectedText, 'rgba(18,14,22,1)');
  assert.equal(v.border, 'rgba(146,130,95,0.55)');
  assert.equal(v.text, 'rgba(236,230,214,1)');
  assert.equal(v.title, 'rgba(196,156,72,1)');
  assert.equal(v.font, 'game');
  assert.equal(BUILTIN.default.look, 'game');
});

test('Dark is the previous look on the crimson moon', () => {
  assert.equal(BUILTIN.dark.name, 'Dark');
  assert.equal(BUILTIN.dark.look, 'dark');
  assert.equal(fullValues(BUILTIN.dark).scene, 'crimson');
});

test('validateTheme keeps known, well-formed values and drops the rest', () => {
  const r = validateTheme({ format: 1, name: '  Sea  ', author: 'Me', values: { panel: '#10203080', text: 'javascript:1', scene: 'campfire',
    font: 'Georgia', glow: 'rgba(1,2,3,.5)', evil: 'x', background: 'bg.png' } }, { files: { 'bg.png': 1000 } });
  assert.equal(r.ok, true);
  assert.equal(r.theme.name, 'Sea');
  assert.deepEqual(r.theme.values, { panel: 'rgba(16,32,48,0.5)', scene: 'campfire', font: 'Georgia', glow: 'rgba(1,2,3,0.5)', background: 'bg.png' });
  assert.ok(r.errors.some(e => /text/.test(e)));
  assert.ok(r.errors.some(e => /evil/.test(e)));
});

test('validateTheme refuses a theme with no name, a bad file or a missing file', () => {
  assert.equal(validateTheme({ values: {} }).ok, false);
  assert.equal(validateTheme(null).ok, false);
  const missing = validateTheme({ name: 'A', values: { background: 'nope.png' } }, { files: {} });
  assert.equal(missing.theme.values.background, undefined);
  const wrongExt = validateTheme({ name: 'A', values: { music: 'a.exe' } }, { files: { 'a.exe': 10 } });
  assert.equal(wrongExt.theme.values.music, undefined);
  const path = validateTheme({ name: 'A', values: { background: '../x.png' } }, { files: { '../x.png': 10 } });
  assert.equal(path.theme.values.background, undefined);
  const big = validateTheme({ name: 'A', values: { background: 'b.png' } }, { files: { 'b.png': LIMITS.image + 1 } });
  assert.equal(big.theme.values.background, undefined);
});

test('font names are limited to plain names', () => {
  assert.match(fontStack('game'), /^'SC6 Game Serif'/);
  assert.match(fontStack('Georgia'), /^'Georgia', /);
  assert.equal(fontStack("x'; } body { display:none"), fontStack('game'));
  assert.equal(validateTheme({ name: 'A', values: { font: 'a;b' } }).theme.values.font, undefined);
});

test('themeVars maps every colour and the fonts to custom properties', () => {
  const vars = themeVars(BUILTIN.default);
  assert.equal(vars['--t-panel'], 'rgba(103,92,65,0.37)');
  assert.match(vars['--t-font'], /SC6 Game Serif/);
  for (const t of TOKENS.filter(t => t.kind === 'color')) assert.ok(vars['--t-' + t.key], t.key);
  assert.equal(vars['--t-dim'], String(fullValues(BUILTIN.default).dim));
});

test('themeId makes a safe folder name', () => {
  assert.equal(themeId('Sea Breeze!'), 'sea-breeze');
  assert.equal(themeId('../..'), 'theme');
  assert.equal(themeId('Default'), 'default-2');
  assert.equal(themeId('dark'), 'dark-2');
});

import { nextSwatch, colorHex, fromHex, SWATCHES } from '../../ui/themes.js';
test('colour helpers for the editor: hex for the colour field, alpha kept, d-pad cycles swatches', () => {
  assert.equal(colorHex('rgba(103,92,65,0.37)'), '#675c41');
  assert.equal(fromHex('#675c41', 0.37), 'rgba(103,92,65,0.37)');
  assert.equal(nextSwatch(SWATCHES[0], 1), fromHex(colorHex(SWATCHES[1]), 1));
  assert.equal(nextSwatch(SWATCHES[0], -1), fromHex(colorHex(SWATCHES.at(-1)), 1));
  const a = nextSwatch('rgba(1,2,3,0.5)', 1);
  assert.match(a, /,0\.5\)$/);                                       // a colour not in the list: the nearest one's neighbour, same alpha
  assert.ok(SWATCHES.includes(fromHex(colorHex(a), 1)));
});
