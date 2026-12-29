// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../src/accounts.js';
import { withRankedDefaults, applyRankedResult, reliability } from '../src/ranked.js';

const rec = (id, o = {}) => withRankedDefaults({ id, username: id, rating: 1500, wins: 0, losses: 0, rankedGames: 30, placementLeft: 0, ...o });
const MIN = 60_000;
const play = (w, l, o = {}) => applyRankedResult(w, l, { forfeit: false, now: 0, top10: () => false, ...o });

test('old account record without new fields gets defaults', () => {
  const r = withRankedDefaults({ id: 'X', rating: 1500, rankedGames: 30 });
  assert.deepEqual(r.recent, []);
  assert.equal(r.ladders.purist.placementLeft, 0, 'already played 30 ranked games');
  assert.equal(r.cooldownUntil, 0);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6acc-')), 'a.json');
  fs.writeFileSync(file, JSON.stringify({ players: [{ id: 'SC6-AAAA-BBBB', username: 'old', rating: 1600, wins: 1, losses: 0, rankedGames: 9 }] }));
  const store = new AccountStore(file);
  const pub = store.publicProfile('SC6-AAAA-BBBB');
  assert.equal(pub.reliability, null);
  assert.equal(pub.rank, 'Champion III', '9 ranked games: placement already done');
});

test('placement: unranked for the first 5 games, then a rank name', () => {
  const store = new AccountStore(null);
  const a = store.register('alpha', 'hunter22').player.id, b = store.register('bravo', 'hunter22').player.id;
  const ra = store.players.get(a), rb = store.players.get(b);
  for (let i = 0; i < 4; i++) play(ra, rb);
  assert.equal(store.publicProfile(a).rank, 'Unranked (placement)');
  play(ra, rb);
  assert.notEqual(store.publicProfile(a).rank, 'Unranked (placement)');
  assert.match(store.publicProfile(a).rank, /^[A-Za-z ]+ (I|II|III)$/);
});

test('one disconnect costs only the Elo loss', () => {
  const w = rec('W'), l = rec('L');
  const r = play(w, l, { forfeit: true });
  assert.equal(r.deltaLose, -10);
  assert.equal(l.ladders.purist.rating, 1490);
  assert.equal(r.changes.L.cooldownUntil, undefined);
  assert.equal(l.cooldownUntil, 0);
  assert.deepEqual(l.recent, ['dc']);
  assert.deepEqual(w.recent, ['clean']);
});

test('second disconnect in 20 adds -10 and a 5 min cooldown; then 15, 60, 60', () => {
  const l = rec('L');
  play(rec('W'), l, { forfeit: true });
  const r2 = play(rec('W'), l, { forfeit: true, now: 1000 });
  assert.equal(r2.deltaLose, -20);
  assert.equal(l.cooldownUntil, 1000 + 5 * MIN);
  assert.equal(r2.changes.L.cooldownUntil, 1000 + 5 * MIN);
  play(rec('W'), l, { forfeit: true, now: 2000 });
  assert.equal(l.cooldownUntil, 2000 + 15 * MIN);
  play(rec('W'), l, { forfeit: true, now: 3000 });
  assert.equal(l.cooldownUntil, 3000 + 60 * MIN);
  play(rec('W'), l, { forfeit: true, now: 4000 });
  assert.equal(l.cooldownUntil, 4000 + 60 * MIN);
});

test('10 clean matches reset the cooldown step', () => {
  const l = rec('L');
  play(rec('W'), l, { forfeit: true });
  play(rec('W'), l, { forfeit: true });
  play(rec('W'), l, { forfeit: true });
  assert.equal(l.cooldownStep, 2);
  for (let i = 0; i < 9; i++) play(l, rec('O'));
  assert.equal(l.cooldownStep, 2);
  play(l, rec('O'));
  assert.equal(l.cooldownStep, 0);
});

test('protection holds the floor, not the rating', () => {
  const p = rec('P', { rating: 1545 });
  const r = play(p, rec('O', { rating: 1545 }));
  assert.equal(r.changes.P.promoted, true);
  assert.equal(r.changes.P.to.name, 'Knight I');
  assert.equal(p.ladders.purist.rating, 1555);
  for (let i = 0; i < 3; i++) { play(rec('O', { rating: 1555 }), p); assert.ok(p.ladders.purist.rating >= 1550, `game ${i + 1}: ${p.ladders.purist.rating}`); }
  assert.equal(p.ladders.purist.rating, 1550);
  play(rec('O', { rating: 1550 }), p);
  assert.ok(p.ladders.purist.rating < 1550);
});

test('tier title unlocks once and stays after demotion', () => {
  const p = rec('P', { rating: 1595 });
  const r = play(p, rec('O', { rating: 1595 }));
  assert.ok(r.changes.P.unlocked.includes('tier:Champion'));
  assert.ok(p.titles.includes('tier:Champion') && p.badges.includes('tier:Champion'));
  p.ladders.purist.protectLeft = 0;
  for (let i = 0; i < 5; i++) play(rec('O', { rating: 1600 }), p);
  assert.ok(p.ladders.purist.rating < 1600);
  assert.ok(p.titles.includes('tier:Champion'));
  const r2 = play(p, rec('O', { rating: p.ladders.purist.rating }));
  assert.ok(!r2.changes.P.unlocked.includes('tier:Champion'));
});

test('milestones unlock at the exact count', () => {
  const p = rec('P', { wins: 98, winStreak: 8, cleanStreak: 48 });
  let r = play(p, rec('O'));
  assert.deepEqual(r.changes.P.unlocked.filter(u => !u.startsWith('tier:')), []);
  r = play(p, rec('O'));
  assert.deepEqual(r.changes.P.unlocked.filter(u => !u.startsWith('tier:')).sort(), ['clean50', 'streak10', 'wins100']);
  const t = rec('T');
  r = play(t, rec('O'), { top10: id => id === 'T' });
  assert.ok(r.changes.T.unlocked.includes('top10'));
});

test('reliability: 19 clean + 1 dc -> 95', () => {
  assert.equal(reliability(rec('A')), null);
  assert.equal(reliability(rec('A', { recent: [...Array(19).fill('clean'), 'dc'] })), 95);
});

test('veteran accounts skip placement when the new fields are filled in', () => {
  assert.equal(withRankedDefaults({ id: 'V', rating: 1700, rankedGames: 300 }).ladders.purist.placementLeft, 0);
  assert.equal(withRankedDefaults({ id: 'N', rating: 1500, rankedGames: 2 }).ladders.purist.placementLeft, 3);
});

test('nhb result leaves purist untouched', () => {
  const w = rec('W'), l = rec('L');
  const before = structuredClone(w.ladders.purist);
  play(w, l, { ladder: 'nhb' });
  assert.notEqual(w.ladders.nhb.rating, 1500);
  assert.deepEqual(w.ladders.purist, before);
});

test('penalties shared across ladders', () => {
  const l = rec('L');
  play(rec('W'), l, { forfeit: true, ladder: 'purist' });
  play(rec('W2'), l, { forfeit: true, ladder: 'nhb' });
  assert.ok(l.cooldownUntil > 0);
  assert.deepEqual(l.recent, ['dc', 'dc']);
});

test('account all-games wins count ranked wins too', () => {
  const w = rec('W', { wins: 4 });
  play(w, rec('L'), { ladder: 'nhb' });
  assert.equal(w.wins, 5);
  assert.equal(w.ladders.nhb.wins, 1);
  assert.equal(w.ladders.purist.wins, 0);
});

test('wins100 reads the account total', () => {
  const w = rec('W', { wins: 99 });
  const r = play(w, rec('L'), { ladder: 'nhb' });
  assert.ok(r.changes.W.unlocked.includes('wins100'));
  assert.ok(w.titles.includes('wins100'));
});
