import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeScreen, modeBackText } from '../../ui/mode-nav.js';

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
