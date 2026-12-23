// Lobby bots for testing a launcher against a local server: N bot players, each a simulated PC (a launcher bridge with
// FakeGame + the scripted GGPO peer, like launcher B in tools/two_launchers.js) driven by this script in place of its UI.
//
//   node tools/bots.js [--count 3] [--lobby-port 7460] [--quiet] [--keep-cups]
//   node tools/bots.js --clean     removes everything they made (stop them first with Ctrl+C)
//   node tools/bots.js --help      the options
//   node tools/bots.js --lobby-host lobby.example.com [--count 12]   live test on a real lobby (see "Live" below)
//
// Test only, and self-contained: nothing here ships (the installer copies none of tools/ but netrelay.js), the launcher
// has no bot code, and everything they make is under _lab/bots (git-ignored): the local server and its accounts (the
// Bot Lounge, bot players, your test account on it), the bots' simulated PCs, logs. Your launcher reaches them only
// when started with SC6_LOBBY=ws://127.0.0.1:7460/ws; started normally it uses the real lobby and never sees them.
//
// Starts a lobby server on 7460/7461 if none runs (accounts in _lab/bots), then the bots. What they do:
//   - all sit in the "Bot Lounge" lobby (bot 1 creates it), looking to fight while free, chat now and then, accept
//     challenges, and now and then challenge a person who is looking to fight ("!challenge" in chat: one does at once)
//   - while a person is in the lounge they stay there (no Casual / Ranked search) and two free bots fight each other
//     every couple of minutes, a fight to watch ("!fight" in chat: at once)
//   - accept every friend request
//   - bot 2 queues Casual, bot 3 queues Ranked (Purist) whenever idle and no person is in the lounge; later bots alternate
//   - join any open tournament and check in; bot 1 opens "Bot Cup" (4 players) when none is open and starts it once
//     it is full and everyone has checked in; they answer every match call and chat in tournament chat
//   - play every match: random fighter (never Talim), real rendezvous + GGPO link to the opponent. Against your real
//     game the result comes from your game (its result.txt); bot vs bot ends after 40-70 s with an agreed winner.
//   - after a result the bot answers the after-battle overlay like a player: 2-5 s, then Rematch (80 %) or Leave; it
//     confirms again whenever its ready was cleared (you changed fighter / stage), and plays a set to the end
// Logs: _lab/bots/{server,bot1..}.log and this console. Ctrl+C stops everything.
//
// Live (--lobby-host H, docs/design/specs/2026-12-17-live-bots-design.md): no local server. The bots reach H's lobby
// through an SSH tunnel (plink -L 7470:127.0.0.1:7460 root@H, the key loaded in Pageant), so the server sees loopback
// and its per-address limits do not apply; match rendezvous goes straight to H:7461. On a live lobby the bots only
// fight bots (names bot_...): no challenges to people, no Casual queue, only "Bot Cup" tournaments, Ranked offers
// from a person declined. Each bot gets its own fake network (NETS below) and sends a report after ~40 % of its
// matches. Ctrl+C writes _lab/bots/live-summary.json (matches, reports, link pings per bot).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// --help, and a stop for an option it does not know (before: any argument, even a typo, started the bots)
const HELP = `Lobby bots for testing a launcher against a lobby server (test only, nothing here ships).

Usage:
  node tools/bots.js [--count N] [--lobby-port P] [--quiet] [--keep-cups]
  node tools/bots.js --lobby-host HOST [--count N] [--quiet]
  node tools/bots.js --clean
  node tools/bots.js --help

Options:
  --count N          how many bots (default 3; at most 7 local, 24 with --lobby-host)
  --lobby-port P     local lobby server port (default 7460; rendezvous is P+1). A server is started if none runs.
  --lobby-host HOST  live test on a real lobby through an SSH tunnel (plink, key in Pageant); no local server
  --quiet            less console output (everything still goes to the logs)
  --keep-cups        keep the local server's saved tournaments instead of moving them aside
  --clean            remove everything the bots made (_lab/bots); stop the bots with Ctrl+C first
  -h, --help         show this help and exit

Your launcher reaches local bots only when started with SC6_LOBBY=ws://127.0.0.1:7460/ws.
Logs: _lab/bots/server.log, _lab/bots/bot1.log ... Ctrl+C stops everything.
`;
{
  const args = process.argv.slice(2), withValue = ['--count', '--lobby-port', '--lobby-host'];
  const known = [...withValue, '--quiet', '--keep-cups', '--clean', '--help', '-h'];
  if (args.includes('--help') || args.includes('-h')) { process.stdout.write(HELP); process.exit(0); }
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!known.includes(a)) { console.error(`bots: unknown option ${a}\n\n${HELP}`); process.exit(1); }
    if (withValue.includes(a)) {
      const v = args[++i];
      if (v === undefined || v.startsWith('--')) { console.error(`bots: ${a} needs a value\n\n${HELP}`); process.exit(1); }
      if (a !== '--lobby-host' && !/^\d+$/.test(v)) { console.error(`bots: ${a} needs a number, not "${v}"\n\n${HELP}`); process.exit(1); }
    }
  }
}
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const { VERSION, NETCODE } = await import('file:///' + path.join(ROOT, 'bridge', 'src', 'config.js').replace(/\\/g, '/'));
const OUT = path.join(ROOT, '_lab', 'bots');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const LIVE = opt('--lobby-host', null);
const COUNT = Math.max(1, Math.min(LIVE ? 24 : 7, Number(opt('--count', 3))));
const LOBBY_PORT = LIVE ? 7470 : Number(opt('--lobby-port', 7460)), RDV_PORT = LIVE ? 7461 : LOBBY_PORT + 1;
const RDV = { host: LIVE ?? '127.0.0.1', port: RDV_PORT };
const QUIET = argv.includes('--quiet');
const LOBBY = `ws://127.0.0.1:${LOBBY_PORT}/ws`;
// live: one fake network per bot (one-way delay ms, jitter ms, loss %), from a near neighbour to across the world
const NETS = ['3,1,0', '10,2,0', '25,5,0.5', '45,8,0.5', '70,12,1', '100,15,1', '140,25,1.5', '180,30,2', '230,40,2', '300,60,3', '20,4,0', '60,10,1'];
const isBotName = n => /^bot_/i.test(String(n ?? ''));
const NAMES = ['bot_ash', 'bot_mira', 'bot_kael', 'bot_sora', 'bot_vex', 'bot_lumi', 'bot_drake'];
while (NAMES.length < 24) NAMES.push(`bot_${String(NAMES.length + 1).padStart(2, '0')}`);
const LINES = ['gg', 'anyone up for a set?', 'that last round was close', 'lag feels fine here', 'one more?', 'nice parry earlier',
  'brb, getting water', 'who wants to run a bracket?', 'Guard Impact or nothing', 'how is everyone doing?'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
if (argv.includes('--clean')) {
  // a running local server or bot would write it back at once: only when they are stopped
  const up = await new Promise(res => http.get(`http://127.0.0.1:${LOBBY_PORT}/health`, { timeout: 1500 }, r => res(r.statusCode === 200))
    .on('error', () => res(false)).on('timeout', function () { this.destroy(); res(false); }));
  if (up) { console.error(`bots: a lobby server still runs on ${LOBBY_PORT} - stop the bots (Ctrl+C) first, then run --clean again`); process.exit(1); }
  fs.rmSync(OUT, { recursive: true, force: true });
  console.log(`bots: removed ${OUT} (the test server's accounts and lobbies, the bots, their logs). Nothing else was touched.`);
  process.exit(0);
}
const rnd = (a, b) => a + crypto.randomInt(b - a + 1);
const stamp = () => new Date().toTimeString().slice(0, 8);
fs.mkdirSync(OUT, { recursive: true });

// the user's real game: its result.txt is the result of a match against them
const USER_MOD = process.env.SC6_MOD_DIR ?? 'E:\\Game Libraries\\SteamLibrary\\steamapps\\common\\SoulcaliburVI\\SoulcaliburVI\\Binaries\\Win64\\ue4ss\\Mods\\SC6NetplayProbe';
const USER_RESULT = path.join(USER_MOD, 'result.txt');

const procs = [];
function run(name, args, env) {
  const out = fs.openSync(path.join(OUT, `${name}.log`), 'w');
  const p = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', out, out], windowsHide: true });
  procs.push(p);
  return p;
}
const cleanup = () => { for (const p of procs) { try { p.kill(); } catch {} } };
process.on('exit', cleanup);
const STOP = path.join(OUT, 'stop');   // live runs in the background: create this file to stop them with a summary
try { fs.rmSync(STOP, { force: true }); } catch {}
setInterval(() => { if (fs.existsSync(STOP)) { fs.rmSync(STOP, { force: true }); process.emit('SIGINT'); } }, 2000).unref();
process.on('SIGINT', () => {
  console.log('bots: stopping');
  if (LIVE) try {   // bots exists once start-up is through
    const sum = Object.fromEntries(bots.map(b => [b.name, b.stats]));
    fs.writeFileSync(path.join(OUT, 'live-summary.json'), JSON.stringify(sum, null, 1));
    for (const [n, st] of Object.entries(sum)) console.log(`${n.padEnd(12)} net ${String(st.net).padEnd(10)} matches ${st.matches}  reports ${st.reports} (${st.reportFails} failed)  link ping ${st.pings.join(' ') || '-'}`);
  } catch {}
  process.exit(0);
});

const health = () => new Promise(res => http.get(`http://127.0.0.1:${LOBBY_PORT}/health`, { timeout: 1500 }, r => res(r.statusCode === 200))
  .on('error', () => res(false)).on('timeout', function () { this.destroy(); res(false); }));

function socket(url, onMsg) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url);
    ws.on('message', d => { try { onMsg(JSON.parse(d.toString())); } catch (e) { console.error(e); } });
    ws.once('open', () => res({ send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)), ws }));
    ws.once('error', rej);
  });
}

// ---------- start-up ----------
if (LIVE) {
  if (await health()) { console.error(`bots: port ${LOBBY_PORT} is already in use - stop what runs there first`); process.exit(1); }
  console.log(`bots: live test on ${LIVE}: SSH tunnel ${LOBBY_PORT} -> ${LIVE}:7460 (needs your key in Pageant)`);
  const plink = process.env.SC6_PLINK ?? 'C:\\Program Files\\PuTTY\\plink.exe';
  const t = spawn(plink, ['-batch', '-N', '-L', `${LOBBY_PORT}:127.0.0.1:7460`, `root@${LIVE}`], { stdio: 'ignore', windowsHide: true });
  procs.push(t);
  for (let i = 0; i < 50 && !(await health()); i++) await sleep(300);
  if (!(await health())) { console.error('bots: the tunnel did not come up (is your key loaded in Pageant?)'); process.exit(1); }
} else if (await health()) console.log(`bots: using the lobby server already on ${LOBBY_PORT}`);
else {
  console.log(`bots: starting a lobby server on ${LOBBY_PORT}/${RDV_PORT} (accounts in _lab/bots)`);
  // the server runs the release binary: build it first so it is never older than the code being tested
  console.log('bots: building the lobby server (cargo build --release -p conventus-server)...');
  const b = spawnSync('cargo', ['build', '--release', '-p', 'conventus-server'], { cwd: path.join(ROOT, 'rust-server'), stdio: 'inherit', shell: true });
  if (b.status !== 0) { console.error('bots: the lobby server did not build'); process.exit(1); }
  // each run starts with no tournaments: one restored from an earlier run comes back paused and keeps the bots (its
  // entrants) out of challenges and the lounge queue. The old file is kept as tournaments.json.old.
  const tnFile = path.join(OUT, 'tournaments.json');
  // --keep-cups: keep them (to check what a restart does to an open cup)
  if (fs.existsSync(tnFile) && !process.argv.includes('--keep-cups')) fs.renameSync(tnFile, tnFile + '.old');
  run('server', ['server/src/index.js', '--port', String(LOBBY_PORT), '--udp-port', String(RDV_PORT)], { SC6_DATA: path.join(OUT, 'server-accounts.json') });
  for (let i = 0; i < 50 && !(await health()); i++) await sleep(200);
  if (!(await health())) { console.error('bots: the lobby server did not start - see _lab/bots/server.log'); process.exit(1); }
}
const accFile = path.join(OUT, 'accounts.json');
const acc = fs.existsSync(accFile) ? JSON.parse(fs.readFileSync(accFile, 'utf8')) : {};

class Bot {
  constructor(i) {
    this.i = i; this.n = i + 1;
    this.name = acc[i]?.username ?? NAMES[i];
    this.password = acc[i]?.password ?? 'bot-' + crypto.randomBytes(6).toString('hex');
    this.ports = { ui: 7600 + i, dll: 7700 + 2 * i, ggpo: 7701 + 2 * i };
    this.net = LIVE ? NETS[i % NETS.length] : null;
    this.stats = { matches: 0, reports: 0, reportFails: 0, pings: [], net: this.net };
    this.mod = path.join(OUT, `mod${this.n}`);
    this.resultSrc = path.join(OUT, `result${this.n}.txt`);
    this.queue = i === 0 ? null : LIVE ? (i % 2 === 0 ? 'ranked' : null) : (i % 2 === 1 ? 'casual' : 'ranked');
    this.match = null;              // { id, side, players, opponentBot, start }
    this.tn = null;                 // tournament view we are in
    this.lounge = null;
  }
  log(...a) { if (!QUIET) console.log(`[${stamp()}] ${this.name}:`, ...a); }

  async start() {
    try { fs.rmSync(this.resultSrc, { force: true }); } catch {}
    run(`bot${this.n}`, ['bridge/src/launcher.js'], { SC6_LOBBY: LOBBY, SC6_BRIDGE_PORT: String(this.ports.ui), SC6_DLL_PORT: String(this.ports.dll),
      SC6_GGPO_PORT: String(this.ports.ggpo), SC6_FAKE_GAME: '1', SC6_MOD_DIR: this.mod, SC6_FAKE_RESULT_FROM: this.resultSrc,
      SC6_PEER_CHASE: '1', SC6_NO_EDGE: '1', SC6_NO_UPDATE_CHECK: '1', SC6_LOGS: path.join(OUT, LIVE ? `logs${this.n}` : 'logs'),
      ...(this.net ? { SC6_HARNESS: '1', SC6_NETSIM: this.net } : {}),
      SC6_PROFILE: path.join(OUT, `profile${this.n}`) });   // never the real launcher's profile folder
    for (let k = 0; k < 60; k++) { try { this.bridge = await socket(`ws://127.0.0.1:${this.ports.ui}`, m => this.onBridge(m)); break; } catch { await sleep(250); } }
    if (!this.bridge) throw new Error(`${this.name}: its launcher did not start (see _lab/bots/bot${this.n}.log)`);
    this.lobby = await socket(LOBBY, m => this.onLobby(m));
    this.lobby.ws.on('close', () => { this.log('lobby connection closed'); });
  }

  send(m) { this.lobby.send(m); }
  say(text) {
    if (this.tn && Math.random() < 0.5) this.send({ t: 'tn.chat', id: this.tn.id, text });
    else if (this.lounge) this.send({ t: 'lobby.chat', text });
  }
  busy() { return !!this.match || (this.tn?.state === 'running' && !this.tn.paused); }   // a paused (restored) cup leaves them free

  login() { this.send({ t: 'login', username: this.name, password: this.password, version: VERSION, netcode: NETCODE }); }

  onLobby(m) {
    const h = this[`L_${m.t.replace(/\./g, '_')}`];
    if (h) h.call(this, m);
  }
  L_hello(m) { this.roster = m.roster ?? []; this.login(); }
  L_error(m) {
    if (m.re === 'login' && !this.registered) { this.registered = true; return this.send({ t: 'register', username: this.name, password: this.password, version: VERSION, netcode: NETCODE }); }
    if (m.re === 'register' && m.code === 'name_taken') { this.name = `${NAMES[this.i]}${crypto.randomBytes(2).toString('hex')}`; return this.send({ t: 'register', username: this.name, password: this.password, version: VERSION, netcode: NETCODE }); }
    if (m.code === 'no_lobby') { this.lounge = null; return; }   // out of the lounge (a search takes you out): the loop rejoins
    if (!['lobby.chat', 'tn.chat', 'lobby.challenge'].includes(m.re)) this.log(`server said no (${m.re ?? '?'}): ${m.code} ${m.message ?? ''}`);
  }
  L_welcome(m) {
    this.me = m.player; this.token = m.token;
    acc[this.i] = { username: this.name, password: this.password };
    fs.writeFileSync(accFile, JSON.stringify(acc, null, 1));
    this.log(`online${this.net ? ` (network ${this.net})` : ''}`);
    this.send({ t: 'lobby.list' });
    this.send({ t: 'tn.list' });
    this.loop();
  }

  // ---------- lounge ----------
  L_lobby_list(m) {
    const lounge = (m.lobbies ?? []).find(l => l.name === 'Bot Lounge');
    if (lounge) { if (!this.lounge) this.send({ t: 'lobby.join', lobbyId: lounge.id }); }
    else if (this.i === 0) this.send({ t: 'lobby.create', name: 'Bot Lounge', maxPlayers: 200 });
  }
  // testing aid: "!ft 3" from a person in the lounge -> the bot hosting it sets the lounge's set length (First to 3)
  L_lobby_chat(m) {
    // "!challenge" from a person: the first free bot challenges them (to see the challenge pop-up)
    // "!fight": two free bots fight each other in the lounge (a fight to watch)
    if (/^!fight$/i.test(String(m.text ?? '').trim()) && !m.system && !bots.some(b => b.me?.id === m.from)) {
      if (bots.find(b => b.lounge && !b.busy() && !b.searching) === this) this.fightABot();
      return;
    }
    if (/^!challenge$/i.test(String(m.text ?? '').trim()) && !m.system && !bots.some(b => b.me?.id === m.from)) {
      if (bots.find(b => b.lounge && !b.busy() && !b.searching) === this) { this.log('challenging on request'); this.send({ t: 'lobby.challenge', playerId: m.from }); }
      return;
    }
    const ft = /^!ft\s*([1-5])$/.exec(String(m.text ?? '').trim());
    if (!ft || m.system || bots.some(b => b.me?.id === m.from) || this.lounge?.host?.id !== this.me.id) return;
    this.send({ t: 'lobby.settings', firstTo: Number(ft[1]) });
    this.say(`Bot Lounge sets are now First to ${ft[1]}.`);
  }
  L_lobby_state(m) {
    if (!this.lounge) { this.log(`in lobby "${m.lobby?.name}"`); if (!this.busy()) this.send({ t: 'lobby.looking', on: true }); }
    this.lounge = m.lobby ?? m;
  }
  L_lobby_left() { this.lounge = null; }
  L_lobby_challenged(m) {
    const ok = !this.busy() && !(LIVE && !isBotName(m.from?.username ?? m.from?.name));
    this.log(`challenged by ${m.from?.username ?? m.from?.name ?? '?'}: ${ok ? 'accept' : 'decline (busy)'}`);
    setTimeout(() => this.send({ t: 'lobby.answer', playerId: m.from.id, accept: ok }), rnd(1500, 4000));
  }

  // ---------- friends ----------
  L_friend_request(m) { this.log(`friend request from ${m.from?.username ?? m.from?.name}: accept`); setTimeout(() => this.send({ t: 'friend.accept', id: m.from.id }), rnd(1000, 3000)); }

  // ---------- tournaments ----------
  L_tn_list(m) {
    if (this.tn) return;
    const open = (m.items ?? []).filter(x => x.state === 'open' && x.count < x.size);
    const pick = LIVE ? open.find(x => x.name === 'Bot Cup') : open.find(x => x.name !== 'Bot Cup') ?? open[0];   // a tournament you opened comes first
    if (pick) this.send({ t: 'tn.join', id: pick.id });
    else if (this.i === 0 && !(m.items ?? []).some(x => x.state !== 'done')) this.send({ t: 'tn.create', name: 'Bot Cup', size: LIVE ? 8 : 4 });
  }
  L_tn_state(m) {
    const t = m.tournament;
    const mine = (t.entrants ?? []).find(e => e.id === this.me?.id);
    if (!mine) { if (this.tn?.id === t.id) this.tn = null; return; }
    const first = !this.tn;
    this.tn = t;
    if (first) this.log(`in tournament "${t.name}" (${t.entrants.length}/${t.size})`);
    if (t.state === 'open' && !mine.checkedIn) this.send({ t: 'tn.checkin', id: t.id });
    if (t.state === 'open' && t.hostId === this.me.id && t.entrants.length >= t.size && t.entrants.every(e => e.checkedIn) && !this.tnStarting) {
      this.tnStarting = true; this.log('everyone checked in: starting the bracket in 5 s');
      setTimeout(() => { this.tnStarting = false; this.send({ t: 'tn.start', id: t.id }); }, 5000);
    }
    if (t.state === 'done') { this.log(`tournament "${t.name}" is over`); setTimeout(() => { this.send({ t: 'tn.leave', id: t.id }); this.tn = null; }, 20000); }
  }
  L_tn_left() { this.tn = null; }
  L_tn_dropped() { this.tn = null; }
  L_tn_call(m) {
    this.log(`match call: ${m.opponent?.username ?? m.opponent?.name ?? '?'} (best of ${m.bestOf})`);
    this.send({ t: 'mm.cancel' });
    setTimeout(() => this.send({ t: 'tn.ready', id: m.id }), rnd(2000, 6000));
  }

  // ---------- matchmaking ----------
  queueIfIdle() {
    if (!this.queue || this.busy() || this.searching) return;
    if (personInLounge()) return;          // a person in the lounge: stay there (fights to challenge and to watch)
    this.searching = true; this.lounge = null;   // the server takes a searching player out of their lobby
    this.send({ t: 'mm.queue', mode: this.queue, ...(this.queue === 'ranked' ? { ladder: 'purist', owned: [] } : {}), ctype: 'wired', hubRtt: 1 });
  }
  L_mm_status(m) { this.searching = !!m.searching; }
  L_mm_probe(m) { this.bridge.send({ ...m, t: 'probe', me: this.me.id, rendezvous: RDV }); }
  L_mm_offer(m) {
    const ok = !(LIVE && !isBotName(m.opponent?.username ?? m.opponent?.name));   // live: never a match with a person
    if (!ok) this.log(`ranked offer from ${m.opponent?.username ?? '?'} (a person): decline`);
    setTimeout(() => this.send({ t: 'mm.answer', offerId: m.offerId, accept: ok }), rnd(1000, 3000));
  }

  // ---------- a match ----------
  L_mm_found(m) {
    this.searching = false;
    const opp = m.opponent ?? {};
    const oppBot = bots.some(b => b.me?.id === opp.id);
    this.match = { id: m.matchId, side: m.side, mode: m.mode, opponentBot: oppBot, opponent: opp.username ?? opp.name ?? '?' };
    const real = this.roster.filter(c => Number.isInteger(c.gameId) && !c.dlc && !['talim', 'inferno'].includes(c.id)).map(c => c.id);
    const charId = real[crypto.randomInt(real.length)];
    this.log(`match found (${m.mode}) vs ${this.match.opponent}: picking ${charId}`);
    setTimeout(() => this.send({ t: 'cs.lock', matchId: m.matchId, charId }), rnd(2000, 6000));
  }
  L_match_start(m) {
    if (!this.match) this.match = { id: m.matchId };
    this.match.id = m.matchId; this.match.start = m;
    this.bridge.send({ ...m, t: 'start', me: this.me.id, rendezvous: RDV });
  }
  L_match_peer(m) { this.bridge.send({ ...m, t: 'peer' }); }
  L_match_result(m) {
    if (!this.match) return;
    this.log(`result: ${m.reason}${m.winner ? `, winner ${m.winner === this.me.id ? 'me' : this.match.opponent}` : ''}`);
    this.stats.matches++;
    if (LIVE && this.stats.reports + this.stats.reportFails < 10 && crypto.randomInt(100) < 40)   // the server takes 10 a day
      setTimeout(() => this.bridge.send({ t: 'report', note: `live bot test, network ${this.net} (one-way ms, jitter ms, loss %), ${m.mode ?? this.match?.mode ?? ''} match`, playerId: this.me.id, token: this.token }), rnd(2000, 8000));
    const id = this.match.id;
    if (this.match.series && m.reason === 'reported' && m.matchId === id) {
      // the after-battle overlay decides (pad presses below); the launcher part: options in, rematch request out
      const opp = this.match.start?.players.find(p => p.id !== this.me.id)?.id;
      const ft = m.set?.firstTo ?? 1, wins = m.set?.wins ?? {};
      this.bridge.send({ t: 'pb-opts', matchId: id, canRematch: m.canRematch !== false,
        set: ft > 1 ? { me: wins[this.me.id] ?? 0, opp: wins[opp] ?? 0, ft } : null });
      this.match.resultIn = true;
      if (this.match.pick) this.askRematch();
      return;
    }
    clearTimeout(this.match.timer);
    setTimeout(() => { this.send({ t: 'match.rematch_cancel', matchId: id }); this.bridge.send({ t: 'leave-series' }); this.bridge.send({ t: 'end' }); }, 3000);
    setTimeout(() => { if (this.match?.id === id) this.match = null; }, 6000);
  }
  L_match_aborted() { this.endMatch('aborted'); }
  askRematch() {
    const d = this.match.pick, st = this.match.start;
    const me = this.me.id, opp = st.players.find(p => p.id !== me)?.id;
    this.send(d.result === 'change'
      ? { t: 'match.rematch', matchId: this.match.id, kind: 'change', setup: { stage: d.setup.stage, picks: { [me]: d.setup.me, [opp]: d.setup.opp } } }
      : { t: 'match.rematch', matchId: this.match.id, kind: 'same' });
  }
  L_match_rematched(m) {
    if (!this.match || m.from !== this.match.id) return;
    this.log(`rematch ${m.round} (${m.kind})`);
    clearInterval(this.match.press);
    const seriesId = this.match.seriesId ?? this.match.id;
    Object.assign(this.match, { id: m.matchId, pick: null, resultIn: false, seriesId });
    if (m.kind === 'change') {
      this.match.start = { ...m, t: 'match.start' };
      this.bridge.send({ ...m, t: 'start', me: this.me.id, seriesId, rendezvous: RDV });
    } else {
      this.match.start = { ...this.match.start, matchId: m.matchId };
      this.bridge.send({ t: 'rematch-go', matchId: m.matchId });
    }
  }
  L_match_rematch_off(m) {
    if (!this.match || m.matchId !== this.match.id) return;
    this.log(`series over (${m.reason})`);
    this.bridge.send({ t: 'leave-series' });
    this.seriesDone();
  }
  /** Bot vs bot tournament or lobby game: there is no real game, so side 1 makes up the confirmed inputs a player's DLL would
   *  send (S6 type 7, 60 frames a second, walking forward and back) and spectators have a fight to replay. */
  specFeed(mm) {
    clearInterval(mm.feed);
    if (!this.udp) { this.udp = dgram.createSocket('udp4'); this.udp.on('message', () => {}); this.udp.bind(0, '127.0.0.1'); }
    let frame = 0;
    const walk = f => [0x400, 0, 0x800, 0][Math.floor(f / 45) % 4];
    mm.feed = setInterval(() => {
      if (this.match !== mm) return clearInterval(mm.feed);
      const n = 6, b = Buffer.alloc(17 + n * 4);
      b.set([0x53, 0x36, 1, 7]); b.writeUInt32LE(frame, 4); b.writeUInt8(n, 8);
      for (let i = 0; i < n; i++) { b.writeUInt16LE(walk(frame + i), 9 + i * 4); b.writeUInt16LE(walk(frame + i + 90), 11 + i * 4); }
      frame += n;
      this.udp.send(b, this.ports.dll, '127.0.0.1');
    }, 100);
  }
  seriesDone() { if (!this.match) return; clearInterval(this.match.press); clearInterval(this.match.feed); clearTimeout(this.match.timer); this.match = null; }
  /** A controller press on the overlay: PAD packets to this bot's bridge, as the game DLL sends them. */
  pad(...btns) {
    const BTN = { up: 1, down: 2, left: 3, right: 4, a: 5, b: 6 };
    if (!this.udp) { this.udp = dgram.createSocket('udp4'); this.udp.on('message', () => {}); this.udp.bind(0, '127.0.0.1'); }
    const send = b => this.udp.send(Buffer.from([0x53, 0x36, 1, ...b]), this.ports.dll, '127.0.0.1');
    send([1]);                                                      // HELLO: the bridge sends its views here
    btns.forEach((b, i) => setTimeout(() => send([3, BTN[b]]), 120 * (i + 1)));
  }
  endMatch(why) { if (!this.match) return; this.log(`match over (${why})`); clearTimeout(this.match.timer); clearInterval(this.match.feed); this.bridge.send({ t: 'end' }); this.match = null; }

  onBridge(m) {
    if (m.t === 'probe_result') return this.send({ ...m, t: 'mm.probe_result' });
    if (m.t === 'linked' && this.match) { this.send({ t: 'match.ready', matchId: this.match.id }); if (Number.isFinite(m.ping)) this.stats.pings.push(m.ping); return this.log(`linked (${m.ping} ms)`); }
    if (m.t === 'report') { if (m.ok) this.stats.reports++; else this.stats.reportFails++; return this.log(m.ok ? `report ${m.id} sent` : `report failed: ${m.error}`); }
    if ((m.t === 'battle' || m.t === 'rematch') && this.match) {
      this.log(m.t === 'rematch' ? 'rematch fight on' : 'battle on');
      if (this.match.opponentBot && this.match.side === 1) {          // bot vs bot: side 1 decides, both fake games get it
        const ms = rnd(40000, 70000), win = rnd(0, 1);
        const other = bots.find(b => b.match?.id === this.match.id && b !== this);
        this.match.timer = setTimeout(() => {
          const txt = `winnerIndex=${win}\nroundWinner=${win}\nresultType=4\ntime=${Math.floor(Date.now() / 1000)}\n`;
          for (const b of [this, other]) if (b) fs.writeFileSync(b.resultSrc, txt);
        }, ms);
        if (['tournament', 'lobby'].includes(this.match.mode)) this.specFeed(this.match);   // lobby fights can be watched too
      }
      return;
    }
    if (m.t === 'result' && this.match?.start) {
      clearInterval(this.match.feed);
      const w = this.match.start.players.find(p => p.side === m.winnerSide);
      return this.send({ t: 'match.report', matchId: this.match.id, winner: w?.id });
    }
    if (m.t === 'link-lost' && this.match) return this.send({ t: 'match.disconnect', matchId: this.match.id, who: m.who });
    if (m.t === 'series' && this.match) { this.match.series = true; return; }
    if (m.t === 'pb-open' && this.match) {
      const leave = crypto.randomInt(100) < 20, mm = this.match;
      setTimeout(() => {
        if (this.match !== mm || mm.pick) return;
        if (leave) { this.log('overlay: Leave'); return this.pad('up', 'a'); }
        this.log('overlay: Rematch');
        this.pad('a');
        // Rematch/Ready sits first: confirm again every 4 s (the other player may have changed fighter or stage)
        mm.press = setInterval(() => { if (this.match === mm && !mm.pick) this.pad('a'); else clearInterval(mm.press); }, 4000);
      }, rnd(2000, 5000));
      return;
    }
    if (m.t === 'pb-done' && this.match) {
      this.match.pick = { result: m.result, setup: m.setup };
      clearInterval(this.match.press);
      if (this.match.resultIn) this.askRematch();
      return;
    }
    if (m.t === 'series-end' && this.match) {
      this.log(`series ended by the overlay (${m.who ?? ''} ${m.reason ?? ''})`);
      this.send({ t: 'match.rematch_cancel', matchId: this.match.id });
      return this.seriesDone();
    }
  }

  /** Challenge another free bot in the lounge (it is looking to fight and accepts). */
  fightABot() {
    const other = bots.find(b => b !== this && b.lounge && !b.busy() && !b.searching);
    if (!other) return this.say('Nobody free to fight right now.');
    this.log(`challenging ${other.name} (a lounge fight)`);
    this.send({ t: 'lobby.challenge', playerId: other.me.id });
  }

  // ---------- idle life ----------
  async loop() {
    let tick = 0;
    for (;;) {
      await sleep(5000); tick++;
      if (!this.lounge && tick % 3 === 0) this.send({ t: 'lobby.list' });
      if (!this.tn && tick % 4 === this.i % 4) this.send({ t: 'tn.list' });
      if (this.searching && personInLounge()) { this.send({ t: 'mm.cancel' }); this.searching = false; }   // back to the lounge
      this.queueIfIdle();
      // looking to fight in the lounge whenever free (people can challenge them), just chatting while busy
      const me = this.lounge?.members?.find(x => x.id === this.me?.id);
      if (me && me.looking !== !this.busy()) this.send({ t: 'lobby.looking', on: !this.busy() });
      if (tick % 24 === (this.i * 7) % 24 && !this.match) this.say(LINES[crypto.randomInt(LINES.length)]);
      // with a person in the lounge, two free bots fight now and then (something to watch)
      if (tick % 24 === 12 && (LIVE || personInLounge()) && bots.find(b => b.lounge && !b.busy() && !b.searching) === this) this.fightABot();
      // now and then challenge a person (not a bot) idling in the lounge
      if (!LIVE && tick % 60 === 30 + this.i && this.lounge && !this.busy() && !this.searching) {
        const people = (this.lounge.members ?? this.lounge.players ?? []).filter(p => !bots.some(b => b.me?.id === p.id) && p.looking && !p.playing);
        if (people.length) { const p = people[crypto.randomInt(people.length)]; this.log(`challenging ${p.username ?? p.name}`); this.send({ t: 'lobby.challenge', playerId: p.id }); }
      }
    }
  }
}

/** A person (not a bot) is in the Bot Lounge. */
function personInLounge() {
  const L = bots.find(b => b.lounge)?.lounge;
  return !!L && (L.members ?? []).some(p => !bots.some(b => b.me?.id === p.id));
}

// a bot's fake game copies its result source: for a match against the real game, that is the real game's result.txt
let lastUser = (() => { try { return fs.readFileSync(USER_RESULT, 'utf8'); } catch { return null; } })();
setInterval(() => {
  let r = null; try { r = fs.readFileSync(USER_RESULT, 'utf8'); } catch {}
  if (!r || r === lastUser) return;
  lastUser = r;
  for (const b of bots) if (b.match && !b.match.opponentBot) fs.writeFileSync(b.resultSrc, r);
}, 300);

const bots = Array.from({ length: COUNT }, (_, i) => new Bot(i));
for (const b of bots) await b.start();
console.log(`bots: ${COUNT} bots running on ${LOBBY} (logs in _lab/bots). Ctrl+C stops them.`);
