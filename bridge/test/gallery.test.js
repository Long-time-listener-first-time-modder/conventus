// SPDX-License-Identifier: MIT
// The picture gallery for health bars and themes (ui/gallery.js): what each tile shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tilesHtml, themeTiles, MORE } from '../../ui/gallery.js';
import { barsPicture, barsTiles } from '../../ui/healthbars.js';

const game = { state: 'ready', pictures: ['CockpitBase', 'VitalGauge', 'TimeBase'].map(name => ({ name, png: name + '.png', w: 10, h: 10 })) };

test('tilesHtml: names are escaped, the one in use says so, Get more is the last tile', () => {
  const h = tilesHtml([{ id: '', name: "The game's own" }, { id: 'x', name: '<b>x', sub: 'by <i>', inUse: true }], true);
  assert.ok(!h.includes('<b>x') && !h.includes('<i>'));
  assert.match(h, /data-tile="x"[^]*In use/);
  assert.equal(h.match(/In use/g).length, 1);
  assert.ok(h.lastIndexOf('data-tile') === h.indexOf(`data-tile="${MORE}"`));
  assert.ok(!tilesHtml([], false).includes(MORE));
});

test('barsPicture: the pack\'s own preview, else its pictures laid out like the fight, with the game\'s where it has none', () => {
  assert.match(barsPicture({ game }, 'neon', { preview: 'p.png', pictures: {} }, 7), /<img[^>]*src="\/healthbars\/neon\/p\.png\?r=7"/);
  const h = barsPicture({ game }, 'neon', { pictures: { VitalGauge: 'v.png' } }, 7);
  assert.match(h, /\/healthbars\/neon\/v\.png\?r=7/);
  assert.match(h, /\/healthbars\/game\/CockpitBase\.png/);
  assert.match(barsPicture({ game }, '', null, 7), /\/healthbars\/game\/VitalGauge\.png/);
  assert.equal(barsPicture({ game: { state: 'preparing', pictures: [] } }, '', null, 7), '<span class="gal-none">No picture</span>');
});

test('barsTiles and themeTiles: the original first, then what is installed, the one in use marked', () => {
  const t = barsTiles({ applied: 'neon', packs: [{ id: 'neon', name: 'Neon', author: 'Kit' }], game });
  assert.deepEqual(t.map(x => [x.id, x.name, x.sub, x.inUse]), [['', "The game's own", '', false], ['neon', 'Neon', 'by Kit', true]]);
  assert.equal(barsTiles({ applied: null, packs: [], game })[0].inUse, true);
  const th = themeTiles([{ id: 'dark', name: 'Dark', builtin: true, author: 'Conventus' }, { id: 'm', name: 'Mine', author: 'Kit', editedBy: 'Ann' }], 'm');
  assert.deepEqual(th.map(x => [x.id, x.sub, x.inUse]), [['dark', '', false], ['m', 'by Kit, edited by Ann', true]]);
});
