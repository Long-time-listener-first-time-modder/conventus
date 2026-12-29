// SPDX-License-Identifier: MIT
// Live desync check: the two bridges swap the DLL's per-second checksums (S6 type 13) and compare them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Agent } from '../src/agent.js';

const fake = () => {
  const logs = [], sent = [];
  const self = { logs, sent, log: t => logs.push(t), sendPeer: (m, o) => sent.push(o) };
  for (const k of ['dllSum', 'peerSum', 'noteSum']) self[k] = Agent.prototype[k].bind(self);
  return self;
};

test('equal checksums count as equal, in either arrival order', () => {
  const a = fake(), m = { id: 'm1' };
  a.noteSum(m, 'ours', 60, 'abc', 1000); a.noteSum(m, 'theirs', 60, 'abc', 1100);
  a.noteSum(m, 'theirs', 120, 'def', 2000); a.noteSum(m, 'ours', 120, 'def', 2050);
  assert.equal(m.sums.ok, 2); assert.equal(m.sums.bad, 0); assert.equal(a.logs.length, 0);
});

test('a different checksum is a desync: logged with both values and the first frame', () => {
  const a = fake(), m = { id: 'm2' };
  a.noteSum(m, 'ours', 60, 'aa', 1000); a.noteSum(m, 'theirs', 60, 'aa', 1000);
  a.noteSum(m, 'theirs', 120, 'bb', 2000); a.noteSum(m, 'ours', 120, 'cc', 2000);
  assert.equal(m.sums.bad, 1); assert.equal(m.sums.first, 120);
  assert.match(a.logs[0], /match m2: DESYNC at frame 120 \(checksum ours cc, theirs bb\)/);
});

test('only fresh checksums pair (frame numbers start again each fight); the waiting list stays small', () => {
  const a = fake(), m = { id: 'm3' };
  a.noteSum(m, 'ours', 60, 'old', 0);
  a.noteSum(m, 'theirs', 60, 'new', 60000);              // a later fight's frame 60: not compared with the old one
  assert.equal(m.sums.bad, 0); assert.equal(m.sums.ok, 0);
  for (let f = 0; f < 500; f++) a.noteSum(m, 'ours', 1000 + f, 'x', 70000);
  assert.ok(m.sums.ours.size <= 65);
});

test('the DLL checksum goes to the opponent only on a linked match; bad peer messages are ignored', () => {
  const a = fake();
  a.match = null; a.dllSum(60, 0x1234n); assert.equal(a.sent.length, 0);
  a.match = { id: 'm4', linked: true, udp: {} };
  a.dllSum(60, 0x1234n);
  assert.deepEqual(a.sent, [{ t: 'sum', f: 60, c: '1234' }]);
  a.peerSum(a.match, { f: 60, c: 'zz' }); a.peerSum(a.match, { f: -1, c: '12' }); a.peerSum(a.match, { f: 60.5, c: '12' });
  assert.equal(a.match.sums.ok + a.match.sums.bad, 0);
  a.peerSum(a.match, { f: 60, c: '1234' });
  assert.equal(a.match.sums.ok, 1);
});

test('first-round frame delay keeps rollbacks short: 1 / 2 / 3 / 4 frames at 35 / 80 / 125 ms', () => {
  const d = Agent.ggpoDelayFor;
  assert.deepEqual([0, 35, 36, 80, 81, 125, 126, 400].map(d), [1, 1, 2, 2, 3, 3, 4, 4]);
});
