import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';
import { rateMatch, tierFor } from '../src/rating.js';

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(new AccountStore(null), { now: clock.now, random: () => 0.9 });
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
  const { player } = setup();
  const a = player('Host2'), b = player('Guest3');
  a.send({ t: 'lobby.create', name: 'secret', password: 'pw' });
  const id = a.last('lobby.state').lobby.id;
  assert.equal(a.last('lobby.state').lobby.locked, true);
  b.send({ t: 'lobby.join', lobbyId: id, password: 'wrong' });
  assert.equal(b.last('error').code, 'bad_password');
  b.send({ t: 'lobby.join', lobbyId: id, password: 'pw' });
  for (let i = 0; i < 9; i++) b.send({ t: 'lobby.chat', text: 'spam ' + i });
  assert.equal(b.last('error').code, 'slow_down');
});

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
  assert.ok(a.last('mm.found') && b.last('mm.found'));
  assert.equal(a.last('mm.found').mode, 'ranked');
  const res = playThrough(hub, a, b, udpOut, a);
  assert.equal(res.winner, a.player.id);
  assert.ok(res.deltas[a.player.id] > 0 && res.deltas[b.player.id] < 0);
  assert.equal(res.player.rating, 1500 + res.deltas[a.player.id]);
  assert.equal(hub.accounts.get(b.player.id).losses, 1);
});

test('ranked does not pair far-apart ratings until the window widens', () => {
  const { hub, clock, player } = setup();
  const a = player('Low'), b = player('High');
  hub.accounts.get(b.player.id).rating = 1800;
  a.send({ t: 'mm.queue', mode: 'ranked' });
  b.send({ t: 'mm.queue', mode: 'ranked' });
  assert.equal(a.last('mm.found'), undefined);
  clock.advance(60_000); // window = 100 + 25*12 = 400 > 300
  hub.tickMatchmaking();
  assert.ok(a.last('mm.found'));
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

test('lobby winner-stays rotation', () => {
  const { hub, clock, player, udpOut } = setup();
  const a = player('KingA'), b = player('KingB'), c = player('KingC');
  a.send({ t: 'lobby.create', name: 'KOTH' });
  const id = a.last('lobby.state').lobby.id;
  b.send({ t: 'lobby.join', lobbyId: id }); c.send({ t: 'lobby.join', lobbyId: id });
  a.send({ t: 'lobby.queue' }); b.send({ t: 'lobby.queue' }); c.send({ t: 'lobby.queue' });
  assert.ok(a.last('mm.found') && b.last('mm.found'));
  assert.equal(c.last('cs.state').spectating, true, 'lobby members spectate the select screen');
  playThrough(hub, a, b, udpOut, a);
  assert.equal(c.last('mm.found'), undefined, 'next match waits so players see the result');
  clock.advance(6000); hub.tickMatchmaking();
  // a won: a vs c next
  const next = c.last('mm.found');
  assert.ok(next, 'next match starts');
  assert.equal(next.opponent.id, a.player.id);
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
  assert.equal(env.hub.accounts.get(r.a.player.id).rating, 1500);
});

test('one side loses the opponent, the other stays silent 20 s: silent side forfeits (ranked) / no contest (casual)', () => {
  const env = setup();
  const r = playing(env, 'ranked', ['QuietA', 'QuietB']);
  r.a.send({ t: 'match.disconnect', matchId: r.matchId, who: 'opponent' });
  env.clock.advance(19_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result'), undefined);
  env.clock.advance(2_000); env.hub.tickMatchmaking();
  assert.equal(r.a.last('match.result').reason, 'forfeit');
  assert.equal(r.a.last('match.result').winner, r.a.player.id);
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
  assert.equal(env.hub.accounts.get(r.a.player.id).rating, 1500);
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
  const ratingAfter1 = env.hub.accounts.get(r.a.player.id).rating;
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
  assert.ok(env.hub.accounts.get(r.a.player.id).rating < ratingAfter1);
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
  assert.deepEqual([after.rating, after.wins, after.losses, after.rankedGames], [before.rating, before.wins, before.losses, before.rankedGames]);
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
