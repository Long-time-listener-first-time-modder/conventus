// Tournament roles (Creator, Mod, Stream Tech, Stream, Commentator), invite codes, Mod tools, acting Creator, backup.
// Spec: docs/superpowers/specs/2026-12-09-tournament-roles-design.md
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
