// SPDX-License-Identifier: MIT
// Security review 2026-12-21: a player could fill another player's send queue (1,024 messages) with requests that each
// push an update to them, until the server dropped the victim: a forfeit in a running ranked or tournament game.
// Each of those paths now sends only when something changed, or at a bounded rate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(new AccountStore(null), { now: clock.now, random: () => 0.9 });
  hub.udpSend = () => {};
  let n = 0;
  const client = () => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    return { id, inbox, send: m => hub.handle(id, m), last: t => [...inbox].reverse().find(m => m.t === t), all: t => inbox.filter(m => m.t === t) };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome').player; return c; };
  return { hub, clock, player };
}

test('friend requests that change nothing for a player send them nothing', () => {
  const { player } = setup();
  const victim = player('Victim'), att = player('Attacker');
  for (let i = 0; i < 200; i++) for (const t of ['friend.cancel', 'friend.decline', 'friend.remove', 'friend.block', 'friend.unblock']) att.send({ t, id: victim.player.id });
  assert.equal(victim.all('friend.list').length, 0, 'a stranger made the server push the victim\'s friend list');
  // a real change still reaches them
  att.send({ t: 'friend.request', name: 'Victim' });
  const n = victim.all('friend.list').length;
  assert.ok(n >= 1);
  att.send({ t: 'friend.cancel', id: victim.player.id });
  assert.equal(victim.all('friend.list').length, n + 1, 'cancelling a real request updates them');
  for (let i = 0; i < 50; i++) att.send({ t: 'friend.cancel', id: victim.player.id });
  assert.equal(victim.all('friend.list').length, n + 1, 'repeats do not');
});

test('a repeated tn.ready does not resend the tournament to everyone', () => {
  const { player } = setup();
  const [a, b, c, d] = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map(player);
  a.send({ t: 'tn.create', name: 'Cup', size: 8 });
  const id = a.last('tn.state').tournament.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  a.send({ t: 'tn.start', id });
  a.send({ t: 'tn.ready', id });
  const before = c.all('tn.state').length;
  for (let i = 0; i < 200; i++) a.send({ t: 'tn.ready', id });
  assert.equal(c.all('tn.state').length, before, 'each repeat sent the tournament to the other entrants');
});

test('lobby.net and lobby.watch cannot flood the lobby', () => {
  const { player, clock } = setup();
  const a = player('NetA'), b = player('NetB');
  a.send({ t: 'lobby.create', name: 'Net' });
  const lid = a.last('lobby.state').lobby.id;
  b.send({ t: 'lobby.join', lobbyId: lid });
  const before = b.all('lobby.state').length;
  for (let i = 0; i < 200; i++) a.send({ t: 'lobby.net', ping: 40 + (i % 2), ctype: 'wired' });
  assert.equal(b.all('lobby.state').length - before, 1, 'alternating pings pushed the lobby each time');
  clock.advance(5_000);
  a.send({ t: 'lobby.net', ping: 90, ctype: 'wifi' });
  assert.equal(b.last('lobby.state').lobby.members.find(m => m.id === a.player.id).ping, 90, 'a later change still shows');
  const n = b.all('lobby.state').length;
  for (let i = 0; i < 200; i++) a.send({ t: 'lobby.watch', on: false });
  assert.ok(b.all('lobby.state').length - n <= 8, `lobby.watch pushed ${b.all('lobby.state').length - n} times in one second`);
  assert.equal(a.last('error')?.code, 'slow_down');
});

test('rendezvous packets do not send match.peer to both players every time', () => {
  const { hub, player, clock } = setup();
  const a = player('RvA'), b = player('RvB');
  a.send({ t: 'lobby.create', name: 'Rv' });
  b.send({ t: 'lobby.join', lobbyId: a.last('lobby.state').lobby.id });
  b.send({ t: 'lobby.looking', on: true });
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'nightmare' }); b.send({ t: 'cs.lock', matchId, charId: 'kilik' });
  const ka = a.last('match.start').key, kb = b.last('match.start').key;
  hub.onUdp({ matchId, playerId: a.player.id, key: ka }, { address: '1.2.3.4', port: 5000 });
  hub.onUdp({ matchId, playerId: b.player.id, key: kb }, { address: '5.6.7.8', port: 6000 });
  assert.equal(b.last('match.peer').peer.port, 5000, 'the players are introduced');
  const n = b.all('match.peer').length;
  for (let i = 0; i < 500; i++) hub.onUdp({ matchId, playerId: a.player.id, key: ka, local: i % 2 ? '10.0.0.2:1' : '10.0.0.3:1' }, { address: '1.2.3.4', port: 5000 });
  assert.equal(b.all('match.peer').length, n, 'the opponent flooded the other player with match.peer');
  clock.advance(1_000);
  hub.onUdp({ matchId, playerId: a.player.id, key: ka }, { address: '1.2.3.4', port: 5001 });
  assert.equal(b.last('match.peer').peer.port, 5001, 'a new address still goes through');
});
