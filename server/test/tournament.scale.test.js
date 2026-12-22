// Big tournaments (rust-server/core/src/hub/tn_scale.rs): a whole 500-player double elimination bracket from sign-up
// to champion, every launcher keeping its copy current from tn.delta updates only, checked against the server's own
// state; the public bracket and live feed; small updates for older launchers stay whole.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';
import { applyDelta, applyMe } from '../../ui/tournament-view.js';

function setup() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(new AccountStore(null), { now: clock.now, random: () => 0.9 });
  hub.udpSend = () => {};
  const feed = [];
  hub.onFeed = (id, m) => feed.push({ id, m });
  let n = 0;
  const stats = { deltaBytes: 0, deltas: 0, fullBytes: 0, fulls: 0, syncs: 0 };
  // a launcher: keeps the tournament from tn.state + tn.delta exactly as ui/tournament.js does, and the last of each kind
  const client = ({ caps = true, keep = false } = {}) => {
    const id = ++n, last = new Map(), c = { id, tn: null, last: k => last.get(k), inbox: keep ? [] : null, bad: 0 };
    hub.connect(id, m => {
      last.set(m.t, m);
      if (c.inbox) c.inbox.push(m);
      if (m.t === 'tn.state') { c.tn = m.tournament; if (c.track) { stats.fulls++; stats.fullBytes += JSON.stringify(m).length; } }
      else if (m.t === 'tn.delta') {
        if (c.track) { stats.deltas++; stats.deltaBytes += JSON.stringify(m).length; }
        const next = applyDelta(c.tn, m);
        if (!next) { c.bad++; stats.syncs++; hub.handle(id, { t: 'tn.sync', id: m.id }); } else c.tn = next;
      } else if (m.t === 'tn.me') { const next = applyMe(c.tn, m); if (next) c.tn = next; }
    });
    c.send = m => hub.handle(id, m);
    c.caps = caps;
    return c;
  };
  const player = (name, opts) => {
    const c = client(opts);
    c.send({ t: 'register', username: name, password: 'hunter22', ...(c.caps ? { caps: ['tn.delta'] } : {}) });
    const w = c.last('welcome'); assert.ok(w, 'registered ' + name + ': ' + JSON.stringify(c.last('error')));
    c.pid = w.player.id; c.name = name;
    return c;
  };
  return { hub, clock, client, player, stats, feed };
}

// the server's view of the tournament, minus what changes on its own (seconds left on calls, chat)
function comparable(tn) {
  const x = structuredClone(tn);
  delete x.chat; delete x.rev;
  for (const k of Object.keys(x.calls ?? {})) delete x.calls[k].secondsLeft;
  return x;
}

function playSet(env, id, s, byPid, rnd, seeds) {
  const p = byPid.get(s.a), q = byPid.get(s.b);
  const need = Math.ceil(s.bestOf / 2);
  // mostly the higher seed wins; one set in four is an upset, so the losers side fills with real results
  const fav = seeds[s.a] <= seeds[s.b] ? p : q, dog = fav === p ? q : p;
  const w = rnd() < 0.25 ? dog : fav;
  p.send({ t: 'tn.ready', id }); q.send({ t: 'tn.ready', id });
  let mid = p.last('mm.found')?.matchId;
  assert.ok(mid, `set ${s.id} started a match: ${JSON.stringify(p.last('error'))}`);
  for (const x of [p, q]) x.send({ t: 'cs.lock', matchId: mid, charId: 'random' });
  for (const x of [p, q]) x.send({ t: 'match.ready', matchId: mid });
  for (let g = 0; g < need; g++) {
    if (g > 0) { for (const x of [p, q]) x.send({ t: 'match.rematch', matchId: mid }); mid = p.last('match.rematched').matchId; }
    for (const x of [p, q]) x.send({ t: 'match.report', matchId: mid, winner: w.pid });
  }
  return w;
}

function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

test('500 players: sign-up, check-in, a full double elimination to a champion, every launcher in step from deltas', { timeout: 900_000 }, () => {
  const env = setup();
  const players = Array.from({ length: 500 }, (_, i) => env.player('P' + String(i).padStart(3, '0')));
  const host = players[0];
  host.send({ t: 'tn.create', name: 'Five Hundred', size: 500 });
  const id = host.tn.id;
  assert.equal(host.tn.size, 500, 'size 500 allowed');
  for (const p of players.slice(1)) p.send({ t: 'tn.join', id });
  // a 501st can't join
  const extra = env.player('Extra');
  extra.send({ t: 'tn.join', id });
  assert.equal(extra.last('error')?.code, 'full');
  // a spectator watching the whole time, whose bytes we count
  const watcher = env.player('Watcher');
  watcher.track = true;
  watcher.send({ t: 'tn.watch', id });
  for (const p of players) p.send({ t: 'tn.checkin', id });
  assert.equal(env.hub.tournaments.get(id).entrants.filter(e => e.checkedIn).length, 500);
  host.send({ t: 'tn.start', id });
  // a big tournament's updates go out at most twice a second (tn_push): let the server's tick send what waits
  const flush = () => { env.clock.advance(600); env.hub.tickMatchmaking(); };
  flush();
  let T = env.hub.tournaments.get(id);
  assert.equal(T.state, 'running');
  assert.equal(T.sets.length, 1023, '511 winners sets, 510 losers sets, grand final and reset');
  // every launcher's copy equals the server's after the start
  const want = comparable(watcher.tn);
  watcher.send({ t: 'tn.sync', id });
  assert.deepEqual(comparable(watcher.tn), want, 'the watcher\'s copy equals a fresh one');
  for (const p of [players[1], players[250], players[499]]) assert.deepEqual(comparable(p.tn).sets, comparable(watcher.tn).sets);

  const byPid = new Map(players.map(p => [p.pid, p]));
  const seeds = T.seeds;
  const rnd = mulberry(7);
  let rounds = 0, played = 0;
  for (;;) {
    T = env.hub.tournaments.get(id);
    if (T.state === 'done') break;
    const called = T.sets.filter(s => s.state === 'called');
    assert.ok(called.length, 'a running tournament always has a set to play');
    for (const s of called) { playSet(env, id, s, byPid, rnd, seeds); played++; }
    rounds++;
    flush();
    if (rounds % 4 === 0) {               // mid-run: the watcher's copy equals a fresh one, and so does a player's
      const mine = comparable(watcher.tn);
      watcher.send({ t: 'tn.sync', id });
      assert.deepEqual(comparable(watcher.tn), mine, `watcher in step after ${played} sets`);
      const p = players[(rounds * 37) % 500];
      const before = comparable(p.tn); delete before.me;
      p.send({ t: 'tn.sync', id });
      const fresh = comparable(p.tn); delete fresh.me;
      assert.deepEqual(before, fresh, `player ${p.name} in step after ${played} sets`);
    }
    assert.ok(rounds < 200, 'finishes');
  }
  T = env.hub.tournaments.get(id);
  assert.ok(T.champion, 'a champion');
  assert.equal(T.sets.filter(s => s.state === 'done').length >= 1021, true);
  // everyone ended with the same bracket, from deltas alone
  assert.equal(env.stats.syncs, 0, 'no launcher ever missed a delta');
  for (const p of players) assert.equal(p.tn.state, 'done', `${p.name} saw the end`);
  for (const p of players) assert.equal(p.tn.champion, T.champion);
  for (const p of [players[3], players[400], watcher]) assert.deepEqual(comparable(p.tn).sets, comparable(watcher.tn).sets);
  // the champion's path: never lost twice
  assert.ok(T.sets.filter(s => s.state === 'done' && s.loser === T.champion).length <= 1);
  // updates stayed small: even with a whole round of results in each (this test plays a round between pushes), an
  // update is a fraction of the whole tournament
  const fullSize = JSON.stringify({ t: 'tn.state', tournament: watcher.tn }).length;
  const avg = env.stats.deltaBytes / env.stats.deltas;
  console.log(`# 500 players: ${played} sets, ${env.stats.deltas} deltas to the watcher, average ${Math.round(avg)} bytes; whole tournament ${fullSize} bytes`);
  assert.ok(avg < fullSize / 4, `average delta ${avg} vs whole ${fullSize}`);
  // the feed: every set that finished told the web page once, with names
  const finished = env.feed.filter(f => f.m.type === 'set' && f.m.set.finished);
  const real = T.sets.filter(s => s.state === 'done' && s.a !== 'BYE' && s.b !== 'BYE' && s.winner);
  assert.equal(finished.length, real.length, 'one finished event per played set');
  assert.ok(finished.every(f => typeof f.m.set.winner === 'string' && f.m.set.winner.startsWith('P')));
  assert.ok(env.feed.some(f => f.m.type === 'tournament' && f.m.state === 'done' && f.m.champion), 'the end, with the champion');
});

test('older launchers (no caps) still get the whole tournament every time; mixed with new ones', () => {
  const env = setup();
  const a = env.player('Old1', { caps: false }), b = env.player('New1'), c = env.player('Old2', { caps: false }), d = env.player('New2');
  a.send({ t: 'tn.create', name: 'Mixed', size: 8 });
  const id = a.tn.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  a.send({ t: 'tn.start', id });
  assert.equal(a.last('tn.delta'), undefined, 'no delta to an older launcher');
  assert.ok(b.last('tn.delta'), 'deltas to a new one');
  assert.deepEqual(comparable(a.tn).sets, comparable(b.tn).sets);
  assert.equal(a.tn.state, 'running');
});

test('a launcher that missed an update asks again (tn.sync) and gets the whole tournament', () => {
  const env = setup();
  const [a, b, c, d] = ['Aaa1', 'Bbb1', 'Ccc1', 'Ddd1'].map(n => env.player(n));
  a.send({ t: 'tn.create', name: 'Gap', size: 8 });
  const id = a.tn.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  b.tn = { ...b.tn, rev: b.tn.rev - 1 };            // b "missed" one
  a.send({ t: 'tn.checkin', id });
  assert.equal(b.bad, 1, 'b could not apply it');
  assert.equal(b.last('tn.state').tournament.rev, b.tn.rev, 'and got the whole tournament back');
  assert.equal(b.tn.entrants.find(e => e.id === a.pid).checkedIn, true);
});

test('roles and staff data ride with each delta: a new Mod gets the Organizer data, a removed one loses it', () => {
  const env = setup();
  const [a, b] = ['Host1', 'Mod1'].map(n => env.player(n));
  a.send({ t: 'tn.create', name: 'Roles', size: 8 });
  const id = a.tn.id;
  b.send({ t: 'tn.join', id });
  assert.equal(b.tn.staff, undefined);
  a.send({ t: 'tn.role', id, player: b.pid, role: 'mod', on: true });
  assert.ok(b.tn.staff, 'staff data arrives');
  assert.deepEqual(b.tn.me.roles.includes('mod'), true);
  env.clock.advance(60_000);
  a.send({ t: 'tn.role', id, player: b.pid, role: 'mod', on: false });
  assert.equal(b.tn.staff, undefined, 'and goes');
});

test('icons: Creator or Mod of a 50+ tournament only; shown on the list; kept in the backup', () => {
  const env = setup();
  const a = env.player('IconHost'), b = env.player('Joiner');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]).toString('base64');
  a.send({ t: 'tn.create', name: 'Small', size: 16 });
  let id = a.tn.id;
  a.send({ t: 'tn.icon', id, data: png });
  assert.equal(a.last('error').code, 'too_small');
  a.send({ t: 'tn.leave', id });
  a.send({ t: 'tn.create', name: 'Big', size: 64, private: false });
  id = a.tn.id;
  b.send({ t: 'tn.join', id });
  b.send({ t: 'tn.icon', id, data: png });
  assert.equal(b.last('error').code, 'not_allowed', 'a player cannot');
  a.send({ t: 'tn.icon', id, data: Buffer.from('GIF89a......').toString('base64') });
  assert.equal(a.last('error').code, 'bad_icon');
  a.send({ t: 'tn.icon', id, data: Buffer.alloc(11 * 1024, 1).toString('base64') });
  assert.equal(a.last('error').code, 'bad_icon', 'too large');
  a.send({ t: 'tn.icon', id, data: png });
  assert.match(a.tn.icon, /^[0-9a-f]{16}$/);
  assert.equal(b.tn.icon, a.tn.icon, 'everyone sees it');
  b.send({ t: 'tn.list' });
  assert.equal(b.last('tn.list').items.find(x => x.id === id).icon, a.tn.icon);
  const snap = env.hub.tnSnapshot();
  assert.ok(snap.icons[id]);
  const env2 = setup();
  env2.hub.tnRestore(snap);
  assert.equal(env2.hub.tournaments.get(id).icon, a.tn.icon, 'restored');
  a.send({ t: 'tn.icon', id, data: null });
  assert.equal(a.tn.icon ?? null, null, 'removed');
});

test('upcoming tournaments: submit, list, edit, limits, no links, remove, gone after the start, kept in the backup', () => {
  const env = setup();
  const a = env.player('Organizer'), b = env.player('Viewer');
  const now = env.clock.now();
  const day = 86_400_000;
  a.send({ t: 'news.submit', name: 'Winter Clash', startsAt: now + 2 * day, size: 128, about: 'Double elim, best of 3' });
  assert.equal(b.last('news.list').items[0].name, 'Winter Clash', 'pushed to everyone online');
  assert.equal(b.last('news.list').items[0].byName, 'Organizer');
  assert.equal(b.last('news.list').items[0].mine, false);
  const nid = a.last('news.list').items[0].id;
  assert.equal(a.last('news.list').items[0].mine, true);
  for (const [m, code] of [
    [{ name: '', startsAt: now + day }, 'bad_news'],
    [{ name: 'X', startsAt: now - day }, 'bad_news'],
    [{ name: 'X', startsAt: now + 200 * day }, 'bad_news'],
    [{ name: 'X', startsAt: now + day, size: 900 }, 'bad_news'],
    [{ name: 'Join at mysite.com', startsAt: now + day }, 'bad_news'],
    [{ name: 'X', startsAt: now + day, about: 'https://evil.example/pay' }, 'bad_news'],
  ]) { a.send({ t: 'news.submit', ...m }); assert.equal(a.last('error').code, code, JSON.stringify(m)); }
  a.send({ t: 'news.submit', id: nid, name: 'Winter Clash 2', startsAt: now + 3 * day, size: 256 });
  assert.equal(b.last('news.list').items.length, 1, 'edit, not a new one');
  assert.equal(b.last('news.list').items[0].name, 'Winter Clash 2');
  b.send({ t: 'news.submit', id: nid, name: 'Mine now', startsAt: now + day });
  assert.equal(b.last('error').code, 'not_allowed', 'only your own');
  b.send({ t: 'news.remove', id: nid });
  assert.equal(b.last('error').code, 'not_allowed');
  a.send({ t: 'news.submit', name: 'Second', startsAt: now + day });
  a.send({ t: 'news.submit', name: 'Third', startsAt: now + 4 * day });
  a.send({ t: 'news.submit', name: 'Fourth', startsAt: now + day });
  assert.equal(a.last('error').code, 'limit', '3 per player');
  const list = b.last('news.list').items;
  assert.deepEqual(list.map(x => x.name), ['Second', 'Winter Clash 2', 'Third'], 'soonest first');
  // backup
  const snap = env.hub.tnSnapshot();
  assert.equal(snap.upcoming.length, 3);
  const env2 = setup(); env2.hub.tnRestore(snap);
  const c = env2.player('Later'); c.send({ t: 'news.list' });
  assert.equal(c.last('news.list').items.length, 3);
  // removing, and going away 6 hours after the start
  a.send({ t: 'news.remove', id: nid });
  assert.equal(b.last('news.list').items.length, 2);
  env.clock.advance(day + 6 * 3_600_000 + 1000); env.hub.tickMatchmaking();
  assert.deepEqual(b.last('news.list').items.map(x => x.name), ['Third']);
});

test('upcoming: linking your own tournament shows its state and a way in; others can\'t link it', () => {
  const env = setup();
  const a = env.player('Host2'), b = env.player('Other2');
  a.send({ t: 'tn.create', name: 'Linked', size: 64, private: false });
  const id = a.tn.id;
  const now = env.clock.now();
  b.send({ t: 'news.submit', name: 'Hijack', startsAt: now + 3_600_000, tournamentId: id });
  assert.equal(b.last('error').code, 'not_allowed');
  a.send({ t: 'news.submit', name: 'Linked Cup', startsAt: now + 3_600_000, tournamentId: id });
  const item = b.last('news.list').items[0];
  assert.equal(item.tournament.id, id);
  assert.equal(item.tournament.state, 'open');
  assert.equal(item.tournament.size, 64);
});

test('public bracket JSON and private tournaments', () => {
  const env = setup();
  const [a, b, c, d] = ['Ppa', 'Ppb', 'Ppc', 'Ppd'].map(n => env.player(n));
  a.send({ t: 'tn.create', name: 'Public Cup', size: 8, private: false });
  const id = a.tn.id;
  for (const p of [b, c, d]) p.send({ t: 'tn.join', id });
  for (const p of [a, b, c, d]) p.send({ t: 'tn.checkin', id });
  a.send({ t: 'tn.start', id });
  const j = JSON.parse(env.hub._n.tnPublicJson(id, env.clock.now()));
  assert.equal(j.name, 'Public Cup');
  assert.equal(j.players, 4);
  assert.ok(j.sets.find(s => s.id === 'W1-1').a.name);
  assert.ok(j.sets.every(s => !JSON.stringify(s).includes(a.pid)), 'names, not player ids');
  a.send({ t: 'tn.public', id, on: false });
  assert.equal(env.hub._n.tnPublicJson(id, env.clock.now() + 5000), null, 'private: nothing');
});

test('chat in a big tournament is in slow mode; staff are not slowed', () => {
  const env = setup();
  const host = env.player('ChatHost');
  host.send({ t: 'tn.create', name: 'Chatty', size: 128, private: false });
  const id = host.tn.id;
  const ps = Array.from({ length: 70 }, (_, i) => env.player('Chat' + i));
  for (const p of ps) p.send({ t: 'tn.join', id });
  ps[0].send({ t: 'tn.chat', id, text: 'hello' });
  ps[0].send({ t: 'tn.chat', id, text: 'again' });
  assert.equal(ps[0].last('error').code, 'slow_mode');
  host.send({ t: 'tn.chat', id, text: 'one' }); host.send({ t: 'tn.chat', id, text: 'two' });
  assert.equal(host.last('error'), undefined, 'the Creator is not slowed');
  env.clock.advance(5001);
  ps[0].send({ t: 'tn.chat', id, text: 'later' });
  assert.equal(ps[1].last('tn.line').line.text, 'later');
});
