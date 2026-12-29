// SPDX-License-Identifier: MIT
// Pre-alpha review (agents/history/2026-12-prealpha-findings.md): public-lobby hardening.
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
  const client = (remote = {}) => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m), remote);
    return { id, inbox, send: m => hub.handle(id, m), last: t => [...inbox].reverse().find(m => m.t === t), all: t => inbox.filter(m => m.t === t) };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome').player; c.token = c.last('welcome').token; return c; };
  return { hub, clock, client, player };
}

function lobbyOf3(env) {
  const a = env.player('Hosta'), b = env.player('Bravo'), c = env.player('Charl');
  a.send({ t: 'lobby.create', name: 'x' });
  const lobbyId = a.last('lobby.state').lobby.id;
  b.send({ t: 'lobby.join', lobbyId }); c.send({ t: 'lobby.join', lobbyId });
  for (const x of [a, b, c]) x.send({ t: 'lobby.looking', on: true });   // challenges reach players looking to fight
  return { a, b, c };
}

test('F1 lobby.answer without a challenge does not start a match', () => {
  const env = setup();
  const { a, b } = lobbyOf3(env);
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });   // a never challenged b
  assert.equal(a.last('mm.found'), undefined, 'no match forced on the host');
  assert.equal(b.last('error')?.code, 'bad_target');
});

test('F1 lobby.answer accepts a real challenge once', () => {
  const env = setup();
  const { a, b, c } = lobbyOf3(env);
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  assert.equal(b.last('lobby.challenged').from.id, a.player.id);
  c.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });   // a challenged b, not c
  assert.equal(a.last('mm.found'), undefined);
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });
  assert.equal(a.last('mm.found').opponent.id, b.player.id);
  assert.equal(b.last('mm.found').opponent.id, a.player.id);
});

test('F1 a declined challenge cannot be accepted afterwards', () => {
  const env = setup();
  const { a, b } = lobbyOf3(env);
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: false });
  assert.equal(a.last('lobby.declined').by.id, b.player.id);
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });
  assert.equal(a.last('mm.found'), undefined);
});

test('F4 lobby.challenge is rate limited (no system-chat flood)', () => {
  const env = setup();
  const { a, b } = lobbyOf3(env);
  for (let i = 0; i < 20; i++) a.send({ t: 'lobby.challenge', playerId: b.player.id });
  assert.ok(b.all('lobby.challenged').length <= 8, `got ${b.all('lobby.challenged').length} challenges`);
  assert.equal(a.last('error')?.code, 'slow_down');
});

test('F2 login and register are rate limited per connection', () => {
  const env = setup();
  env.player('Victim');
  const c = env.client();
  for (let i = 0; i < 20; i++) c.send({ t: 'login', username: 'victim', password: 'guess' + i });
  const codes = c.all('error').map(e => e.code);
  assert.ok(codes.includes('slow_down'), codes.join(','));
  assert.ok(codes.filter(x => x === 'bad_login').length <= 5);
});

test('F2 repeated wrong passwords lock that account briefly, from any connection', () => {
  const env = setup();
  env.player('Victim');
  for (let k = 0; k < 4; k++) {
    const c = env.client();
    for (let i = 0; i < 4; i++) c.send({ t: 'login', username: 'victim', password: 'guess' });
  }
  const c = env.client();
  c.send({ t: 'login', username: 'victim', password: 'hunter22' });
  assert.equal(c.last('error')?.code, 'locked', 'even the right password waits after 10+ failures');
  env.clock.advance(10 * 60_000 + 1);
  const d = env.client();
  d.send({ t: 'login', username: 'victim', password: 'hunter22' });
  assert.ok(d.last('welcome'), 'unlocked after the window');
});

test('F3 logout ends the session: its token no longer resumes', () => {
  const env = setup();
  const a = env.player('Alpha');
  a.send({ t: 'logout' });
  assert.ok(a.last('logged_out'));
  const c = env.client();
  c.send({ t: 'resume', token: a.token });
  assert.equal(c.last('error')?.code, 'bad_session');
});

test('F5 tn.chat is rate limited like lobby chat', () => {
  const env = setup();
  const a = env.player('Alpha'), b = env.player('Bravo');
  a.send({ t: 'tn.create', name: 'Cup', size: 8 });
  const id = a.last('tn.state').tournament.id;
  for (let i = 0; i < 20; i++) b.send({ t: 'tn.chat', id, text: 'spam ' + i });
  assert.ok(a.last('tn.state').tournament.chat.length <= 8);
  assert.equal(b.last('error')?.code, 'slow_down');
});

test('F6 a player keeps at most 10 live sessions: the oldest token stops working', () => {
  const env = setup();
  const a = env.player('Alpha');
  const tokens = [a.token];
  for (let i = 0; i < 10; i++) {
    env.clock.advance(31_000);                       // past the per-connection login limit
    const c = env.client();
    c.send({ t: 'login', username: 'alpha', password: 'hunter22' });
    tokens.push(c.last('welcome').token);
  }
  const old = env.client(); old.send({ t: 'resume', token: tokens[0] });
  assert.equal(old.last('error')?.code, 'bad_session');
  const fresh = env.client(); fresh.send({ t: 'resume', token: tokens.at(-1) });
  assert.ok(fresh.last('welcome'));
});

test('F1 a challenge ends when the challenger leaves the lobby', () => {
  const env = setup();
  const { a, b } = lobbyOf3(env);
  const lobbyId = a.last('lobby.state').lobby.id;
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  a.send({ t: 'lobby.leave' });
  a.send({ t: 'lobby.join', lobbyId });
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });   // the old notice
  assert.equal(a.last('mm.found'), undefined, 'no match from a challenge made before leaving');
});

test('F1 an accept refused as busy keeps the challenge open', () => {
  const env = setup();
  const { a, b, c } = lobbyOf3(env);
  c.send({ t: 'lobby.challenge', playerId: a.player.id });
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });   // a and b play: a is busy
  assert.ok(a.last('mm.found'));
  a.send({ t: 'lobby.answer', playerId: c.player.id, accept: true });
  assert.equal(a.last('error')?.code, 'busy');
  a.inbox.length = 0;
  a.send({ t: 'lobby.answer', playerId: c.player.id, accept: true });
  assert.equal(a.last('error')?.code, 'busy', 'still the same challenge, still busy - not "no longer open"');
});

test('F1 starting a lobby match ends the players\' other open challenges', () => {
  const env = setup();
  const { a, b, c } = lobbyOf3(env);
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  c.send({ t: 'lobby.challenge', playerId: a.player.id });
  a.send({ t: 'lobby.answer', playerId: c.player.id, accept: true });     // a plays c instead
  assert.ok(a.last('mm.found'));
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });
  assert.equal(b.last('error')?.code, 'bad_target', 'a\'s challenge to b ended when a started playing c');
});

test('R3 wrong passwords from one address do not lock the player out from another', () => {
  const env = setup();
  env.player('Victim');
  for (let k = 0; k < 4; k++) {
    const c = env.client({ address: '203.0.113.5' });
    for (let i = 0; i < 4; i++) c.send({ t: 'login', username: 'victim', password: 'guess' });
  }
  const attacker = env.client({ address: '203.0.113.5' });
  attacker.send({ t: 'login', username: 'victim', password: 'hunter22' });
  assert.equal(attacker.last('error')?.code, 'locked', 'the guessing address is locked out of this name');
  const owner = env.client({ address: '198.51.100.7' });
  owner.send({ t: 'login', username: 'victim', password: 'hunter22' });
  assert.ok(owner.last('welcome'), 'the owner, from their own address, still gets in');
});

test('R5 chatting does not use up the challenge limit, and its error says what is limited', () => {
  const env = setup();
  const { a, b } = lobbyOf3(env);
  for (let i = 0; i < 8; i++) a.send({ t: 'lobby.chat', text: 'hi ' + i });
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  assert.ok(b.last('lobby.challenged'), 'a challenge right after chatting goes through');
  for (let i = 0; i < 10; i++) a.send({ t: 'lobby.challenge', playerId: b.player.id });
  assert.match(a.last('error')?.message ?? '', /challeng/i);
});

test('L10 a lobby password longer than 32 characters still lets people join', () => {
  const env = setup();
  const a = env.player('Hosta'), b = env.player('Bravo');
  const pw = 'x'.repeat(40);
  a.send({ t: 'lobby.create', name: 'x', password: pw });
  b.send({ t: 'lobby.join', lobbyId: a.last('lobby.state').lobby.id, password: pw });
  assert.equal(b.last('error'), undefined);
  assert.ok(b.last('lobby.state'));
});

test('R3 IPv6 guesses count per /64 network (rotating addresses inside one network does not reset them)', () => {
  const env = setup();
  env.player('Victim');
  for (let k = 0; k < 4; k++) {
    const c = env.client({ address: `2001:db8:1:2::${k + 1}` });
    for (let i = 0; i < 4; i++) c.send({ t: 'login', username: 'victim', password: 'guess' });
  }
  const again = env.client({ address: '2001:db8:1:2:ffff::9' });
  again.send({ t: 'login', username: 'victim', password: 'hunter22' });
  assert.equal(again.last('error')?.code, 'locked');
  const other = env.client({ address: '2001:db8:1:3::1' });
  other.send({ t: 'login', username: 'victim', password: 'hunter22' });
  assert.ok(other.last('welcome'), 'another network is not affected');
});
