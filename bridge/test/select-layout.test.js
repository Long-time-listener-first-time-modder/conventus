// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { gridRows, selectSteps, sideArt, tileArt, stageArt, stageShape, moveCursor } from '../../ui/select-layout.js';

const MAN = { stamp: 's', fighters: { kilik: { full: 'fighters/kilik.png', tile: 'tiles/kilik.png' } },
  stages: { STG003: 'stages/STG003.png' }, random: 'random.png', missing: [] };

test('gridRows: three balanced rows, growing past the row limit instead of adding a fourth', () => {
  assert.deepEqual(gridRows(29), [10, 10, 9]);
  assert.deepEqual(gridRows(33), [11, 11, 11]);
  assert.deepEqual(gridRows(34), [12, 11, 11]);
  assert.deepEqual(gridRows(5), [5]);
  assert.deepEqual(gridRows(0), []);
});

test('selectSteps: online is one step, practice is fighter, dummy, stage', () => {
  assert.deepEqual(selectSteps('online').map(s => s.id), ['fighter']);
  assert.deepEqual(selectSteps('training').map(s => [s.id, s.title]), [
    ['fighter', 'Choose your fighter'], ['dummy', 'Choose the training dummy'], ['stage', 'Choose the stage']]);
});

test('sideArt / tileArt / stageArt: urls from the manifest, null when there is no art', () => {
  assert.equal(sideArt(MAN, 'kilik'), '/art/fighters/kilik.png');
  assert.equal(tileArt(MAN, 'kilik'), '/art/tiles/kilik.png');
  assert.equal(tileArt(MAN, 'random'), null);
  assert.equal(tileArt({ ...MAN, randomTile: 'tiles/random.png' }, 'random'), '/art/tiles/random.png');
  assert.equal(sideArt(MAN, 'random'), null);
  assert.equal(sideArt(MAN, 'nobody'), null);
  assert.equal(sideArt(null, 'kilik'), null);
  assert.equal(stageArt(MAN, 'STG003'), '/art/stages/STG003.png');
  assert.equal(stageArt(MAN, 'STG099'), null);
  // Faraway Meadow: the game has no picture for it, the launcher brings its own
  assert.equal(stageArt(MAN, 'STG015'), '/stages/STG015.png');
  assert.equal(stageArt({ stages: { STG015: 'stages/STG015.png' } }, 'STG015'), '/art/stages/STG015.png');
  assert.ok(existsSync(new URL('../../ui/stages/STG015.png', import.meta.url)));
});

test('stageShape: the arena shape from the manifest, null without one (an older art cache has none)', () => {
  assert.equal(stageShape({ shapes: { STG003: 'shapes/STG003.png' } }, 'STG003'), '/art/shapes/STG003.png');
  assert.equal(stageShape({ shapes: {} }, 'STG099'), null);
  // Faraway Meadow: the game has no shape for it (an endless field), the launcher brings its own
  assert.equal(stageShape({ shapes: {} }, 'STG015'), '/stages/STG015-shape.png');
  assert.equal(stageShape(null, 'STG015'), '/stages/STG015-shape.png');
  assert.ok(existsSync(new URL('../../ui/stages/STG015-shape.png', import.meta.url)));
  // Ruins of the Creators: neither picture nor shape in the game
  for (const f of ['STG013.png', 'STG013-shape.png']) assert.ok(existsSync(new URL('../../ui/stages/' + f, import.meta.url)), f);
  assert.equal(stageArt({ stages: {} }, 'STG013'), '/stages/STG013.png'); assert.equal(stageShape(null, 'STG013'), '/stages/STG013-shape.png');
  assert.equal(stageShape(MAN, 'STG003'), null);
  assert.equal(stageShape(null, 'STG003'), null);
});

test('moveCursor: left/right wrap, up/down keep the column across uneven rows, locked tiles are skipped', () => {
  const rows = [10, 10, 9], none = () => false;
  assert.equal(moveCursor(0, 'left', rows, none), 28);
  assert.equal(moveCursor(28, 'right', rows, none), 0);
  assert.equal(moveCursor(3, 'down', rows, none), 13);
  assert.equal(moveCursor(19, 'down', rows, none), 28, 'last row is shorter: lands on its last tile');
  assert.equal(moveCursor(23, 'up', rows, none), 13);
  assert.equal(moveCursor(2, 'up', rows, none), 22, 'up from the top row wraps to the bottom row');
  assert.equal(moveCursor(3, 'right', rows, i => i === 4), 5);
});

test('panelSlot: you are always on the left, the opponent on the right; spectators see game sides', async () => {
  const { panelSlot } = await import('../../ui/select-layout.js');
  assert.equal(panelSlot({ side: 2, id: 'me' }, 'me', false), 1);
  assert.equal(panelSlot({ side: 1, id: 'opp' }, 'me', false), 2);
  assert.equal(panelSlot({ side: 1, id: 'me' }, 'me', false), 1);
  assert.equal(panelSlot({ side: 2, id: 'opp' }, 'me', false), 2);
  assert.equal(panelSlot({ side: 2, local: true }, 'me', false), 1);
  // Practice: you and the training dummy are both local; you on the left, the dummy on the right
  assert.equal(panelSlot({ side: 1, local: true, id: 'me' }, 'me', false), 1);
  assert.equal(panelSlot({ side: 2, local: true, id: 'dummy' }, 'me', false), 2);
  assert.equal(panelSlot({ side: 1, local: true, id: 'you' }, undefined, false), 1);
  assert.equal(panelSlot({ side: 2, id: 'x' }, 'me', true), 2);
  assert.equal(panelSlot({ side: 1, id: 'y' }, 'me', true), 1);
});

test('stageTurn: the first to lock in chooses, the other waits, then both see the stage', async () => {
  const { stageTurn } = await import('../../ui/select-layout.js');
  const m = { phase: 'select', stagePicker: 'A' };
  assert.equal(stageTurn({ phase: 'select' }, 'A', true), null, 'no stage choice (older launcher locked first)');
  assert.equal(stageTurn(m, 'A', true), 'choose');
  assert.equal(stageTurn(m, 'A', false), null, 'unlocked again: back to the fighter');
  assert.equal(stageTurn(m, 'B', false), 'wait');
  assert.equal(stageTurn({ ...m, stage: 'STG018' }, 'A', true), 'chosen');
  assert.equal(stageTurn({ ...m, spectating: true }, 'C', false), null);
});

test('tileArt adds the cache version, so rebuilt tiles are not hidden behind cached ones', () => {
  const m = { tileVersion: 5, fighters: { kilik: { tile: 'tiles/kilik.png' } }, randomTile: 'tiles/random.png' };
  assert.equal(tileArt(m, 'kilik'), '/art/tiles/kilik.png?v=5');
  assert.equal(tileArt(m, 'random'), '/art/tiles/random.png?v=5');
});
