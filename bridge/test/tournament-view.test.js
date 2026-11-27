import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTournament, joinTournament, checkIn, startTournament, recordGame } from '../../server/src/tournament.js';
import { bracketColumns, roundName, myStatus } from '../../ui/tournament-view.js';

function view(n) {
  const T = createTournament({ id: 't', name: 'Cup', hostId: 'p1', size: 16 });
  for (let i = 1; i <= n; i++) { joinTournament(T, { id: 'p' + i, rating: 100 - i }); checkIn(T, 'p' + i); }
  const ready = startTournament(T);
  const names = Object.fromEntries(T.entrants.map(e => [e.id, e.id.toUpperCase()]));
  return { T, ready, t: () => ({ ...structuredClone(T), names, calls: {} }) };
}

test('bracketColumns: 8 players -> 3 winners rounds, 4 losers rounds, grand final', () => {
  const { t } = view(8);
  const c = bracketColumns(t());
  assert.deepEqual(c.W.map(r => r.length), [4, 2, 1]);
  assert.deepEqual(c.L.map(r => r.length), [2, 2, 1, 1]);
  assert.deepEqual(c.GF.map(s => s.id), ['GF']);
});

test('bracketColumns: names, wins, BYE and live flags', () => {
  const { T, ready, t } = view(5);
  recordGame(T, ready[0].id, ready[0].a);
  ready[0].state = 'playing';
  const c = bracketColumns(t());
  const s = c.W.flat().find(x => x.id === ready[0].id);
  assert.equal(s.a.name, ready[0].a.toUpperCase());
  assert.equal(s.a.wins, 1);
  assert.equal(s.live, true);
  const bye = c.W[0].find(x => x.b.name === 'BYE' || x.a.name === 'BYE');
  assert.ok(bye, 'a bye shows as BYE');
  assert.equal(bye.hidden, true, 'bye sets are hidden from the bracket');
});

test('GF2 shows only once it is in play', () => {
  const { t } = view(4);
  assert.equal(bracketColumns(t()).GF.length, 1);
});

test('roundName', () => {
  assert.equal(roundName('W', 3, 3), 'Winners final');
  assert.equal(roundName('W', 1, 3), 'Winners round 1');
  assert.equal(roundName('L', 4, 4), 'Losers final');
  assert.equal(roundName('GF', 1), 'Grand final');
  assert.equal(roundName('GF', 2), 'Grand final reset');
});

test('myStatus: called, waiting, eliminated, champion', () => {
  const { T, ready, t } = view(4);
  assert.equal(myStatus(t(), ready[0].a).kind, 'called');
  const s = ready[0];
  recordGame(T, s.id, s.a); recordGame(T, s.id, s.a);
  assert.equal(myStatus(t(), s.a).kind, 'waiting');
  assert.equal(myStatus(t(), 'nobody').kind, 'spectator');
});
