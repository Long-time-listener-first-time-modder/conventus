// Big tournaments in the launcher (ui/tournament-view.js): applying the server's deltas, the round-at-a-time bracket,
// searches, the Stream Tech's board, role guide and locks, the bracket download, and the news form's dates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTournament, joinTournament, checkIn, startTournament, recordGame } from '../../server/src/tournament.js';
import { applyDelta, applyMe, isBig, roundCount, liveRound, searchSets, filterPeople, boardCards, lockedForMe, roleGuide,
  bracketExport, newsDays, newsStart, newsWhen, panels } from '../../ui/tournament-view.js';

function big(n) {
  const T = createTournament({ id: 't', name: 'Big Cup', hostId: 'p1', size: 500 });
  for (let i = 1; i <= n; i++) { joinTournament(T, { id: 'p' + i, rating: 1000 - i }); checkIn(T, 'p' + i); }
  startTournament(T);
  const names = Object.fromEntries(T.entrants.map(e => [e.id, 'Name' + e.id.slice(1)]));
  return { T, t: () => ({ ...structuredClone(T), names, calls: {}, rev: 1 }) };
}

test('applyDelta: sets, entrants (join, leave), names, calls and plain fields; refuses a missed or other update', () => {
  const t = { id: 'x', rev: 4, state: 'open', sets: [{ id: 'W1-1', state: 'called' }, { id: 'W1-2', state: 'waiting' }],
    entrants: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], names: { a: 'A', b: 'B', c: 'C' }, calls: { 'W1-1': { ready: [] } }, chat: [{ text: 'hi' }], me: { roles: ['player'] } };
  const n = applyDelta(t, { id: 'x', rev: 5, base: 4, d: {
    set: { state: 'running', paused: true }, unset: ['gone'],
    sets: [{ id: 'W1-2', state: 'called' }],
    entrants: { del: ['b'], up: [{ id: 'd' }, { id: 'a', checkedIn: true }] },
    names: { up: { d: 'D' }, del: ['b'] }, calls: { up: { 'W1-2': { ready: ['c'] } }, del: ['W1-1'] },
  } });
  assert.equal(n.rev, 5);
  assert.equal(n.state, 'running'); assert.equal(n.paused, true);
  assert.deepEqual(n.sets.map(s => s.state), ['called', 'called']);
  assert.deepEqual(n.entrants.map(e => e.id), ['a', 'c', 'd'], 'leave removed, join appended, order kept');
  assert.equal(n.entrants[0].checkedIn, true);
  assert.deepEqual(n.names, { a: 'A', c: 'C', d: 'D' });
  assert.deepEqual(Object.keys(n.calls), ['W1-2']);
  assert.deepEqual(n.chat, t.chat, 'chat stays (it comes as lines)');
  assert.deepEqual(n.me, t.me, 'my own part stays (it comes as tn.me)');
  assert.equal(t.state, 'open', 'the old copy is not changed');
  assert.equal(applyDelta(t, { id: 'x', rev: 6, base: 5, d: {} }), null, 'a missed update');
  assert.equal(applyDelta(t, { id: 'y', rev: 5, base: 4, d: {} }), null, 'another tournament');
  assert.equal(applyDelta(null, { id: 'x', rev: 5, base: 4 }), null);
  assert.equal(applyDelta(t, { id: 'x', rev: 5, base: 4, d: null }).rev, 5, 'nothing changed but the rev');
  // a whole bracket at the start comes in set
  const s = applyDelta(t, { id: 'x', rev: 5, base: 4, d: { set: { sets: [{ id: 'W1-1' }] } } });
  assert.deepEqual(s.sets, [{ id: 'W1-1' }]);
});

test('applyMe: roles and staff data replaced, and removed when gone', () => {
  const t = { id: 'x', me: { roles: ['player'] } };
  const m = applyMe(t, { id: 'x', me: { roles: ['mod', 'player'] }, staff: { log: [] } });
  assert.deepEqual(m.me.roles, ['mod', 'player']); assert.ok(m.staff);
  const back = applyMe(m, { id: 'x', me: { roles: ['player'] } });
  assert.equal(back.staff, undefined);
  assert.equal(applyMe(t, { id: 'y', me: {} }), null);
});

test('500 players: a big bracket, 9 winners and 16 losers rounds, opens on the round being played', () => {
  const { T, t } = big(500);
  const v = t();
  assert.equal(isBig(v), true);
  assert.equal(isBig({ entrants: new Array(32).fill({}) }), false);
  assert.equal(v.sets.length, 1023);
  assert.equal(roundCount(v, 'W'), 9);
  assert.equal(roundCount(v, 'L'), 16);
  assert.deepEqual(liveRound(v, 'nobody'), { side: 'W', round: 1 });
  // finish every first-round set: the next round is where the action is
  for (const s of T.sets.filter(s => s.state === 'called' && s.round === 1 && s.side === 'W')) { recordGame(T, s.id, s.a); recordGame(T, s.id, s.a); }
  const after = t();
  const lr = liveRound(after, 'nobody');
  assert.ok((lr.side === 'W' && lr.round === 2) || (lr.side === 'L' && lr.round === 1), JSON.stringify(lr));
  const mine = after.sets.find(s => s.state === 'called' && s.side === 'W' && s.round === 2);
  assert.deepEqual(liveRound(after, mine.a), { side: 'W', round: 2 }, 'a player opens on their own set');
});

test('searches: sets by a player\'s name (no byes), people by name with a total', () => {
  const { t } = big(500);
  const v = t();
  const found = searchSets(v, 'name17', 40);
  assert.ok(found.length >= 1);
  assert.ok(found.every(s => [s.a.name, s.b.name].some(n => n.toLowerCase().includes('name17'))));
  assert.ok(found.every(s => s.a.name !== 'BYE' && s.b.name !== 'BYE'));
  assert.deepEqual(searchSets(v, '   '), []);
  assert.equal(searchSets(v, 'w1-3')[0].id, 'W1-3', 'by set id');
  assert.ok(searchSets(v, 'name', 5).length === 5, 'limit');
  const list = v.entrants.map(e => ({ id: e.id, name: v.names[e.id] }));
  const r = filterPeople(list, '', 120);
  assert.equal(r.shown.length, 120); assert.equal(r.total, 500);
  assert.equal(filterPeople(list, 'NAME49', 120).total, 11, 'Name49 and Name490..499');
});

test('the Stream Tech\'s board: on stream first, then close sets, upsets, top seeds; at most 24', () => {
  const { T, t } = big(64);
  for (const s of T.sets.filter(s => s.state === 'called')) s.state = 'playing';
  const v = t();
  const close = v.sets.find(s => s.state === 'playing' && s.id === 'W1-20');
  close.wins = { [close.a]: 1, [close.b]: 1 };
  v.streamSet = 'W1-30';
  const b = boardCards(v, 24);
  assert.equal(b.total, 32); assert.equal(b.shown.length, 24);
  assert.equal(b.shown[0].id, 'W1-30'); assert.equal(b.shown[1].id, 'W1-20');
  assert.equal(b.shown[2].id, 'W1-1', 'then the top seed');
});

test('role guide and locks: what each role is for; a Mod can\'t change their own set, the Creator can', () => {
  const t = { hostId: 'c', roles: { mods: ['m'], streamTechs: ['te'], streams: ['st'], commentators: ['co'] }, entrants: [{ id: 'm' }, { id: 'p' }] };
  assert.deepEqual(roleGuide(t, 'c').map(g => g.tag), ['creator']);
  assert.deepEqual(roleGuide(t, 'm').map(g => [g.tag, g.tab]), [['mod', 'organizer'], ['player', null]]);
  assert.equal(roleGuide(t, 'te')[0].tab, 'crew');
  assert.equal(roleGuide(t, 'st')[0].tab, 'stream');
  assert.equal(roleGuide(t, 'co')[0].tab, 'commentary');
  assert.equal(roleGuide(t, 'x')[0].tag, 'spectator');
  const s = { a: 'm', b: 'p' };
  assert.equal(lockedForMe(t, s, 'm'), true);
  assert.equal(lockedForMe(t, s, 'c'), false);
  assert.equal(lockedForMe({ ...t, hostId: 'm' }, s, 'm'), false, 'the Creator is not limited');
  assert.equal(lockedForMe(t, { a: 'x', b: 'y' }, 'm'), false);
  assert.deepEqual(panels({ ...t, me: { roles: ['stream'] } }), ['players', 'stream']);
});

test('bracket download: names not ids, where winners and losers go, CSV without byes and with quoting', () => {
  const { T, t } = big(6);
  const s = T.sets.find(x => x.state === 'called');
  recordGame(T, s.id, s.a);
  const v = { ...t(), name: 'Cup, "Winter"' };
  v.names[s.a] = 'Kilik, the "Monk"';
  const { json, csv } = bracketExport(v);
  const d = JSON.parse(json);
  assert.equal(d.players, 6); assert.equal(d.format, 'Double elimination');
  assert.ok(!json.includes('"p1"'), 'no player ids');
  const w = d.sets.find(x => x.id === s.id);
  assert.equal(w.a.wins, 1); assert.ok(w.winnerTo?.set, 'where the winner goes');
  assert.equal(w.roundName, 'Winners round 1');
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'set,round,state,best_of,player_a,wins_a,player_b,wins_b,winner,loser,winner_to,loser_to');
  assert.ok(!csv.includes('BYE'), 'byes left out');
  assert.ok(csv.includes('"Kilik, the ""Monk"""'), 'quoted');
});

test('news form dates: today first, 120 days, and a start time from day + hour + minutes in local time', () => {
  const now = new Date(2026, 11, 22, 10, 19).getTime();
  const days = newsDays(now, 'en-US');
  assert.equal(days.length, 120);
  assert.equal(days[0].label, 'Today'); assert.equal(days[1].label, 'Tomorrow');
  assert.equal(days[0].value, '2026-12-22'); assert.equal(days[10].value, '2027-01-01');
  assert.equal(newsStart('2027-01-01', '19', '30'), new Date(2027, 0, 1, 19, 30).getTime());
  assert.match(newsWhen(new Date(2027, 0, 1, 19, 30).getTime(), 'en-US'), /Fri, Jan 1 · 7:30\s?PM/);
});

test('launcher page: Tournament is open on the menu, no duplicate ids, the new panels are there', () => {
  const html = readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('id="tn-soon"'), 'no longer greyed out');
  assert.match(html, /data-go="tournaments"/);
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  assert.deepEqual(dup, [], 'every id once');
  for (const id of ['news-card', 'news-dialog', 'tn-roles', 'tn-panel-stream', 'tn-icon-box', 'tn-export-dialog', 'tn-find']) assert.ok(ids.includes(id), id);
  assert.match(html, /<option>500<\/option>/, '500 players in the create dialog');
  const app = readFileSync(new URL('../../ui/app.js', import.meta.url), 'utf8');
  assert.ok(!app.includes('TOURNAMENTS_OFF'));
  assert.match(app, /caps: CAPS/);
});
