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
      close: () => hub.disconnect(id),
    };
  };
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.pid = c.last('welcome').player.id; c.token = c.last('welcome').token; return c; };
  const tick = ms => { clock.advance(ms); hub.tickMatchmaking(); };
  return { hub, clock, client, player, tick };
}

// 4 players a,b,c,d (equal ratings -> seeds in join order); W1-1 = a v d, W1-2 = b v c
function started() {
  const env = setup();
  const [a, b, c, d] = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map(env.player);
  a.send({ t: 'tn.create', name: 'Friday Cup', size: 8 });
  const id = a.last('tn.state').tournament.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  a.send({ t: 'tn.start', id });
  return { ...env, a, b, c, d, id };
}
const T = (env, id) => env.hub.tournaments.get(id);
const setById = (env, id, sid) => T(env, id).sets.find(s => s.id === sid);

// both ready -> lock characters -> link up; returns the match id
function firstGame(id, p, q) {
  p.send({ t: 'tn.ready', id }); q.send({ t: 'tn.ready', id });
  const mid = p.last('mm.found').matchId;
  for (const x of [p, q]) x.send({ t: 'cs.lock', matchId: mid, charId: 'random' });
  for (const x of [p, q]) x.send({ t: 'match.ready', matchId: mid });
  return mid;
}
const report = (p, q, mid, winner) => { for (const x of [p, q]) x.send({ t: 'match.report', matchId: mid, winner: winner.pid }); };
function rematch(p, q, mid) { for (const x of [p, q]) x.send({ t: 'match.rematch', matchId: mid }); return p.last('match.rematched').matchId; }
function winSet(id, p, q, w) { let mid = firstGame(id, p, q); report(p, q, mid, w); mid = rematch(p, q, mid); report(p, q, mid, w); }

test('create, join, check in, start: every entrant gets a match call; the list shows it', () => {
  const env = started();
  for (const p of [env.a, env.b, env.c, env.d]) assert.ok(p.last('tn.call'), p.pid + ' called');
  assert.equal(env.a.last('tn.call').opponent.id, env.d.pid);
  env.b.send({ t: 'tn.list' });
  assert.equal(env.b.last('tn.list').items[0].name, 'Friday Cup');
  assert.equal(env.b.last('tn.list').items[0].state, 'running');
});

test('two sets run at once', () => {
  const env = started();
  const { a, b, c, d, id } = env;
  for (const p of [a, b, c, d]) p.send({ t: 'tn.ready', id });
  const live = [...env.hub.matches.values()].filter(m => m.mode === 'tournament' && m.phase === 'select');
  assert.equal(live.length, 2);
  assert.deepEqual(live.map(m => m.setId).sort(), ['W1-1', 'W1-2']);
});

test('a set chains games through the rematch, stays unrated, then calls the next sets', () => {
  const env = started();
  const { a, b, c, d, id } = env;
  const before = env.hub.accounts.get(a.pid).rating;
  let mid = firstGame(id, a, d);
  report(a, d, mid, a);
  assert.equal(setById(env, id, 'W1-1').wins[a.pid], 1);
  assert.notEqual(setById(env, id, 'W1-1').state, 'done');
  mid = rematch(a, d, mid);
  report(a, d, mid, a);
  assert.equal(setById(env, id, 'W1-1').state, 'done');
  assert.equal(env.hub.accounts.get(a.pid).rating, before, 'tournament games are unrated');
  assert.equal(env.hub.accounts.get(a.pid).casualGames, 0);
  winSet(id, b, c, b);
  assert.equal(a.last('tn.call').setId, 'W2-1');
  assert.equal(d.last('tn.call').setId, 'L1-1');
  assert.equal(a.last('tn.state').tournament.sets.find(s => s.id === 'W1-2').winner, b.pid);
});

test('no rematch after the set is decided', () => {
  const env = started();
  const { a, d, id } = env;
  let mid = firstGame(id, a, d); report(a, d, mid, a);
  mid = rematch(a, d, mid); report(a, d, mid, a);
  a.send({ t: 'match.rematch', matchId: mid });
  assert.equal(a.last('error').code, 'bad_phase');
});

test('rematch cancelled mid-set: the set is called again', () => {
  const env = started();
  const { a, d, id } = env;
  const mid = firstGame(id, a, d); report(a, d, mid, a);
  const calls = a.all('tn.call').length;
  d.send({ t: 'match.rematch_cancel', matchId: mid });
  assert.equal(a.all('tn.call').length, calls + 1);
  assert.equal(setById(env, id, 'W1-1').wins[a.pid], 1, 'the game already won still counts');
});

test('call timeout: one no-show forfeits; both no-show -> higher seed advances', () => {
  const env = started();
  const { a, id } = env;
  a.send({ t: 'tn.ready', id });
  env.tick(119_000);
  assert.equal(setById(env, id, 'W1-1').state, 'called');
  env.tick(2_000);
  assert.equal(setById(env, id, 'W1-1').winner, a.pid);
  assert.equal(setById(env, id, 'W1-2').winner, env.b.pid, 'seed 2 over seed 3');
});

test('disconnect mid-set: back within 2 minutes -> nothing forfeited; gone longer -> forfeit', () => {
  const env = started();
  const { a, d, id } = env;
  firstGame(id, a, d);
  d.close();
  assert.equal(setById(env, id, 'W1-1').state, 'called', 'game aborted, set called again');
  env.tick(60_000);
  const d2 = env.client();
  d2.send({ t: 'resume', token: d.token });
  assert.equal(d2.last('tn.call').setId, 'W1-1', 'a returning player gets the call again');
  d2.pid = d.pid;
  a.send({ t: 'tn.ready', id }); d2.send({ t: 'tn.ready', id });
  env.tick(70_000);
  assert.equal(setById(env, id, 'W1-1').state, 'playing');

  const env2 = started();
  firstGame(env2.id, env2.a, env2.d);
  env2.d.close();
  env2.a.send({ t: 'tn.ready', id: env2.id });
  env2.tick(121_000);
  assert.equal(setById(env2, env2.id, 'W1-1').winner, env2.a.pid);
});

test('busy guards: an entrant still in the running tournament cannot queue or join a lobby queue', () => {
  const env = started();
  env.a.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(env.a.last('error').code, 'busy');
  const e = env.player('Echo');
  e.send({ t: 'mm.queue', mode: 'casual' });
  assert.notEqual(e.last('error')?.code, 'busy');
});

test('host leaving after start: the tournament keeps running', () => {
  const env = started();
  const { a, b, c, id } = env;
  a.close();
  env.d.send({ t: 'tn.ready', id });
  winSet(id, b, c, b);
  env.tick(121_000);
  assert.equal(setById(env, id, 'W1-1').winner, env.d.pid);
  assert.equal(T(env, id).state, 'running');
  assert.equal(b.last('tn.call').setId, 'W2-1');
});

test('watch: a spectator gets the bracket and the live character select, players get nothing from it', () => {
  const env = started();
  const { a, d, id } = env;
  const e = env.player('Echo');
  e.send({ t: 'tn.watch', id });
  assert.equal(e.last('tn.state').tournament.id, id);
  env.b.send({ t: 'tn.ready', id }); env.c.send({ t: 'tn.ready', id });
  assert.equal(e.all('cs.state').length, 0, 'bracket-only watcher: no character select pushed');
  e.send({ t: 'tn.watch', id, setId: 'W1-1' });
  a.send({ t: 'tn.ready', id }); d.send({ t: 'tn.ready', id });
  const cs = e.last('cs.state');
  assert.equal(cs.spectating, true);
  assert.equal(cs.mode, 'tournament');
  e.send({ t: 'tn.unwatch', id });
  const n = e.all('cs.state').length;
  a.send({ t: 'cs.lock', matchId: a.last('mm.found').matchId, charId: 'random' });
  assert.equal(e.all('cs.state').length, n);
});

test('chat in the tournament lobby reaches entrants', () => {
  const env = started();
  env.b.send({ t: 'tn.chat', id: env.id, text: 'glhf' });
  assert.equal(env.a.last('tn.state').tournament.chat.at(-1).text, 'glhf');
});

test('only the host can start; organizer options are listed as in development', () => {
  const env = setup();
  const [a, b] = ['Alpha', 'Bravo'].map(env.player);
  a.send({ t: 'tn.create', name: 'Cup', size: 4 });
  const st = a.last('tn.state').tournament;
  b.send({ t: 'tn.join', id: st.id });
  b.send({ t: 'tn.start', id: st.id });
  assert.equal(b.last('error').code, 'not_host');
  assert.ok(st.organizer.every(o => o.status === 'In development'));
  assert.equal(st.organizer.length, 7);
});

// ---------- spectator input relay ----------
function relayed() {
  const env = started();
  const udpOut = [];
  env.hub.udpSend = (ep, obj) => udpOut.push({ ep, obj });
  const { a, d, id } = env;
  const e = env.player('Echo');
  e.send({ t: 'tn.watch', id, setId: 'W1-1' });
  firstGame(id, a, d);
  const mid = a.last('match.start').matchId;
  return { ...env, e, mid, udpOut, keyA: a.last('match.start').key, keyD: d.last('match.start').key };
}
const pairs = (n, base = 0) => Array.from({ length: n }, (_, i) => [(base + i) & 0xffff, 0x10]);
const EP = { a: { address: '10.0.0.1', port: 1001 }, d: { address: '10.0.0.4', port: 1004 }, e: { address: '10.0.0.5', port: 1005 } };

test('relay: a watcher of the set gets sp.start with its own key when the match starts', () => {
  const { e, mid, keyA } = relayed();
  const st = e.last('sp.start');
  assert.equal(st.matchId, mid);
  assert.ok(st.key && st.key !== keyA);
  assert.equal(st.players.length, 2);
  assert.ok(st.players.every(p => p.char));
});

test('relay: sp.in with a wrong key is dropped', () => {
  const env = relayed();
  env.hub.onUdp({ t: 'sp.in', matchId: env.mid, playerId: env.a.pid, key: 'nope', from: 0, inputs: pairs(10) }, EP.a);
  assert.equal(env.hub.matches.get(env.mid).inputLog?.length ?? 0, 0);
});

test('relay: a watcher subscribing at frame 300 gets frames 0..299, then live frames; duplicates from the other player are ignored', () => {
  const env = relayed();
  const { hub, mid, e, udpOut } = env;
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: env.a.pid, key: env.keyA, from: 0, inputs: pairs(300), sum: '00ff' }, EP.a);
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: env.d.pid, key: env.keyD, from: 0, inputs: pairs(300) }, EP.d);
  assert.equal(hub.matches.get(mid).inputLog.length, 300);
  hub.onUdp({ t: 'sp.sub', matchId: mid, playerId: e.pid, key: e.last('sp.start').key, have: 0 }, EP.e);
  const toE = () => udpOut.filter(o => o.ep.port === EP.e.port && o.obj.t === 'sp.in');
  const got = toE().flatMap(o => o.obj.inputs.map((x, i) => o.obj.from + i));
  assert.deepEqual(got, Array.from({ length: 300 }, (_, i) => i));
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: env.d.pid, key: env.keyD, from: 300, inputs: pairs(10, 300) }, EP.d);
  assert.equal(toE().at(-1).obj.from, 300);
  assert.equal(toE().at(-1).obj.inputs.length, 10);
});

test('relay: a gap is held until the other player fills it', () => {
  const env = relayed();
  const { hub, mid } = env;
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: env.a.pid, key: env.keyA, from: 30, inputs: pairs(30, 30) }, EP.a);
  assert.equal(hub.matches.get(mid).inputLog.length, 0);
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: env.d.pid, key: env.keyD, from: 0, inputs: pairs(30) }, EP.d);
  assert.equal(hub.matches.get(mid).inputLog.length, 60);
});

test('relay: players never receive anything from the spectator path', () => {
  const env = relayed();
  const { hub, mid, e, udpOut } = env;
  hub.onUdp({ t: 'sp.sub', matchId: mid, playerId: e.pid, key: e.last('sp.start').key, have: 0 }, EP.e);
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: env.a.pid, key: env.keyA, from: 0, inputs: pairs(50) }, EP.a);
  const toPlayers = udpOut.filter(o => (o.ep.port === EP.a.port || o.ep.port === EP.d.port) && String(o.obj.t).startsWith('sp.'));
  assert.deepEqual(toPlayers, []);
  assert.equal(hub.matches.get(mid).endpoints[env.a.pid], undefined, 'sp.in does not touch the rendezvous endpoints');
});

// ---------- final review fixes ----------
test('review I2: Start takes entrants out of the casual queue; Ready while in another match is refused', () => {
  const env = setup();
  const [a, b, c, d] = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map(env.player);
  a.send({ t: 'tn.create', name: 'Cup', size: 4 });
  const id = a.last('tn.state').tournament.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  d.send({ t: 'mm.queue', mode: 'casual' });
  assert.equal(env.hub.queues.casual.length, 1);
  a.send({ t: 'tn.start', id });
  assert.equal(env.hub.queues.casual.length, 0, 'queued entrant removed at Start');
  // an entrant somehow still in a running match cannot start a set on top of it
  env.hub._startMatch([b.pid, env.player('Echo').pid], 'casual');
  b.send({ t: 'tn.ready', id }); c.send({ t: 'tn.ready', id });
  assert.equal(b.last('error').code, 'busy');
  assert.equal([...env.hub.matches.values()].filter(m => m.mode === 'tournament').length, 0);
});

test('review I2: a casual rematch is refused while the player is in a running tournament', () => {
  const env = setup();
  const [a, b, c, d, e] = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map(env.player);
  const m = env.hub._startMatch([a.pid, e.pid], 'casual');
  for (const x of [a, e]) x.send({ t: 'cs.lock', matchId: m.id, charId: 'random' });
  for (const x of [a, e]) x.send({ t: 'match.ready', matchId: m.id });
  for (const x of [a, e]) x.send({ t: 'match.report', matchId: m.id, winner: a.pid });
  a.send({ t: 'tn.create', name: 'Cup', size: 4 });
  const id = a.last('tn.state').tournament.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  a.send({ t: 'tn.start', id });
  for (const x of [a, e]) x.send({ t: 'match.rematch', matchId: m.id });
  assert.equal(e.last('match.rematch_off')?.reason, 'busy');
});

test('review I6: a watcher who picks a game already well under way waits for the next game', () => {
  const env = relayed();
  const { hub, mid, a, id } = env;
  const f = env.player('Foxtrot');
  hub.onUdp({ t: 'sp.in', matchId: mid, playerId: a.pid, key: env.keyA, from: 0, inputs: pairs(900) }, EP.a);
  f.send({ t: 'tn.watch', id, setId: 'W1-1' });
  assert.equal(f.last('sp.start'), undefined);
  assert.equal(f.last('sp.wait').setId, 'W1-1');
});

test('review I7: sp.start says which kind of rematch it is', () => {
  const env = relayed();
  const { a, d, e, mid } = env;
  report(a, d, mid, a);
  for (const x of [a, d]) x.send({ t: 'match.rematch', matchId: mid, kind: 'change', setup: { stage: 'STG003', picks: { [a.pid]: 'taki', [d.pid]: 'voldo' } } });
  const st = e.last('sp.start');
  assert.equal(st.round, 1);
  assert.equal(st.kind, 'change');
  assert.equal(st.seed, env.hub.matches.get(a.last('match.rematched').matchId).seed);
});

test('review I8: leaving the lobby connection mid-fight loses that game, then the set is called again', () => {
  const env = started();
  const { a, d, id } = env;
  firstGame(id, a, d);
  d.close();
  assert.equal(setById(env, id, 'W1-1').wins[a.pid], 1, 'the leaver lost the game in progress');
  assert.equal(setById(env, id, 'W1-1').state, 'called', 'next game: a new call (reconnect window)');
});

// ---------- created fighters toggle (spec 2026-12-09-created-characters-online) ----------
import zlib from 'node:zlib';
const crData = () => zlib.deflateRawSync(Buffer.from('(characterName="X",styleData=(STYLE=EFS_MINA),modified=True)')).toString('base64');

test('created fighters are off by default; only the host may toggle them, and only before the start', () => {
  const env = setup();
  const [a, b] = ['CrHost', 'CrJoin'].map(env.player);
  a.send({ t: 'tn.create', name: 'Cup', size: 8 });
  const id = a.last('tn.state').tournament.id;
  assert.equal(a.last('tn.state').tournament.allowCreations, false);
  b.send({ t: 'tn.join', id });
  b.send({ t: 'tn.settings', id, allowCreations: true });
  assert.equal(b.last('error').code, 'not_host');
  a.send({ t: 'tn.settings', id, allowCreations: true });
  assert.equal(b.last('tn.state').tournament.allowCreations, true);
  a.send({ t: 'tn.settings', id, allowCreations: 'yes' });
  assert.equal(b.last('tn.state').tournament.allowCreations, false);
  const c = env.player('CrMake');
  c.send({ t: 'tn.create', name: 'Open Cup', size: 8, allowCreations: true });
  assert.equal(c.last('tn.state').tournament.allowCreations, true);
});

test('a tournament set refuses a created fighter unless the host allowed them', () => {
  for (const allow of [false, true]) {
    const env = setup();
    const [a, b, c, d] = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map(env.player);
    a.send({ t: 'tn.create', name: 'Cup', size: 8, allowCreations: allow });
    const id = a.last('tn.state').tournament.id;
    for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
    for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
    a.send({ t: 'tn.start', id });
    a.send({ t: 'tn.settings', id, allowCreations: !allow });
    assert.equal(a.last('error').code, 'closed');
    a.send({ t: 'tn.ready', id }); d.send({ t: 'tn.ready', id });
    const mid = a.last('mm.found').matchId;
    assert.equal(a.last('cs.state').allowCreations, allow);   // the launcher shows the compass tile only when allowed
    a.send({ t: 'cs.lock', matchId: mid, charId: 'creation', creation: { name: 'Pink', data: crData() } });
    if (allow) assert.equal(a.last('cs.state').players.find(p => p.id === a.pid).pick, 'creation');
    else assert.equal(a.last('error').message, 'This tournament does not allow created fighters.');
  }
});
