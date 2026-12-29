// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RANKUP_LADDER, RU, largeBadge, nextRank, rankUpOf, previewRankUp } from '../../ui/rankup.js';

const ui = new URL('../../ui/', import.meta.url);
const LADDER_NAME = { purist: 'Purist Ranked', nhb: 'No Holds Barred Ranked' };

test('the rank-up ladder is the server ladder (rust-server/core/src/rating.rs RANK_MINS), 21 ranks', () => {
  const rs = fs.readFileSync(new URL('../../rust-server/core/src/rating.rs', import.meta.url), 'utf8');
  const block = rs.slice(rs.indexOf('const RANK_MINS'), rs.indexOf('const DIVS'));
  const server = [...block.matchAll(/\("([^"]+)", \[([\d., ]+)\]\)/g)]
    .flatMap(([, tier, mins]) => mins.split(',').map((x, i) => ({ name: `${tier} ${['III', 'II', 'I'][i]}`, min: Number(x) })));
  assert.equal(server.length, 21);
  assert.deepEqual(RANKUP_LADDER, server);
});

test('every rank has its big rank-up badge in ui/ranks/large', () => {
  for (const r of RANKUP_LADDER) assert.ok(fs.existsSync(new URL(largeBadge(r.name), ui)), r.name);
  assert.equal(largeBadge('Soul Sovereign II'), 'ranks/large/soul-sovereign-ii.webp');
  for (const n of ['Knight', 'Unranked (placement)', '', null]) assert.equal(largeBadge(n), null);
});

test('next rank: the one above on the ladder, none at the top', () => {
  assert.deepEqual(nextRank('Knight II'), { name: 'Knight I', min: 1550 });
  assert.deepEqual(nextRank('Knight I'), { name: 'Champion III', min: 1600 });
  assert.equal(nextRank('Soul Sovereign I'), null);
  assert.equal(nextRank('Gold'), null);
});

const result = over => ({ t: 'match.result', matchId: 'm7', winner: 'A', reason: 'reported', ladder: 'purist', deltas: { A: 18, B: -17 },
  rankChange: { delta: 18, promoted: true, demoted: false, to: { index: 7, min: 1500, tier: 'Knight', division: 'II', name: 'Knight II' }, unlocked: [] },
  player: { id: 'A', ladders: { purist: { rating: 1512, rank: 'Knight II' } } }, ...over });

test('a promotion in ranked play: the badge, the rank, the ELO and its change, the ladder and the next rank', () => {
  assert.deepEqual(rankUpOf(result(), 'A', LADDER_NAME), { matchId: 'm7', name: 'Knight II', src: 'ranks/large/knight-ii.webp', rating: 1512,
    delta: 18, ladderName: 'Purist Ranked', next: { name: 'Knight I', min: 1550 } });
  const nhb = rankUpOf(result({ ladder: 'nhb', player: { ladders: { nhb: { rating: 1505 } } } }), 'A', LADDER_NAME);
  assert.equal(nhb.ladderName, 'No Holds Barred Ranked'); assert.equal(nhb.rating, 1505);
  assert.equal(rankUpOf(result({ deltas: null }), 'A', LADDER_NAME).delta, 18, 'the change from rankChange when deltas are missing');
});

test('no rank-up screen: not promoted, demoted, a casual / lobby result, or no rank change at all', () => {
  const rc = result().rankChange;
  for (const m of [result({ rankChange: { ...rc, promoted: false } }), result({ rankChange: { ...rc, promoted: false, demoted: true } }),
    result({ ladder: undefined }), result({ rankChange: null }), result({ rankChange: { ...rc, to: { name: 'Unranked' } } }), null]) {
    assert.equal(rankUpOf(m, 'A', LADDER_NAME), null);
  }
});

test('preview (Ctrl+Shift+U): starts at the first promotion and walks up the ladder, round again after the top', () => {
  let p = previewRankUp(null, LADDER_NAME);
  assert.equal(p.name, 'Initiate II'); assert.equal(p.preview, true); assert.equal(p.matchId, null);
  const seen = [p.name];
  for (let i = 0; i < 20; i++) { p = previewRankUp(p.name, LADDER_NAME); seen.push(p.name); }
  assert.deepEqual(seen.slice(0, 20), RANKUP_LADDER.slice(1).map(r => r.name));
  assert.equal(seen[20], 'Initiate II');
  assert.equal(previewRankUp('Knight III', LADDER_NAME).src, 'ranks/large/knight-ii.webp');
});

test('the show lands before the text and Continue come', () => {
  assert.ok(RU.dim < RU.impact && RU.spinFrom < RU.impact);
  assert.ok(RU.impact < RU.rank && RU.rank < RU.elo && RU.elo < RU.ready);
});

test('the launcher page has the rank-up screen and the parts rankup.js animates', () => {
  const html = fs.readFileSync(new URL('index.html', ui), 'utf8');
  for (const id of ['rank-up', 'ru-dim', 'ru-stage', 'ru-halo', 'ru-ring', 'ru-badge', 'ru-rank', 'ru-elo', 'ru-sub', 'ru-ok']) assert.match(html, new RegExp(`id="${id}"`), id);
  const js = fs.readFileSync(new URL('rankup.js', ui), 'utf8');
  assert.doesNotMatch(js, /\dvh\b/, 'no vh in the keyframes: the page is zoomed');
});
