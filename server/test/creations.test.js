// SPDX-License-Identifier: MIT
// Created fighters in picks (spec docs/design/specs/2026-12-09-created-characters-online-design.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

const text = style => `(DataFormatVersion=10,creationType=Original,characterName="X",styleData=(STYLE=${style},WEAPON=EWV_04),partsData=(partHead=(part=/Game/Creation/Parts/Imported/Head/head_013_m.head_013_m)),modified=True)`;
const pack = t => zlib.deflateRawSync(Buffer.from(t)).toString('base64');
const creation = (style = 'EFS_MINA', name = 'Queen Pink') => ({ name, data: pack(text(style)) });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');

function setup() {
  let t = 1_000_000;
  const hub = new Hub(new AccountStore(null), { now: () => t, random: () => 0.9 });
  hub.udpSend = () => {};
  let n = 0;
  const player = name => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    const c = { id, inbox, send: m => hub.handle(id, m), last: tt => [...inbox].reverse().find(m => m.t === tt) };
    c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome').player;
    return c;
  };
  return { hub, player };
}
function casual(env, names) {
  const a = env.player(names[0]), b = env.player(names[1]);
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  return { a, b, matchId: a.last('mm.found').matchId };
}
function ranked(env, names, ladder) {
  const a = env.player(names[0]), b = env.player(names[1]);
  a.send({ t: 'mm.queue', mode: 'ranked', ladder }); b.send({ t: 'mm.queue', mode: 'ranked', ladder });
  const pa = a.last('mm.probe');
  for (const c of [a, b]) c.send({ t: 'mm.probe_result', probeId: pa.probeId, ping: 40, lost: 0, jitter: 2 });
  const o = a.last('mm.offer');
  for (const c of [a, b]) c.send({ t: 'mm.answer', offerId: o.offerId, accept: true });
  return { a, b, matchId: a.last('mm.found').matchId };
}
const me = (start, c) => start.players.find(p => p.id === c.player.id);

test('casual: a creation lock reaches both players in match.start with the same data and the style from the text', () => {
  const { a, b, matchId } = casual(setup(), ['CrA', 'CrB']);
  const cr = creation('EFS_MINA');
  a.send({ t: 'cs.thumb', matchId, png: PNG });
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: cr });
  b.send({ t: 'cs.lock', matchId, charId: 'taki' });
  for (const c of [a, b]) {
    const p = me(c.last('match.start'), a);
    assert.equal(p.char, 'creation');
    assert.deepEqual(p.creation, { name: 'Queen Pink', style: 1, data: cr.data, thumb: PNG });
  }
  assert.equal(me(b.last('match.start'), b).creation, undefined);
});

test('the select state shows a locked creation (name, style, thumb) but never its data; a hover shows nothing', () => {
  const { a, b, matchId } = casual(setup(), ['SelA', 'SelB']);
  a.send({ t: 'cs.hover', matchId, charId: 'creation' });
  assert.equal(me(b.last('cs.state'), a).hover, 'creation');
  assert.equal(me(b.last('cs.state'), a).creation, undefined);
  a.send({ t: 'cs.thumb', matchId, png: PNG });
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: creation() });
  const v = me(b.last('cs.state'), a);
  assert.deepEqual(v.creation, { name: 'Queen Pink', style: 1, thumb: PNG });
});

test('Purist ranked refuses a creation; No Holds Barred allows it', () => {
  const env = setup();
  const p = ranked(env, ['PuA', 'PuB'], 'purist');
  p.a.send({ t: 'cs.lock', matchId: p.matchId, charId: 'creation', creation: creation() });
  assert.equal(p.a.last('error').code, 'bad_char');
  assert.equal(p.a.last('error').message ?? p.a.last('error').text, 'Created fighters are not allowed in Purist Ranked.');
  const n = ranked(env, ['NhA', 'NhB'], 'nhb');
  n.a.send({ t: 'cs.lock', matchId: n.matchId, charId: 'creation', creation: creation() });
  n.b.send({ t: 'cs.lock', matchId: n.matchId, charId: 'taki' });
  assert.equal(me(n.a.last('match.start'), n.a).char, 'creation');
});

test('a creation on a DLC fighter needs that DLC for the picker; an opponent without DLC still gets a match', () => {
  const env = setup();
  const m = casual(env, ['DlA', 'DlB']);
  m.a.send({ t: 'cs.lock', matchId: m.matchId, charId: 'creation', creation: creation('EFS_2B'), owned: [] });
  assert.equal(m.a.last('error').code, 'bad_char');
  m.a.send({ t: 'cs.lock', matchId: m.matchId, charId: 'creation', creation: creation('EFS_2B'), owned: ['2b'] });
  m.b.send({ t: 'cs.lock', matchId: m.matchId, charId: 'mitsurugi', owned: [] });
  assert.equal(me(m.b.last('match.start'), m.a).creation.style, 28);
});

test('bad creations and thumbs are refused or ignored', () => {
  const { a, b, matchId } = casual(setup(), ['BadA', 'BadB']);
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: { name: 'X', data: 'not base64!' } });
  assert.equal(a.last('error').code, 'bad_char');
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: { name: 'X', data: pack(text('EFS_MINA').replace('modified=True', 'authorId="7656",modified=True')) } });
  assert.equal(a.last('error').code, 'bad_char');
  a.send({ t: 'cs.lock', matchId, charId: 'creation' });
  assert.equal(a.last('error').code, 'bad_char');
  a.send({ t: 'cs.thumb', matchId, png: 'A'.repeat(12004) });
  a.send({ t: 'cs.thumb', matchId, png: Buffer.from('hello').toString('base64') });
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: creation() });
  b.send({ t: 'cs.lock', matchId, charId: 'taki' });
  assert.equal(me(b.last('match.start'), a).creation.thumb, undefined);
});

test('changing from a creation to a preset drops the creation', () => {
  const { a, b, matchId } = casual(setup(), ['ChA', 'ChB']);
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: creation() });
  a.send({ t: 'cs.unlock', matchId });
  a.send({ t: 'cs.lock', matchId, charId: 'ivy' });
  b.send({ t: 'cs.lock', matchId, charId: 'taki' });
  const p = me(b.last('match.start'), a);
  assert.equal(p.char, 'ivy');
  assert.equal(p.creation, undefined);
});

test('a created fighter keeps its own colour and weapon: none is relayed for it', () => {
  const { a, b, matchId } = casual(setup(), ['LookA', 'LookB']);
  a.send({ t: 'cs.lock', matchId, charId: 'creation', creation: creation(), color: 3, weapon: 2 });
  b.send({ t: 'cs.lock', matchId, charId: 'taki', color: 1, weapon: 1 });
  const p = me(b.last('match.start'), a);
  assert.equal(p.color, undefined);
  assert.equal(p.weapon, undefined);
  assert.equal(me(b.last('match.start'), b).color, 1);
});

// a created fighter one PC could not build would desync the match (that PC fights the base fighter): no contest
const creationMatch = (env, names) => {
  const m = casual(env, names);
  m.a.send({ t: 'cs.lock', matchId: m.matchId, charId: 'creation', creation: creation() });
  m.b.send({ t: 'cs.lock', matchId: m.matchId, charId: 'taki' });
  return m;
};

test('a failed creation build on one PC ends the match as an unrated no contest for both, with the reason', () => {
  const env = setup();
  const { a, b, matchId } = creationMatch(env, ['CfA', 'CfB']);
  a.send({ t: 'match.creations', matchId, ok: true, sides: { L: 'ok' } });
  assert.equal(a.last('match.result'), undefined);
  b.send({ t: 'match.creations', matchId, ok: false, sides: { L: 'refused' } });
  for (const c of [a, b]) {
    const r = c.last('match.result');
    assert.equal(r.matchId, matchId);
    assert.equal(r.reason, 'no_contest');
    assert.equal(r.why, 'creation');
    assert.equal(r.winner, null);
    assert.equal(r.deltas, null);
    assert.equal(r.player.casualGames ?? 0, 0);
  }
});

test('a ranked (No Holds Barred) creation failure is not rated', () => {
  const env = setup();
  const { a, b, matchId } = ranked(env, ['CrkA', 'CrkB'], 'nhb');
  a.send({ t: 'cs.lock', matchId, charId: 'taki' });
  b.send({ t: 'cs.lock', matchId, charId: 'creation', creation: creation() });
  a.send({ t: 'match.ready', matchId }); b.send({ t: 'match.ready', matchId });
  a.send({ t: 'match.creations', matchId, ok: false, sides: { R: 'differs' } });
  const r = b.last('match.result');
  assert.equal(r.reason, 'no_contest');
  assert.equal(r.why, 'creation');
  assert.equal(r.deltas, null);
  assert.equal(r.rankChange, null);
});

test('a creation failure is ignored for a side without a creation, after a report, and when all built', () => {
  const env = setup();
  const { a, b, matchId } = creationMatch(env, ['CiA', 'CiB']);
  a.send({ t: 'match.creations', matchId, ok: false, sides: { R: 'refused' } });   // side 2 picked Taki
  a.send({ t: 'match.creations', matchId, ok: true, sides: { L: 'ok' } });
  assert.equal(a.last('match.result'), undefined);
  a.send({ t: 'match.ready', matchId }); b.send({ t: 'match.ready', matchId });
  a.send({ t: 'match.report', matchId, winner: a.player.id });
  b.send({ t: 'match.creations', matchId, ok: false, sides: { L: 'missing' } });
  assert.equal(a.last('match.result'), undefined);
  b.send({ t: 'match.report', matchId, winner: a.player.id });
  assert.equal(a.last('match.result').reason, 'reported');
});
