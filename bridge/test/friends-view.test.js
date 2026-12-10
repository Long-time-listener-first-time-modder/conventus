import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statusLabel, friendRowsHtml, requestRowsHtml, countLabel } from '../../ui/friends-view.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

test('statusLabel: what a friend is doing', () => {
  assert.equal(statusLabel('menu'), 'In the menus');
  assert.equal(statusLabel('queue'), 'Searching for a match');
  assert.equal(statusLabel('match'), 'In a match');
  assert.equal(statusLabel('tournament'), 'In a tournament');
  assert.equal(statusLabel('offline'), 'Offline');
  assert.equal(statusLabel('???'), 'Offline');
});

test('friendRowsHtml: names are escaped, offline rows are dim, each row has Remove and Block buttons', () => {
  const html = friendRowsHtml([
    { id: 'A1', username: '<b>x', online: true, status: 'queue' },
    { id: 'B2', username: 'Bob', online: false, status: 'offline' },
  ], esc);
  assert.ok(!html.includes('<b>x'));
  assert.ok(html.includes('&lt;b&gt;x'));
  assert.match(html, /data-fr-remove="A1"/);
  assert.match(html, /data-fr-block="B2"/);
  assert.match(html, /is-offline[^]*Bob/);
  assert.ok(html.indexOf('A1') < html.indexOf('B2'));
});

test('requestRowsHtml: incoming has Accept / Decline / Block, outgoing has Cancel, blocked has Unblock', () => {
  const inc = requestRowsHtml('incoming', [{ id: 'A1', username: 'Al' }], esc);
  assert.match(inc, /data-fr-accept="A1"/); assert.match(inc, /data-fr-decline="A1"/);
  const out = requestRowsHtml('outgoing', [{ id: 'B2', username: 'Bo' }], esc);
  assert.match(out, /data-fr-cancel="B2"/);
  const bl = requestRowsHtml('blocked', [{ id: 'C3', username: 'Cy' }], esc);
  assert.match(bl, /data-fr-unblock="C3"/);
  assert.equal(requestRowsHtml('incoming', [], esc), '');
});

test('countLabel: online of total', () => {
  assert.equal(countLabel([]), 'No friends yet');
  assert.equal(countLabel([{ online: true }, { online: false }, { online: true }]), '2 of 3 online');
});

import fs from 'node:fs';
test('friends.js only uses ids the page has, and the menu links to the screen', () => {
  const js = fs.readFileSync(new URL('../../ui/friends.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
  const ids = [...js.matchAll(/\$\('#([\w-]+)/g)].map(m => m[1]);
  ids.push(...[...js.matchAll(/#fr-\$\{id\}(-rows)?/g)].length ? ['fr-in', 'fr-out', 'fr-blocked', 'fr-in-rows', 'fr-out-rows', 'fr-blocked-rows'] : []);
  for (const id of new Set(ids)) assert.ok(html.includes(`id="${id}"`), `index.html has #${id}`);
  assert.match(html, /data-go="friends"/);
  assert.match(html, /id="screen-friends"/);
});
