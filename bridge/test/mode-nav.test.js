// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { modeScreen, modeBackText, searchAgain, searchFromStatus } from '../../ui/mode-nav.js';

test('modeScreen: after a match each mode returns to its own menu', () => {
  assert.equal(modeScreen('ranked'), 'ranked');
  assert.equal(modeScreen('casual'), 'casual');
  assert.equal(modeScreen('practice'), 'casual');
  assert.equal(modeScreen('training'), 'casual');
  assert.equal(modeScreen('tournament'), 'tournament');
  assert.equal(modeScreen('lobby', true), 'lobby');
  assert.equal(modeScreen('lobby', false), 'browser');
  assert.equal(modeScreen(undefined), 'home');
});

test('modeBackText names the screen the player lands on', () => {
  assert.equal(modeBackText('ranked'), 'Back to Ranked.');
  assert.equal(modeBackText('casual'), 'Back to Casual.');
  assert.equal(modeBackText('tournament'), 'Back to the bracket.');
  assert.equal(modeBackText('lobby', true), 'Back to the lobby.');
  assert.equal(modeBackText('lobby', false), 'Back to the lobby browser.');
  assert.equal(modeBackText(undefined), 'Back to the menu.');
});

test('leavesForMenu: an opponent who left or dropped sends you back to the mode menu', async () => {
  const { leavesForMenu } = await import('../../ui/mode-nav.js');
  assert.equal(leavesForMenu('forfeit', true), true);      // opponent left / lost connection: you win by forfeit
  assert.equal(leavesForMenu('no_contest', false), true);  // dropped before it counted
  assert.equal(leavesForMenu('forfeit', false), false);    // you left: your own loss stays on screen
  assert.equal(leavesForMenu('reported', true), false);    // a played match keeps its result screen
  assert.equal(leavesForMenu('disputed', true), false);
});

test('searchBackAction: B / Esc stops a search, or declines a match offer, before any Back', async () => {
  const { searchBackAction } = await import('../../ui/mode-nav.js');
  assert.equal(searchBackAction({ mode: 'casual' }, null), 'cancel');
  assert.equal(searchBackAction({ mode: 'ranked' }, { offerId: 1 }), 'decline');
  assert.equal(searchBackAction({ mode: 'ranked' }, { offerId: 1, answered: true }), 'none');   // waiting on the opponent
  assert.equal(searchBackAction(null, null), null);                                              // not searching: normal Back
});

test('a search survives a lost lobby connection: queued again with the same choice, and its clock goes on', () => {
  const s = searchFromStatus(null, { searching: true, mode: 'ranked', ladder: 'nhb' }, 1000);
  assert.deepEqual(s, { mode: 'ranked', ladder: 'nhb', since: 1000 });
  assert.equal(searchAgain(s), null);                       // still connected: nothing to do
  const lost = { ...s, lost: true };
  assert.deepEqual(searchAgain(lost), { mode: 'ranked', ladder: 'nhb' });
  assert.deepEqual(searchFromStatus(lost, { searching: true, mode: 'ranked', ladder: 'nhb' }, 9000), s);
  assert.equal(searchFromStatus(lost, { searching: true, mode: 'casual' }, 9000).since, 9000);   // another search: a new clock
  assert.equal(searchFromStatus(lost, { searching: false }, 9000), null);
  assert.equal(searchAgain(null), null);
});

test('the search bar, its astrolabe and its place on the screen are styled', () => {
  const css = fs.readFileSync(new URL('../../ui/style.css', import.meta.url), 'utf8');
  assert.match(css, /^\.searching \{[^}]*position: fixed/m);
  assert.match(css, /^\.searching \.spin \{[^}]*width: 40px/m);
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
  assert.match(html, /class="searching frame" id="searching"/);
  // the short messages lost their style in the same change
  assert.match(css, /^\.toast \{[^}]*position: fixed/m);
  assert.match(html, /class="toast frame" id="toast"/);
});
