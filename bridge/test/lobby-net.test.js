// SPDX-License-Identifier: MIT
// Lobby member connection badge: ping and wired / Wi-Fi with signal bars.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netBadge } from '../../ui/lobby-net.js';

test('netBadge: ping, connection type and bars; unmeasured shows dots', () => {
  assert.deepEqual([netBadge(42.4, 'wired').text, netBadge(42.4, 'wired').bars], ['42 ms · Wired', 4]);
  assert.equal(netBadge(110, 'wifi').text, '110 ms · Wi-Fi');
  assert.equal(netBadge(110, 'wifi').bars, 3);
  assert.equal(netBadge(180, 'unknown').text, '180 ms');
  assert.equal(netBadge(180, 'unknown').bars, 2);
  assert.equal(netBadge(400, 'wired').bars, 1);
  assert.deepEqual([netBadge(null, 'unknown').text, netBadge(null, 'unknown').bars], ['…', 0]);
  assert.equal(netBadge(null, 'wifi').text, 'Wi-Fi');
});
