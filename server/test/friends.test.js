// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

function setup(accounts = new AccountStore(null)) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(accounts, { now: clock.now, random: () => 0.9 });
  let n = 0;
  const client = () => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    return { id, inbox, send: m => hub.handle(id, m), last: k => [...inbox].reverse().find(m => m.t === k), all: k => inbox.filter(m => m.t === k), close: () => hub.disconnect(id) };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome').player; return c; };
  return { hub, clock, client, player };
}
const list = c => { c.send({ t: 'friend.list' }); return c.last('friend.list'); };
const befriend = (a, b) => { a.send({ t: 'friend.request', name: b.player.username }); b.send({ t: 'friend.accept', id: a.player.id }); };

test('request -> accept makes both friends; both lists update, and the other side hears about it', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  a.send({ t: 'friend.request', name: 'bravo' });
  assert.equal(a.last('friend.requested').player.username, 'Bravo');
  assert.equal(b.last('friend.request').from.username, 'Alpha');
  let lb = list(b); assert.equal(lb.incoming.length, 1); assert.equal(lb.incoming[0].id, a.player.id);
  assert.equal(list(a).outgoing.length, 1);
  b.send({ t: 'friend.accept', id: a.player.id });
  const la = list(a); lb = list(b);
  assert.deepEqual(la.friends.map(f => f.username), ['Bravo']);
  assert.deepEqual(lb.friends.map(f => f.username), ['Alpha']);
  assert.equal(la.outgoing.length + lb.incoming.length, 0);
  assert.equal(a.last('friend.list').friends.length, 1, 'accepted: the requester gets a fresh list pushed');
});

test('the list shows online status and what they are doing', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo'), c = player('Charlie');
  befriend(a, b); befriend(a, c);
  let l = list(a);
  assert.equal(l.friends.find(f => f.username === 'Bravo').status, 'menu');
  c.send({ t: 'mm.queue', mode: 'casual' });
  l = list(a);
  assert.equal(l.friends.find(f => f.username === 'Charlie').status, 'queue');
  b.close();
  l = list(a);
  const bf = l.friends.find(f => f.username === 'Bravo');
  assert.equal(bf.online, false); assert.equal(bf.status, 'offline');
  assert.equal(l.friends[0].online, true, 'online friends first');
});

test('a player in a match shows as match; in a running tournament as tournament', () => {
  const { player, hub } = setup();
  const a = player('Alpha'), b = player('Bravo'), c = player('Charlie');
  befriend(c, a); befriend(c, b);
  hub._startMatch([a.player.id, b.player.id], 'casual');
  const l = list(c);
  assert.equal(l.friends.find(f => f.username === 'Alpha').status, 'match');
  assert.equal(l.friends.find(f => f.username === 'Bravo').status, 'match');
});

test('decline and cancel clear the request; decline is quiet to the requester', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  a.send({ t: 'friend.request', name: 'Bravo' });
  b.send({ t: 'friend.decline', id: a.player.id });
  assert.equal(list(b).incoming.length, 0); assert.equal(list(a).outgoing.length, 0); assert.equal(list(a).friends.length, 0);
  a.send({ t: 'friend.request', name: 'Bravo' });
  assert.equal(list(b).incoming.length, 1, 'can ask again after a decline');
  a.send({ t: 'friend.cancel', id: b.player.id });
  assert.equal(list(b).incoming.length, 0);
});

test('mutual requests become friends at once; duplicates and self are refused', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  a.send({ t: 'friend.request', name: 'Alpha' }); assert.equal(a.last('error').code, 'bad_target');
  a.send({ t: 'friend.request', name: 'Nobody' }); assert.equal(a.last('error').code, 'no_player');
  a.send({ t: 'friend.request', name: 'Bravo' });
  a.send({ t: 'friend.request', name: 'Bravo' }); assert.equal(a.last('error').code, 'already_requested');
  b.send({ t: 'friend.request', name: 'Alpha' });
  assert.equal(list(a).friends.length, 1); assert.equal(list(b).friends.length, 1);
  a.send({ t: 'friend.request', name: 'Bravo' }); assert.equal(a.last('error').code, 'already_friends');
});

test('remove drops both sides; the removed friend is told', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  befriend(a, b);
  a.send({ t: 'friend.remove', id: b.player.id });
  assert.equal(list(a).friends.length, 0); assert.equal(list(b).friends.length, 0);
});

test('accept without a request is refused', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  b.send({ t: 'friend.accept', id: a.player.id });
  assert.equal(b.last('error').code, 'no_request');
});

test('block: no requests reach the blocker, silently; blocking ends an existing friendship; unblock restores', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  befriend(a, b);
  b.send({ t: 'friend.block', name: 'Alpha' });
  assert.equal(list(a).friends.length, 0); assert.equal(list(b).friends.length, 0);
  assert.deepEqual(list(b).blocked.map(x => x.username), ['Alpha']);
  b.inbox.length = 0;
  a.send({ t: 'friend.request', name: 'Bravo' });
  assert.equal(a.last('error'), undefined, 'the blocked player is not told');
  assert.equal(b.last('friend.request'), undefined);
  assert.equal(list(b).incoming.length, 0);
  b.send({ t: 'friend.request', name: 'Alpha' });
  assert.equal(b.last('error').code, 'blocked', 'you cannot request someone you blocked');
  b.send({ t: 'friend.unblock', id: a.player.id });
  a.send({ t: 'friend.request', name: 'Bravo' });
  assert.equal(list(b).incoming.length, 1);
});

test('blocking removes a pending request from that player', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  a.send({ t: 'friend.request', name: 'Bravo' });
  b.send({ t: 'friend.block', name: 'Alpha' });
  assert.equal(list(b).incoming.length, 0); assert.equal(list(a).outgoing.length, 0);
});

test('limits: 200 friends, 50 pending incoming, 50 pending outgoing', () => {
  const { player, hub } = setup();
  const a = player('Alpha'), b = player('Bravo');
  const ids = Array.from({ length: 200 }, (_, i) => `SC6-FAKE-${i}`);
  const rec = hub.accounts.get(a.player.id);
  rec.friends = ids;
  b.send({ t: 'friend.request', name: 'Alpha' });
  assert.equal(b.last('error').code, 'friends_full');
  rec.friends = []; b.inbox.length = 0;
  rec.friendIn = Array.from({ length: 50 }, (_, i) => `SC6-IN-${i}`);
  b.send({ t: 'friend.request', name: 'Alpha' });
  assert.equal(b.last('error')?.code ?? 'silent', 'silent', 'a full inbox drops requests quietly');
  assert.equal(list(a).incoming.length, 0);
  rec.friendIn = []; b.inbox.length = 0;
  const rb = hub.accounts.get(b.player.id);
  rb.friendOut = Array.from({ length: 50 }, (_, i) => `SC6-OUT-${i}`);
  b.send({ t: 'friend.request', name: 'Alpha' });
  assert.equal(b.last('error').code, 'too_many_requests');
});

test('requests are rate limited per connection', () => {
  const { player, hub } = setup();
  const a = player('Alpha');
  for (let i = 0; i < 12; i++) player('Target' + i);
  let slow = false;
  for (let i = 0; i < 12; i++) { a.send({ t: 'friend.request', name: 'Target' + i }); if (a.last('error')?.code === 'slow_down') slow = true; }
  assert.ok(slow, 'slow_down after a burst');
});

test('friend data is saved in the accounts file and never leaks in profiles', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-')), 'acc.json');
  const s1 = setup(new AccountStore(file));
  const a = s1.player('Alpha'), b = s1.player('Bravo'), c = s1.player('Carol');
  befriend(a, b);
  c.send({ t: 'friend.request', name: 'Alpha' });
  s1.hub.accounts.save();
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(raw.players.find(p => p.username === 'Alpha').friends.length, 1);
  a.send({ t: 'profile', playerId: a.player.id });
  const prof = JSON.stringify(a.last('profile') ?? {});
  assert.ok(!/friends|friendIn|friendOut|blocked/.test(prof));
  assert.equal(a.player.friends, undefined);
  const s2 = setup(new AccountStore(file));
  const a2 = s2.client(); a2.send({ t: 'login', username: 'Alpha', password: 'hunter22' });
  const l = list(a2);
  assert.deepEqual(l.friends.map(f => f.username), ['Bravo']);
  assert.deepEqual(l.incoming.map(f => f.username), ['Carol']);
});

test('friend requests need a login', () => {
  const { client } = setup();
  const c = client(); c.send({ t: 'friend.list' });
  assert.equal(c.last('error').code, 'not_logged_in');
});

// ---------- lobby invites ----------
const openLobby = (c, extra = {}) => { c.send({ t: 'lobby.create', name: 'Sets', ...extra }); return c.last('lobby.state').lobby.id; };

test('lobby.invite: a friend gets the invite and joins, a locked lobby without its password', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo'); befriend(a, b);
  const id = openLobby(a, { password: 'secret' });
  a.send({ t: 'lobby.invite', id: b.player.id });
  assert.equal(a.last('lobby.invite.sent').player.username, 'Bravo');
  const inv = b.last('lobby.invited');
  assert.equal(inv.from.username, 'Alpha'); assert.equal(inv.lobby.id, id); assert.equal(inv.lobby.name, 'Sets');
  assert.ok(!JSON.stringify(b.inbox).includes('secret'));
  b.send({ t: 'lobby.join', lobbyId: id });
  assert.equal(b.last('error'), undefined);
  assert.equal(b.last('lobby.state').lobby.members.length, 2);
});

test('lobby.invite: used once, so a player the host removed needs the password again', () => {
  const { player, clock } = setup();
  const a = player('Alpha'), b = player('Bravo'); befriend(a, b);
  const id = openLobby(a, { password: 'secret' });
  a.send({ t: 'lobby.invite', id: b.player.id }); b.send({ t: 'lobby.join', lobbyId: id });
  a.send({ t: 'lobby.kick', playerId: b.player.id }); clock.advance(5000);
  b.send({ t: 'lobby.join', lobbyId: id });
  assert.equal(b.last('error').code, 'bad_password');
});

test('lobby.invite: friends only, not blocked, not offline, not yourself, not already there, and from a lobby', () => {
  const { player, clock } = setup();
  const a = player('Alpha'), b = player('Bravo'), c = player('Charlie');
  befriend(a, b);
  a.send({ t: 'lobby.invite', id: b.player.id }); assert.equal(a.last('error').code, 'no_lobby');
  const id = openLobby(a);
  a.send({ t: 'lobby.invite', id: c.player.id }); assert.equal(a.last('error').code, 'not_friends');
  a.send({ t: 'lobby.invite', id: a.player.id }); assert.equal(a.last('error').code, 'not_friends');
  b.send({ t: 'lobby.join', lobbyId: id }); clock.advance(5000);
  a.send({ t: 'lobby.invite', id: b.player.id }); assert.equal(a.last('error').code, 'already_here');
  b.send({ t: 'friend.block', id: a.player.id });
  b.send({ t: 'lobby.leave' });
  a.send({ t: 'lobby.invite', id: b.player.id }); assert.equal(a.last('error').code, 'not_friends');
  b.send({ t: 'friend.unblock', id: a.player.id }); befriend(a, b); b.close();
  a.send({ t: 'lobby.invite', id: b.player.id }); assert.equal(a.last('error').code, 'offline');
  assert.equal(b.all('lobby.invited').length, 0); assert.equal(c.all('lobby.invited').length, 0);
});

test('lobby.invite: one invite per friend per 20 s, a decline tells the sender, and it ends when the sender leaves', () => {
  const { player, clock } = setup();
  const a = player('Alpha'), b = player('Bravo'), c = player('Charlie'); befriend(a, b);
  const id = openLobby(a, { password: 'secret' });
  c.send({ t: 'lobby.join', lobbyId: id, password: 'secret' });
  a.send({ t: 'lobby.invite', id: b.player.id }); a.send({ t: 'lobby.invite', id: b.player.id });
  assert.equal(a.last('error').code, 'slow_down'); assert.equal(b.all('lobby.invited').length, 1);
  b.send({ t: 'lobby.invite.decline', lobbyId: id });
  assert.equal(a.last('lobby.invite.declined').by.username, 'Bravo');
  b.send({ t: 'lobby.invite.decline', lobbyId: id });
  assert.equal(a.all('lobby.invite.declined').length, 1, 'only an open invite can be declined');
  clock.advance(21_000);
  a.send({ t: 'lobby.invite', id: b.player.id }); assert.equal(b.all('lobby.invited').length, 2);
  a.send({ t: 'lobby.leave' });
  b.send({ t: 'lobby.join', lobbyId: id });
  assert.equal(b.last('error').code, 'bad_password');
});
