// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFonts, installedFonts, serveFonts } from '../src/fonts.js';
import { createThemeStore } from '../src/themes.js';
import { validateTheme, themeVars, fontStack, THEME_FONT } from '../../ui/themes.js';

const TTF = Buffer.concat([Buffer.from('00010000', 'hex'), Buffer.alloc(60, 1)]);

test("this PC's fonts: sorted, each once, only names a theme can keep; sharing follows the font's own flag", () => {
  const l = parseFonts("Verdana\tEditable\tC:\\v.ttf\r\nArial\tInstallable\tC:\\a.TTF\r\nArial\tEditable\tx\r\nMOON GET!\tInstallable\tC:\\m.otf\r\n游ゴシック\tInstallable\tC:\\y.ttc\r\nBad'; } x\tInstallable\tC:\\b.ttf\r\n\r\n");
  assert.deepEqual(Object.fromEntries(l.map(f => [f.name, f.share])), { Arial: true, 'MOON GET!': true, Verdana: false, '游ゴシック': false }); assert.equal(l[0].name, 'Arial');
  for (const { name: font } of l) { assert.equal(validateTheme({ name: 'T', values: { font } }).theme.values.font, font); assert.ok(fontStack(font).startsWith(`'${font}', `)); }
  for (const bad of ["a'b", 'a"b', 'a;b', 'a\\b', 'a}b', 'a)b', '']) assert.equal(validateTheme({ name: 'T', values: { font: bad } }).theme.values.font, undefined, bad);
});

test('fonts: Windows is asked once, and again only after it gave nothing', async () => {
  let n = 0; const none = (c, a, o, cb) => { n++; cb(new Error('x'), ''); }, some = (c, a, o, cb) => { n++; cb(null, 'Arial\tEditable\ta.ttf\n'); };
  assert.deepEqual(await installedFonts(none), []);
  assert.equal((await installedFonts(some))[0].name, 'Arial'); assert.equal((await installedFonts(some)).length, 1);
  assert.equal(n, 2);
});

test('/fonts: the page gets no file paths, and only a font that may be shared as a file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6font-')), file = path.join(dir, 'f.ttf'); fs.writeFileSync(file, TTF);
  const fonts = async () => [{ name: 'Free', share: true, file }, { name: 'Closed', share: false, file }];
  const ask = async p => { const r = { writeHead(c, h) { r.code = c; r.head = h; }, end(b) { r.body = b; } }; await serveFonts(r, new URL(p, 'http://x'), fonts); return r; };
  assert.deepEqual(JSON.parse((await ask('/fonts.json')).body), [{ name: 'Free', share: true }, { name: 'Closed', share: false }]);
  const ok = await ask('/fonts/file?name=Free'); assert.equal(ok.code, 200); assert.equal(ok.head['X-Font-Ext'], 'ttf'); assert.ok(ok.body.equals(TTF));
  for (const n of ['Closed', 'Nope', '..%5Cf.ttf', '']) assert.equal((await ask(`/fonts/file?name=${n}`)).code, 404, n);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a theme carries its font file to another PC, and a file that is not a font is left out', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6font-')), a = tmp(), b = tmp(), mine = createThemeStore(a), theirs = createThemeStore(b);
  const { id } = mine.save({ theme: { name: 'Moon', values: { font: 'MOON GET!', fontFile: 'fontFile.ttf' } }, assets: { 'fontFile.ttf': TTF } });
  const got = theirs.install(mine.exportZip(id));
  assert.deepEqual(got.theme.values, { font: 'MOON GET!', fontFile: 'fontFile.ttf' }); assert.deepEqual(got.warnings, []);
  assert.ok(fs.readFileSync(theirs.file(got.id, 'fontFile.ttf')).equals(TTF));
  assert.ok(themeVars(got.theme)['--t-font'].startsWith(`'${THEME_FONT}', 'MOON GET!', `));
  const bad = mine.save({ theme: { name: 'Bad', values: { fontFile: 'fontFile.ttf' } }, assets: { 'fontFile.ttf': Buffer.from('MZ this is a program') } });
  assert.equal(bad.theme.values.fontFile, undefined); assert.match(bad.warnings.join(), /not a font/);
  assert.equal(mine.file(bad.id, 'fontFile.ttf'), null);
  for (const d of [a, b]) fs.rmSync(d, { recursive: true, force: true });
});
