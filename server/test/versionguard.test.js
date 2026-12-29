// SPDX-License-Identifier: MIT
// Version guard (docs/design/specs/2026-12-10-version-guard-design.md): launchers on a different build stamp
// (netcode) log in but cannot play; the server tells them an update from GitHub is required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

// both players lock a fighter: the server sends match.start
function lockBoth(a, b) {
  const matchId = a.last('mm.found').matchId;
  for (const c of [a, b]) c.send({ t: 'cs.lock', matchId, charId: 'nightmare' });
  return a.last('match.start');
}

function setup(opts = { netcode: 3 }) {
  const hub = new Hub(new AccountStore(null), { now: () => 1_000_000, random: () => 0.9, ...opts });
  hub.udpSend = () => {};
  let n = 0;
  return (name, netcode) => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    const c = { inbox, send: m => hub.handle(id, m), last: t => [...inbox].reverse().find(m => m.t === t) };
    c.send({ t: 'register', username: name, password: 'hunter22', ...(netcode === undefined ? {} : { netcode }) });
    c.player = c.last('welcome')?.player;
    return c;
  };
}

test('same netcode: no warning, matchmaking works and match.start carries the netcode', () => {
  const p = setup();
  const a = p('SameA', 3), b = p('SameB', 3);
  assert.equal(a.last('version.guard'), undefined);
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  assert.ok(a.last('mm.found'));
  assert.equal(lockBoth(a, b).netcode, 3);
});

test('older launcher: logs in, gets update_required, cannot queue, challenge or enter a tournament', () => {
  const p = setup();
  const old = p('OldOne', 2), none = p('NoStamp'), ok = p('Current', 3);
  assert.ok(old.player, 'logs in');
  const g = old.last('version.guard');
  assert.equal(g.code, 'update_required');
  assert.match(g.message, /GitHub/);
  assert.equal(none.last('version.guard').code, 'update_required', 'no netcode sent = an older launcher');
  old.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(old.last('error').code, 'update_required');
  ok.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(ok.last('mm.found'), undefined, 'the older one was never queued');
  ok.send({ t: 'mm.cancel' });
  ok.send({ t: 'lobby.create', name: 'Room' });
  const lobbyId = ok.last('lobby.state').lobby.id;
  old.send({ t: 'lobby.join', lobbyId });
  assert.ok(old.last('lobby.state'), 'can still join and chat');
  old.send({ t: 'lobby.queue' });
  assert.equal(old.last('error').code, 'update_required');
  old.send({ t: 'lobby.challenge', playerId: ok.player.id });
  assert.equal(old.last('error').code, 'update_required');
  ok.send({ t: 'lobby.challenge', playerId: old.player.id });
  old.send({ t: 'lobby.answer', playerId: ok.player.id, accept: true });
  assert.equal(old.last('error').code, 'update_required');
  assert.equal(old.last('match.start'), undefined);
  ok.send({ t: 'tn.create', name: 'Cup', size: 4 });
  const tid = ok.last('tn.state').tournament?.id ?? ok.last('tn.state').id;
  ok.send({ t: 'tn.public', id: tid, on: true });
  old.send({ t: 'tn.join', id: tid });
  assert.equal(old.last('error').code, 'update_required');
});

test('newer launcher than the server: server_outdated, no play', () => {
  const p = setup();
  const nu = p('FromTheFuture', 4);
  assert.equal(nu.last('version.guard').code, 'server_outdated');
  nu.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(nu.last('error').code, 'server_outdated');
});

test('gate off (no netcode option): any launcher plays, match.start netcode is null', () => {
  const p = setup({});
  const a = p('OffA'), b = p('OffB', 7);
  assert.equal(a.last('version.guard'), undefined);
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(lockBoth(a, b).netcode, null);
});
