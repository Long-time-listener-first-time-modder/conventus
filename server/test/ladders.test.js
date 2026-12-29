// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../src/accounts.js';
import { rankFor } from '../src/rating.js';

const DEFAULT_LADDER = { rating: 1500, wins: 0, losses: 0, rankedGames: 0, placementLeft: 5, protectLeft: 0, protectFloor: 0, peakRank: rankFor(1500).index, winStreak: 0 };
const tmpFile = (data) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6lad-')), 'accounts.json');
  fs.writeFileSync(file, JSON.stringify(data));
  return file;
};
const FLAT = { id: 'SC6-AAAA-BBBB', username: 'old', rating: 1600, wins: 7, losses: 3, rankedGames: 9, placementLeft: 0, peakRank: 12, winStreak: 2 };

test('old flat record migrates into ladders.purist', () => {
  const store = new AccountStore(tmpFile({ players: [FLAT] }));
  const rec = store.get(FLAT.id);
  const p = rec.ladders.purist;
  assert.equal(p.rating, 1600);
  assert.equal(p.rankedGames, 9);
  assert.equal(p.placementLeft, 0);
  assert.equal(p.peakRank, 12);
  assert.equal(p.winStreak, 2);
  assert.equal(p.wins, 0);
  assert.equal(p.losses, 0);
  assert.deepEqual(rec.ladders.nhb, DEFAULT_LADDER);
  assert.equal(rec.wins, 7);
  assert.equal(rec.losses, 3);
  for (const k of ['rating', 'rankedGames', 'placementLeft', 'protectLeft', 'protectFloor', 'peakRank', 'winStreak']) assert.equal(rec[k], undefined, k);
});

test('backup written once, before the first migrating save', () => {
  const file = tmpFile({ players: [FLAT] });
  const original = fs.readFileSync(file, 'utf8');
  const store = new AccountStore(file);
  store.save();
  const bak = file + '.pre-ladders.bak';
  assert.ok(fs.existsSync(bak));
  assert.deepEqual(JSON.parse(fs.readFileSync(bak, 'utf8')), JSON.parse(original));
  const t0 = fs.statSync(bak).mtimeMs;
  const again = new AccountStore(file);
  again.save();
  assert.equal(fs.statSync(bak).mtimeMs, t0);
  assert.deepEqual(JSON.parse(fs.readFileSync(bak, 'utf8')), JSON.parse(original));
});

test('already-migrated record is left alone, stale flat fields dropped', () => {
  const store = new AccountStore(tmpFile({ players: [{ id: 'SC6-CCCC-DDDD', username: 'mig', rating: 1500,
    ladders: { purist: { ...DEFAULT_LADDER, rating: 1700, rankedGames: 12, placementLeft: 0 }, nhb: { ...DEFAULT_LADDER } } }] }));
  const rec = store.get('SC6-CCCC-DDDD');
  assert.equal(rec.ladders.purist.rating, 1700);
  assert.equal(rec.rating, undefined);
});

test('new account has both ladders', () => {
  const store = new AccountStore(null);
  const id = store.register('fresh', 'hunter22').player.id;
  const rec = store.get(id);
  assert.deepEqual(rec.ladders.purist, DEFAULT_LADDER);
  assert.deepEqual(rec.ladders.nhb, DEFAULT_LADDER);
});

test('public profile shows both ladders and mirrors purist at top level', () => {
  const store = new AccountStore(tmpFile({ players: [FLAT] }));
  const pub = store.publicProfile(FLAT.id);
  assert.equal(pub.ladders.purist.rating, 1600);
  assert.equal(pub.ladders.purist.rank, rankFor(1600).name);
  assert.equal(pub.ladders.purist.placement, false);
  assert.equal(pub.ladders.nhb.rating, 1500);
  assert.equal(pub.ladders.nhb.rank, 'Unranked (placement)');
  assert.equal(pub.ladders.nhb.placement, true);
  assert.equal(pub.rating, 1600);
  assert.equal(pub.rank, pub.ladders.purist.rank);
  assert.equal(pub.rankIndex, pub.ladders.purist.rankIndex);
  assert.equal(pub.peakRankName, pub.ladders.purist.peakRankName);
  assert.equal(pub.rankedGames, 9, 'older launchers read rankedGames at the top level');
});
