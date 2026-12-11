// Watch view helpers (ui/watch-view.js): the dock layout shared with the DLL (hook/dock.inc.c, same table in test_dock.c).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dockLayout, watchBar, watchFor, watchKeys, EMOJI, insertAt, watchHintHtml } from '../../ui/watch-view.js';

const TABLE = [
  [2560, 1440, { x: 0, y: 187, w: 1895, h: 1065 }, { x: 1895, w: 665 }],
  [1920, 1080, { x: 0, y: 140, w: 1421, h: 799 }, { x: 1421, w: 499 }],
  [1280, 720, { x: 0, y: 101, w: 920, h: 517 }, { x: 920, w: 360 }],
  [3440, 1440, { x: 0, y: 4, w: 2546, h: 1432 }, { x: 2546, w: 894 }],
  [5120, 1440, { x: 0, y: 0, w: 2560, h: 1440 }, { x: 2560, w: 2560 }],
];

test('dockLayout: game left as the largest 16:9 beside a column of max(26%, 360 px), same table as the DLL', () => {
  for (const [W, H, game, col] of TABLE) assert.deepEqual(dockLayout(W, H), { game, col }, `${W}x${H}`);
});

const tn = (roles = [], streamChat = []) => ({ me: { roles }, streamChat, names: { P1: 'Alpha', P2: 'Bravo' },
  sets: [{ id: 'W1-1', a: 'P1', b: 'P2', bestOf: 5, wins: { P1: 2, P2: 1 } }] });

test('watchBar: names, set score and first-to from the tournament state', () => {
  assert.deepEqual(watchBar(tn(), 'W1-1'), { left: 'Alpha', right: 'Bravo', sl: 2, sr: 1, ft: 3 });
  assert.deepEqual(watchBar(tn(), 'nope'), { left: 'TBD', right: 'TBD', sl: 0, sr: 0, ft: 2 });
  assert.deepEqual(watchBar(null, 'W1-1'), { left: 'TBD', right: 'TBD', sl: 0, sr: 0, ft: 2 });
});

test('watchFor: viewers get side by side and the widget; a Stream is a clean feed unless its chat is on', () => {
  assert.deepEqual(watchFor(tn(['spectator']), 'P9'), { widget: true, allowSide: true });
  assert.deepEqual(watchFor(tn(['commentator']), 'P9'), { widget: true, allowSide: true });
  assert.deepEqual(watchFor(tn(['stream']), 'P9'), { widget: false, allowSide: false });
  assert.deepEqual(watchFor(tn(['stream'], ['P9']), 'P9'), { widget: true, allowSide: false });
});

test('watchKeys: Tab toggles, Esc in fullscreen goes back to side by side, pad Back is ignored (the DLL has it)', () => {
  assert.equal(watchKeys('side', 'Tab'), 'toggle');
  assert.equal(watchKeys('full', 'Tab'), 'toggle');
  assert.equal(watchKeys('full', 'Escape'), 'side');
  assert.equal(watchKeys('side', 'Escape'), null);
  assert.equal(watchKeys('side', 'PadBack'), null);
  assert.equal(watchKeys('full', 'Enter'), null);
});

test('watchKeys: H hides / shows the score in fullscreen only', () => {
  assert.equal(watchKeys('full', 'h'), 'score');
  assert.equal(watchKeys('full', 'H'), 'score');
  assert.equal(watchKeys('side', 'h'), null);
});

test('watchHintHtml: pad icons while the pad is in use, keycaps otherwise (the column covers the launcher\'s corner hints)', () => {
  const pad = watchHintHtml(true, false);
  assert.match(pad, /icons\/pad\/a\.png/); assert.match(pad, /Select/);
  assert.match(pad, /icons\/pad\/view\.png/); assert.match(pad, /Fullscreen/);
  assert.match(watchHintHtml(true, true), /Type/);
  const kb = watchHintHtml(false, false);
  assert.doesNotMatch(kb, /icons\/pad/);
  assert.match(kb, /<i class="pb">Tab<\/i>Fullscreen/);
});

test('EMOJI: 24 picks, no duplicates, ends with GG', () => {
  assert.equal(EMOJI.length, 24);
  assert.equal(new Set(EMOJI).size, 24);
  assert.equal(EMOJI.at(-1), 'GG');
});

test('insertAt: inserts at the cursor, replaces a selection, refuses past the limit', () => {
  assert.deepEqual(insertAt('ab', 1, 1, '🔥'), { value: 'a🔥b', caret: 3 });
  assert.deepEqual(insertAt('hello', 1, 4, '👀'), { value: 'h👀o', caret: 3 });
  assert.deepEqual(insertAt('x'.repeat(239), 239, 239, '🔥'), { value: 'x'.repeat(239), caret: 239 });
  assert.deepEqual(insertAt('x'.repeat(238), 238, 238, '🔥'), { value: 'x'.repeat(238) + '🔥', caret: 240 });
});
