import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTournament, joinTournament, checkIn, startTournament, recordGame } from '../../server/src/tournament.js';
import { setCards, obsState, specChatLines, followSet, specChatFor, bracketColumns, roundName, myStatus } from '../../ui/tournament-view.js';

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

// ---------- tournament roles: tags, panels, role menus ----------
import { tagLabel, panels, roleMenu, people } from '../../ui/tournament-view.js';

const rt = (over = {}) => ({
  hostId: 'p1', acting: null, state: 'open', names: { p1: 'Ann', p2: 'Bo', p3: 'Cy', p9: 'Zed' },
  entrants: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }],
  roles: { mods: ['p2'], streamTechs: [], streams: [], commentators: [] }, ...over,
});

test('tag labels', () => {
  assert.equal(tagLabel('tech'), 'Stream Tech');
  assert.equal(tagLabel('creator'), 'Creator');
  assert.equal(tagLabel('system'), 'Conventus');
  assert.equal(tagLabel('nope'), '');
});

test('panels: organizer only with staff data, stream crew only with crew data', () => {
  assert.deepEqual(panels(rt()), ['players']);
  assert.deepEqual(panels(rt({ staff: { log: [] } })), ['players', 'organizer']);
  assert.deepEqual(panels(rt({ staff: { log: [] }, crew: {} })), ['players', 'organizer', 'crew']);
});

test('role menu: creator gives mod and stream tech; stream roles never to a player in the bracket', () => {
  assert.deepEqual(roleMenu(rt(), 'p1', 'p2'), [{ role: 'mod', on: true }, { role: 'tech', on: false }]);
  assert.deepEqual(roleMenu(rt(), 'p1', 'p9'), [{ role: 'mod', on: false }, { role: 'tech', on: false }, { role: 'stream', on: false }, { role: 'commentator', on: false }]);
});

test('role menu: a mod gives nothing, a stream tech gives stream and commentator, an acting creator no mods', () => {
  assert.deepEqual(roleMenu(rt(), 'p2', 'p9'), []);
  const t = rt({ roles: { mods: ['p2'], streamTechs: ['p3'], streams: ['p9'], commentators: [] } });
  assert.deepEqual(roleMenu(t, 'p3', 'p9'), [{ role: 'stream', on: true }, { role: 'commentator', on: false }]);
  assert.deepEqual(roleMenu(rt({ acting: 'p2' }), 'p2', 'p9').map(x => x.role), ['tech', 'stream', 'commentator']);
  assert.deepEqual(roleMenu(rt(), 'p1', 'p1'), []);              // not on yourself
});

test('people: entrants and role holders once each, with their tags highest first', () => {
  const t = rt({ roles: { mods: ['p2'], streamTechs: ['p9'], streams: [], commentators: [] } });
  assert.deepEqual(people(t), [
    { id: 'p1', name: 'Ann', tags: ['creator', 'player'] },
    { id: 'p2', name: 'Bo', tags: ['mod', 'player'] },
    { id: 'p3', name: 'Cy', tags: ['player'] },
    { id: 'p9', name: 'Zed', tags: ['tech'] },
  ]);
});

test('specChatLines: the last 8 chat lines as {tag, name, text} for the in-game chat', () => {
  const chat = Array.from({ length: 12 }, (_, i) => ({ from: `p${i}`, name: `P${i}`, text: `t${i}`, ts: i, tag: i === 11 ? 'system' : 'mod' }));
  const out = specChatLines(chat);
  assert.equal(out.length, 8);
  assert.deepEqual(out[0], { tag: 'mod', name: 'P4', text: 't4' });
  assert.deepEqual(out.at(-1), { tag: 'system', name: 'P11', text: 't11' });
  assert.deepEqual(specChatLines(undefined), []);
});

test('followSet: Streams and Commentators follow the set on stream; others do not', () => {
  const t = r => ({ streamSet: 'W1-2', me: { roles: r } });
  assert.equal(followSet(t(['stream'])), 'W1-2');
  assert.equal(followSet(t(['commentator'])), 'W1-2');
  assert.equal(followSet(t(['spectator'])), null);
  assert.equal(followSet({ streamSet: null, me: { roles: ['stream'] } }), null);
});

test('specChatFor: a Stream has no in-game chat unless the Stream Tech turned it on; others keep their choice', () => {
  const t = (roles, on = []) => ({ me: { roles }, streamChat: on });
  assert.equal(specChatFor(t(['stream']), 'P1', 'shown'), 'off');
  assert.equal(specChatFor(t(['stream'], ['P1']), 'P1', 'min'), 'min');
  assert.equal(specChatFor(t(['commentator']), 'P1', 'shown'), 'shown');
  assert.equal(specChatFor(t(['spectator']), 'P1', 'off'), 'off');
});

const board = () => ({
  streamSet: 'W1-2',
  names: { a: 'Alpha', b: 'Bravo', c: 'Charlie', d: 'Delta' },
  seeds: { a: 1, b: 2, c: 3, d: 4 },
  sets: [
    { id: 'W1-1', a: 'a', b: 'd', state: 'playing', bestOf: 3, wins: { a: 0, d: 1 } },
    { id: 'W1-2', a: 'b', b: 'c', state: 'playing', bestOf: 3, wins: { b: 1, c: 1 } },
    { id: 'W2-1', a: null, b: null, state: 'pending', bestOf: 3, wins: {} },
    { id: 'L1-1', a: 'x', b: 'y', state: 'done', bestOf: 3, wins: {} },
  ],
});

test('setCards: live and called sets with players, seeds, round, score, state, close and upset flags', () => {
  const cards = setCards(board());
  assert.deepEqual(cards.map(c => c.id), ['W1-1', 'W1-2']);
  const [w11, w12] = cards;
  assert.deepEqual(w11.a, { id: 'a', name: 'Alpha', seed: 1, wins: 0 });
  assert.deepEqual(w11.b, { id: 'd', name: 'Delta', seed: 4, wins: 1 });
  assert.equal(w11.round, 'Winners round 1');
  assert.equal(w11.state, 'playing');
  assert.equal(w11.upset, true, 'the 4th seed leads the 1st');
  assert.equal(w11.close, false);
  assert.equal(w12.close, true, '1-1 in a best of 3: both at match point');
  assert.equal(w12.upset, false);
  assert.equal(w12.onStream, true);
});

test('obsState: the set on stream for the OBS overlay page; live false when none', () => {
  assert.deepEqual(obsState(board(), 'Friday Cup'), {
    live: true, title: 'Friday Cup', round: 'Winners round 1', bestOf: 3,
    a: { name: 'Bravo', seed: 2, wins: 1 }, b: { name: 'Charlie', seed: 3, wins: 1 },
  });
  assert.deepEqual(obsState({ ...board(), streamSet: null }, 'Friday Cup'), { live: false, title: 'Friday Cup' });
});
