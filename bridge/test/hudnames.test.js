// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { hudBody } from '../src/agent.js';

const players = [{ id: 'A', side: 1, char: 'taki', username: 'Alpha' }, { id: 'B', side: 2, char: 'voldo', username: 'Bravo' }];

test('HUD body: connection types plus the left / right account names', () => {
  assert.deepEqual(hudBody({ side: 1, players, peerCtype: 'Wi-Fi' }, 'Wired'), { me: 'Wired', opp: 'Wi-Fi', p1: 'Alpha', p2: 'Bravo' });
});

test('HUD body: names stay on their side whichever side we are', () => {
  const b = hudBody({ side: 2, players }, 'Wired');
  assert.equal(b.p1, 'Alpha'); assert.equal(b.p2, 'Bravo');
  assert.equal(b.opp, '?');
});

test('HUD body: no names (practice, spectate) leaves them out; odd names are trimmed and capped', () => {
  assert.deepEqual(hudBody({ side: 1, players: [{ side: 1 }, { side: 2 }] }, undefined), { me: '?', opp: '?' });
  assert.equal(hudBody({ side: 1, players: [{ side: 1, username: '  ' + 'x'.repeat(40) + ' ' }, { side: 2 }] }, 'Wired').p1.length, 16);
  assert.equal(hudBody({ side: 1 }, 'Wired').p1, undefined);
});
