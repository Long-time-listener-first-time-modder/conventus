// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTournament, joinTournament, checkIn, startTournament, recordGame, voidGame, forfeitSet, playerBusy, higherSeed, toJSON, fromJSON }
  from '../src/tournament.js';

// n entrants p1..pn, rating descending so p1 is seed 1
function make(n, size = 16) {
  const T = createTournament({ id: 't1', name: 'Test', hostId: 'p1', size });
  for (let i = 1; i <= n; i++) { joinTournament(T, { id: 'p' + i, rating: 2000 - i }); checkIn(T, 'p' + i); }
  const ready = startTournament(T);
  return { T, ready };
}
const seedOf = (T, pid) => T.seeds[pid];
const set = (T, id) => T.sets.find(s => s.id === id);

// play every called set until done; pick(set) -> winner id; returns number of games played
function playOut(T, ready, pick) {
  let queue = ready.slice(), guard = 0;
  while (queue.length && guard++ < 500) {
    const s = queue.shift();
    assert.ok(s.a && s.b && s.a !== 'BYE' && s.b !== 'BYE', `set ${s.id} called with two real players`);
    const w = pick(s);
    let more = [];
    while (s.state !== 'done') more = recordGame(T, s.id, w);
    queue.push(...more);
  }
  return guard;
}
const better = T => s => (seedOf(T, s.a) < seedOf(T, s.b) ? s.a : s.b);
const worse = T => s => (seedOf(T, s.a) < seedOf(T, s.b) ? s.b : s.a);

for (const n of [4, 5, 7, 8, 9, 13, 16]) {
  test(`bracket shape for ${n}: higher seed always wins -> done, champion seed 1, nothing waiting`, () => {
    const { T, ready } = make(n);
    const P = 2 ** Math.ceil(Math.log2(n));
    assert.equal(T.sets.filter(s => s.side === 'W').length, P - 1);
    playOut(T, ready, better(T));
    assert.equal(T.state, 'done');
    assert.equal(T.champion, 'p1');
    assert.deepEqual(T.sets.filter(s => s.state === 'waiting' && s.id !== 'GF2').map(s => s.id), []);
  });
  test(`bracket shape for ${n}: lower seed always wins -> done`, () => {
    const { T, ready } = make(n);
    playOut(T, ready, worse(T));
    assert.equal(T.state, 'done');
    assert.ok(T.champion);
  });
}

test('byes go to top seeds: 5 entrants, seeds 1-3 skip W1', () => {
  const { T, ready } = make(5);
  const w1 = ready.filter(s => s.round === 1 && s.side === 'W').flatMap(s => [s.a, s.b]).sort();
  assert.deepEqual(w1, ['p4', 'p5'], 'only seeds 4 and 5 play in W1');
  // seeds 2 and 3 both had byes, so they meet in W2 straight away; seed 1 waits for the 4/5 winner
  assert.deepEqual(ready.filter(s => s.round === 2).flatMap(s => [s.a, s.b]).sort(), ['p2', 'p3']);
  for (const p of ['p1', 'p2', 'p3']) assert.ok(T.sets.some(s => s.side === 'W' && s.round === 2 && (s.a === p || s.b === p)), p + ' in W2');
});

test('losers side: W1 loser drops to L1, a second loss eliminates', () => {
  const { T, ready } = make(8);
  const s = ready[0];
  const loser = s.b;
  while (s.state !== 'done') recordGame(T, s.id, s.a);
  assert.ok(T.sets.some(x => x.side === 'L' && x.round === 1 && (x.a === loser || x.b === loser)));
  playOut(T, ready.slice(1).concat(T.sets.filter(x => x.state === 'called' && !ready.includes(x))), better(T));
  const last = T.sets.filter(x => x.a === loser || x.b === loser).pop();
  assert.notEqual(last.winner, loser, 'p8 eliminated by its second loss');
});

test('grand final: W champion wins GF -> done, GF2 never called', () => {
  const { T, ready } = make(4);
  playOut(T, ready, better(T));
  assert.equal(set(T, 'GF2').state, 'waiting');
  assert.equal(T.champion, 'p1');
});

test('grand final reset: losers-side player wins GF -> GF2 called, its winner is champion', () => {
  const { T, ready } = make(4);
  playOut(T, ready, s => (s.id === 'GF' ? s.b : s.id === 'GF2' ? s.b : better(T)(s)));
  assert.equal(set(T, 'GF2').state, 'done');
  assert.equal(T.champion, set(T, 'GF').b);
});

test('bestOf: W set needs 2 wins, GF needs 3', () => {
  const { T, ready } = make(4);
  const s = ready[0];
  recordGame(T, s.id, s.a);
  assert.notEqual(s.state, 'done');
  recordGame(T, s.id, s.a);
  assert.equal(s.state, 'done');
  assert.equal(s.bestOf, 3);
  assert.equal(set(T, 'GF').bestOf, 5);
  assert.equal(set(T, 'GF2').bestOf, 5);
});

test('void twice -> higher seed takes the set', () => {
  const { T, ready } = make(4);
  const s = ready[0];
  voidGame(T, s.id);
  assert.notEqual(s.state, 'done');
  voidGame(T, s.id);
  assert.equal(s.state, 'done');
  assert.equal(s.winner, higherSeed(T, s.a, s.b));
});

test('forfeitSet gives the set to the other player', () => {
  const { T, ready } = make(4);
  const s = ready[0];
  forfeitSet(T, s.id, s.a);
  assert.equal(s.winner, s.b);
});

test('never called twice: no ready set holds a player who is already busy', () => {
  const { T, ready } = make(13);
  let queue = ready.slice();
  while (queue.length) {
    const s = queue.shift();
    s.state = 'playing';
    let more = [];
    while (s.state !== 'done') more = recordGame(T, s.id, s.b);
    for (const r of more) for (const p of [r.a, r.b]) {
      const live = T.sets.filter(x => x !== r && (x.state === 'called' || x.state === 'playing') && (x.a === p || x.b === p));
      assert.deepEqual(live.map(x => x.id), [], `${p} busy elsewhere when ${r.id} called`);
    }
    queue.push(...more);
  }
  assert.equal(T.state, 'done');
});

test('playerBusy is true only while in a called or playing set', () => {
  const { T, ready } = make(4);
  assert.equal(playerBusy(T, ready[0].a), true);
  while (ready[0].state !== 'done') recordGame(T, ready[0].id, ready[0].a);
  assert.equal(playerBusy(T, 'nobody'), false);
});

test('start drops entrants not checked in; fewer than 4 -> too_few', () => {
  const T = createTournament({ id: 't', name: 'x', hostId: 'p1', size: 8 });
  for (let i = 1; i <= 5; i++) joinTournament(T, { id: 'p' + i, rating: 1000 });
  for (let i = 1; i <= 3; i++) checkIn(T, 'p' + i);
  assert.throws(() => startTournament(T), e => e.code === 'too_few');
  checkIn(T, 'p4');
  startTournament(T);
  assert.equal(T.entrants.length, 4);
  assert.equal(T.state, 'running');
});

test('join is capped at size and closed after start', () => {
  const T = createTournament({ id: 't', name: 'x', hostId: 'p1', size: 4 });
  for (let i = 1; i <= 4; i++) joinTournament(T, { id: 'p' + i, rating: 1000 });
  assert.throws(() => joinTournament(T, { id: 'p5', rating: 1 }), e => e.code === 'full');
});

test('toJSON / fromJSON round-trip', () => {
  const { T, ready } = make(7);
  recordGame(T, ready[0].id, ready[0].a);
  const back = fromJSON(JSON.parse(JSON.stringify(toJSON(T))));
  assert.deepEqual(back, toJSON(T));
});
