// SPDX-License-Identifier: MIT
// The panel beside a menu: a picture and facts about the highlighted item (ui/menu-info.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { INFO_KEYS, menuInfoHtml, menuPic } from '../../ui/menu-info.js';

const ui = f => new URL('../../ui/' + f, import.meta.url), html = fs.readFileSync(ui('index.html'), 'utf8');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), h = { esc, rankIcon: r => `<i class="rank-ic">${esc(r)}</i>` };

test('every item of the main menu, Casual and Ranked has its text and a picture that is there', () => {
  const used = [...html.matchAll(/data-info="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual([...new Set(used)].sort(), [...INFO_KEYS].sort());
  for (const id of ['home', 'casual', 'ranked']) {
    const s = html.slice(html.indexOf(`id="screen-${id}"`), html.indexOf('</section>', html.indexOf(`id="screen-${id}"`)));
    assert.equal(s.match(/class="menu-item/g).length, s.match(/data-info="/g).length, id); assert.match(s, /class="frame menu-info"/);
  }
  for (const k of INFO_KEYS) { assert.ok(fs.existsSync(ui(menuPic(k))), k); assert.match(menuInfoHtml(k, {}, h), /<h3>.+<\/h3><p>.+<\/p>/, k); }
  assert.equal(menuInfoHtml('nothing', {}, h), ''); assert.equal(menuPic('nothing'), null);
});

test('the numbers: players and lobbies, your rank, the first of each leaderboard; names are escaped', () => {
  const ladders = { purist: { rank: 'Gold I', rating: 1712, wins: 9, losses: 4 }, nhb: { rank: 'Unranked', rating: 1500, wins: 0, losses: 0, placement: { left: 5 } } };
  const c = { stats: { online: 12, lobbies: 3, inMatch: 2, queued: { casual: 1, purist: 4 } }, ladders, top: { purist: { username: '<b>x', rank: 1, rankName: 'Gold I', rating: 1900 } } };
  assert.match(menuInfoHtml('casual', c, h), /Players online<\/dt><dd><span>12</);
  assert.match(menuInfoHtml('purist', c, h), /Gold I<\/i><span>Gold I <b>1712<\/b>.*9 – 4.*Searching now<\/dt><dd><span>4</);
  assert.doesNotMatch(menuInfoHtml('nhb', c, h), /1500/, 'no rating before the placement games are done');
  const l = menuInfoHtml('leaderboard', c, h); assert.match(l, /&#60;b&#62;x/); assert.match(l, /Gold I<\/i>/); assert.match(l, /Nobody yet/);
});
