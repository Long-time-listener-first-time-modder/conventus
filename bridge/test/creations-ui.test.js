// SPDX-License-Identifier: MIT
// Launcher: created fighters on the select screen and the tournament toggle (pure helpers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creationsAllowed, creationTiles, creationLock, creationPanel } from '../../ui/creations-ui.js';
import { tileArt, sideArt } from '../../ui/select-layout.js';
import { creationSetting } from '../../ui/tournament-view.js';

const ROSTER = [{ id: 'seongmina', name: 'Seong Mi-na', gameId: 1 }, { id: '2b', name: '2B', gameId: 28, dlc: true }];
const LIST = [{ index: 0, name: 'Queen Pink', style: 1, charId: 'seongmina', dlc: false, thumb: true },
  { index: 3, name: 'MITSURUGI', style: 28, charId: '2b', dlc: true, thumb: false }];

test('compass tile: casual, No Holds Barred, Practice and tournaments that allow them; never Purist', () => {
  assert.equal(creationsAllowed({ mode: 'casual' }), true);
  assert.equal(creationsAllowed({ mode: 'ranked', ladder: 'nhb' }), true);
  assert.equal(creationsAllowed({ mode: 'lobby' }), true);    // lobby challenges are unrated like Casual (2026-12-11: the compass was missing there)
  assert.equal(creationsAllowed({ mode: 'ranked', ladder: 'purist' }), false);
  assert.equal(creationsAllowed({ mode: 'ranked' }), false);
  assert.equal(creationsAllowed({ mode: 'training' }), true);
  assert.equal(creationsAllowed({ mode: 'practice' }), false);   // the scripted test battle
  assert.equal(creationsAllowed({ mode: 'tournament' }), false);
  assert.equal(creationsAllowed({ mode: 'tournament', allowCreations: true }), true);
  assert.equal(creationsAllowed(null), false);
});

test("art: the compass tile and Character Creation's card from the art cache", () => {
  const man = { fighters: {}, creationTile: 'tiles/creation.png', creation: 'creation.png' };
  assert.equal(tileArt(man, 'creation'), '/art/tiles/creation.png');
  assert.equal(sideArt(man, 'creation'), '/art/creation.png');
  assert.equal(tileArt({ fighters: {} }, 'creation'), null);
});

test('creation tiles show base fighter: the name, the fighter under it, its picture; unowned DLC locked', () => {
  const t = creationTiles(LIST, ROSTER, { known: true, ids: [] });
  assert.deepEqual(t.map(x => [x.index, x.name, x.sub, x.art, !!x.lock]),
    [[0, 'Queen Pink', 'Seong Mi-na', '/art/creation/0.png', false], [3, 'MITSURUGI', '2B', null, true]]);
  assert.equal(t[1].lock, "You don't own this fighter's DLC.");
  assert.equal(t[1].charId, '2b');
  assert.equal(creationTiles(LIST, ROSTER, { known: true, ids: ['2b'] })[1].lock, null);
  assert.equal(creationTiles(LIST, ROSTER, { known: false, ids: [] })[1].lock, null);   // ownership unknown: the server decides
});

test('lock payload: the creation travels as name + packed data, never colour or weapon', () => {
  const m = creationLock('m1', { name: 'Queen Pink', style: 1, data: 'AAAA', thumb: 'iVBO' }, ['2b']);
  assert.deepEqual(m, { t: 'cs.lock', matchId: 'm1', charId: 'creation', creation: { name: 'Queen Pink', data: 'AAAA' }, owned: ['2b'] });
});

test("a side's panel for a created fighter: its name, base fighter and picture (the opponent's from its thumb)", () => {
  assert.deepEqual(creationPanel({ creation: { name: 'Pink', style: 1, thumb: 'iVBO' } }, ROSTER),
    { name: 'Pink', sub: 'Seong Mi-na', art: 'data:image/png;base64,iVBO' });
  assert.deepEqual(creationPanel({ creation: { name: 'Pink', style: 1 } }, ROSTER, { index: 4 }),
    { name: 'Pink', sub: 'Seong Mi-na', art: '/art/creation/4.png' });
  assert.equal(creationPanel({ creation: { name: 'Pink', style: 1, thumb: 'x"onerror' } }, ROSTER).art, null);   // not base64: no picture
  assert.equal(creationPanel({}, ROSTER), null);
});

test('tournament: the host toggles created fighters while it is open; everyone else sees the setting', () => {
  const t = { hostId: 'H', state: 'open', allowCreations: false };
  assert.deepEqual(creationSetting(t, 'H'), { canToggle: true, on: false, text: 'Created fighters: not allowed' });
  assert.deepEqual(creationSetting({ ...t, allowCreations: true }, 'P'), { canToggle: false, on: true, text: 'Created fighters: allowed' });
  assert.equal(creationSetting({ ...t, state: 'running' }, 'H').canToggle, false);
});
