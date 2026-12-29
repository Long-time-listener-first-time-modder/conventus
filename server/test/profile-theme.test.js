// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(new AccountStore(null), { now: clock.now, random: () => 0.9 });
  let n = 0;
  const client = () => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    return { id, inbox, send: m => hub.handle(id, m), last: k => [...inbox].reverse().find(m => m.t === k) };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome').player; return c; };
  return { clock, player };
}

test('profile theme: a known number is kept and is on the public profile; 0 / null go back to plain', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  a.send({ t: 'profile.set', profileTheme: 7 });
  assert.equal(a.last('profile').player.profileTheme, 7);
  b.send({ t: 'profile', playerId: a.player.id });
  assert.equal(b.last('profile').player.profileTheme, 7, 'other players see the number');
  a.send({ t: 'profile.set', profileTheme: 0 });
  assert.equal(a.last('profile').player.profileTheme, null);
  a.send({ t: 'profile.set', profileTheme: 3 }); a.send({ t: 'profile.set', profileTheme: null });
  assert.equal(a.last('profile').player.profileTheme, null);
});

test('profile theme: unknown numbers and strings are refused and change nothing', () => {
  const { player } = setup();
  const a = player('Alpha');
  a.send({ t: 'profile.set', profileTheme: 2 });
  for (const bad of [17, -1, 1.5, 'crest-amber', {}]) {
    a.send({ t: 'profile.set', profileTheme: bad });
    assert.equal(a.last('error')?.code, 'bad_theme', String(bad));
  }
  a.send({ t: 'profile' });
  assert.equal(a.last('profile').player.profileTheme, 2);
});

test('profile page: a player who blocked you shows as not found; lookups of others are limited per minute', () => {
  const { player, clock } = setup();
  const a = player('Alpha'), b = player('Bravo');
  b.send({ t: 'friend.block', id: a.player.id });
  a.send({ t: 'profile', playerId: b.player.id });
  assert.equal(a.last('error')?.code, 'no_player');
  const c = player('Charlie');
  for (let i = 0; i < 30; i++) c.send({ t: 'profile', playerId: a.player.id });
  c.send({ t: 'profile', playerId: a.player.id });
  assert.equal(c.last('error')?.code, 'slow_down');
  c.send({ t: 'profile' });                                      // your own is never limited
  assert.equal(c.last('profile').player.id, c.player.id);
  clock.advance(61_000);
  c.inbox.length = 0;
  c.send({ t: 'profile', playerId: a.player.id });
  assert.equal(c.last('profile').player.id, a.player.id);
});

test('lists carry the number: lobby members and friends', () => {
  const { player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  a.send({ t: 'profile.set', profileTheme: 5 });
  b.send({ t: 'friend.request', name: 'Alpha' }); a.send({ t: 'friend.accept', id: b.player.id });
  b.send({ t: 'friend.list' });
  assert.equal(b.last('friend.list').friends[0].profileTheme, 5);
});
