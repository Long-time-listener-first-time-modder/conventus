// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rankTier, rankDiv, rankIcon, rankBadge } from '../../ui/rankicons.js';

const ui = new URL('../../ui/', import.meta.url);
const TIERS = ['Initiate', 'Squire', 'Knight', 'Champion', 'Paladin', 'Warlord', 'Soul Sovereign'];
const src = html => html.match(/src="([^"]+)"/)?.[1];

test('every one of the 21 ranks has its badge and its tier emblem in ui/ranks', () => {
  for (const t of TIERS) for (const d of ['III', 'II', 'I']) {
    const name = `${t} ${d}`;
    assert.equal(rankTier(name), t); assert.equal(rankDiv(name), d);
    for (const html of [rankIcon(name), rankBadge(name)]) assert.ok(fs.existsSync(new URL(src(html), ui)), `${name}: ${src(html)}`);
  }
  assert.equal(src(rankBadge('Soul Sovereign II')), 'ranks/small/soul-sovereign-ii.png');
  assert.equal(src(rankIcon('Knight I')), 'ranks/emblem/knight-128.png');
});

test('the server ladder has the same tiers (rust-server/core/src/rating.rs)', () => {
  const rs = fs.readFileSync(new URL('../../rust-server/core/src/rating.rs', import.meta.url), 'utf8');
  assert.deepEqual([...rs.matchAll(/Tier \{ min: [\d.]+, name: "([^"]+)"/g)].map(m => m[1]), TIERS);
});

test('not a rank: no picture; a tier name alone: its emblem', () => {
  for (const n of ['Unranked (placement)', '', null, undefined, 'Gold', 'Knightly']) { assert.equal(rankIcon(n), ''); assert.equal(rankBadge(n), ''); }
  assert.equal(src(rankBadge('Warlord')), 'ranks/emblem/warlord-128.png');
});
