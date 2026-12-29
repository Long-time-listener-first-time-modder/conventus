// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = p => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const html = read('ui/index.html'), app = read('ui/app.js');
const opts = html.slice(html.indexOf('id="screen-options"'));
const panel = t => { const i = opts.indexOf(`data-panel="${t}"`); return opts.slice(i, opts.indexOf('class="tab-panel"', i + 1)); };

test('Options has a Sound tab between Game and Controls', () => {
  const tabs = [...opts.slice(0, opts.indexOf('tab-panel')).matchAll(/data-tab="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs, ['game', 'sound', 'controls', 'launcher', 'help', 'account', 'advanced']);
});
test('Sound tab: every control once; Game volume moved here and keeps its saved value', () => {
  const p = panel('sound');
  for (const id of ['gfx-vol', 'snd-preset', 'snd-music', 'snd-effects', 'snd-voices', 'snd-announcer', 'snd-delay', 'snd-hrtf', 'snd-profile', 'snd-find', 'snd-spread', 'snd-distance', 'snd-status']) {
    assert.match(p, new RegExp(`id="${id}"`), id); assert.equal(html.split(`id="${id}"`).length, 2, id + ' once'); }
  assert.doesNotMatch(html.slice(html.indexOf('data-panel="game"'), html.indexOf('data-panel="sound"')), /gfx-vol|game volume/i);
  assert.match(app, /localStorage\.getItem\('sc6\.gameVolume'\)/);
  for (const id of ['music', 'effects', 'voices', 'announcer']) assert.match(p, new RegExp(`id="snd-${id}" min="0" max="150" step="5"`));
  assert.match(p, /id="snd-spread" min="0" max="200" step="5"/); assert.match(p, /id="snd-distance" min="0" max="100" step="5"/);
  assert.deepEqual([...p.matchAll(/<option value="(normal|low|lowest)"/g)].map(m => m[1]), ['normal', 'low', 'lowest']);
  assert.deepEqual([...p.matchAll(/<option value="(game|competitive|music|custom)"/g)].map(m => m[1]), ['game', 'competitive', 'music', 'custom']);
});
test('the launcher sends the whole settings at the start and after every change', () => {
  assert.match(app, /S\.bridge\.send\(\{ t: 'sound', sound: gameSound\(\) \}\)/);
  assert.match(app, /function saveSound\(s\) \{[^\n]*normalizeSound\(s\)[^\n]*setItem\('sc6\.sound'[^\n]*t: 'sound', sound: s/);
  assert.match(app, /m\.t === 'sound-state'/);
});
test('3D sound without a profile opens the ear test instead of switching on', () => {
  assert.match(app, /\$\('#snd-hrtf'\)\.onchange = e => \{ if \(e\.target\.checked && !gameSound\(\)\.profile\) \{ e\.target\.checked = false; openEarTest\(\); return; \}/);
});
