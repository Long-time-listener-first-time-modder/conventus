// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Agent } from '../src/agent.js';
import { createThemeStore, readSave } from '../src/themes.js';
import { TOKENS, EDITOR_TABS, editorTab, nearestVideo, themeVars, marksOn, isVideo, validateTheme } from '../../ui/themes.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6vid-'));
const MP4 = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypisom'), Buffer.alloc(5 << 20, 7)]);

test('the background video nearest to the window is played', () => {
  const all = { video16: 'a.mp4', video21: 'b.mp4', video48: 'c.mp4' };
  assert.equal(nearestVideo(all, 2560 / 1440), 'video16'); assert.equal(nearestVideo(all, 3440 / 1440), 'video21'); assert.equal(nearestVideo(all, 7680 / 1440), 'video48');
  assert.equal(nearestVideo({ video16: 'a.mp4' }, 5.33), 'video16'); assert.equal(nearestVideo({}, 1.78), null);
});

test('a theme takes its video to another PC; a file that is not a video is left out', () => {
  const a = tmp(), b = tmp(), s = createThemeStore(a);
  const head = Buffer.from(JSON.stringify({ id: null, theme: { name: 'Film', values: { scene: 'video', video21: 'video21.mp4' } }, assets: [{ name: 'video21.mp4', size: MP4.length }] }));
  const n = Buffer.alloc(4); n.writeUInt32LE(head.length); const body = Buffer.concat([n, head, MP4]);
  const { id } = s.save(readSave(body)), zip = s.exportZip(id), o = createThemeStore(b), got = o.install(zip);
  assert.ok(zip.length >= MP4.length, 'stored, not squeezed'); assert.deepEqual(got.theme.values, { scene: 'video', video21: 'video21.mp4' });
  assert.ok(fs.readFileSync(o.file(got.id, 'video21.mp4')).equals(MP4));
  assert.equal(s.save({ theme: { name: 'Bad', values: { video16: 'video16.mp4' } }, assets: { 'video16.mp4': Buffer.alloc(64, 1) } }).theme.values.video16, undefined);
  for (const bad of [Buffer.alloc(2), body.subarray(0, 30), body.subarray(0, body.length - 1)]) assert.throws(() => readSave(bad));
  assert.ok(isVideo(Buffer.from('1a45dfa30000000000000000', 'hex')));
  for (const d of [a, b]) fs.rmSync(d, { recursive: true, force: true });
});

test('a video is served in pieces, and a bad range is refused', () => {
  const dir = tmp(), themes = createThemeStore(dir); themes.save({ theme: { name: 'Film', values: { video16: 'video16.mp4' } }, assets: { 'video16.mp4': MP4 } });
  const ask = range => {
    const r = { writeHead(c, h) { r.code = c; r.head = h; }, end(b) { r.body = b; } };
    Agent.prototype.serveThemes.call({ themes }, { method: 'GET', headers: { range } }, r, new URL('http://x/themes/film/video16.mp4')); return r;
  };
  const a = ask('bytes=0-'); assert.equal(a.code, 206); assert.equal(a.body.length, 4 << 20);
  assert.equal(a.head['Content-Range'], `bytes 0-${(4 << 20) - 1}/${MP4.length}`); assert.equal(a.head['Content-Type'], 'video/mp4');
  const b = ask(`bytes=${4 << 20}-`); assert.ok(Buffer.concat([a.body, b.body]).equals(MP4));
  assert.equal(ask('bytes=4-7').body.toString(), 'ftyp'); assert.equal(ask(`bytes=${MP4.length}-`).code, 416);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('shapes: the default look is unchanged, others set a corner; marks only on square panels', () => {
  const v = values => themeVars({ values }), d = v({});
  assert.equal(d['--t-borderW'], '1px'); assert.equal(d['--t-panelR'], '0px'); assert.equal(d['--t-buttonR'], '0px');
  assert.equal(d['--t-buttonClip'], 'polygon(8px 0, 100% 0, calc(100% - 8px) 100%, 0 100%)'); assert.equal(d['--t-itemClip'], 'polygon(16px 0, 100% 0, calc(100% - 16px) 100%, 0 100%)');
  const c = v({ panelShape: 'cut', panelCorner: 20, buttonShape: 'pointed' });
  assert.deepEqual([c['--t-panelR'], c['--t-panelK'], c['--t-buttonR'], c['--t-buttonK'], c['--t-buttonClip']], ['20px', 'bevel', '999px', 'bevel', 'none']);
  assert.equal(marksOn({ values: {} }), true); assert.equal(marksOn({ values: { panelShape: 'cut' } }), false); assert.equal(marksOn({ values: { cornerMarks: 'off' } }), false);
  assert.deepEqual(validateTheme({ name: 'T', values: { panelShape: 'star', borderWidth: 99 } }).theme.values, {});
});

test('every setting is on one of the editor tabs, and no tab is empty', () => {
  const ids = EDITOR_TABS.map(([id]) => id);
  for (const t of TOKENS) assert.ok(ids.includes(editorTab(t)), t.key);
  for (const id of ids) assert.ok(TOKENS.some(t => editorTab(t) === id), id);
});

test('installing a theme whose name is taken: reported, then overwritten, renamed or numbered; a dropped file never overwrites', () => {
  const a = tmp(), b = tmp(), s = createThemeStore(a), o = createThemeStore(b);
  const zip = o.exportZip(o.save({ theme: { name: 'Moon', values: { dim: 0.5 } } }).id);
  assert.equal(s.clash(zip), null);
  const mine = s.save({ theme: { name: 'moon', values: { dim: 0.1 } } });
  assert.deepEqual(s.clash(zip), { name: 'moon', versioned: 'Moon v1' }); assert.equal(s.clash(zip, 'Star'), null); assert.equal(s.clash(zip, ' MOON ').name, 'moon');
  assert.equal(s.install(zip, { name: 'Star' }).theme.name, 'Star'); assert.equal(s.get(mine.id).values.dim, 0.1);
  assert.equal(s.install(zip).theme.name, 'Moon v1'); assert.equal(s.list().length, 3);
  assert.equal(s.install(zip, { replace: true }).id, mine.id); assert.equal(s.get(mine.id).values.dim, 0.5); assert.equal(s.list().length, 3);
  assert.throws(() => s.install(zip, { name: '  ' }), /name/);
  fs.writeFileSync(path.join(a, 'drop.sc6theme'), zip);
  assert.ok(s.list().some(t => t.name === 'Moon v2')); assert.equal(s.list().length, 4);
  for (const d of [a, b]) fs.rmSync(d, { recursive: true, force: true });
});

test('who a theme is by: a new one is mine, another maker keeps the name and I am the editor, my own stays mine', async () => {
  const { credits } = await import('../../ui/themes.js');
  assert.deepEqual(credits({ isNew: true, typed: 'x' }, 'Ann'), { author: 'Ann' });
  assert.deepEqual(credits({ isNew: true, typed: ' Bob ' }, null), { author: 'Bob' });
  assert.deepEqual(credits({ isNew: false, author: 'Bob' }, 'Ann'), { author: 'Bob', editedBy: 'Ann' });
  assert.deepEqual(credits({ isNew: false, author: 'Bob', editedBy: 'Cy' }, 'Ann'), { author: 'Bob', editedBy: 'Ann' });
  assert.deepEqual(credits({ isNew: false, author: 'Ann', editedBy: 'Cy' }, 'Ann'), { author: 'Ann', editedBy: 'Cy' });
  assert.deepEqual(credits({ isNew: false, author: 'Ann' }, 'Ann'), { author: 'Ann' });
  assert.deepEqual(credits({ isNew: false, author: 'Bob' }, null), { author: 'Bob' });
  assert.deepEqual(credits({ isNew: false, author: '' }, 'Ann'), { author: 'Ann' });
  assert.equal(validateTheme({ name: 'T', author: 'Bob', editedBy: 'Ann', values: {} }).theme.editedBy, 'Ann');
  assert.equal(validateTheme({ name: 'T', author: 'Bob', editedBy: 'Bob', values: {} }).theme.editedBy, undefined);
});

test('layouts: only known screens and blocks, sane numbers; the CSS moves and sizes them', async () => {
  const { cleanLayout, layoutCss, LAYOUT } = await import('../../ui/themes.js');
  const l = cleanLayout({ home: { menu: { x: 10.04, y: -5, w: 40, h: 80 }, nope: { x: 1, y: 1 }, profile: { x: 200, y: 0 } }, mars: { a: { x: 1, y: 1 } }, match: { vs: { x: 0, y: 3, w: 1, h: 50 } } });
  assert.deepEqual(l, { home: { menu: { x: 10, y: -5, w: 40, h: 80 } }, match: { vs: { x: 0, y: 3 } } });
  assert.equal(cleanLayout({ home: {} }), undefined); assert.equal(cleanLayout([]), undefined);
  const css = layoutCss(l);
  assert.match(css, /#screen-home \.menu \{ translate: 10vw -5vh; width: 40vw !important; height: 80vh !important;/);
  assert.match(css, /#screen-match \.vs-mid \{ translate: 0vw 3vh; \}/); assert.equal(layoutCss(undefined), '');
  for (const [, , blocks] of LAYOUT) for (const [, , sel] of blocks) assert.doesNotMatch(sel, /[{}<]/);
  assert.deepEqual(validateTheme({ name: 'T', values: { layout: { home: { menu: { x: 1, y: 2 } } } } }).theme.values.layout, { home: { menu: { x: 1, y: 2 } } });
});
