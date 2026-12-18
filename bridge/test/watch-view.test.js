// Watch view helpers (ui/watch-view.js): the dock layout shared with the DLL (hook/dock.inc.c, same table in test_dock.c).
import test from 'node:test';
import assert from 'node:assert/strict';
import { tuneLayout, tuneCss, dockLayout, columnCss, stripsCss, lobbyWatchBar, watchBar, watchFor, watchKeys, EMOJI, insertAt, watchHintHtml, fightQueue, isResultOf } from '../../ui/watch-view.js';

const TABLE = [
  [2560, 1440, { x: 0, y: 187, w: 1895, h: 1065 }, { x: 1895, w: 665 }],
  [1920, 1080, { x: 0, y: 140, w: 1421, h: 799 }, { x: 1421, w: 499 }],
  [1280, 720, { x: 0, y: 101, w: 920, h: 517 }, { x: 920, w: 360 }],
  [3440, 1440, { x: 0, y: 4, w: 2546, h: 1432 }, { x: 2546, w: 894 }],
  [5120, 1440, { x: 0, y: 0, w: 2560, h: 1440 }, { x: 2560, w: 2560 }],
];

test('tuneLayout: game set in by max(3% of H, 24) beside the column, same table as the DLL (tune_rect)', () => {
  const U = [[2560, 1440, 43, 211, 1809, 1017], [1920, 1080, 32, 158, 1357, 763], [1280, 720, 24, 115, 872, 490],
    [3840, 2160, 64, 317, 2714, 1526], [5120, 1440, 43, 43, 2407, 1354]];
  for (const [W, H, x, y, w, h] of U) {
    const L = tuneLayout(W, H);
    assert.deepEqual(L.game, { x, y, w, h }, `${W}x${H}`);
    assert.equal(L.col.x, x + w + L.margin, `${W}x${H} column starts after the game's margin`);
    assert.equal(L.col.x + L.col.w, W, `${W}x${H} column reaches the right edge`);
  }
});

test('tuneCss: physical px to page px (devicePixelRatio x zoom), the frame around the game sits in its margin', () => {
  const c = tuneCss(1920, 1080, 1, 0.8);
  assert.equal(c.game.left, 32 / 0.8); assert.equal(c.game.top, 158 / 0.8);
  assert.equal(c.game.width, 1357 / 0.8); assert.equal(c.game.height, 763 / 0.8);
  assert.equal(c.col.left, (32 + 1357 + 32) / 0.8); assert.equal(c.col.width, (1920 - 32 - 1357 - 32) / 0.8);
  assert.equal(c.margin, 32 / 0.8);
});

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

test('columnCss: the chat column in CSS px of the zoomed launcher page stays on the screen (2560x1440, zoom 1.333)', () => {
  const z = 1440 / 1080, c = columnCss(2560, 1440, 1, z);
  assert.ok(Math.abs(c.left * z - 1895) < 0.01, 'starts where the game ends');
  assert.ok(Math.abs((c.left + c.width) * z - 2560) < 0.01, 'ends at the right edge of the screen');
  assert.ok(Math.abs(c.height * z - 1440) < 0.01, 'exactly the screen height');
});
test('columnCss: no zoom, high-DPI screen', () => {
  const L = dockLayout(3840, 2160);
  assert.deepEqual(columnCss(3840, 2160, 1.5, 1), { left: L.col.x / 1.5, width: L.col.w / 1.5, height: 2160 / 1.5 });
});

test('lobbyWatchBar: side 1 on the left, set score, First to only for sets', () => {
  const sp = { players: [{ id: 'B', side: 2, username: 'Bravo' }, { id: 'A', side: 1, username: 'Alpha' }], set: { firstTo: 3, wins: { A: 2, B: 1 } } };
  assert.deepEqual(lobbyWatchBar(sp), { left: 'Alpha', right: 'Bravo', sl: 2, sr: 1, ft: 3 });
  assert.equal(lobbyWatchBar({ ...sp, set: { firstTo: 1, wins: {} } }).ft, 0);
  assert.deepEqual(lobbyWatchBar(null), { left: '?', right: '?', sl: 0, sr: 0, ft: 0 });
});

test('stripsCss: the bands above and below the game, in CSS px (1920x1080 and an ultrawide with none)', () => {
  const L = dockLayout(1920, 1080), s = stripsCss(1920, 1080, 1, 1);
  assert.equal(s.width, L.game.w);
  assert.equal(s.top, L.game.y);
  assert.equal(s.bottomAt, L.game.y + L.game.h);
  assert.equal(s.top + L.game.h + s.bottom, 1080);
  assert.ok(s.top > 100, '1080p leaves a real strip');
  const u = stripsCss(3440, 1440, 1, 1);
  assert.ok(u.top < 56 && u.bottom < 56, 'too thin to fill: watch.js keeps everything in the column');
});

test('fightQueue: a rematch waits until the fight on screen has played out', () => {
  const q = fightQueue();
  assert.equal(q.offer('m1', { n: 1 }, false), 'play');
  assert.equal(q.offer('m2', { n: 2 }, true), 'wait');
  assert.equal(q.offer('m3', { n: 3 }, true), 'wait');
  assert.equal(q.offer('m3', { n: 3 }, true), 'wait', 'told twice: kept once');
  assert.equal(q.end('m1'), true, 'the fight on screen is over for the players');
  assert.equal(q.end('m2'), false, 'one that waits is only marked');
  assert.equal(q.last(), 'm3');
  assert.deepEqual(q.take(), { id: 'm2', msg: { n: 2 }, over: true });
  assert.equal(q.holds('m1'), false);
  assert.ok(q.holds('m2') && q.holds('m3'));
  assert.deepEqual(q.take(), { id: 'm3', msg: { n: 3 }, over: false });
  assert.equal(q.take(), null);
  assert.equal(q.offer('m4', {}, true), 'play', 'nothing on screen any more: at once');
});

test('fightQueue: another fight, or the same one again, plays at once and drops what waited', () => {
  const q = fightQueue();
  q.offer('m1', {}, false); q.offer('m2', {}, true);
  assert.equal(q.offer('x1', {}, false), 'play');
  assert.equal(q.holds('m2'), false);
  assert.equal(q.offer('x1', {}, true), 'play');
  q.clear();
  assert.equal(q.last(), null);
});

test('isResultOf: the result line of the watched pair only', () => {
  assert.ok(isResultOf('Ann defeats Bob!', 'Bob', 'Ann'));
  assert.ok(isResultOf('Ann defeats Bob 3-1!', 'Ann', 'Bob'));
  assert.ok(!isResultOf('Ann defeats Bobby!', 'Ann', 'Bob'));
  assert.ok(!isResultOf('Ann challenges Bob!', 'Ann', 'Bob'));
  assert.ok(!isResultOf('Cat defeats Bob!', 'Ann', 'Bob'));
});
