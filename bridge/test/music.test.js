// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMusic, gameHeard, FADE } from '../../ui/music.js';

function fakeAudio() {
  const log = { ramps: [], started: 0, fetched: [] };
  class Param { constructor() { this.value = 0; } cancelScheduledValues() {} setValueAtTime(v) { this.value = v; } linearRampToValueAtTime(v, t) { log.ramps.push([v, t]); this.value = v; } }
  class Ctx {
    constructor() { this.currentTime = 10; this.state = 'running'; this.destination = {}; }
    createGain() { return { gain: new Param(), connect() {} }; }
    createBufferSource() { return { connect() {}, start() { log.started++; }, stop() { log.stopped = (log.stopped ?? 0) + 1; } }; }
    async decodeAudioData() { return { duration: 120 }; }
  }
  const fetchFn = async url => { log.fetched.push(url); return { arrayBuffer: async () => new ArrayBuffer(8) }; };
  return { log, Ctx, fetchFn };
}
const settle = () => new Promise(r => setTimeout(r, 10));

test('menu music: loops at the manifest points, fades over FADE s, out while the game is shown, in when hidden', async () => {
  const a = fakeAudio();
  const m = createMusic({ on: true, volume: 50 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
  m.setReady({ file: 'menu.wav', loopStart: 6.3, loopEnd: 200 });   // (another track in the same file: ?cue makes it a new address)
  await settle();
  assert.deepEqual(a.log.fetched, ['/music/menu.wav']); assert.equal(a.log.started, 1);
  assert.deepEqual(a.log.ramps.at(-1), [0.25, 10 + FADE]);
  m.setGameShown(true); assert.deepEqual(a.log.ramps.at(-1), [0, 10 + FADE]);
  m.setGameShown(false); assert.deepEqual(a.log.ramps.at(-1), [0.25, 10 + FADE]);
  m.setPrefs({ volume: 100 }); assert.equal(a.log.ramps.at(-1)[0], 1);
  m.setPrefs({ on: false }); assert.equal(a.log.ramps.at(-1)[0], 0);
});

test('menu music: switched off, nothing is fetched until it is switched on', async () => {
  const a = fakeAudio();
  const m = createMusic({ on: false, volume: 60 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
  m.setReady({ file: 'menu.wav', loopStart: 0, loopEnd: 10 });
  await settle();
  assert.equal(a.log.fetched.length, 0);
  m.setPrefs({ on: true }); await settle();
  assert.equal(a.log.started, 1);
});

test('menu music: a repeated state does not restart the fade', async () => {
  const a = fakeAudio();
  const m = createMusic({ on: true, volume: 60 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
  m.setReady({ file: 'menu.wav', loopStart: 0, loopEnd: 10 }); await settle();
  const n = a.log.ramps.length;
  m.setGameShown(false); m.setGameShown(false);
  assert.equal(a.log.ramps.length, n);
  m.setGameShown(true); m.setGameShown(true);
  assert.equal(a.log.ramps.length, n + 1);
});

test('menu music: a theme track replaces the game track (looped whole) and clearing it brings the game track back', async () => {
  const a = fakeAudio();
  const m = createMusic({ on: true, volume: 60 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
  m.setReady({ file: 'menu.wav', loopStart: 6, loopEnd: 100 }); await settle();
  m.setOverride('/themes/sea/m.ogg'); await settle();
  assert.deepEqual(a.log.fetched, ['/music/menu.wav', '/themes/sea/m.ogg']);
  assert.equal(a.log.stopped, 1); assert.equal(a.log.started, 2);
  m.setOverride('/themes/sea/m.ogg'); await settle();
  assert.equal(a.log.started, 2);                                  // the same track keeps playing
  m.setOverride(null); await settle();
  assert.equal(a.log.fetched.at(-1), '/music/menu.wav'); assert.equal(a.log.started, 3);
});

test('menu music: a theme track plays even when the game track is not ready', async () => {
  const a = fakeAudio();
  const m = createMusic({ on: true, volume: 60 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
  m.setOverride('/themes/sea/m.ogg'); await settle();
  assert.deepEqual(a.log.fetched, ['/themes/sea/m.ogg']); assert.equal(a.log.started, 1);
});

test('closing music: takes over from the menu track, then everything fades to silence', async () => {
  const a = fakeAudio();
  const m = createMusic({ on: true, volume: 50 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
  m.setReady({ file: 'menu.wav', loopStart: 0, loopEnd: 9, exit: { file: 'exit.wav', loopStart: 2, loopEnd: 8 } }); await settle();
  await m.farewell();
  assert.equal(a.log.fetched.at(-1), '/music/exit.wav'); assert.equal(a.log.started, 2);
  assert.deepEqual(a.log.ramps.slice(-2).map(r => r[0]).sort(), [0, 0.25], 'the menu track out, the closing one in');
  m.fadeOut(1); assert.deepEqual(a.log.ramps.at(-1), [0, 11]);
  const n = a.log.ramps.length; m.setPrefs({ volume: 100 }); m.setGameShown(false); assert.equal(a.log.ramps.length, n, 'nothing brings it back');
});

test('closing music: without the track, or with a theme\'s own music, what plays stays and fades out; music off stays silent', async () => {
  for (const [on, exit, over] of [[true, null, null], [true, { file: 'exit.wav' }, 'blob:x'], [false, { file: 'exit.wav' }, null]]) {
    const a = fakeAudio(), m = createMusic({ on, volume: 50 }, { Ctx: a.Ctx, fetchFn: a.fetchFn });
    if (over) m.setOverride(over);
    m.setReady({ file: 'menu.wav', loopStart: 0, loopEnd: 9, exit }); await settle();
    await m.farewell(); assert.ok(!a.log.fetched.includes('/music/exit.wav'));
    m.fadeOut(1); if (on) assert.deepEqual(a.log.ramps.at(-1), [0, 11]);
  }
});

test('the menu music gives way to the game in front and in both watch views, and plays while the game is hidden', () => {
  assert.deepEqual(['show', 'side', 'full', 'hide', null].map(gameHeard), [true, true, true, false, false]);
});
