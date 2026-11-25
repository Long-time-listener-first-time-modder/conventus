// Two launchers on one PC: a real match between launcher A (this PC's SOULCALIBUR VI) and launcher B (a simulated
// opponent PC: FakeGame + the scripted GGPO peer, bridge/src/fakegame.js). Lobby server, matchmaking, character
// select, rendezvous + UDP link between the two bridges and GGPO across that link are all real.
//
//   node tools/two_launchers.js            manual: two launcher windows (A = your game, B = the opponent PC);
//                                           log in with two different accounts, queue Casual/Ranked in both. Ctrl+C ends.
//   node tools/two_launchers.js --auto [--mode casual|ranked] [--seconds 300]
//                                           automatic: this script plays both UIs over the lobby/bridge protocol,
//                                           checks link, battle start and the reported result, prints a summary.
//
// Uses the lobby server on 7460/7461 if one runs (the UI's rendezvous port is fixed at 7461), else starts one with
// its own accounts file. Logs: _lab/two-launchers/{server,a,b}.log; test accounts: _lab/two-launchers/accounts.json.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const OUT = path.join(ROOT, '_lab', 'two-launchers');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const AUTO = argv.includes('--auto') || argv.includes('--disconnect');
const DISCONNECT = argv.includes('--disconnect');   // kill the opponent PC 10 s into the battle (its lobby login stays)
const MODE = opt('--mode', 'casual');
const SECONDS = Number(opt('--seconds', 300));
const LOBBY = 'ws://127.0.0.1:7460/ws';
const A = { name: 'A', port: 7462, dll: 7471, ggpo: 7477 };
const B = { name: 'B', port: 7464, dll: 7475, ggpo: 7476 };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(`[${new Date().toTimeString().slice(0, 8)}]`, ...a);
fs.mkdirSync(OUT, { recursive: true });

const procs = [];
function run(name, args, env) {
  const out = fs.openSync(path.join(OUT, `${name}.log`), 'w');
  const p = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', out, out], windowsHide: true });
  procs.push(p);
  return p;
}
function cleanup() { for (const p of procs) { try { p.kill(); } catch {} } }
process.on('exit', cleanup);
process.on('SIGINT', () => { log('stopping'); process.exit(0); });

const health = () => new Promise(res => http.get('http://127.0.0.1:7460/health', { timeout: 1500 }, r => res(r.statusCode === 200))
  .on('error', () => res(false)).on('timeout', function () { this.destroy(); res(false); }));

function client(url) {
  const ws = new WebSocket(url);
  const inbox = [];
  let closed = null;
  ws.on('message', d => inbox.push(JSON.parse(d.toString())));
  // a bridge serves one UI: another launcher window/tab on the same port takes the connection over (code 4000)
  ws.on('close', (code, why) => { closed = code === 4000 ? `${url}: taken over by another launcher window or browser tab - close it` : `${url} closed (${code})`; });
  return {
    open: () => new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }),
    send: m => ws.send(JSON.stringify(m)),
    wait: async (pred, ms, what) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (closed) throw new Error(closed);
        const i = inbox.findIndex(m => typeof pred === 'string' ? m.t === pred : pred(m));
        if (i >= 0) return inbox.splice(i, 1)[0];
        await sleep(50);
      }
      throw new Error(`timeout waiting for ${what ?? pred}`);
    },
    close: () => ws.close(),
  };
}

// ---------- start-up ----------
if (await health()) log('lobby server: using the one already running on 7460');
else {
  log('lobby server: starting one on 7460/7461 (accounts in _lab/two-launchers)');
  run('server', ['server/src/index.js'], { SC6_DATA: path.join(OUT, 'server-accounts.json') });
  for (let i = 0; i < 50 && !(await health()); i++) await sleep(200);
  if (!(await health())) { console.error('lobby server did not start - see _lab/two-launchers/server.log'); process.exit(1); }
}
const profiles = path.join(process.env.LOCALAPPDATA ?? OUT, 'SC6Netplay');
run('a', ['bridge/src/launcher.js'], { SC6_LOBBY: LOBBY, SC6_BRIDGE_PORT: String(A.port), SC6_DLL_PORT: String(A.dll),
  SC6_GGPO_PORT: String(A.ggpo), ...(AUTO ? { SC6_NO_EDGE: '1' } : { SC6_PROFILE: path.join(profiles, 'launcher') }) });
// B: the opponent PC. Its fake game copies A's real result.txt so both bridges report the same winner.
const modA = await (async () => {
  for (let i = 0; i < 50; i++) {
    try { return await new Promise((res, rej) => http.get(`http://127.0.0.1:${A.port}/config.json`, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => res(JSON.parse(b).modDir)); }).on('error', rej)); }
    catch { await sleep(200); }
  }
  return null;
})();
if (!modA) { console.error('launcher A did not start - see _lab/two-launchers/a.log'); process.exit(1); }
const procB = run('b', ['bridge/src/launcher.js'], { SC6_LOBBY: LOBBY, SC6_BRIDGE_PORT: String(B.port), SC6_DLL_PORT: String(B.dll),
  SC6_GGPO_PORT: String(B.ggpo), SC6_FAKE_GAME: '1', SC6_MOD_DIR: path.join(OUT, 'opponent-moddir'),
  SC6_FAKE_RESULT_FROM: path.join(modA, 'result.txt'),
  ...(AUTO ? { SC6_NO_EDGE: '1' } : { SC6_PROFILE: path.join(profiles, 'launcher-b') }) });
await sleep(1500);
log(`launcher A (your game): http://127.0.0.1:${A.port}/   mod folder ${modA}`);
log(`launcher B (opponent PC, simulated): http://127.0.0.1:${B.port}/`);

if (!AUTO) {
  log('Manual test: two launcher windows are open. Log in with a DIFFERENT account in each (create one in B if needed),');
  log(`then queue the same mode (Casual > Quick match, or Ranked) in both. A's game comes forward for the battle;`);
  log("B's side is the scripted opponent. Ctrl+C here stops both launchers.");
  await new Promise(() => {});
}

// ---------- automatic run ----------
const accFile = path.join(OUT, 'accounts.json');
const acc = fs.existsSync(accFile) ? JSON.parse(fs.readFileSync(accFile, 'utf8')) : {
  a: { username: 'twolaunch_a', password: 'tl-' + crypto.randomBytes(6).toString('hex') },
  b: { username: 'twolaunch_b', password: 'tl-' + crypto.randomBytes(6).toString('hex') } };
fs.writeFileSync(accFile, JSON.stringify(acc, null, 1));

async function player(side, cfg) {
  const lobby = client(LOBBY); await lobby.open();
  const hello = await lobby.wait('hello', 5000);
  lobby.send({ t: 'login', ...acc[side] });
  let w = await lobby.wait(m => m.t === 'welcome' || m.t === 'error', 5000, 'login');
  if (w.t === 'error') { lobby.send({ t: 'register', ...acc[side] }); w = await lobby.wait('welcome', 5000, 'register'); }
  const bridge = client(`ws://127.0.0.1:${cfg.port}`); await bridge.open();
  return { side, cfg, lobby, bridge, me: w.player, roster: hello.roster };
}
const summary = [];
let rc = 1;
try {
  const pa = await player('a', A), pb = await player('b', B);
  log(`players: ${pa.me.username} (A, real game) vs ${pb.me.username} (B, simulated PC)`);
  log('waiting for game A to be parked on its main menu (up to 150 s)…');
  await pa.bridge.wait(m => m.t === 'game' && m.state === 'ready', 150000, 'game A ready');
  await pb.bridge.wait(m => m.t === 'game' && m.state === 'ready', 10000, 'game B ready');
  const real = pa.roster.filter(c => Number.isInteger(c.gameId) && !c.dlc).map(c => c.id);
  const pick = () => real[crypto.randomInt(real.length)];
  for (const p of [pa, pb]) p.lobby.send({ t: 'mm.queue', mode: MODE });
  const t0 = Date.now();
  const found = await pa.lobby.wait('mm.found', 20000); await pb.lobby.wait('mm.found', 20000);
  for (const p of [pa, pb]) p.lobby.send({ t: 'cs.lock', matchId: found.matchId, charId: pick() });
  const starts = await Promise.all([pa, pb].map(p => p.lobby.wait('match.start', 30000)));
  const st = starts[0];
  const who = side => st.players.find(x => x.side === side);
  log(`match ${st.matchId}: ${who(1).username} (${who(1).char}) vs ${who(2).username} (${who(2).char}), stage ${st.stage ?? '?'}; A is side ${starts[0].side}`);
  [pa, pb].forEach((p, i) => p.bridge.send({ ...starts[i], t: 'start', me: p.me.id, rendezvous: { host: '127.0.0.1', port: 7461 } }));
  for (const p of [pa, pb]) { const peer = await p.lobby.wait('match.peer', 20000); p.bridge.send({ ...peer, t: 'peer' }); }
  for (const p of [pa, pb]) {
    const l = await p.bridge.wait('linked', 25000);
    summary.push(`${p.cfg.name} linked: ping ${l.ping} ms, frame delay ${l.delay}`);
    p.lobby.send({ t: 'match.ready', matchId: st.matchId });
  }
  await pa.bridge.wait('battle', 120000, 'battle on A');
  summary.push(`battle on A ${((Date.now() - t0) / 1000).toFixed(0)} s after matchmaking`);
  if (DISCONNECT) {
    log('battle started on A - in 10 s the opponent PC (launcher B + its game) dies; its lobby login stays online');
    await sleep(10000);
    procB.kill();
    try { execFileSync('taskkill', ['/IM', 'test_ggpo.exe', '/F'], { stdio: 'ignore' }); } catch {}
    const tk = Date.now();
    const lost = await pa.bridge.wait('link-lost', 20000, 'link-lost on A');
    summary.push(`A noticed after ${((Date.now() - tk) / 1000).toFixed(1)} s: ${lost.who} (${lost.reason})`);
    pa.lobby.send({ t: 'match.disconnect', matchId: st.matchId, who: lost.who });      // what A's launcher screen sends
    const res = await pa.lobby.wait('match.result', 40000, 'server decision');
    summary.push(`server after ${((Date.now() - tk) / 1000).toFixed(1)} s: ${res.reason}, winner ${st.players.find(x => x.id === res.winner)?.username ?? 'none'}`);
    const onscreen = execFileSync('python', ['-I', 'tools/game_onscreen.py'], { cwd: ROOT, encoding: 'utf8' }).trim();
    summary.push(`A's game window on screen afterwards: ${onscreen}`);
    rc = (MODE === 'ranked' ? res.reason === 'forfeit' && res.winner === pa.me.id : res.reason === 'no_contest') && onscreen === 'False' ? 0 : 1;
    throw { done: true };
  }
  log('battle started on A - waiting for the result (the scripted opponent fights; you can play side ' + starts[0].side + ')');
  const results = await Promise.all([pa, pb].map(p => p.bridge.wait('result', SECONDS * 1000, `result on ${p.cfg.name}`)));
  [pa, pb].forEach((p, i) => p.lobby.send({ t: 'match.report', matchId: st.matchId, winner: who(results[i].winnerSide).id }));
  const res = await pa.lobby.wait('match.result', 15000);
  summary.push(`results: A says side ${results[0].winnerSide}, B says side ${results[1].winnerSide}; server: ${res.reason}, winner ${st.players.find(x => x.id === res.winner)?.username ?? res.winner}`);
  rc = res.reason === 'reported' && results[0].winnerSide === results[1].winnerSide ? 0 : 1;
} catch (e) {
  if (!e?.done) summary.push('FAILED: ' + e.message);
} finally {
  try {   // the real game's GGPO stats (sc6hook.log next to the mod)
    const stats = fs.readFileSync(path.join(modA, 'sc6hook.log'), 'utf8').split(/\r?\n/).filter(l => l.includes('ggpo: frame='));
    if (stats.length) summary.push('A ' + stats.at(-1).replace(/^\[[^\]]*\]\s*/, '').slice(0, 190));
  } catch {}
  log('---- summary ----'); for (const s of summary) log(s);
  log(rc === 0 ? 'PASS' : 'FAIL', '(logs in _lab/two-launchers)');
  process.exit(rc);
}
