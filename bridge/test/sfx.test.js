// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSfx } from '../../ui/sfx.js';

function fakeAudio() {
  const log = { played: [], fetched: [] };
  class Ctx {
    constructor() { this.sampleRate = 8000; this.destination = {}; }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBuffer(ch, n) { const d = new Float32Array(n); return { synth: true, length: n, getChannelData: () => d }; }
    createBufferSource() { const s = { playbackRate: { value: 1 }, connect() {}, start() { log.played.push({ buf: s.buffer, rate: s.playbackRate.value }); } }; return s; }
    async decodeAudioData(ab) { if (ab.byteLength === 1) throw new Error('bad'); return { game: true }; }
  }
  const fetchFn = async url => { log.fetched.push(url); return { arrayBuffer: async () => new ArrayBuffer(url.includes('cancel') ? 1 : 8) }; };
  return { log, Ctx, fetchFn };
}

test('sfx: game sounds where the manifest has them, synthesized for the rest; tock is the game tick pitched down', async () => {
  const a = fakeAudio(); let t = 0;
  const s = createSfx({ on: true, volume: 60 }, { Ctx: a.Ctx, fetchFn: a.fetchFn, now: () => (t += 100) });
  await s.load({ sfx: { move: 'sfx/move.wav', cancel: 'sfx/cancel.wav', tick: 'sfx/tick.wav' } });
  assert.deepEqual(a.log.fetched.sort(), ['/music/sfx/cancel.wav', '/music/sfx/move.wav', '/music/sfx/tick.wav']);
  assert.equal(s.source('move'), 'game'); assert.equal(s.source('cancel'), 'synth'); assert.equal(s.source('decide'), 'synth');
  assert.ok(s.play('move')); assert.equal(a.log.played.at(-1).buf.game, true);
  assert.ok(s.play('decide')); assert.equal(a.log.played.at(-1).buf.synth, true);
  assert.ok(s.play('tock')); assert.equal(a.log.played.at(-1).buf.game, true); assert.ok(a.log.played.at(-1).rate < 1);
});

test('sfx: one input makes one sound (60 ms), and nothing plays while muted or at volume 0', async () => {
  const a = fakeAudio(); let t = 1000;
  const s = createSfx({ on: true, volume: 50 }, { Ctx: a.Ctx, fetchFn: a.fetchFn, now: () => t });
  await s.load(null);
  assert.ok(s.play('decide')); t += 10; assert.equal(s.play('move'), false); t += 100; assert.ok(s.play('move'));
  s.setPrefs({ on: false }); t += 100; assert.equal(s.play('move'), false);
  s.setPrefs({ on: true, volume: 0 }); t += 100; assert.equal(s.play('move'), false);
  assert.equal(a.log.played.length, 2);
});

test('sfx: countdown ticks / tocks at 5..0 s left and stops at once', async () => {
  const a = fakeAudio(); const timers = new Map(); let id = 0;
  const s = createSfx({ on: true, volume: 50 }, { Ctx: a.Ctx, fetchFn: a.fetchFn, setTimer: (f, ms) => { timers.set(++id, [ms, f]); return id; }, clearTimer: i => timers.delete(i) });
  await s.load(null);
  s.countdown(8000);
  assert.deepEqual([...timers.values()].map(([ms]) => ms), [3000, 4000, 5000, 6000, 7000, 8000]);
  for (const [, f] of [...timers.values()].slice(0, 2)) f();
  assert.equal(a.log.played.length, 2, 'countdown sounds are not deduped');
  s.stopCountdown(); assert.equal(timers.size, 0);
  s.countdown(2500);                                       // offer arrived late: only the seconds still ahead
  assert.deepEqual([...timers.values()].map(([ms]) => ms), [500, 1500, 2500]);
});

test('sfx: a theme replaces the sounds it has; clearing it brings the game ones back', async () => {
  const a = fakeAudio(); let t = 0;
  const s = createSfx({ on: true, volume: 60 }, { Ctx: a.Ctx, fetchFn: a.fetchFn, now: () => (t += 100) });
  await s.load({ sfx: { move: 'sfx/move.wav' } });
  await s.setOverrides({ move: '/themes/sea/move.ogg', tick: '/themes/sea/tick.ogg' });
  assert.ok(a.log.fetched.includes('/themes/sea/move.ogg'));
  assert.equal(s.source('move'), 'theme'); assert.equal(s.source('tick'), 'theme'); assert.equal(s.source('decide'), 'synth');
  assert.ok(s.play('tock')); assert.ok(a.log.played.at(-1).rate < 1);
  await s.setOverrides({});
  assert.equal(s.source('move'), 'game'); assert.equal(s.source('tick'), 'synth');
});

test('sfx: the announcer says one line after the other, skips a missing one, and stops with the VS screen', async () => {
  const at = [], stopped = [];
  class Ctx {
    constructor() { this.sampleRate = 8000; this.destination = {}; this.currentTime = 10; }
    createGain() { return { gain: { value: 1 }, connect() {} }; }
    createBuffer(ch, n) { return { getChannelData: () => new Float32Array(n) }; }
    createBufferSource() { const s = { playbackRate: {}, connect() {}, start: t => at.push([s.buffer.duration, t]), stop: () => stopped.push(s.buffer.duration) }; return s; }
    async decodeAudioData(ab) { return { duration: ab.byteLength }; }
  }
  const fetchFn = async url => { if (url.includes('gone')) throw new Error('404'); return { ok: true, arrayBuffer: async () => new ArrayBuffer(url.includes('one') ? 1 : 2) }; };
  const s = createSfx({ on: true, volume: 60 }, { Ctx, fetchFn });
  await s.speak(['voice/one.wav', undefined, 'voice/gone.wav', 'voice/two.wav'], { delay: 1, gap: 0.5 });
  assert.deepEqual(at, [[1, 11], [2, 12.5]]);
  s.stopSpeaking(); assert.deepEqual(stopped, [1, 2]);
  const late = s.speak(['voice/one.wav']); s.stopSpeaking(); await late; assert.equal(at.length, 2, 'left before it was loaded: nothing is said');
  s.setPrefs({ on: false }); await s.speak(['voice/one.wav']); assert.equal(at.length, 2, 'sounds off: silent');
});
