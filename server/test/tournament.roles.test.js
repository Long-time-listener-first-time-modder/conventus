// SPDX-License-Identifier: MIT
// Tournament roles (Creator, Mod, Stream Tech, Stream, Commentator), invite codes, Mod tools, acting Creator, backup.
// Spec: docs/design/specs/2026-12-09-tournament-roles-design.md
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
  const client = () => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m));
    return {
      id, inbox,
      send: m => hub.handle(id, m),
      last: t => [...inbox].reverse().find(m => m.t === t),
      all: t => inbox.filter(m => m.t === t),
      clear: () => { inbox.length = 0; },
      close: () => hub.disconnect(id),
    };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.pid = c.last('welcome').player.id; c.token = c.last('welcome').token; c.name = name; return c; };
  const tick = ms => { clock.advance(ms); hub.tickMatchmaking(); };
  return { hub, clock, client, player, tick };
}

const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima'];

/** an open tournament made by `a`; b, c, d joined and checked in; the rest of `extra` players exist but are not in it */
function open(extra = 0, opts = {}) {
  const env = setup();
  const ps = NAMES.slice(0, 4 + extra).map(env.player);
  const [a, b, c, d] = ps;
  a.send({ t: 'tn.create', name: 'Friday Cup', size: 8 });
  const id = a.last('tn.state').tournament.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  if (opts.private) a.send({ t: 'tn.public', id, on: false });   // made public, entrants joined, then invite only
  return { ...env, ps, a, b, c, d, rest: ps.slice(4), id };
}
function started(extra = 0) {
  const env = open(extra);
  env.a.send({ t: 'tn.start', id: env.id });
  return env;
}
const T = (env, id) => env.hub.tournaments.get(id);
const view = p => p.last('tn.state')?.tournament;
const err = p => p.last('error')?.code;
const role = (by, id, who, r, on = true) => by.send({ t: 'tn.role', id, player: who.pid, role: r, on });

// ---------- Task 1: roles, permissions, tags, views ----------

test('creator names a mod; a mod cannot name a mod', () => {
  const env = open();
  role(env.a, env.id, env.b, 'mod');
  assert.deepEqual(T(env, env.id).roles.mods, [env.b.pid]);
  assert.deepEqual(view(env.b).me.roles.sort(), ['mod', 'player']);
  role(env.b, env.id, env.c, 'mod');
  assert.equal(err(env.b), 'not_allowed');
  assert.deepEqual(T(env, env.id).roles.mods, [env.b.pid]);
  role(env.a, env.id, env.b, 'mod', false);
  assert.deepEqual(T(env, env.id).roles.mods, []);
});

test('a stream tech names streams and commentators; a mod cannot; only the creator names stream techs', () => {
  const env = open(2);
  const [e, f] = env.rest;
  for (const p of [e, f]) p.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, env.b, 'mod');
  role(env.b, env.id, env.c, 'tech');
  assert.equal(err(env.b), 'not_allowed');
  role(env.a, env.id, env.c, 'tech');
  role(env.c, env.id, e, 'stream');
  role(env.c, env.id, f, 'commentator');
  const r = T(env, env.id).roles;
  assert.deepEqual([r.streamTechs, r.streams, r.commentators], [[env.c.pid], [e.pid], [f.pid]]);
  role(env.b, env.id, e, 'stream', false);
  assert.equal(err(env.b), 'not_allowed');
  assert.deepEqual(T(env, env.id).roles.streams, [e.pid]);
});

test('role limits: a 5th stream is refused', () => {
  const env = open(5);
  for (const p of env.rest) { p.send({ t: 'tn.watch', id: env.id }); role(env.a, env.id, p, 'stream'); }
  assert.equal(T(env, env.id).roles.streams.length, 4);
  assert.equal(err(env.a), 'limit');
});

test('a stream or commentator cannot be an entrant, in either order', () => {
  const env = open(1);
  const [e] = env.rest;
  role(env.a, env.id, env.b, 'stream');                      // b is an entrant
  assert.equal(err(env.a), 'bad_target');
  e.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, e, 'commentator');
  e.send({ t: 'tn.join', id: env.id });
  assert.equal(err(e), 'not_allowed');
  assert.ok(!T(env, env.id).entrants.some(x => x.id === e.pid));
});

test('a chat line carries the sender\'s tag and goes out as tn.line, not a whole tn.state', () => {
  const env = open(1);
  const [e] = env.rest;
  e.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, env.b, 'mod');
  for (const p of [env.a, env.b, env.c, e]) p.clear();
  env.b.send({ t: 'tn.chat', id: env.id, text: 'hello' });
  env.a.send({ t: 'tn.chat', id: env.id, text: 'hi' });
  e.send({ t: 'tn.chat', id: env.id, text: 'yo' });
  env.c.send({ t: 'tn.chat', id: env.id, text: 'gl' });
  assert.deepEqual(env.c.all('tn.line').map(m => m.line.tag), ['mod', 'creator', 'spectator', 'player']);
  assert.equal(e.all('tn.line').length, 4);
  assert.equal(e.all('tn.state').length, 0);
  assert.equal(env.c.all('tn.line')[0].line.text, 'hello');
});

test('the staff block reaches only the creator and mods; crew only creator and stream techs', () => {
  const env = open(1);
  const [e] = env.rest;
  e.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, env.b, 'mod');
  role(env.a, env.id, e, 'tech');
  env.c.send({ t: 'tn.chat', id: env.id, text: 'x' });
  role(env.a, env.id, env.d, 'mod'); role(env.a, env.id, env.d, 'mod', false);   // pushes tn.state to everyone
  assert.ok(view(env.a).staff && view(env.a).crew);
  assert.ok(view(env.b).staff && !view(env.b).crew);
  assert.ok(!view(e).staff && view(e).crew);
  assert.ok(!view(env.c).staff && !view(env.c).crew);
  assert.ok(view(env.a).staff.log.length >= 3);
});

test('tampered staff messages: no role, or a target from another tournament, are refused and nothing is sent', () => {
  const env = open(5);
  const [e, f, g, h] = env.rest;
  // a second tournament made by e, with f
  e.send({ t: 'tn.create', name: 'Other', size: 8 });
  const id2 = e.last('tn.state').tournament.id;
  f.send({ t: 'tn.join', id: id2 });
  g.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, env.b, 'mod');
  for (const p of env.ps) p.clear();
  role(g, env.id, g, 'mod');                                  // spectator names themself
  assert.equal(err(g), 'not_allowed');
  role(env.c, env.id, env.c, 'tech');                         // player names themself
  assert.equal(err(env.c), 'not_allowed');
  role(env.a, env.id, f, 'mod');                              // f is in the other tournament only
  assert.equal(err(env.a), 'bad_target');
  env.a.send({ t: 'tn.role', id: env.id, player: env.b.pid, role: 'creator', on: true });
  assert.equal(err(env.a), 'bad_role');
  role(env.a, id2, env.b, 'mod');                             // a has no role in the other tournament
  assert.equal(err(env.a), 'not_allowed');
  for (const p of [env.b, env.c, env.d, e, f, h]) assert.equal(p.all('tn.state').length, 0, p.name);
  assert.deepEqual(T(env, env.id).roles.mods, [env.b.pid]);
});

// ---------- Task 2: private tournaments, invite codes, Go public ----------

const listed = (p, id) => { p.send({ t: 'tn.list' }); return p.last('tn.list').items.some(x => x.id === id); };
const invite = (by, id, uses = 1) => { by.send({ t: 'tn.invite', id, uses }); return view(by).staff.invites.at(-1)?.code; };

test('a private tournament is not listed until the creator goes public', () => {
  const env = open(1, { private: true });
  const [e] = env.rest;
  assert.equal(listed(e, env.id), false);
  assert.equal(listed(env.b, env.id), true);                  // members still see it
  env.a.send({ t: 'tn.public', id: env.id, on: true });
  assert.equal(listed(e, env.id), true);
  assert.equal(T(env, env.id).private, false);
});

test('joining or watching a private tournament without a code is refused', () => {
  const env = setup();
  const [a, e] = ['Alpha', 'Echo'].map(env.player);
  a.send({ t: 'tn.create', name: 'Secret', size: 8, private: true });
  const id = a.last('tn.state').tournament.id;
  e.send({ t: 'tn.join', id });
  assert.equal(err(e), 'private');
  e.send({ t: 'tn.watch', id });
  assert.equal(err(e), 'private');
  assert.equal(T(env, id).entrants.length, 1);
});

test('an invite code joins once, then it is used up', () => {
  const env = open(2, { private: true });
  const [e, f] = env.rest;
  const code = invite(env.a, env.id);
  assert.match(code, /^CNV-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  e.send({ t: 'tn.code', code: code.toLowerCase().replaceAll('-', ' ') });
  assert.ok(T(env, env.id).entrants.some(x => x.id === e.pid));
  assert.equal(view(e).id, env.id);
  f.send({ t: 'tn.code', code });
  assert.equal(err(f), 'bad_code');
  assert.equal(view(env.a).staff.invites[0].used, 1);
});

test('a code for a running tournament lets the holder watch', () => {
  const env = open(1, { private: true });
  const [e] = env.rest;
  const code = invite(env.a, env.id);
  env.a.send({ t: 'tn.start', id: env.id });
  e.send({ t: 'tn.code', code });
  assert.ok(!T(env, env.id).entrants.some(x => x.id === e.pid));
  e.send({ t: 'tn.watch', id: env.id });
  assert.equal(err(e), undefined);
  assert.equal(view(e).id, env.id);
});

test('a revoked code is refused', () => {
  const env = open(1, { private: true });
  const [e] = env.rest;
  const code = invite(env.a, env.id, 3);
  env.a.send({ t: 'tn.invite.revoke', id: env.id, code });
  assert.equal(view(env.a).staff.invites.length, 0);
  e.send({ t: 'tn.code', code });
  assert.equal(err(e), 'bad_code');
});

test('code guessing: the 6th try in a minute is refused, and the lock lasts 5 minutes', () => {
  const env = open(1, { private: true });
  const [e] = env.rest;
  const code = invite(env.a, env.id);
  for (let i = 0; i < 5; i++) { e.send({ t: 'tn.code', code: 'CNV-AAAA-AAA' + 'BCDEF'[i] }); assert.equal(err(e), 'bad_code'); }
  e.send({ t: 'tn.code', code });
  assert.equal(err(e), 'slow_down');
  env.tick(61_000);
  e.send({ t: 'tn.code', code });
  assert.equal(err(e), 'slow_down');
  env.tick(4 * 60_000);
  e.clear();
  e.send({ t: 'tn.code', code });
  assert.equal(err(e), undefined);
  assert.ok(T(env, env.id).entrants.some(x => x.id === e.pid));
});

test('mods make codes, spectators cannot; going public is for the creator only', () => {
  const env = open(1, { private: true });
  const [e] = env.rest;
  role(env.a, env.id, env.b, 'mod');
  assert.ok(invite(env.b, env.id));
  env.c.send({ t: 'tn.invite', id: env.id, uses: 1 });
  assert.equal(err(env.c), 'not_allowed');
  e.send({ t: 'tn.invite', id: env.id, uses: 1 });
  assert.equal(err(e), 'not_allowed');
  env.b.send({ t: 'tn.public', id: env.id, on: true });
  assert.equal(err(env.b), 'not_allowed');
  assert.equal(T(env, env.id).private, true);
});

// ---------- Task 3: Mod tools, action log, stream pick ----------
// started(): equal ratings -> seeds in join order; W1-1 = a v d, W1-2 = b v c

const tool = (by, id, t, f = {}) => by.send({ t: 'tn.mod', id, tool: t, ...f });
const setById = (env, sid) => T(env, env.id).sets.find(s => s.id === sid);
function firstGame(id, p, q) {
  p.send({ t: 'tn.ready', id }); q.send({ t: 'tn.ready', id });
  const mid = p.last('mm.found').matchId;
  for (const x of [p, q]) x.send({ t: 'cs.lock', matchId: mid, charId: 'random' });
  for (const x of [p, q]) x.send({ t: 'match.ready', matchId: mid });
  return mid;
}

test('kick before start removes the entrant; in a private tournament they cannot walk back in', () => {
  const env = open(0, { private: true });
  role(env.a, env.id, env.b, 'mod');
  tool(env.b, env.id, 'kick', { player: env.c.pid });
  assert.ok(!T(env, env.id).entrants.some(x => x.id === env.c.pid));
  assert.ok(env.c.last('tn.left'));
  env.c.send({ t: 'tn.join', id: env.id });
  assert.equal(err(env.c), 'not_allowed');
  tool(env.b, env.id, 'kick', { player: env.a.pid });          // never the creator
  assert.equal(err(env.b), 'not_allowed');
});

test('dq after start: the running set is forfeited and later sets are forfeited when called', () => {
  const env = started();
  tool(env.a, env.id, 'dq', { player: env.d.pid });
  assert.equal(setById(env, 'W1-1').winner, env.a.pid);
  tool(env.a, env.id, 'score', { setId: 'W1-2', a: 2, b: 0 });   // b beats c: c meets the disqualified d in L1-1
  const l1 = setById(env, 'L1-1');
  assert.equal(l1.state, 'done');
  assert.equal(l1.winner, env.c.pid);
  assert.deepEqual(T(env, env.id).dq, [env.d.pid]);
});

test('drop out after start: tn.leave disqualifies me (my set forfeited), frees me for other modes, tells me tn.left', () => {
  const env = started();
  env.d.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(err(env.d), 'busy');                              // in a running cup: nothing else
  env.d.clear();
  env.d.send({ t: 'tn.leave', id: env.id });
  assert.equal(setById(env, 'W1-1').winner, env.a.pid);
  assert.deepEqual(T(env, env.id).dq, [env.d.pid]);
  assert.equal(env.d.last('tn.left')?.reason, 'dropped');
  assert.ok(view(env.a).staff.log.some(l => l.action === 'drop'));
  env.d.send({ t: 'mm.queue', mode: 'casual' });
  assert.notEqual(err(env.d), 'busy');                           // out of the cup: free again
  env.c.send({ t: 'tn.leave', id: env.id });                     // c is still waiting for a set: drops out too
  assert.deepEqual(T(env, env.id).dq, [env.d.pid, env.c.pid]);
});

test('score correction: a running set gets the given score and finishes at the needed wins; logged for staff only', () => {
  const env = started();
  tool(env.a, env.id, 'score', { setId: 'W1-2', a: 1, b: 0 });
  assert.equal(setById(env, 'W1-2').wins[env.b.pid], 1);
  assert.equal(setById(env, 'W1-2').state, 'called');
  tool(env.a, env.id, 'score', { setId: 'W1-2', a: 0, b: 2 });
  assert.equal(setById(env, 'W1-2').winner, env.c.pid);
  assert.ok(view(env.a).staff.log.some(l => l.action === 'score'));
  assert.equal(view(env.c).staff, undefined);
  tool(env.a, env.id, 'score', { setId: 'W1-1', a: 2, b: 2 });
  assert.equal(err(env.a), 'bad_score');
});

test('a mod cannot change results of a set they play in; the creator can', () => {
  const env = started();
  role(env.a, env.id, env.b, 'mod');
  tool(env.b, env.id, 'score', { setId: 'W1-2', a: 2, b: 0 });
  assert.equal(err(env.b), 'not_allowed');
  assert.equal(setById(env, 'W1-2').state, 'called');
  tool(env.b, env.id, 'score', { setId: 'W1-1', a: 0, b: 2 });   // not their set: fine
  assert.equal(setById(env, 'W1-1').winner, env.d.pid);
  tool(env.a, env.id, 'winner', { setId: 'W1-1', player: env.a.pid });   // creator, own set
  assert.equal(setById(env, 'W1-1').winner, env.a.pid);
});

test('winner change swaps the players downstream, and is locked once a fed set has a game', () => {
  const env = started();
  tool(env.a, env.id, 'score', { setId: 'W1-1', a: 2, b: 0 });
  tool(env.a, env.id, 'score', { setId: 'W1-2', a: 2, b: 0 });
  tool(env.a, env.id, 'winner', { setId: 'W1-1', player: env.d.pid });
  const w2 = setById(env, 'W2-1'), l1 = setById(env, 'L1-1');
  assert.ok([w2.a, w2.b].includes(env.d.pid) && ![w2.a, w2.b].includes(env.a.pid));
  assert.ok([l1.a, l1.b].includes(env.a.pid) && ![l1.a, l1.b].includes(env.d.pid));
  assert.equal(setById(env, 'W1-1').loser, env.a.pid);
  tool(env.a, env.id, 'score', { setId: 'W2-1', a: 1, b: 0 });
  tool(env.a, env.id, 'winner', { setId: 'W1-1', player: env.a.pid });
  assert.equal(err(env.a), 'locked');
});

test('recall re-calls a set: a called set resets, a playing one is aborted first', () => {
  const env = started();
  env.b.send({ t: 'tn.ready', id: env.id });
  tool(env.a, env.id, 'recall', { setId: 'W1-2' });
  assert.deepEqual(view(env.a).calls['W1-2'].ready, []);
  const mid = firstGame(env.id, env.a, env.d);
  tool(env.b, env.id, 'recall', { setId: 'W1-1' });              // b is not staff
  assert.equal(err(env.b), 'not_allowed');
  tool(env.a, env.id, 'recall', { setId: 'W1-1' });
  assert.equal(env.d.last('match.aborted').matchId, mid);
  assert.equal(setById(env, 'W1-1').state, 'called');
  assert.equal(setById(env, 'W1-1').voids, 0);
});

test('extend adds 2 minutes to a match call', () => {
  const env = started();
  env.tick(30_000);
  tool(env.a, env.id, 'extend', { setId: 'W1-2' });
  assert.equal(view(env.a).calls['W1-2'].secondsLeft, 210);
});

test('pause freezes the call timers and refuses Ready; resume restores the time left', () => {
  const env = started();
  env.tick(10_000);
  tool(env.a, env.id, 'pause');
  assert.equal(T(env, env.id).paused, true);
  env.tick(200_000);
  assert.equal(setById(env, 'W1-1').state, 'called');
  env.b.send({ t: 'tn.ready', id: env.id });
  assert.equal(err(env.b), 'paused');
  tool(env.a, env.id, 'resume');
  assert.equal(view(env.a).calls['W1-2'].secondsLeft, 110);
  env.tick(111_000);
  assert.equal(setById(env, 'W1-1').state, 'done');            // the timer runs again
});

test('a muted player cannot chat in the tournament', () => {
  const env = open();
  tool(env.a, env.id, 'mute', { player: env.c.pid, on: true });
  env.c.send({ t: 'tn.chat', id: env.id, text: 'spam' });
  assert.equal(err(env.c), 'muted');
  tool(env.a, env.id, 'mute', { player: env.c.pid, on: false });
  env.c.clear();
  env.c.send({ t: 'tn.chat', id: env.id, text: 'sorry' });
  assert.equal(err(env.c), undefined);
});

test('manual seeds are used at Start; an outsider in the order is refused', () => {
  const env = open(1);
  tool(env.a, env.id, 'seeds', { order: [env.d.pid, env.rest[0].pid] });
  assert.equal(err(env.a), 'bad_target');
  tool(env.a, env.id, 'seeds', { order: [env.d.pid, env.c.pid, env.b.pid, env.a.pid] });
  env.a.send({ t: 'tn.start', id: env.id });
  assert.deepEqual(T(env, env.id).seeds, { [env.d.pid]: 1, [env.c.pid]: 2, [env.b.pid]: 3, [env.a.pid]: 4 });
});

test('the stream tech puts a set on stream: streams and commentators watch it; a mod cannot', () => {
  const env = started(3);
  const [e, f, g] = env.rest;
  for (const p of [e, f, g]) p.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, e, 'tech');
  role(env.a, env.id, env.b, 'mod');
  role(e, env.id, f, 'stream');
  role(e, env.id, g, 'commentator');
  e.send({ t: 'tn.stream', id: env.id, setId: 'W1-2' });
  assert.equal(T(env, env.id).streamSet, 'W1-2');
  assert.equal(T(env, env.id).hub.watchSet[f.pid], 'W1-2');
  assert.equal(T(env, env.id).hub.watchSet[g.pid], 'W1-2');
  env.b.send({ t: 'tn.stream', id: env.id, setId: 'W1-1' });
  assert.equal(err(env.b), 'not_allowed');
});

// ---------- Task 4: acting Creator, hand-off before Start ----------

const back = (env, p) => { const c = env.client(); c.send({ t: 'login', username: p.name, password: 'hunter22' }); c.pid = c.last('welcome').player.id; c.name = p.name; return c; };

test('creator offline for 5 minutes: the earliest-named connected mod becomes acting creator, with a chat notice', () => {
  const env = started();
  role(env.a, env.id, env.b, 'mod');
  role(env.a, env.id, env.c, 'mod');
  env.a.close();
  env.tick(1000);
  env.tick(4 * 60_000);
  assert.equal(T(env, env.id).acting, null);
  env.tick(60_000);
  assert.equal(T(env, env.id).acting, env.b.pid);
  assert.ok(env.d.all('tn.line').some(m => m.line.tag === 'system' && /acting/i.test(m.line.text)));
  assert.ok(view(env.b).staff.log.some(l => l.action === 'acting'));
  assert.ok(view(env.b).me.roles.includes('mod'));
});

test('acting creator once: later ticks change nothing; if the acting mod leaves, the next connected mod takes over', () => {
  const env = started();
  role(env.a, env.id, env.b, 'mod');
  role(env.a, env.id, env.c, 'mod');
  env.a.close();
  env.tick(1000); env.tick(5 * 60_000);
  const n = env.d.all('tn.line').length;
  env.tick(1000); env.tick(1000);
  assert.equal(env.d.all('tn.line').length, n);
  env.b.close();
  env.tick(1000);
  assert.equal(T(env, env.id).acting, env.c.pid);
});

test('the creator coming back ends the acting creator', () => {
  const env = started();
  role(env.a, env.id, env.b, 'mod');
  env.a.close();
  env.tick(1000); env.tick(5 * 60_000);
  assert.equal(T(env, env.id).acting, env.b.pid);
  const a2 = back(env, env.a);
  env.tick(1000);
  assert.equal(T(env, env.id).acting, null);
  assert.ok(a2.pid === env.a.pid);
});

test('an acting creator can name stream techs but not mods', () => {
  const env = started(1);
  const [e] = env.rest;
  e.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, env.b, 'mod');
  env.a.close();
  env.tick(1000); env.tick(5 * 60_000);
  role(env.b, env.id, env.c, 'mod');
  assert.equal(err(env.b), 'not_allowed');
  role(env.b, env.id, e, 'tech');
  assert.deepEqual(T(env, env.id).roles.streamTechs, [e.pid]);
});

test('a creator who leaves before the start hands the tournament to the first mod', () => {
  const env = open();
  role(env.a, env.id, env.c, 'mod');
  env.a.send({ t: 'tn.leave', id: env.id });
  assert.equal(T(env, env.id).hostId, env.c.pid);
  assert.deepEqual(T(env, env.id).roles.mods, []);
});

// ---------- Task 5: backup and restore ----------
// tnRestore replaces every tournament in the hub with the snapshot's, as a server restart reading the file does

test('snapshot and restore: roles, invites, log and chat kept; a running tournament comes back paused, the lost game not counted', () => {
  const env = started();
  role(env.a, env.id, env.b, 'mod');
  const code = invite(env.a, env.id, 2);
  env.c.send({ t: 'tn.chat', id: env.id, text: 'before the crash' });
  firstGame(env.id, env.a, env.d);                              // W1-1 playing
  const snap = env.hub.tnSnapshot();
  env.hub.tnRestore(JSON.parse(JSON.stringify(snap)));
  const tv = T(env, env.id);
  assert.deepEqual(tv.roles.mods, [env.b.pid]);
  assert.equal(tv.hub.invites[0].code, code);
  assert.ok(tv.hub.log.some(l => l.action === 'restored'));
  assert.equal(tv.hub.chat.at(-1).text, 'before the crash');
  assert.equal(tv.paused, true);
  const w11 = tv.sets.find(s => s.id === 'W1-1');
  assert.equal(w11.state, 'called');
  assert.deepEqual([w11.matchId ?? null, w11.voids, Object.values(w11.wins).reduce((x, y) => x + y, 0)], [null, 0, 0]);
  for (const p of [env.a, env.b, env.c, env.d]) p.clear();
  env.tick(10 * 60_000);
  assert.equal(env.a.all('tn.call').length, 0);                 // paused: no call, no forfeit
  assert.equal(T(env, env.id).sets.find(s => s.id === 'W1-1').state, 'called');
  tool(env.b, env.id, 'resume');
  assert.ok(env.a.last('tn.call') && env.d.last('tn.call') && env.c.last('tn.call'));
  assert.equal(view(env.a).calls['W1-1'].secondsLeft, 120);
});

test('restore: an open tournament keeps its entrants but everyone checks in again (a check-in means here now)', () => {
  const env = open();
  assert.ok(T(env, env.id).entrants.every(e => e.checkedIn));
  env.hub.tnRestore(JSON.parse(JSON.stringify(env.hub.tnSnapshot())));
  const tv = T(env, env.id);
  assert.equal(tv.entrants.length, 4);
  assert.ok(tv.entrants.every(e => !e.checkedIn), 'nobody is checked in after a restart');
  env.a.send({ t: 'tn.start', id: env.id });
  assert.equal(T(env, env.id).state, 'open', 'it cannot start on old check-ins');
});

test('restore old shape: a tournament saved before roles existed loads with defaults', () => {
  const env = open();
  const snap = env.hub.tnSnapshot();
  for (const tv of snap.tournaments) { for (const k of ['roles', 'private', 'paused', 'streamSet', 'acting', 'dq']) delete tv[k]; for (const k of ['log', 'invites', 'muted', 'pass']) delete tv.hub[k]; }
  env.hub.tnRestore(snap);
  const tv = T(env, env.id);
  assert.deepEqual(tv.roles, { mods: [], streamTechs: [], streams: [], commentators: [] });
  assert.equal(tv.private, false);
  role(env.a, env.id, env.b, 'mod');
  assert.deepEqual(T(env, env.id).roles.mods, [env.b.pid]);
});

test('the snapshot holds no watchers, calls or input logs; a bad snapshot is refused and changes nothing', () => {
  const env = started(1);
  env.rest[0].send({ t: 'tn.watch', id: env.id });
  const snap = env.hub.tnSnapshot();
  assert.equal(snap.version, 1);
  const tv = snap.tournaments[0];
  assert.deepEqual([tv.hub.watchers, tv.hub.calls, tv.hub.watchSet ?? {}], [[], {}, {}]);
  assert.ok(!JSON.stringify(snap).includes('inputLog'));
  assert.throws(() => env.hub.tnRestore({ version: 1, tournaments: 'nope' }));
  assert.ok(T(env, env.id));
});

test('the view names every role holder, not only entrants', () => {
  const env = open(1);
  const [e] = env.rest;
  e.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, e, 'tech');
  assert.equal(view(env.a).names[e.pid], 'Echo');
});

test('review: a kicked player cannot reuse an older multi-use code, only a code made after the kick', () => {
  const env = open(1, { private: true });
  const [e] = env.rest;
  const old = invite(env.a, env.id, 16);
  e.send({ t: 'tn.code', code: old });
  assert.ok(T(env, env.id).entrants.some(x => x.id === e.pid));
  env.tick(1000);
  tool(env.a, env.id, 'kick', { player: e.pid });
  e.send({ t: 'tn.code', code: old });
  assert.equal(err(e), 'not_allowed');
  assert.ok(!T(env, env.id).entrants.some(x => x.id === e.pid));
  env.a.send({ t: 'tn.public', id: env.id, on: true });            // public now: still not by tn.join
  e.clear(); e.send({ t: 'tn.join', id: env.id });
  assert.equal(err(e), 'not_allowed');
  env.a.send({ t: 'tn.public', id: env.id, on: false });
  env.tick(1000);
  const fresh = invite(env.a, env.id, 1);
  e.clear();
  e.send({ t: 'tn.code', code: fresh });
  assert.equal(err(e), undefined);
  assert.ok(T(env, env.id).entrants.some(x => x.id === e.pid));
});

// ---------- tournament views (part 2): the Stream's in-game chat switch ----------
test('tn.streamChat: a stream tech turns a Stream\'s in-game chat on; a mod cannot; only Streams; dropped with the role', () => {
  const env = open(2);
  const [e, f] = env.rest;
  for (const p of [e, f]) p.send({ t: 'tn.watch', id: env.id });
  role(env.a, env.id, env.b, 'mod');
  role(env.a, env.id, env.c, 'tech');
  role(env.c, env.id, e, 'stream');
  assert.deepEqual(T(env, env.id).streamChat, [], 'off by default: a clean feed');
  env.c.send({ t: 'tn.streamChat', id: env.id, player: e.pid, on: true });
  assert.deepEqual(T(env, env.id).streamChat, [e.pid]);
  assert.deepEqual(view(e).streamChat, [e.pid], 'the Stream sees its own switch');
  env.b.send({ t: 'tn.streamChat', id: env.id, player: e.pid, on: false });
  assert.equal(err(env.b), 'not_allowed');
  env.c.send({ t: 'tn.streamChat', id: env.id, player: f.pid, on: true });
  assert.equal(err(env.c), 'bad_target', 'not a Stream');
  role(env.c, env.id, e, 'stream', false);
  assert.deepEqual(T(env, env.id).streamChat, [], 'losing the Stream role drops the switch');
});
