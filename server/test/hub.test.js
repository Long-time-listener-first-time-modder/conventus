// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub, compareVersions } from '../src/hub.js';
import { rateMatch, tierFor } from '../src/rating.js';

const L = (hub, id, ladder = 'purist') => hub.accounts.get(id).ladders[ladder];
const setRating = (hub, id, rating, ladder = 'purist') => { const r = hub.accounts.get(id); r.ladders = { ...r.ladders, [ladder]: { ...r.ladders[ladder], rating } }; };

function setup(rnd = 0.9) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(new AccountStore(null), { now: clock.now, random: () => rnd });
  const udpOut = [];
  hub.udpSend = (ep, obj) => udpOut.push({ ep, obj });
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
  const player = name => { const c = client(); c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome').player; c.token = c.last('welcome').token; return c; };
  return { hub, clock, client, player, udpOut };
}

test('register gives a unique SC6 id; login and resume work; bad login rejected', () => {
  const { client, player } = setup();
  const a = player('Alpha'), b = player('Bravo');
  assert.match(a.player.id, /^SC6-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(a.player.id, b.player.id);
  assert.equal(a.player.pw, undefined, 'password hash never leaves the server');

  const c = client();
  c.send({ t: 'register', username: 'alpha', password: 'whatever1' });
  assert.equal(c.last('error').code, 'name_taken');
  c.send({ t: 'login', username: 'ALPHA', password: 'nope' });
  assert.equal(c.last('error').code, 'bad_login');
  c.send({ t: 'login', username: 'alpha', password: 'hunter22' });
  assert.equal(c.last('welcome').player.id, a.player.id);
  assert.equal(a.last('kicked')?.t, 'kicked', 'older connection is kicked');

  const d = client();
  d.send({ t: 'resume', token: b.token });
  assert.equal(d.last('welcome').player.id, b.player.id);
});

test('must log in before lobby actions', () => {
  const { client } = setup();
  const c = client();
  c.send({ t: 'lobby.list' });
  assert.equal(c.last('error').code, 'not_logged_in');
});

test('lobby create / browse / join / chat / leave / host migration', () => {
  const { player } = setup();
  const a = player('Host1'), b = player('Guest1'), c = player('Guest2');
  a.send({ t: 'lobby.create', name: 'Ring Out Club', maxPlayers: 2 });
  b.send({ t: 'lobby.list' });
  const list = b.last('lobby.list').lobbies;
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Ring Out Club');
  b.send({ t: 'lobby.join', lobbyId: list[0].id });
  assert.equal(b.last('lobby.state').lobby.members.length, 2);
  c.send({ t: 'lobby.join', lobbyId: list[0].id });
  assert.equal(c.last('error').code, 'lobby_full');
  c.send({ t: 'lobby.join', lobbyId: list[0].id, spectate: true });   // spectators don't count toward the seats
  assert.equal(c.last('lobby.state').lobby.members.length, 3);
  assert.deepEqual(c.last('lobby.state').lobby.watching, [c.player.id]);
  c.send({ t: 'lobby.watch', on: false });   // seats still full: stays a spectator
  assert.deepEqual(c.last('lobby.state').lobby.watching, [c.player.id]);
  b.send({ t: 'lobby.list' });
  assert.equal(b.last('lobby.list').lobbies[0].players, 2);
  assert.equal(b.last('lobby.list').lobbies[0].spectators, 1);
  c.send({ t: 'lobby.leave' });

  b.send({ t: 'lobby.chat', text: 'hello\u0007 there' });
  const msg = a.all('lobby.chat').find(m => !m.system);
  assert.equal(msg.text, 'hello there');
  assert.equal(msg.name, 'Guest1');

  a.send({ t: 'lobby.leave' });
  const st = b.last('lobby.state').lobby;
  assert.equal(st.host.id, b.player.id, 'host migrates');
  b.send({ t: 'lobby.leave' });
  c.send({ t: 'lobby.list' });
  assert.equal(c.last('lobby.list').lobbies.length, 0, 'empty lobby is removed');
});

test('password lobby and chat rate limit', () => {
  const { player, clock } = setup();
  const a = player('Host2'), b = player('Guest3');
  a.send({ t: 'lobby.create', name: 'secret', password: 'pw' });
  const id = a.last('lobby.state').lobby.id;
  assert.equal(a.last('lobby.state').lobby.locked, true);
  b.send({ t: 'lobby.join', lobbyId: id, password: 'wrong' });
  assert.equal(b.last('error').code, 'bad_password');
  clock.advance(1000);   // one guess a second (findings PA-7)
  b.send({ t: 'lobby.join', lobbyId: id, password: 'pw' });
  for (let i = 0; i < 9; i++) b.send({ t: 'lobby.chat', text: 'spam ' + i });
  assert.equal(b.last('error').code, 'slow_down');
});

// Ranked goes through a test link and a match offer: answer both for the two players.
function autoMatch(a, b, { ping = 40, lost = 0, jitter = 2 } = {}) {
  const pa = a.last('mm.probe'), pb = b.last('mm.probe');
  assert.ok(pa && pb && pa.probeId === pb.probeId, 'both got the same probe');
  a.send({ t: 'mm.probe_result', probeId: pa.probeId, ping, lost, jitter });
  b.send({ t: 'mm.probe_result', probeId: pa.probeId, ping, lost, jitter });
  const o = a.last('mm.offer');
  assert.ok(o, 'offer after a passing test link');
  a.send({ t: 'mm.answer', offerId: o.offerId, accept: true });
  b.send({ t: 'mm.answer', offerId: o.offerId, accept: true });
}

function playThrough(hub, a, b, udpOut, winner) {
  const found = a.last('mm.found');
  const matchId = found.matchId;
  a.send({ t: 'cs.hover', matchId, charId: 'nightmare' });
  assert.equal(b.last('cs.state').players.find(p => p.id === a.player.id).hover, 'nightmare', 'opponent sees hover');
  a.send({ t: 'cs.lock', matchId, charId: 'nightmare' });
  b.send({ t: 'cs.lock', matchId, charId: 'random' });
  const start = a.last('match.start');
  assert.equal(start.matchId, matchId);
  const bStart = b.last('match.start');
  assert.notEqual(bStart.players.find(p => p.id === b.player.id).char, 'random', 'random resolved');
  assert.equal(start.seed, bStart.seed, 'both sides share the seed');

  // UDP rendezvous: wrong key ignored, right keys exchange endpoints
  hub.onUdp({ matchId, playerId: a.player.id, key: 'nope' }, { address: '1.1.1.1', port: 1 });
  assert.equal(a.last('match.peer'), undefined);
  hub.onUdp({ matchId, playerId: a.player.id, key: start.key }, { address: '1.2.3.4', port: 5000 });
  hub.onUdp({ matchId, playerId: b.player.id, key: bStart.key }, { address: '5.6.7.8', port: 6000 });
  assert.deepEqual(a.last('match.peer').peer.address, '5.6.7.8');
  assert.deepEqual(b.last('match.peer').peer.port, 5000);
  assert.ok(udpOut.some(u => u.obj.t === 'match.peer'));

  a.send({ t: 'match.ready', matchId });
  b.send({ t: 'match.ready', matchId });
  assert.ok(a.last('match.playing'));
  a.send({ t: 'match.report', matchId, winner: winner.player.id });
  b.send({ t: 'match.report', matchId, winner: winner.player.id });
  return a.last('match.result');
}

test('ranked matchmaking: pair, select, rendezvous, report, rating update', () => {
  const { hub, player, udpOut } = setup();
  const a = player('RankA'), b = player('RankB');
  a.send({ t: 'mm.queue', mode: 'ranked' });
  assert.equal(a.last('mm.status').searching, true);
  b.send({ t: 'mm.queue', mode: 'ranked' });
  autoMatch(a, b);
  assert.ok(a.last('mm.found') && b.last('mm.found'));
  assert.equal(a.last('mm.found').mode, 'ranked');
  const res = playThrough(hub, a, b, udpOut, a);
  assert.equal(res.winner, a.player.id);
  assert.ok(res.deltas[a.player.id] > 0 && res.deltas[b.player.id] < 0);
  assert.equal(res.player.rating, 1500 + res.deltas[a.player.id]);
  assert.equal(hub.accounts.get(b.player.id).losses, 1);
});

test('ranked never pairs players more than 5 ranks apart, however long they wait', () => {
  const { hub, clock, player } = setup();
  const a = player('Low'), b = player('High');
  setRating(hub, b.player.id, 1800);   // Paladin II: 6 ranks above Knight II
  a.send({ t: 'mm.queue', mode: 'ranked' });
  b.send({ t: 'mm.queue', mode: 'ranked' });
  clock.advance(600_000);
  hub.tickMatchmaking();
  assert.equal(a.last('mm.probe'), undefined);
  assert.equal(a.last('mm.found'), undefined);
});

test('cs.lock: colour and weapon go to both players in match.start (bad values dropped)', () => {
  const { player } = setup();
  const a = player('LookA'), b = player('LookB');
  a.send({ t: 'mm.queue', mode: 'casual' });
  b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'kilik', color: 2, weapon: 6 });
  b.send({ t: 'cs.lock', matchId, charId: 'taki', color: 'red', weapon: 42 });
  for (const p of [a, b]) {
    const start = p.last('match.start');
    const pa = start.players.find(x => x.id === a.player.id), pb = start.players.find(x => x.id === b.player.id);
    assert.deepEqual([pa.char, pa.color, pa.weapon], ['kilik', 2, 6]);
    assert.deepEqual([pb.char, pb.color, pb.weapon], ['taki', undefined, undefined]);
  }
});

test('casual: disputed result changes nothing; leaving ranked mid-match forfeits', () => {
  const { hub, player } = setup();
  const a = player('CasA'), b = player('CasB');
  a.send({ t: 'mm.queue', mode: 'casual' });
  b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'taki' });
  b.send({ t: 'cs.lock', matchId, charId: 'voldo' });
  a.send({ t: 'match.ready', matchId }); b.send({ t: 'match.ready', matchId });
  a.send({ t: 'match.report', matchId, winner: a.player.id });
  b.send({ t: 'match.report', matchId, winner: b.player.id });
  assert.equal(a.last('match.result').reason, 'disputed');
  assert.equal(hub.accounts.get(a.player.id).wins, 0);

  const c = player('RkC'), d = player('RkD');
  c.send({ t: 'mm.queue', mode: 'ranked' }); d.send({ t: 'mm.queue', mode: 'ranked' });
  autoMatch(c, d);
  const m2 = c.last('mm.found').matchId;
  c.send({ t: 'cs.lock', matchId: m2, charId: 'ivy' }); d.send({ t: 'cs.lock', matchId: m2, charId: 'maxi' });
  c.send({ t: 'match.ready', matchId: m2 }); d.send({ t: 'match.ready', matchId: m2 });
  c.close();
  assert.equal(d.last('match.result').reason, 'forfeit');
  assert.equal(d.last('match.result').winner, d.player.id);
});

test('select timer auto-picks; connect timeout aborts', () => {
  const { hub, clock, player } = setup();
  const a = player('SlowA'), b = player('SlowB');
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.hover', matchId, charId: 'kilik' });
  clock.advance(46_000); hub.tickMatchmaking();
  const start = a.last('match.start');
  assert.equal(start.players.find(p => p.id === a.player.id).char, 'kilik', 'hovered char is taken on timeout');
  clock.advance(31_000); hub.tickMatchmaking();
  assert.equal(a.last('match.aborted').reason, 'connect_timeout');
});

test('lobby: challenges only reach players looking to fight; two pairs play at once', () => {
  const { player } = setup();
  const a = player('KingA'), b = player('KingB'), c = player('KingC'), d = player('KingD');
  a.send({ t: 'lobby.create', name: 'Many' });
  const id = a.last('lobby.state').lobby.id;
  for (const x of [b, c, d]) x.send({ t: 'lobby.join', lobbyId: id });
  assert.equal(a.last('lobby.state').lobby.members.find(m => m.id === b.player.id).looking, false, 'joining: just chatting');
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  assert.equal(a.last('error').code, 'not_looking');
  b.send({ t: 'lobby.looking', on: true }); d.send({ t: 'lobby.looking', on: true });
  assert.equal(a.last('lobby.state').lobby.members.find(m => m.id === b.player.id).looking, true);
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });
  const m1 = a.last('mm.found').matchId;
  assert.equal(c.last('cs.state'), undefined, 'members who are not watching are not pulled into the select screen');
  c.send({ t: 'lobby.challenge', playerId: b.player.id });
  assert.equal(c.last('error').code, 'busy', 'someone in a match cannot be challenged');
  c.send({ t: 'lobby.challenge', playerId: d.player.id });
  d.send({ t: 'lobby.answer', playerId: c.player.id, accept: true });
  const m2 = c.last('mm.found').matchId;
  assert.notEqual(m1, m2);
  const st = a.last('lobby.state').lobby;
  assert.deepEqual(st.matches.map(m => m.id).sort(), [m1, m2].sort(), 'both matches run in the lobby');
  assert.equal(st.members.find(m => m.id === d.player.id).playing, m2);
  assert.equal(st.inMatch, true);
  a.send({ t: 'lobby.queue' });   // an older launcher's Join queue: looking to fight
  assert.equal(c.last('lobby.state').lobby.members.find(m => m.id === a.player.id).looking, true);
});

test('elo math and tiers', () => {
  const r = rateMatch(1500, 1500, true, 0, 0);
  assert.equal(r.deltaA, 20); assert.equal(r.deltaB, -20);
  assert.equal(tierFor(1500).name, 'Knight');
  assert.equal(tierFor(2200).name, 'Soul Sovereign');
});

// ---------- disconnects mid-match (launcher still online) ----------
function playing(env, mode, names) {
  const a = env.player(names[0]), b = env.player(names[1]);
  a.send({ t: 'mm.queue', mode }); b.send({ t: 'mm.queue', mode });
  if (mode === 'ranked') autoMatch(a, b);
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'taki' }); b.send({ t: 'cs.lock', matchId, charId: 'voldo' });
  a.send({ t: 'match.ready', matchId }); b.send({ t: 'match.ready', matchId });
  assert.ok(a.last('match.playing'));
  return { a, b, matchId };
}

test('own game lost mid-match: forfeit in ranked, no contest in casual', () => {
  const env = setup();
  const r = playing(env, 'ranked', ['SelfA', 'SelfB']);
  r.a.send({ t: 'match.disconnect', matchId: r.matchId, who: 'self' });
  assert.equal(r.b.last('match.result').reason, 'forfeit');
  assert.equal(r.b.last('match.result').winner, r.b.player.id);
  const c = playing(env, 'casual', ['SelfC', 'SelfD']);
  c.a.send({ t: 'match.disconnect', matchId: c.matchId, who: 'self' });
  assert.equal(c.b.last('match.result').reason, 'no_contest');
  assert.equal(c.b.last('match.result').winner, null);
  assert.equal(env.hub.accounts.get(c.b.player.id).wins, 0);
});

test('both sides lose each other: no contest, ratings unchanged', () => {
  const env = setup();
  const r = playing(env, 'ranked', ['LinkA', 'LinkB']);
  r.a.send({ t: 'match.disconnect', matchId: r.matchId, who: 'opponent' });
  assert.equal(r.a.last('match.result'), undefined, 'waits for the other side first');
  r.b.send({ t: 'match.disconnect', matchId: r.matchId, who: 'opponent' });
  assert.equal(r.a.last('match.result').reason, 'no_contest');
  assert.equal(L(env.hub, r.a.player.id).rating, 1500);
});

test('one side loses the opponent, the other stays connected but silent 20 s: no contest (a one-sided claim wins nothing)', () => {
  // O2 (pre-alpha review, decided 2026-12-05): an honest opponent's bridge never reports a lost link while its link is
  // fine, so a lone claim against a player still connected to the lobby must not give a forfeit win. A player whose
  // lobby connection drops forfeits at once (go_offline -> opponent_left).
  const env = setup();
  const r = playing(env, 'ranked', ['QuietA', 'QuietB']);
  r.a.send({ t: 'match.disconnect', matchId: r.matchId, who: 'opponent' });
  env.clock.advance(19_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result'), undefined);
  env.clock.advance(2_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result').reason, 'no_contest');
  assert.equal(r.a.last('match.result').winner, null);
  assert.equal(L(env.hub, r.a.player.id).rating, 1500);
  assert.equal(L(env.hub, r.b.player.id).rating, 1500);
  const c = playing(env, 'casual', ['QuietC', 'QuietD']);
  c.a.send({ t: 'match.disconnect', matchId: c.matchId, who: 'opponent' });
  env.clock.advance(21_000); env.hub.tickMatchmaking();
  assert.equal(c.a.last('match.result').reason, 'no_contest');
});

test('a match never hangs: one result in, the other silent 90 s -> no contest', () => {
  const env = setup();
  const r = playing(env, 'ranked', ['HangA', 'HangB']);
  r.a.send({ t: 'match.report', matchId: r.matchId, winner: r.a.player.id });
  env.clock.advance(89_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result'), undefined);
  env.clock.advance(2_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result').reason, 'no_contest');
  assert.equal(L(env.hub, r.a.player.id).rating, 1500);
});

function finished(env, mode, names) {
  const r = playing(env, mode, names);
  r.a.send({ t: 'match.report', matchId: r.matchId, winner: r.a.player.id });
  r.b.send({ t: 'match.report', matchId: r.matchId, winner: r.a.player.id });
  assert.equal(r.a.last('match.result').reason, 'reported');
  return r;
}

test('in-game rematch: both pick it -> a new match, same players and sides, playing at once; it is rated like any match', () => {
  const env = setup();
  const r = finished(env, 'ranked', ['RemA', 'RemB']);
  const ratingAfter1 = L(env.hub, r.a.player.id).rating;
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'random' });
  assert.equal(r.a.last('match.rematched'), undefined, 'waits for the other player');
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  const na = r.a.last('match.rematched'), nb = r.b.last('match.rematched');
  assert.ok(na && nb);
  assert.equal(na.matchId, nb.matchId);
  assert.notEqual(na.matchId, r.matchId);
  assert.equal(na.from, r.matchId);
  assert.equal(na.round, 1);
  assert.equal(na.mode, 'ranked');
  r.a.send({ t: 'match.report', matchId: na.matchId, winner: r.b.player.id });
  r.b.send({ t: 'match.report', matchId: na.matchId, winner: r.b.player.id });
  const res = r.a.last('match.result');
  assert.equal(res.matchId, na.matchId);
  assert.equal(res.winner, r.b.player.id);
  assert.ok(L(env.hub, r.a.player.id).rating < ratingAfter1);
  // a second rematch chains from the new one
  r.a.send({ t: 'match.rematch', matchId: na.matchId, kind: 'same' });
  r.b.send({ t: 'match.rematch', matchId: na.matchId, kind: 'same' });
  assert.equal(r.a.last('match.rematched').round, 2);
});

test('in-game rematch: the other player leaves (cancel) or never answers in 170 s -> nothing is recorded', () => {
  const env = setup();
  const r = finished(env, 'casual', ['RemC', 'RemD']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  r.b.send({ t: 'match.rematch_cancel', matchId: r.matchId });
  assert.equal(r.a.last('match.rematch_off').reason, 'left');
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  assert.equal(r.b.last('match.rematched'), undefined, 'a cancelled series cannot be restarted');
  const s = finished(env, 'casual', ['RemE', 'RemF']);
  s.a.send({ t: 'match.rematch', matchId: s.matchId, kind: 'same' });
  env.clock.advance(171_000); env.hub.tickMatchmaking();
  assert.equal(s.a.last('match.rematch_off').reason, 'timeout');
  assert.equal(s.a.last('match.rematched'), undefined);
});

test('in-game rematch: not for lobby matches, not before the match is over, not for strangers', () => {
  const env = setup();
  const r = playing(env, 'casual', ['RemG', 'RemH']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  assert.equal(r.a.last('error').code, 'bad_phase');
  const x = env.player('RemX');
  x.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  assert.equal(x.last('error').code, 'no_match');
});

test('in-game rematch: the offer waits longer than the game does (170 s > the DLL\'s 150 s)', () => {
  const env = setup();
  const r = finished(env, 'casual', ['RemI', 'RemJ']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  env.clock.advance(160_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.rematch_off'), undefined);
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  assert.ok(r.a.last('match.rematched'));
});

test('in-game rematch: a cancel just after both picked (the opponent left while the new battle loads) voids the new match', () => {
  const env = setup();
  const r = finished(env, 'ranked', ['RemK', 'RemL']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  const n = r.a.last('match.rematched').matchId;
  env.clock.advance(5_000);
  r.b.send({ t: 'match.rematch_cancel', matchId: r.matchId });
  const res = r.a.last('match.result');
  assert.equal(res.matchId, n);
  assert.equal(res.reason, 'no_contest');
  r.a.send({ t: 'mm.queue', mode: 'ranked' });
  assert.notEqual(r.a.last('error')?.code, 'busy', 'both players can queue again');
});

test('in-game rematch: a late cancel (the rematch fight is well under way) does not void it', () => {
  const env = setup();
  const r = finished(env, 'ranked', ['RemM', 'RemN']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  const n = r.a.last('match.rematched').matchId;
  env.clock.advance(60_000);
  r.b.send({ t: 'match.rematch_cancel', matchId: r.matchId });
  assert.equal(r.a.all('match.result').some(x => x.matchId === n), false);
});

test('a playing match never stays open forever: 30 min -> no contest', () => {
  const env = setup();
  const r = playing(env, 'ranked', ['LongA', 'LongB']);
  env.clock.advance(29 * 60_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result'), undefined);
  env.clock.advance(2 * 60_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result').reason, 'no_contest');
});

test('ranked series: the first 3 matches are rated, later rematches are friendly (recorded, rating unchanged)', () => {
  const env = setup();
  const r = finished(env, 'ranked', ['SerA', 'SerB']);              // match 1 (round 0): rated
  let id = r.matchId;
  const next = () => {
    r.a.send({ t: 'match.rematch', matchId: id, kind: 'same' });
    r.b.send({ t: 'match.rematch', matchId: id, kind: 'same' });
    const re = r.a.last('match.rematched'); id = re.matchId; return re;
  };
  const play = winner => { r.a.send({ t: 'match.report', matchId: id, winner }); r.b.send({ t: 'match.report', matchId: id, winner }); return r.a.last('match.result'); };
  assert.equal(next().rated, true); assert.ok(play(r.a.player.id).deltas);            // match 2
  assert.equal(next().rated, true); assert.ok(play(r.a.player.id).deltas);            // match 3
  const before = { ...env.hub.accounts.get(r.a.player.id) };
  assert.equal(next().rated, false);                                                   // match 4: friendly
  const res = play(r.b.player.id);
  assert.equal(res.friendly, true);
  assert.equal(res.deltas, null);
  const after = env.hub.accounts.get(r.a.player.id);
  assert.deepEqual([after.ladders.purist.rating, after.wins, after.losses, after.ladders.purist.rankedGames], [before.ladders.purist.rating, before.wins, before.losses, before.ladders.purist.rankedGames]);
});

test('in-game rematch window starts at the result: an idle after-battle menu ends after 170 s', () => {
  const env = setup();
  const r = finished(env, 'casual', ['IdleA', 'IdleB']);
  env.clock.advance(171_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.rematch_off').reason, 'timeout');
  assert.equal(r.b.last('match.rematch_off').reason, 'timeout');
});

test('in-game rematch: a player going offline ends the offer; no rematch while a player is queued', () => {
  const env = setup();
  const r = finished(env, 'casual', ['OffA', 'OffB']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  r.b.close();
  assert.equal(r.a.last('match.rematch_off').reason, 'left');
  const s = finished(env, 'casual', ['QueA', 'QueB']);
  s.b.send({ t: 'mm.queue', mode: 'casual' });
  s.a.send({ t: 'match.rematch', matchId: s.matchId, kind: 'same' });
  s.b.send({ t: 'match.rematch', matchId: s.matchId, kind: 'same' });
  assert.equal(s.a.last('match.rematched'), undefined);
  assert.equal(s.a.last('match.rematch_off').reason, 'busy');
});

test('overlay rematch change: the new match uses the agreed stage and picks; rematched carries what a bridge start needs', () => {
  const env = setup();
  const r = finished(env, 'casual', ['ChgA', 'ChgB']);
  const setupMsg = { stage: 'STG003', picks: { [r.a.player.id]: 'mitsurugi', [r.b.player.id]: 'kilik' } };
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'change', setup: setupMsg });
  assert.equal(r.a.last('match.rematched'), undefined);
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'change', setup: structuredClone(setupMsg) });
  const na = r.a.last('match.rematched'), nb = r.b.last('match.rematched');
  assert.equal(na.kind, 'change');
  assert.equal(na.stage, 'STG003');
  assert.equal(na.side, 1); assert.equal(nb.side, 2);
  assert.equal(typeof na.seed, 'number');
  assert.equal(na.key, env.hub.matches.get(na.matchId).keys[r.a.player.id]);
  assert.deepEqual(na.players.map(p => p.char), ['mitsurugi', 'kilik']);
  assert.equal(env.hub.matches.get(na.matchId).stage, 'STG003');
});

test('overlay rematch: different setups, or same vs change -> rematch_off mismatch', () => {
  for (const [ka, kb, sb] of [['change', 'change', 'STG004'], ['same', 'change', 'STG003']]) {
    const env = setup();
    const r = finished(env, 'casual', ['MisA', 'MisB']);
    const picks = { [r.a.player.id]: 'mitsurugi', [r.b.player.id]: 'kilik' };
    r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: ka, setup: ka === 'change' ? { stage: 'STG003', picks } : undefined });
    r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: kb, setup: { stage: sb, picks } });
    assert.equal(r.a.last('match.rematched'), undefined);
    assert.equal(r.a.last('match.rematch_off')?.reason, 'mismatch');
  }
});

test('overlay rematch change: bad stage or character is refused', () => {
  const env = setup();
  const r = finished(env, 'casual', ['BadA', 'BadB']);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'change', setup: { stage: '../x', picks: { [r.a.player.id]: 'mitsurugi', [r.b.player.id]: 'kilik' } } });
  assert.equal(r.a.last('error')?.code, 'bad_setup');
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'change', setup: { stage: 'STG003', picks: { [r.a.player.id]: 'nobody', [r.b.player.id]: 'kilik' } } });
  assert.equal(r.a.last('error')?.code, 'bad_setup');
});

test('review #9: a disputed match (or forfeit / no contest) cannot be rematched, even if both ask', () => {
  const env = setup();
  const r = playing(env, 'casual', ['DisA', 'DisB']);
  r.a.send({ t: 'match.report', matchId: r.matchId, winner: r.a.player.id });
  r.b.send({ t: 'match.report', matchId: r.matchId, winner: r.b.player.id });
  assert.equal(r.a.last('match.result').reason, 'disputed');
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  assert.equal(r.a.last('match.rematched'), undefined);
  assert.equal(r.a.last('error')?.code, 'bad_phase');
});

// ---------- ranked: filters, test link, match offer (ranked mode design 2026-11-26) ----------
const rq = (c, o = {}) => c.send({ t: 'mm.queue', mode: 'ranked', ctype: 'wired', hubRtt: 40, ...o });
const probeResult = (c, probeId, ping = 40, o = {}) => c.send({ t: 'mm.probe_result', probeId, ping, lost: 0, jitter: 2, ...o });

test('ranked queue sends a probe to the closest candidate first', () => {
  const { hub, player } = setup();
  const a = player('PrA'), b = player('PrB'), c = player('PrC');
  rq(a, { hubRtt: 40 });
  // b and c join while a is busy in nothing yet: queue them without a tick in between by pushing straight in
  hub.queues.ranked.push({ playerId: b.player.id, since: hub.now(), ctype: 'wired', hubRtt: 200, filters: { minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 }, busy: null });
  hub.queues.ranked.push({ playerId: c.player.id, since: hub.now(), ctype: 'wired', hubRtt: 50, filters: { minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 }, busy: null });
  hub.tickMatchmaking();
  const pa = a.last('mm.probe');
  assert.ok(pa, 'a gets a probe');
  assert.equal(pa.peerId, c.player.id, 'closest (rtt 50) first');
});

test('lower bound skips the probe', () => {
  const { player } = setup();
  const a = player('LbA'), b = player('LbB');
  rq(a, { hubRtt: 20, filters: { maxPing: 60 } });
  rq(b, { hubRtt: 150 });
  assert.equal(a.last('mm.probe'), undefined);
  assert.equal(b.last('mm.probe'), undefined);
});

test('static filters are mutual: type and rank', () => {
  const { hub, player } = setup();
  const a = player('StA'), b = player('StB');
  rq(a, { filters: { ctype: 'wired' } });
  rq(b, { ctype: 'wifi' });
  assert.equal(a.last('mm.probe'), undefined);
  b.send({ t: 'mm.cancel' }); a.send({ t: 'mm.cancel' });
  const c = player('StC'), d = player('StD');
  setRating(hub, d.player.id, 1600);   // Champion III, 1 rank above c
  rq(c, { filters: { rankUp: 0 } });
  rq(d);
  assert.equal(c.last('mm.probe'), undefined);
});

test('probe result over maxPing: no offer, the pair is not probed again', () => {
  const { hub, clock, player } = setup();
  const a = player('MpA'), b = player('MpB');
  rq(a, { filters: { maxPing: 100 } });
  rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId, 120); probeResult(b, p.probeId, 120);
  assert.equal(a.last('mm.offer'), undefined);
  clock.advance(5000); hub.tickMatchmaking();
  assert.equal(a.all('mm.probe').length, 1, 'cached result is reused');
});

test('a stale cached result (older than 10 min) probes again', () => {
  const { hub, clock, player } = setup();
  const a = player('CaA'), b = player('CaB');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId); probeResult(b, p.probeId);
  const o = a.last('mm.offer');
  assert.equal(o.ping, 40);
  assert.equal(o.bars, 4);
  a.send({ t: 'mm.answer', offerId: o.offerId, accept: false });
  // the decline blocks the pair for 10 min; after that the 10 min cache is stale as well
  clock.advance(600_001); hub.tickMatchmaking();
  assert.equal(a.all('mm.probe').length, 2, 'stale cache -> new probe');
});

test('cached result within 10 min: offer without a new probe', () => {
  const { player } = setup();
  const a = player('CfA'), b = player('CfB');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId); probeResult(b, p.probeId);
  const o = a.last('mm.offer');
  b.send({ t: 'mm.cancel' });            // offer gone, a back to searching
  assert.equal(a.last('mm.offer_end').result, 'gone');
  rq(b);
  assert.equal(a.all('mm.probe').length, 1);
  assert.notEqual(a.last('mm.offer').offerId, o.offerId, 'new offer from the cache');
});

test('probe timeout blocks the pair for 10 min', () => {
  const { hub, clock, player } = setup();
  const a = player('PtA'), b = player('PtB');
  rq(a); rq(b);
  assert.ok(a.last('mm.probe'));
  clock.advance(8_001); hub.tickMatchmaking();
  assert.ok(a.last('mm.probe_end'));
  clock.advance(60_000); hub.tickMatchmaking();
  assert.equal(a.all('mm.probe').length, 1);
  clock.advance(600_000); hub.tickMatchmaking();
  assert.equal(a.all('mm.probe').length, 2);
});

test('a failed test link blocks the pair', () => {
  const { hub, clock, player } = setup();
  const a = player('FlA'), b = player('FlB');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  a.send({ t: 'mm.probe_result', probeId: p.probeId, failed: true });
  assert.equal(b.last('mm.probe_end').probeId, p.probeId);
  clock.advance(1000); hub.tickMatchmaking();
  assert.equal(a.all('mm.probe').length, 1);
});

test('stalls in the test link cost one bar', () => {
  const { player } = setup();
  const a = player('SlA'), b = player('SlB');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId, 40, { lost: 1 }); probeResult(b, p.probeId, 40);
  assert.equal(a.last('mm.offer').bars, 3);
});

test('cooldown rejects mm.queue with until', () => {
  const { hub, clock, player } = setup();
  const a = player('CdA');
  hub.accounts.get(a.player.id).cooldownUntil = clock.now() + 60_000;
  rq(a);
  assert.equal(a.last('error').code, 'cooldown');
  assert.equal(a.last('error').until, clock.now() + 60_000);
  assert.equal(hub.queues.ranked.length, 0);
});

test('both accept starts the ranked match', () => {
  const { player } = setup();
  const a = player('AcA'), b = player('AcB');
  rq(a); rq(b);
  autoMatch(a, b);
  assert.equal(a.last('mm.offer_end').result, 'accepted');
  assert.equal(a.last('mm.found').mode, 'ranked');
});

test('offer shows opponent, ping, bars and both connection types', () => {
  const { player } = setup();
  const a = player('OsA'), b = player('OsB');
  rq(a, { ctype: 'wired' }); rq(b, { ctype: 'wifi' });
  const p = a.last('mm.probe');
  probeResult(a, p.probeId, 80); probeResult(b, p.probeId, 90);
  const o = a.last('mm.offer');
  assert.equal(o.opponent.id, b.player.id);
  assert.equal(o.ping, 90, 'the worse of the two medians');
  assert.equal(o.bars, 3);
  assert.deepEqual(o.ctypes, { me: 'wired', opp: 'wifi' });
  assert.deepEqual(b.last('mm.offer').ctypes, { me: 'wifi', opp: 'wired' });
});

test('decline returns both to search and blocks the pair', () => {
  const { hub, clock, player } = setup();
  const a = player('DeA'), b = player('DeB');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId); probeResult(b, p.probeId);
  b.send({ t: 'mm.answer', offerId: a.last('mm.offer').offerId, accept: false });
  assert.equal(a.last('mm.offer_end').result, 'declined');
  assert.equal(hub.queues.ranked.length, 2);
  clock.advance(60_000); hub.tickMatchmaking();
  assert.equal(a.all('mm.offer').length, 1, 'blocked');
});

test('timeout drops the silent player, keeps the accepter queued with its since', () => {
  const { hub, clock, player } = setup();
  const a = player('ToA'), b = player('ToB');
  rq(a);
  const since = hub.queues.ranked[0].since;
  clock.advance(1000);
  rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId); probeResult(b, p.probeId);
  a.send({ t: 'mm.answer', offerId: a.last('mm.offer').offerId, accept: true });
  clock.advance(15_001); hub.tickMatchmaking();
  assert.equal(a.last('mm.offer_end').result, 'timeout');
  assert.equal(b.last('mm.status').searching, false);
  assert.equal(b.last('mm.status').reason, 'timeout');
  assert.deepEqual(hub.queues.ranked.map(e => [e.playerId, e.since]), [[a.player.id, since]]);
});

test('opponent disconnects during the offer: the other gets offer_end gone and is still searching', () => {
  const { hub, player } = setup();
  const a = player('GoA'), b = player('GoB');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  probeResult(a, p.probeId); probeResult(b, p.probeId);
  a.send({ t: 'mm.answer', offerId: a.last('mm.offer').offerId, accept: true });
  b.close();
  assert.equal(a.last('mm.offer_end').result, 'gone');
  assert.deepEqual(hub.queues.ranked.map(e => [e.playerId, e.busy]), [[a.player.id, null]]);
});

test('mm.cancel during a probe: the other is free for a new probe', () => {
  const { player } = setup();
  const a = player('CpA'), b = player('CpB'), c = player('CpC');
  rq(a); rq(b);
  const p = a.last('mm.probe');
  b.send({ t: 'mm.cancel' });
  assert.equal(a.last('mm.probe_end').probeId, p.probeId);
  rq(c);
  assert.equal(a.last('mm.probe').peerId, c.player.id);
});

test('probe rendezvous: UDP packets with the probe key get the peer endpoint', () => {
  const { player, hub, udpOut } = setup();
  const a = player('RvA'), b = player('RvB');
  rq(a); rq(b);
  const pa = a.last('mm.probe'), pb = b.last('mm.probe');
  hub.onUdp({ matchId: pa.probeId, playerId: a.player.id, key: pa.key }, { address: '1.1.1.1', port: 1000 });
  hub.onUdp({ matchId: pb.probeId, playerId: b.player.id, key: pb.key }, { address: '2.2.2.2', port: 2000 });
  assert.equal(a.last('probe.peer').peer.address, '2.2.2.2');
  assert.ok(udpOut.some(u => u.obj.t === 'probe.peer' && u.ep.port === 1000));
});

test('ranked forfeit records dc; second dc in 20 gives a cooldown in match.result rankChange', () => {
  const env = setup();
  const r = playing(env, 'ranked', ['DcA', 'DcB']);
  r.a.send({ t: 'match.disconnect', matchId: r.matchId, who: 'self' });
  const res1 = r.a.last('match.result');
  assert.equal(res1.reason, 'forfeit');
  assert.deepEqual(env.hub.accounts.players.get(r.a.player.id).recent, ['dc']);
  assert.equal(res1.rankChange.cooldownUntil, undefined);
  rq(r.a); rq(r.b);
  autoMatch(r.a, r.b);
  const m2 = r.a.last('mm.found').matchId;
  r.a.send({ t: 'cs.lock', matchId: m2, charId: 'taki' }); r.b.send({ t: 'cs.lock', matchId: m2, charId: 'voldo' });
  r.a.send({ t: 'match.ready', matchId: m2 }); r.b.send({ t: 'match.ready', matchId: m2 });
  r.a.send({ t: 'match.disconnect', matchId: m2, who: 'self' });
  const res2 = r.a.last('match.result');
  assert.ok(res2.rankChange.cooldownUntil > env.clock.now());
  rq(r.a);
  assert.equal(r.a.last('error').code, 'cooldown');
});

test('profile.set: only unlocked titles, at most 3 badges', () => {
  const { hub, player } = setup();
  const a = player('PsA');
  a.send({ t: 'profile.set', shownTitle: 'tier:Knight' });
  assert.equal(a.last('error').code, 'locked');
  const rec = hub.accounts.players.get(a.player.id);
  rec.titles = ['tier:Knight', 'wins100', 'streak10', 'clean50']; rec.badges = rec.titles.slice();
  a.send({ t: 'profile.set', shownTitle: 'tier:Knight', shownBadges: ['tier:Knight', 'wins100', 'streak10', 'clean50'] });
  assert.equal(a.all('error').length, 1);
  assert.equal(rec.shownTitle, 'tier:Knight');
  assert.deepEqual(rec.shownBadges, ['tier:Knight', 'wins100', 'streak10']);
  assert.equal(a.last('profile').player.shownTitle, 'tier:Knight');
});

test('welcome carries the saved filters; mm.queue saves new ones', () => {
  const { hub, player } = setup();
  const a = player('FiA');
  assert.deepEqual(a.last('welcome').filters, { minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 });
  rq(a, { filters: { maxPing: 120, minBars: 3 } });
  assert.deepEqual(hub.accounts.players.get(a.player.id).filters, { minBars: 3, ctype: 'any', maxPing: 120, rankUp: 5 });
});

// ---------- client version gate (pre-alpha installer design 2026-11-26) ----------

function gated(opts) {
  const hub = new Hub(new AccountStore(null), { now: () => 1_000_000, random: () => 0.9, ...opts });
  let n = 0;
  return () => { const id = ++n, inbox = []; hub.connect(id, m => inbox.push(m)); return { send: m => hub.handle(id, m), last: t => [...inbox].reverse().find(m => m.t === t) }; };
}

test('version gate off: any client logs in', () => {
  const c = gated({})();
  c.send({ t: 'register', username: 'NoGate', password: 'hunter22' });
  assert.ok(c.last('welcome'));
});

test('version gate on: 0.0.9 and a missing version are turned away with the download link', () => {
  const mk = gated({ minVersion: '0.1.0', downloadUrl: 'https://example.org/sc6' });
  const a = mk();
  a.send({ t: 'register', username: 'OldOne', password: 'hunter22', version: '0.0.9-prealpha' });
  assert.equal(a.last('welcome'), undefined);
  assert.equal(a.last('error').code, 'outdated');
  assert.equal(a.last('error').url, 'https://example.org/sc6');
  const b = mk();
  b.send({ t: 'login', username: 'OldOne', password: 'hunter22' });
  assert.equal(b.last('error').code, 'outdated');
  b.send({ t: 'resume', token: 'whatever' });
  assert.equal(b.last('error').code, 'outdated');
});

test('version gate on: 0.1.0-prealpha is let in', () => {
  const c = gated({ minVersion: '0.1.0' })();
  c.send({ t: 'register', username: 'NewOne', password: 'hunter22', version: '0.1.0-prealpha' });
  assert.ok(c.last('welcome'));
});

test('compareVersions compares numbers, ignores the suffix', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('0.1.0-prealpha', '0.1.0'), 0);
  assert.equal(compareVersions('0.1', '0.1.1'), -1);
});

test('offer time is a server option (solo two-PC tests use a longer one)', () => {
  const hub = new Hub(new AccountStore(null), { now: () => 1_000_000, random: () => 0.9, offerMs: 60_000 });
  const inbox = { 1: [], 2: [] };
  for (const id of [1, 2]) hub.connect(id, m => inbox[id].push(m));
  hub.handle(1, { t: 'register', username: 'LongA', password: 'hunter22' });
  hub.handle(2, { t: 'register', username: 'LongB', password: 'hunter22' });
  for (const id of [1, 2]) hub.handle(id, { t: 'mm.queue', mode: 'ranked', ctype: 'wired', hubRtt: 5 });
  const p = inbox[1].find(m => m.t === 'mm.probe');
  for (const id of [1, 2]) hub.handle(id, { t: 'mm.probe_result', probeId: p.probeId, ping: 5, lost: 0, jitter: 1 });
  const o = inbox[1].find(m => m.t === 'mm.offer');
  assert.equal(o.ms, 60_000);
  assert.equal(o.deadline, 1_000_000 + 60_000);
});

test('connection type from the launcher is read case- and dash-insensitively (Wired, Wi-Fi)', () => {
  const { hub, player } = setup();
  const a = player('CtA'), b = player('CtB');
  a.send({ t: 'mm.queue', mode: 'ranked', ctype: 'Wired', hubRtt: 5 });
  b.send({ t: 'mm.queue', mode: 'ranked', ctype: 'Wi-Fi', hubRtt: 5 });
  assert.deepEqual(hub.queues.ranked.map(e => e.ctype), ['wired', 'wifi']);
});

test('ranked queues never cross ladders', () => {
  const { hub, clock, player } = setup();
  const a = player('LadA'), b = player('LadB');
  rq(a, { ladder: 'purist' });
  rq(b, { ladder: 'nhb' });
  clock.advance(600_000);
  hub.tickMatchmaking();
  assert.equal(a.last('mm.probe'), undefined);
  assert.equal(b.last('mm.found'), undefined);
});

test('same ladder pairs and the result rates that ladder', () => {
  const { hub, player, udpOut } = setup();
  const a = player('NhbA'), b = player('NhbB');
  a.send({ t: 'mm.queue', mode: 'ranked', ladder: 'nhb' });
  assert.equal(a.last('mm.status').ladder, 'nhb');
  b.send({ t: 'mm.queue', mode: 'ranked', ladder: 'nhb' });
  autoMatch(a, b);
  assert.equal(a.last('mm.offer').ladder, 'nhb');
  assert.equal(a.last('mm.found').ladder, 'nhb');
  const res = playThrough(hub, a, b, udpOut, a);
  assert.equal(a.last('match.start').ladder, 'nhb');
  assert.equal(res.ladder, 'nhb');
  assert.notEqual(L(hub, a.player.id, 'nhb').rating, 1500);
  assert.equal(L(hub, a.player.id, 'purist').rating, 1500);
  assert.equal(res.player.ladders.nhb.rating, L(hub, res.player.id, 'nhb').rating);
});

test('no ladder means purist', () => {
  const { player } = setup();
  const a = player('OldCl');
  a.send({ t: 'mm.queue', mode: 'ranked' });
  assert.equal(a.last('mm.status').ladder, 'purist');
});

test('re-queue in the other ladder leaves the first', () => {
  const { hub, clock, player } = setup();
  const a = player('ReqA'), b = player('ReqB');
  rq(a, { ladder: 'purist' });
  rq(a, { ladder: 'nhb' });
  rq(b, { ladder: 'purist' });
  clock.advance(600_000);
  hub.tickMatchmaking();
  assert.equal(b.last('mm.probe'), undefined);
});

// ---------- Purist pick rules, owned fighters, random pools ----------
import { native } from '../src/addon.js';
const INFERNO_MSG = 'Inferno is not allowed in Purist Ranked.';
function selecting(env, names, queue = {}) {
  const a = env.player(names[0]), b = env.player(names[1]);
  a.send({ t: 'mm.queue', mode: 'ranked', ...queue }); b.send({ t: 'mm.queue', mode: 'ranked', ...queue });
  autoMatch(a, b);
  return { a, b, matchId: a.last('mm.found').matchId };
}

test('purist refuses Inferno on lock and on rematch setup', () => {
  const env = setup();
  const s = selecting(env, ['PurA', 'PurB']);
  s.a.send({ t: 'cs.lock', matchId: s.matchId, charId: 'inferno' });
  assert.equal(s.a.last('error').code, 'bad_char');
  assert.equal(s.a.last('error').message, INFERNO_MSG);
  const r = finished(env, 'ranked', ['PurC', 'PurD']);
  const setup2 = { stage: 'STG001', picks: { [r.a.player.id]: 'inferno', [r.b.player.id]: 'taki' } };
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'change', setup: setup2 });
  assert.equal(r.a.last('error').code, 'bad_char');
  assert.equal(r.a.last('error').message, INFERNO_MSG);
});

test('nhb allows Inferno', () => {
  const env = setup();
  const s = selecting(env, ['NhA', 'NhB'], { ladder: 'nhb' });
  s.a.send({ t: 'cs.lock', matchId: s.matchId, charId: 'inferno' });
  assert.equal(s.a.last('error'), undefined);
});

test('unowned DLC refused when a list was sent; allowed for old clients', () => {
  const env = setup();
  const s = selecting(env, ['DlA', 'DlB'], { owned: [] });
  s.a.send({ t: 'cs.lock', matchId: s.matchId, charId: '2b' });
  assert.equal(s.a.last('error').code, 'bad_char');
  assert.equal(s.a.last('error').message, "You don't own that fighter.");
  const o = selecting(env, ['OlA', 'OlB']);
  o.a.send({ t: 'cs.lock', matchId: o.matchId, charId: '2b' });
  assert.equal(o.a.last('error'), undefined);
});

test('random draws owned DLC in ranked, never Inferno in purist, owned Haohmaru too', () => {
  const purist = native.randomPool('ranked', 'purist', ['2b', 'haohmaru']);
  assert.ok(purist.includes('2b'));
  assert.ok(!purist.includes('inferno'));
  assert.ok(purist.includes('haohmaru'));
  assert.ok(!purist.includes('amy'), 'not owned');
  const nhb = native.randomPool('ranked', 'nhb', ['2b']);
  assert.ok(nhb.includes('inferno') && nhb.includes('2b'));
  assert.deepEqual(native.randomPool('ranked', 'purist', null), native.randomPool('casual', 'purist', null));
});

test('casual random unchanged', () => {
  const expected = native.roster().filter(c => !c.dlc && c.id !== 'inferno').map(c => c.id);
  assert.deepEqual(native.randomPool('casual', 'purist', ['2b']), expected);
});

test('leaderboard per ladder', () => {
  const { hub, player } = setup();
  const a = player('BoardA'), q = player('BoardQ');
  const r = hub.accounts.get(a.player.id);
  r.ladders = { ...r.ladders, nhb: { ...r.ladders.nhb, rating: 1700, rankedGames: 6, placementLeft: 0, wins: 5, losses: 1 } };
  q.send({ t: 'leaderboard', ladder: 'nhb' });
  const nhb = q.last('leaderboard');
  assert.equal(nhb.ladder, 'nhb');
  const row = nhb.top.find(p => p.id === a.player.id);
  assert.ok(row);
  assert.deepEqual([row.rating, row.wins, row.losses], [1700, 5, 1]);
  q.send({ t: 'leaderboard' });
  const pur = q.last('leaderboard');
  assert.equal(pur.ladder, 'purist');
  assert.equal(pur.top.find(p => p.id === a.player.id), undefined);
});

test('a No Holds Barred offer and select screen show the opponent\'s No Holds Barred rating', () => {
  const { hub, player } = setup();
  const a = player('ShowA'), b = player('ShowB');
  setRating(hub, b.player.id, 1700, 'nhb');
  a.send({ t: 'mm.queue', mode: 'ranked', ladder: 'nhb' });
  b.send({ t: 'mm.queue', mode: 'ranked', ladder: 'nhb' });
  const pa = a.last('mm.probe'), pb = b.last('mm.probe');
  a.send({ t: 'mm.probe_result', probeId: pa.probeId, ping: 40, lost: 0, jitter: 2 });
  b.send({ t: 'mm.probe_result', probeId: pb.probeId, ping: 40, lost: 0, jitter: 2 });
  assert.equal(a.last('mm.offer').opponent.rating, 1700);
  a.send({ t: 'mm.answer', offerId: a.last('mm.offer').offerId, accept: true });
  b.send({ t: 'mm.answer', offerId: a.last('mm.offer').offerId, accept: true });
  assert.equal(a.last('mm.found').opponent.rating, 1700);
  assert.equal(a.last('cs.state').players.find(p => p.id === b.player.id).rating, 1700);
});

// ---------- lobby: after-battle rematches and First-to-N sets ----------
function lobbyPair(env, names, firstTo, waiting = []) {
  const a = env.player(names[0]), b = env.player(names[1]);
  a.send({ t: 'lobby.create', name: 'Sets', firstTo });
  const lid = a.last('lobby.state').lobby.id;
  b.send({ t: 'lobby.join', lobbyId: lid });
  const others = waiting.map(n => { const c = env.player(n); c.send({ t: 'lobby.join', lobbyId: lid }); return c; });
  b.send({ t: 'lobby.looking', on: true });
  a.send({ t: 'lobby.challenge', playerId: b.player.id });
  b.send({ t: 'lobby.answer', playerId: a.player.id, accept: true });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'taki' }); b.send({ t: 'cs.lock', matchId, charId: 'voldo' });
  a.send({ t: 'match.ready', matchId }); b.send({ t: 'match.ready', matchId });
  return { a, b, others, lid, matchId };
}
const win = (r, matchId, w) => { r.a.send({ t: 'match.report', matchId, winner: w.player.id }); r.b.send({ t: 'match.report', matchId, winner: w.player.id }); return r.a.last('match.result'); };
const again = (r, matchId) => { r.a.send({ t: 'match.rematch', matchId, kind: 'same' }); r.b.send({ t: 'match.rematch', matchId, kind: 'same' }); return r.a.last('match.rematched'); };

test('lobby: nobody else waiting -> rematch allowed; the new match stays in the lobby', () => {
  const env = setup();
  const r = lobbyPair(env, ['LobA', 'LobB'], 1);
  const res = win(r, r.matchId, r.a);
  assert.equal(res.canRematch, true);
  assert.deepEqual(res.set, { firstTo: 1, wins: { [r.a.player.id]: 1, [r.b.player.id]: 0 } });
  const n = again(r, r.matchId);
  assert.ok(n, 'rematched');
  assert.equal(r.a.last('lobby.state').lobby.matchId, n.matchId, 'the lobby shows the rematch as its running match');
  const res2 = win(r, n.matchId, r.b);
  assert.deepEqual(res2.set.wins, { [r.a.player.id]: 0, [r.b.player.id]: 1 }, 'first to 1: every game is a new set');
});

test('lobby: others in the lobby do not stop a rematch; after a decided set the rematch starts a new set', () => {
  const env = setup();
  const r = lobbyPair(env, ['LobC', 'LobD'], 1, ['LobE']);
  r.others[0].send({ t: 'lobby.looking', on: true });
  const res = win(r, r.matchId, r.a);
  assert.equal(res.canRematch, true);
  const n = again(r, r.matchId);
  assert.ok(n, 'rematched');
  const res2 = win(r, n.matchId, r.a);
  assert.deepEqual(res2.set.wins, { [r.a.player.id]: 1, [r.b.player.id]: 0 }, 'a new set');
});

test('lobby first to 3: the score travels across rematches; the set result goes to chat', () => {
  const env = setup();
  const r = lobbyPair(env, ['SetA', 'SetB'], 3, ['SetC']);
  let mid = r.matchId;
  const order = [r.a, r.b, r.a, r.a];
  for (let i = 0; i < order.length; i++) {
    const res = win(r, mid, order[i]);
    const wa = order.slice(0, i + 1).filter(p => p === r.a).length;
    assert.deepEqual(res.set, { firstTo: 3, wins: { [r.a.player.id]: wa, [r.b.player.id]: i + 1 - wa } });
    if (i < order.length - 1) {
      assert.equal(res.canRematch, true, `game ${i + 1}: the set is not decided`);
      mid = again(r, mid).matchId;
    }
  }
  assert.ok(r.others[0].all('lobby.chat').some(m => m.system && /SetA defeats SetB 3-1/.test(m.text)));
});

test('lobby set: leaving mid-set forfeits it; the match leaves the lobby list', () => {
  const env = setup();
  const r = lobbyPair(env, ['ForA', 'ForB'], 3, ['ForC']);
  const res = win(r, r.matchId, r.b);
  assert.equal(res.canRematch, true);
  r.b.send({ t: 'match.rematch_cancel', matchId: r.matchId });
  assert.equal(r.a.last('match.rematch_off').reason, 'left');
  assert.ok(r.others[0].all('lobby.chat').some(m => m.system && /ForA defeats ForB/.test(m.text)), 'the leaver loses the set');
  assert.deepEqual(r.a.last('lobby.state').lobby.matches, []);
});

test('lobby.settings: host only; firstTo kept within 1..5; shown in the lobby state', () => {
  const env = setup();
  const a = env.player('SetHost'), b = env.player('SetGuest');
  a.send({ t: 'lobby.create', name: 'Cfg', firstTo: 2 });
  const lid = a.last('lobby.state').lobby.id;
  assert.equal(a.last('lobby.state').lobby.firstTo, 2);
  b.send({ t: 'lobby.join', lobbyId: lid });
  b.send({ t: 'lobby.settings', firstTo: 3 });
  assert.equal(b.last('error').code, 'not_host');
  a.send({ t: 'lobby.settings', firstTo: 9 });
  assert.equal(b.last('lobby.state').lobby.firstTo, 5);
  a.send({ t: 'lobby.settings', firstTo: 0 });
  assert.equal(b.last('lobby.state').lobby.firstTo, 1);
});

test('lobby: Leave ends the pair\'s games - nothing starts again by itself', () => {
  const env = setup();
  const r = lobbyPair(env, ['LoopA', 'LoopB'], 1);
  win(r, r.matchId, r.a);
  r.b.send({ t: 'match.rematch_cancel', matchId: r.matchId });
  assert.deepEqual(r.a.last('lobby.state').lobby.matches, []);
  const found = r.a.all('mm.found').length;
  env.clock.advance(6000); env.hub.tickMatchmaking();
  assert.equal(r.a.all('mm.found').length, found, 'no new match');
});

test('lobby: nobody chooses in the after-battle window -> the match leaves the lobby', () => {
  const env = setup();
  const r = lobbyPair(env, ['IdleA', 'IdleB'], 1);
  win(r, r.matchId, r.a);
  env.clock.advance(171_000); env.hub.tickMatchmaking();
  assert.deepEqual(r.a.last('lobby.state').lobby.matches, []);
  assert.equal(r.a.last('lobby.state').lobby.matchId, null);
});

test('lobby watch: with two matches running, a watcher picks one (matchId) and gets only that pair', () => {
  const env = setup();
  const r = lobbyPair(env, ['PickA', 'PickB'], 1);
  const c = env.player('PickC'), d = env.player('PickD'), w = env.player('PickW');
  for (const x of [c, d, w]) x.send({ t: 'lobby.join', lobbyId: r.lid });
  d.send({ t: 'lobby.looking', on: true });
  c.send({ t: 'lobby.challenge', playerId: d.player.id }); d.send({ t: 'lobby.answer', playerId: c.player.id, accept: true });
  const m2 = c.last('mm.found').matchId;
  c.send({ t: 'cs.lock', matchId: m2, charId: 'taki' }); d.send({ t: 'cs.lock', matchId: m2, charId: 'voldo' });
  w.send({ t: 'lobby.watch', on: true, matchId: m2 });
  assert.equal(w.last('sp.start').matchId, m2);
  assert.equal(w.all('sp.start').length, 1);
  win(r, r.matchId, r.a);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' }); r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  assert.equal(w.all('sp.start').length, 1, 'the other pair\'s rematch does not reach this watcher');
});

test('lobby watch: a member who opts in gets the running game (sp.start), its inputs relayed, and sp.end at the result', () => {
  const env = setup();
  const r = lobbyPair(env, ['WatchA', 'WatchB'], 1);
  const c = env.player('WatchC');
  c.send({ t: 'lobby.join', lobbyId: r.lid });
  c.send({ t: 'lobby.watch', on: true });
  assert.ok(c.last('lobby.state').lobby.watching.includes(c.player.id), 'the lobby shows who is watching');
  const sp = c.last('sp.start');
  assert.ok(sp, 'the watcher gets the running game');
  assert.equal(sp.matchId, r.matchId); assert.equal(sp.lobbyId, r.lid); assert.equal(sp.players.length, 2);
  assert.equal(sp.set.firstTo, 1, 'the set length and score for the names bar');
  const keyA = r.a.last('match.start').key;
  const pairs = n => Array.from({ length: n }, () => [0, 0]);
  env.hub.onUdp({ t: 'sp.in', matchId: r.matchId, playerId: r.a.player.id, key: keyA, from: 0, inputs: pairs(30) }, { address: '10.0.0.1', port: 5001 });
  env.hub.onUdp({ t: 'sp.sub', matchId: r.matchId, playerId: c.player.id, key: sp.key, have: 0 }, { address: '10.0.0.3', port: 5003 });
  assert.ok(env.udpOut.some(o => o.ep.port === 5003 && o.obj.t === 'sp.in' && o.obj.inputs.length === 30), 'inputs reach the watcher');
  win(r, r.matchId, r.a);
  assert.ok(c.all('sp.end').some(x => x.matchId === r.matchId));
});

test('lobby watch: the next game of the lobby starts for watchers too; players and non-watchers get no sp.start; off stops it', () => {
  const env = setup();
  const r = lobbyPair(env, ['NextA', 'NextB'], 2);
  const c = env.player('NextC'), d = env.player('NextD');
  c.send({ t: 'lobby.join', lobbyId: r.lid }); d.send({ t: 'lobby.join', lobbyId: r.lid });
  c.send({ t: 'lobby.watch', on: true });
  win(r, r.matchId, r.a);
  r.a.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' }); r.b.send({ t: 'match.rematch', matchId: r.matchId, kind: 'same' });
  const next = r.a.last('match.rematched')?.matchId;
  assert.ok(next && next !== r.matchId, 'the set goes on');
  assert.equal(c.last('sp.start').matchId, next);
  assert.equal(d.all('sp.start').length, 0);
  assert.equal(r.a.all('sp.start').length + r.b.all('sp.start').length, 0);
  c.send({ t: 'lobby.watch', on: false });
  assert.ok(!c.last('lobby.state').lobby.watching.includes(c.player.id));
});

test('stage choice: the first to lock in (a launcher that can choose) picks the stage; both get it in match.start', () => {
  const { player } = setup();
  const a = player('StageA'), b = player('StageB');
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  b.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true });
  assert.equal(a.last('cs.state').stagePicker, b.player.id, 'the first to lock picks');
  a.send({ t: 'cs.stage', matchId, stage: 'STG003' });
  assert.equal(a.last('error')?.code, 'not_picker', 'only the picker');
  a.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true });
  assert.equal(a.last('match.start'), undefined, 'waits for the stage');
  assert.equal(a.last('cs.state').stagePicker, b.player.id, 'the second lock does not take it over');
  b.send({ t: 'cs.stage', matchId, stage: 'STG999X' });
  assert.equal(b.last('error')?.code, 'bad_stage');
  b.send({ t: 'cs.stage', matchId, stage: 'STG018' });
  assert.equal(a.last('match.start').stage, 'STG018');
  assert.equal(b.last('match.start').stage, 'STG018');
});

test('stage choice: the picker chooses while the other is still choosing; the match starts when both lock', () => {
  const { player } = setup();
  const a = player('StageC'), b = player('StageD');
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true });
  a.send({ t: 'cs.stage', matchId, stage: 'random' });
  const chosen = b.last('cs.state').stage;
  assert.ok(/^STG\d{3}/.test(chosen), 'Random stage becomes one stage for both: ' + chosen);
  b.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true });
  assert.equal(a.last('match.start').stage, chosen);
  assert.equal(b.last('match.start').stage, chosen);
});

test('stage choice: no stage when the time runs out gives a random stage, the same for both', () => {
  const { player, clock, hub } = setup();
  const a = player('StageE'), b = player('StageF');
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true });
  b.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true });
  assert.ok(a.last('cs.state').secondsLeft <= 15, 'a short stage timer once both are in');
  clock.advance(16_000); hub.tickMatchmaking();
  const st = a.last('match.start').stage;
  assert.ok(/^STG\d{3}/.test(st), st);
  assert.equal(b.last('match.start').stage, st);
});

test('stage choice: older launchers (no stages flag) start at once as before', () => {
  const { player } = setup();
  const a = player('StageG'), b = player('StageH');
  a.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  const matchId = a.last('mm.found').matchId;
  a.send({ t: 'cs.lock', matchId, charId: 'taki' });
  b.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true });
  assert.equal(a.last('match.start').stage, 'random');
});

test('lobby.net: each member shows their ping and connection type in the lobby (bad values cleaned)', () => {
  const env = setup();
  const a = env.player('NetA'), b = env.player('NetB');
  a.send({ t: 'lobby.create', name: 'Net' });
  const lid = a.last('lobby.state').lobby.id;
  b.send({ t: 'lobby.join', lobbyId: lid });
  a.send({ t: 'lobby.net', ping: 42.6, ctype: 'wired' });
  b.send({ t: 'lobby.net', ping: -5, ctype: '<b>' });
  const ms = b.last('lobby.state').lobby.members;
  const ma = ms.find(m => m.id === a.player.id), mb = ms.find(m => m.id === b.player.id);
  assert.deepEqual([ma.ping, ma.ctype], [43, 'wired']);
  assert.deepEqual([mb.ping, mb.ctype], [null, 'unknown']);
  b.send({ t: 'lobby.leave' }); b.send({ t: 'lobby.join', lobbyId: lid });
  assert.equal(a.last('lobby.state').lobby.members.find(m => m.id === b.player.id).ping, null, 'a new join starts unmeasured');
});

test('lobby fighter seats: 2 to 50, default 8', () => {
  const { player } = setup();
  for (const [ask, got] of [[999, 50], [50, 50], [16, 16], [1, 2], [undefined, 8]]) {
    const a = player('Cap' + got + 'x' + (ask ?? 'u'));
    a.send({ t: 'lobby.create', name: 'Cap', maxPlayers: ask });
    assert.equal(a.last('lobby.state').lobby.maxPlayers, got, `ask ${ask}`);
  }
});

// a lobby of n (host first)
function bigLobby(env, n, prefix) {
  const ps = Array.from({ length: n }, (_, i) => env.player(prefix + i));
  ps[0].send({ t: 'lobby.create', name: 'Big', maxPlayers: 50 });
  const id = ps[0].last('lobby.state').lobby.id;
  for (const p of ps.slice(1)) p.send({ t: 'lobby.join', lobbyId: id });
  return ps;
}

test('big lobby (over 16): member list pushed at most once a second; the joiner gets it at once', () => {
  const env = setup();
  const ps = bigLobby(env, 20, 'Big');
  env.clock.advance(1000); env.hub.tickMatchmaking();
  const host = ps[0], before = host.all('lobby.state').length;
  const late = env.player('BigLate');
  late.send({ t: 'lobby.join', lobbyId: host.last('lobby.state').lobby.id });
  assert.equal(late.last('lobby.state').lobby.members.length, 21, 'the joiner sees the lobby at once');
  ps[1].send({ t: 'lobby.looking', on: true });
  ps[2].send({ t: 'lobby.looking', on: true });
  assert.equal(host.all('lobby.state').length, before, 'held back within the second');
  env.clock.advance(1000); env.hub.tickMatchmaking();
  assert.equal(host.all('lobby.state').length, before + 1, 'one update for all three changes');
  const st = host.last('lobby.state').lobby;
  assert.equal(st.members.length, 21);
  assert.equal(st.members.filter(m => m.looking).length, 2);
});

test('small lobby: member list still pushed at once', () => {
  const env = setup();
  const ps = bigLobby(env, 4, 'Small');
  const before = ps[0].all('lobby.state').length;
  ps[1].send({ t: 'lobby.looking', on: true });
  assert.equal(ps[0].all('lobby.state').length, before + 1);
});

test('chat slow-down: 2 lines a second per lobby; slow mode and no join/leave lines in big lobbies', () => {
  const env = setup();
  const small = bigLobby(env, 12, 'Chat');
  for (let i = 0; i < 10; i++) small[i].send({ t: 'lobby.chat', text: 'hi ' + i });
  small[10].send({ t: 'lobby.chat', text: 'one too many' });
  assert.equal(small[10].last('error').code, 'chat_busy');
  env.clock.advance(5000);
  small[10].send({ t: 'lobby.chat', text: 'now fine' });
  assert.ok(small[0].all('lobby.chat').some(m => m.text === 'now fine'));

  const env2 = setup();
  const big = bigLobby(env2, 20, 'Loud');
  const sys = big[0].all('lobby.chat').filter(m => m.system && /joined/.test(m.text)).length;
  assert.ok(sys <= 16, `join lines stop once the lobby is big (${sys})`);
  big[1].send({ t: 'lobby.chat', text: 'first' });
  big[1].send({ t: 'lobby.chat', text: 'second' });
  assert.equal(big[1].last('error').code, 'slow_mode');
  env2.clock.advance(4000);
  big[1].send({ t: 'lobby.chat', text: 'third' });
  assert.ok(big[0].all('lobby.chat').some(m => m.text === 'third'));
});

const wishMatch = rnd => {          // two players in character select, rnd: the server's dice fixed (null: real)
  const { player } = setup(rnd);
  const p = { STG003: player('WishA'), old: player('WishB') };
  p.STG003.send({ t: 'mm.queue', mode: 'casual' }); p.old.send({ t: 'mm.queue', mode: 'casual' });
  return { a: p.STG003, b: p.old, matchId: p.old.last('mm.found').matchId };
};
test('stage chosen before the search: nobody is asked, and the match draws one of the two choices', () => {
  const seen = { STG003: 0, STG018: 0 };
  for (let i = 0; i < 40; i++) {
    const { a, b, matchId } = wishMatch(null);          // real dice
    const locks = [() => a.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true, stage: 'STG003' }), () => b.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true, stage: 'STG018' })];
    if (i % 2) locks.reverse();
    locks[0]();
    assert.equal(b.last('cs.state').stagePicker, undefined, 'no stage picker');
    locks[1]();
    assert.equal(b.last('match.start').stage, a.last('match.start').stage, 'the same for both, at once');
    seen[a.last('match.start').stage]++;
  }
  assert.equal(seen.STG003 + seen.STG018, 40, 'only the two choices');
  assert.ok(seen.STG003 >= 4 && seen.STG018 >= 4, `both come up: ${JSON.stringify(seen)}`);
});

test('Ruins of the Creators only when both launchers have its ring-out sides, else another stage for both', () => {
  for (const [ra, rb] of [[true, true], [true, undefined], [undefined, true], [undefined, undefined]]) {
    const { a, b, matchId } = wishMatch(null);
    a.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true, stage: 'STG013', ruins: ra });
    b.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true, stage: 'STG013', ruins: rb });
    const st = a.last('match.start').stage;
    assert.equal(st, b.last('match.start').stage);
    if (ra && rb) assert.equal(st, 'STG013'); else assert.match(st, /^STG(?!013)\d{3}/);
  }
});

test('stage chosen before the search against an older launcher: its pick is one of the choices; a bad code is ignored', () => {
  const got = new Set();
  for (const rnd of [0.1, 0.9]) for (const oldFirst of [true, false]) {
    const { a, b, matchId } = wishMatch(rnd);
    const locks = [() => b.send({ t: 'cs.lock', matchId, charId: 'kilik', stages: true }), () => a.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true, stage: 'STG003' })];
    if (!oldFirst) locks.reverse();
    locks.forEach(f => f());
    assert.equal(a.last('match.start'), undefined, 'waits for the older launcher');
    b.send({ t: 'cs.stage', matchId, stage: 'STG018' });
    got.add(a.last('match.start').stage);
  }
  assert.deepEqual([...got].sort(), ['STG003', 'STG018']);
  const { a, matchId } = wishMatch(0.9);
  a.send({ t: 'cs.lock', matchId, charId: 'taki', stages: true, stage: 'STG999X' });
  assert.equal(a.last('cs.state').stagePicker, a.player.id, 'a code nobody knows: the usual stage step');
});
