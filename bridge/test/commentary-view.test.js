// SPDX-License-Identifier: MIT
// The launcher's commentary helpers (ui/commentary-view.js) and the Commentary tab (ui/tournament-view.js panels).
// Design: docs/design/specs/2026-12-20-obs-commentary-design.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentaryRole, listenDefault, volumeFrom, assignSlots, frameAt, stampFor, parseReport, MixPacker, toB64, fromB64,
  voicePacket, opusVoice, talkSetting, voicePages, meterPct } from '../../ui/commentary-view.js';
import { panels } from '../../ui/tournament-view.js';
import { voiceFrame } from '../src/commentary.js';

const tn = (roles, extra = {}) => ({ me: { roles }, voiceHost: null, ...extra });

test('who does what: commentator, stream tech, the receiving one; the Commentary tab for both only', () => {
  assert.deepEqual(commentaryRole(tn(['commentator'], { voiceHost: 'T' }), 'C'), { tech: false, commentator: true, host: false, hostId: 'T', panel: true });
  assert.equal(commentaryRole(tn(['tech'], { voiceHost: 'T' }), 'T').host, true);
  assert.equal(commentaryRole(tn(['tech'], { voiceHost: 'X' }), 'T').host, false);
  assert.deepEqual(panels(tn(['commentator'])), ['players', 'commentary']);
  assert.deepEqual(panels({ ...tn(['tech']), crew: {} }), ['players', 'crew', 'commentary']);
  assert.deepEqual(panels(tn(['stream'])), ['players', 'stream']);   // a Stream's own tab: what its game shows
  assert.deepEqual(panels(tn(['spectator'])), ['players']);
});

test('listening by default: viewers yes (unless they turned it off), the crew no (OBS has it, or it is their own voice)', () => {
  assert.equal(listenDefault(tn(['spectator']), null), true);
  assert.equal(listenDefault(tn(['player']), null), true, 'a player watching another set');
  assert.equal(listenDefault(tn(['spectator']), '0'), false);
  for (const r of ['tech', 'stream', 'commentator']) assert.equal(listenDefault(tn([r]), '1'), false, r);
});

test('volume: 70 by default, 0-100 in steps of 5', () => {
  assert.equal(volumeFrom(null), 70); assert.equal(volumeFrom(''), 70); assert.equal(volumeFrom('x'), 70);
  assert.equal(volumeFrom('42'), 40); assert.equal(volumeFrom('150'), 100); assert.equal(volumeFrom('-3'), 0); assert.equal(volumeFrom('0'), 0);
});

test('slots: kept while on air, newcomers take the lowest free, at most 8', () => {
  let s = assignSlots(new Map(), ['a', 'b', 'c']);
  assert.deepEqual([...s], [['a', 0], ['b', 1], ['c', 2]]);
  s = assignSlots(s, ['c', 'd']);
  assert.deepEqual([...s].sort(), [['c', 2], ['d', 0]]);
  s = assignSlots(new Map(), 'abcdefghij'.split(''));
  assert.equal(s.size, 8);
});

test('the mix stamp: the freshest commentator report, carried forward at 60 frames a second', () => {
  const r1 = { m: 'M1', f: 600, at: 1000 }, r2 = { m: 'M1', f: 612, at: 1100 };
  assert.equal(frameAt(r1, 1500), 630);
  assert.equal(frameAt(r1, 99_999), 630, 'never more than 30 frames past a report');
  assert.deepEqual(stampFor([r1, null, r2], 1200), { matchId: 'M1', f: 618 });
  assert.equal(stampFor([r1], 1000 + 2001), null, 'too old: nobody is watching the set');
  assert.equal(stampFor([], 0), null);
  assert.deepEqual(parseReport('{"m":"M1","f":5}', 9), { m: 'M1', f: 5, at: 9 });
  for (const bad of ['x', '{"m":1,"f":5}', '{"m":"M","f":-1}', '{"m":"M","f":1.5}', '{"m":"","f":1}']) assert.equal(parseReport(bad, 0), null, bad);
});

test('mix packets: 5 frames each, a new game or a missing stamp closes the packet', () => {
  const p = new MixPacker(), s = f => ({ matchId: 'M1', f });
  for (let i = 0; i < 4; i++) assert.equal(p.push('a' + i, s(100 + i)), null);
  assert.deepEqual(p.push('a4', s(104)), { matchId: 'M1', f: 100, a: ['a0', 'a1', 'a2', 'a3', 'a4'] });
  p.push('b0', s(110));
  assert.deepEqual(p.push('c0', { matchId: 'M2', f: 0 }), { matchId: 'M1', f: 110, a: ['b0'] }, 'the rematch: the old game goes first');
  assert.deepEqual(p.push('x', null), { matchId: 'M2', f: 0, a: ['c0'] });
  assert.equal(p.push('y', null), null, 'no stamp, nothing pending: nothing');
});

test('voice packets for the bridge: CV header the bridge reads, clipped samples', () => {
  const b = Buffer.from(voicePacket(5, 77, new Float32Array([0, 1, -1, 2, -2, 0.5])));
  const v = voiceFrame(b);
  assert.equal(v.slot, 5); assert.equal(v.seq, 77);
  assert.deepEqual([...new Int16Array(v.pcm.buffer.slice(v.pcm.byteOffset, v.pcm.byteOffset + v.pcm.length))], [0, 32767, -32768, 32767, -32768, 16383]);
  assert.deepEqual([...fromB64(toB64(new Uint8Array([0, 255, 7])))], [0, 255, 7]);
});

test('opus fmtp: mono, FEC, 32 kbit/s at most; other params kept; a missing line added', () => {
  const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=0\r\n';
  const out = opusVoice(sdp);
  assert.match(out, /a=fmtp:111 minptime=10;useinbandfec=1;stereo=0;sprop-stereo=0;maxaveragebitrate=32000\r\n/);
  const none = opusVoice('a=rtpmap:96 opus/48000/2\r\n');
  assert.match(none, /a=rtpmap:96 opus\/48000\/2\r\na=fmtp:96 stereo=0;sprop-stereo=0;useinbandfec=1;maxaveragebitrate=32000/);
  assert.equal(opusVoice('a=rtpmap:0 PCMU/8000\r\n'), 'a=rtpmap:0 PCMU/8000\r\n');
});

test('talk setting, Browser Source addresses, meter', () => {
  assert.deepEqual(talkSetting(null, null, null), { mode: 'open', key: 'KeyV', pad: 4 });
  assert.deepEqual(talkSetting('pad', 'KeyB', '7'), { mode: 'pad', key: 'KeyB', pad: 7 });
  assert.deepEqual(talkSetting('weird', '', 'x'), { mode: 'open', key: 'KeyV', pad: 4 });
  assert.deepEqual(voicePages('http://127.0.0.1:7462', 'ab', [{ slot: 2, name: 'Kilik' }]),
    [{ slot: 2, name: 'Kilik', url: 'http://127.0.0.1:7462/obs-voice.html?k=ab&slot=2' }]);
  assert.equal(meterPct(0), 0); assert.equal(meterPct(1), 100); assert.equal(meterPct(0.001), 0); assert.equal(meterPct(0.1), 67);
});
