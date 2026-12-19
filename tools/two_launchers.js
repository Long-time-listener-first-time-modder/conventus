// Two launchers on one PC: a real match between launcher A (this PC's SOULCALIBUR VI) and launcher B (a simulated
// opponent PC: FakeGame + the scripted GGPO peer, bridge/src/fakegame.js). Lobby server, matchmaking, character
// select, rendezvous + UDP link between the two bridges and GGPO across that link are all real.
//
//   node tools/two_launchers.js            manual: two launcher windows (A = your game, B = the opponent PC);
//                                           log in with two different accounts, queue Casual/Ranked in both. Ctrl+C ends.
//   node tools/two_launchers.js --auto [--mode casual|ranked] [--ladder purist|nhb] [--lobby-port 7460] [--seconds 300]
//                                  [--creation <i>[,<j>]]   A plays this PC's created fighter i, B created fighter j
//                                           (default: i too); the game must have listed them (main menu once)
//                                           automatic: this script plays both UIs over the lobby/bridge protocol,
//                                           checks link, battle start and the reported result, prints a summary.
//
// Uses the lobby server on 7460/7461 if one runs (the UI's rendezvous port is fixed at 7461), else starts one with
// its own accounts file. Logs: _lab/two-launchers/{server,a,b}.log; test accounts: _lab/two-launchers/accounts.json.
import fs from 'node:fs';
import dgram from 'node:dgram';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { VERSION, NETCODE } from '../bridge/src/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const OUT = path.join(ROOT, '_lab', 'two-launchers');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const AUTO = argv.includes('--auto') || argv.includes('--disconnect') || argv.includes('--overlay');
const DISCONNECT = argv.includes('--disconnect');
// --overlay: after match 1, the after-battle overlay rounds (overlayRounds below), fully automatic
const OVERLAY = argv.includes('--overlay');
const MODE = opt('--mode', 'casual');
const LADDER = opt('--ladder', 'purist');          // ranked: purist | nhb (Purist / No Holds Barred ranked)
const LOBBY_PORT = Number(opt('--lobby-port', 7460)), RDV_PORT = LOBBY_PORT + 1;   // a private lobby next to a running one
// --lobby-host <ip>: play through a lobby on another machine (e.g. the public one); it must already run there
const LOBBY_HOST = opt('--lobby-host', '127.0.0.1');
const SECONDS = Number(opt('--seconds', 300));
// --netsim delay,jitter,loss: fake long-distance network on both bridges' peer UDP (one-way ms, +/- ms, % loss), e.g. 150,20,2
const NETSIM = opt('--netsim', null);
const SIM_ENV = NETSIM ? { SC6_HARNESS: '1', SC6_NETSIM: NETSIM } : {};
const CHAR = opt('--char', null);
// --creation i[,j]: Character Creation fighters (the index in the game's list) for A and B; both come from this PC's
// game (A's bridge serves them), B's is relayed like a real opponent's
const CREATION = opt('--creation', null)?.split(',').map(Number);                   // both sides play this fighter (e.g. --char haohmaru), screenshot in battle
const LOBBY = `ws://${LOBBY_HOST}:${LOBBY_PORT}/ws`;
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

// --overlay: after match 1 the launcher's own overlay replaces the game's after-battle menu. The harness plays both
// players' controllers - A through the DLL's virtual pad (sc6hook_pad.txt; the overlay reads it while it captures the
// pad), B through PAD packets to B's bridge - and both launcher UIs (lobby messages). Rounds: Rematch A first, B first,
// A first (ranked: the 4th match is friendly), B first; a stage change (A, the loser, picks); a character change (B picks); then
// nobody chooses and the 30 s countdown sends both to search. Screen grabs (overlay included): _lab/shots/ovl_*.png.
async function overlayRounds(pa, pb, st, who) {
  const ue4ssLog = () => { try { return fs.readFileSync(path.join(modA, '..', '..', 'UE4SS.log'), 'utf8'); } catch { return ''; } };
  const BTN = { up: 1, down: 2, left: 3, right: 4, a: 5, b: 6 };
  const PADNAME = { up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', a: 'A', b: 'B' };
  const udp = dgram.createSocket('udp4');
  await new Promise(r => udp.bind(0, '127.0.0.1', r));
  let seq = 1900000000;
  const pressA = async (...btns) => {
    fs.writeFileSync(path.join(modA, 'sc6hook_pad.txt'), `seq=${++seq} on\nwait 100\n` + btns.map(b => `0 ${PADNAME[b]} 120\nwait 150\n`).join(''));
    await sleep(400 + 300 * btns.length);
  };
  const holdToward = side => fs.writeFileSync(path.join(modA, 'sc6hook_pad.txt'), `seq=${++seq} on
wait 100
0 ${side === 2 ? 'LEFT' : 'RIGHT'} 600000
`);
  const pressB = async (...btns) => { for (const b of btns) { udp.send(Buffer.from([0x53, 0x36, 1, 3, BTN[b]]), B.dll, '127.0.0.1'); await sleep(80); } };
  const grab = name => { try { execFileSync('python', ['-I', '-c', `import sys; sys.path.insert(0, 'tools'); import autorun as A; A.shot('${name}')`], { cwd: ROOT, stdio: 'ignore' }); return `_lab/shots/${name}.png`; } catch { return 'none'; } };
  let matchId = st.matchId, start = st, ok = true;
  const startsFor = { a: null, b: null };
  // what the launcher UI does: pb-done -> match.rematch (after the result is in), then match.rematched -> rematch-go / start
  const agree = async (expect) => {
    const [da, db] = await Promise.all([pa, pb].map(p => p.bridge.wait('pb-done', 60000, `pb-done on ${p.cfg.name}`)));
    if (da.result !== expect || db.result !== expect) throw new Error(`overlay outcome ${da.result}/${db.result}, expected ${expect}`);
    const sendReq = (p, d) => {
      const me = start.players.find(x => x.id === p.me.id), opp = start.players.find(x => x.id !== p.me.id);
      p.lobby.send(d.result === 'change'
        ? { t: 'match.rematch', matchId, kind: 'change', setup: { stage: d.setup.stage, picks: { [me.id]: d.setup.me, [opp.id]: d.setup.opp } } }
        : { t: 'match.rematch', matchId, kind: 'same' });
    };
    sendReq(pa, da); sendReq(pb, db);
    const [ra, rb] = [await pa.lobby.wait('match.rematched', 15000, 'match.rematched A'), await pb.lobby.wait('match.rematched', 5000, 'match.rematched B')];
    matchId = ra.matchId;
    if (expect === 'rematch') { for (const p of [pa, pb]) p.bridge.send({ t: 'rematch-go', matchId }); holdToward(ra.side); return ra; }
    for (const [p, r] of [[pa, ra], [pb, rb]]) {
      startsFor[p.side] = { ...r, t: 'start', me: p.me.id, seriesId: st.matchId, rendezvous: { host: LOBBY_HOST, port: RDV_PORT } };
      p.bridge.send(startsFor[p.side]);
    }
    start = { ...ra, players: ra.players };
    for (const p of [pa, pb]) { const peer = await p.lobby.wait('match.peer', 30000, 'match.peer'); p.bridge.send({ ...peer, t: 'peer' }); }
    for (const p of [pa, pb]) await p.bridge.wait('linked', 30000, `linked ${p.cfg.name}`);
    await pa.bridge.wait('battle', 120000, 'battle on A after the reload');
    holdToward(ra.side);
    return ra;
  };
  const fight = async (label) => {
    const results = await Promise.all([pa, pb].map(p => p.bridge.wait('result', SECONDS * 1000, `result on ${p.cfg.name} (${label})`)));
    fs.writeFileSync(path.join(modA, 'sc6hook_pad.txt'), `seq=${++seq} on
wait 50
`);   // A lets go of forward
    [pa, pb].forEach((p, i) => p.lobby.send({ t: 'match.report', matchId, winner: start.players.find(x => x.side === results[i].winnerSide).id }));
    const res = await pa.lobby.wait('match.result', 15000, 'match.result');
    await Promise.all([pa, pb].map(p => p.bridge.wait('pb-open', 15000, `overlay open on ${p.cfg.name}`)));
    await sleep(1500);
    return res;
  };
  // match 1's result is in: both overlays are open
  await Promise.all([pa, pb].map(p => p.bridge.wait('pb-open', 15000, `overlay open on ${p.cfg.name}`)));
  await sleep(1500);
  summary.push(`overlay after match 1: ${grab('ovl_open')}`);
  // the menu runs top to bottom: Rematch / Ready, Change character, Change stage, Leave (up/down; a pick is also the ready)
  // the keyboard drives the overlay, not the game: Down x2, Enter (stage list), Esc (back), Up x2 (back on Rematch)
  const aLog = () => { try { return fs.readFileSync(path.join(OUT, 'a.log'), 'utf8'); } catch { return ''; } };
  const kStart = aLog().length;
  let kOut = '';
  try { kOut = execFileSync('python', ['-I', 'tools/keys.py', 'DOWN', 'DOWN', 'RETURN'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch (e) { kOut = 'keys.py failed: ' + (e.stdout ?? e.message); }
  await sleep(500);
  const kPic = grab('ovl_keys_stagelist');
  try { execFileSync('python', ['-I', 'tools/keys.py', 'ESCAPE', 'UP', 'UP'], { cwd: ROOT, encoding: 'utf8' }); } catch {}
  await sleep(500);
  const kl = aLog().slice(kStart);
  const keysOk = /overlay down -> main cursor 2/.test(kl) && /overlay a -> stage/.test(kl) && /overlay b -> main cursor 2/.test(kl) && /overlay up -> main cursor 0/.test(kl);
  summary.push(`keyboard (Down x2, Enter, Esc, Up x2) drives the overlay: ${keysOk} (${kOut}); stage list ${kPic}`);
  if (!keysOk) ok = false;
  for (const [n, bFirst] of [[1, false], [2, true], [3, false], [4, true]]) {
    const logStart = ue4ssLog().length;
    if (bFirst) { await pressB('a'); await sleep(1500); await pressA('a'); } else { await pressA('a'); await sleep(1500); await pressB('a'); }
    const re = await agree('rematch');
    await sleep(15000);
    const pic = grab(`ovl_rematch${n}`);
    const res = await fight(`rematch ${n}`);
    const ul = ue4ssLog().slice(logStart);
    const restarted = /restart: OnRestart/.test(ul);
    const friendlyOk = MODE !== 'ranked' || (n >= 3 ? res.friendly === true && re.rated === false : !res.friendly && re.rated === true);
    summary.push(`rematch ${n} (${bFirst ? 'B' : 'A'} first, ${res.friendly ? 'friendly' : 'rated'}${friendlyOk ? '' : ' - WRONG'}): in-place restart ${restarted}; server ${res.reason}; screen ${pic}`);
    if (!restarted || !friendlyOk || res.reason !== 'reported') ok = false;
  }
  // stage change: only the loser may (A: the scripted B always wins); A picks the next stage (that readies A); B presses Ready
  await pressA('down', 'down', 'a', 'down', 'a');
  await sleep(500);
  summary.push(`stage picked by A: ${grab('ovl_stage_pick')}`);
  await pressB('a');
  const rs = await agree('change');
  await sleep(15000);
  summary.push(`stage change -> ${rs.stage}: battle loaded; screen ${grab('ovl_stage_fight')}`);
  await fight('stage change');
  // character change: B opens Change character and picks the next fighter (that readies B); A presses Ready
  await pressB('down', 'a', 'down', 'a');
  await pressA('a');
  const rc2 = await agree('change');
  await sleep(15000);
  summary.push(`character change -> ${rc2.players.map(p => p.char).join(' vs ')}: battle loaded; screen ${grab('ovl_chars_fight')}`);
  await fight('character change');
  // nobody chooses: the countdown ends the series on both
  const ea = await pa.bridge.wait('series-end', 40000, 'countdown on A'), eb = await pb.bridge.wait('series-end', 5000, 'countdown on B');
  summary.push(`countdown: A ${ea.who}/${ea.reason}, B ${eb.who}/${eb.reason}`);
  if (ea.reason !== 'timeout' || eb.reason !== 'timeout') ok = false;
  fs.writeFileSync(path.join(modA, 'sc6hook_pad.txt'), `seq=${++seq} off\n`);
  udp.close();
  return ok ? 0 : 1;
}

process.on('SIGINT', () => { log('stopping'); process.exit(0); });

const health = () => new Promise(res => http.get(`http://${LOBBY_HOST}:${LOBBY_PORT}/health`, { timeout: 1500 }, r => res(r.statusCode === 200))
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
    inbox,
    close: () => ws.close(),
  };
}

// ---------- start-up ----------
if (await health()) log(`lobby server: using the one already running on ${LOBBY_HOST}:${LOBBY_PORT}`);
else if (LOBBY_HOST !== '127.0.0.1') { console.error(`no lobby answers on ${LOBBY_HOST}:${LOBBY_PORT}`); process.exit(1); }
else {
  log(`lobby server: starting one on ${LOBBY_PORT}/${RDV_PORT} (accounts in _lab/two-launchers)`);
  run('server', ['server/src/index.js', '--port', String(LOBBY_PORT), '--udp-port', String(RDV_PORT)], { SC6_DATA: path.join(OUT, 'server-accounts.json') });
  for (let i = 0; i < 50 && !(await health()); i++) await sleep(200);
  if (!(await health())) { console.error('lobby server did not start - see _lab/two-launchers/server.log'); process.exit(1); }
}
const profiles = path.join(process.env.LOCALAPPDATA ?? OUT, 'SC6Netplay');
run('a', ['bridge/src/launcher.js'], { SC6_LOBBY: LOBBY, SC6_BRIDGE_PORT: String(A.port), SC6_DLL_PORT: String(A.dll),
  SC6_GGPO_PORT: String(A.ggpo), ...SIM_ENV, ...(AUTO ? { SC6_NO_EDGE: '1' } : { SC6_PROFILE: path.join(profiles, 'launcher') }) });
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
  SC6_GGPO_PORT: String(B.ggpo), ...SIM_ENV, SC6_FAKE_GAME: '1', SC6_MOD_DIR: path.join(OUT, 'opponent-moddir'),
  SC6_FAKE_RESULT_FROM: path.join(modA, 'result.txt'), SC6_PEER_CHASE: '1',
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
  const build = { version: VERSION, netcode: NETCODE };   // as the launcher does: the lobby matches no one without them (version guard)
  lobby.send({ t: 'login', ...acc[side], ...build });
  let w = await lobby.wait(m => m.t === 'welcome' || m.t === 'error', 5000, 'login');
  for (let i = 0; w.t === 'error' && i < 3; i++) {
    lobby.send({ t: 'register', ...acc[side], ...build });
    w = await lobby.wait(m => m.t === 'welcome' || m.t === 'error', 5000, 'register');
    if (w.t === 'error' && w.code === 'name_taken') {     // another run registered this name on a shared lobby: new name
      acc[side].username = `twolaunch_${side}${crypto.randomBytes(2).toString('hex')}`;
      fs.writeFileSync(accFile, JSON.stringify(acc, null, 1));
    }
  }
  if (w.t !== 'welcome') throw new Error(`register failed: ${w.code || w.t}`);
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
  if (CREATION) {   // the mod exports the creations a moment after the main menu: wait for the list (up to 60 s)
    const need = Math.max(...CREATION);
    for (let i = 0; ; i++) {
      const n = await new Promise(res => http.get(`http://127.0.0.1:${A.port}/creations.json`, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b).length); } catch { res(0); } }); }).on('error', () => res(0)));
      if (n > need) { log(`game A listed ${n} created fighter(s)`); break; }
      if (i >= 60) throw new Error(`game A listed ${n} created fighter(s); --creation needs index ${need}`);
      await sleep(1000);
    }
  }
  // never Talim in automatic fights (the user's rule); nor Zasalamel, whose "next fighter" in the overlay's character
  // change round (overlayRounds) is Talim
  const real = pa.roster.filter(c => Number.isInteger(c.gameId) && !c.dlc && !['talim', 'zasalamel'].includes(c.id) && !(MODE === 'ranked' && LADDER === 'purist' && c.id === 'inferno')).map(c => c.id);
  const pick = () => CHAR ?? real[crypto.randomInt(real.length)];
  for (const p of [pa, pb]) p.lobby.send({ t: 'mm.queue', mode: MODE, ...(MODE === 'ranked' ? { ladder: LADDER, owned: [] } : {}), ctype: 'wired', hubRtt: 1 });
  const t0 = Date.now();
  if (MODE === 'ranked') {
    // what the launcher UI does in ranked: wait in Training (A: the real game), relay the test link, accept the offer
    pa.bridge.send({ t: 'ranked-search' });
    // the server reuses a test link measured in the last 10 minutes: then the offer comes without a new probe
    const first = await pa.lobby.wait(m => m.t === 'mm.probe' || m.t === 'mm.offer', 30000, 'mm.probe or mm.offer');
    if (first.t === 'mm.offer') { pa.lobby.inbox.unshift(first); log('ranked: test link reused (measured in the last 10 min)'); }
    else {
      pa.lobby.inbox.unshift(first);
      for (const p of [pa, pb]) {
        const pr = await p.lobby.wait('mm.probe', 30000, 'mm.probe');
        p.bridge.send({ ...pr, t: 'probe', me: p.me.id, rendezvous: { host: LOBBY_HOST, port: RDV_PORT } });
      }
      for (const p of [pa, pb]) {
        const r = await p.bridge.wait('probe_result', 15000, 'probe_result');
        log(`${p.side}: test link ${r.failed ? 'FAILED' : `${r.ping} ms, lost ${r.lost}`}`);
        p.lobby.send({ ...r, t: 'mm.probe_result' });
      }
    }
    for (const p of [pa, pb]) {
      const o = await p.lobby.wait('mm.offer', 15000, 'mm.offer');
      if (p === pa) { pa.bridge.send({ ...o, t: 'offer' }); await sleep(2500); pa.bridge.send({ t: 'offer-answered', offerId: o.offerId, accept: true }); }
      p.lobby.send({ t: 'mm.answer', offerId: o.offerId, accept: true });
    }
    log(`ranked: both accepted (${Math.round((Date.now() - t0) / 1000)} s after queueing); A waited in Training`);
  }
  const found = await pa.lobby.wait('mm.found', 120000, 'mm.found (ranked widens its rating window over time)'); await pb.lobby.wait('mm.found', 20000);
  if (CREATION) {
    const getJson = url => new Promise((res, rej) => http.get(url, r => { let b = ''; r.on('data', d => b += d); r.on('end', () => r.statusCode === 200 ? res(JSON.parse(b)) : rej(new Error(`${url}: ${r.statusCode}`))); }).on('error', rej));
    for (const [k, p] of [pa, pb].entries()) {
      const c = await getJson(`http://127.0.0.1:${A.port}/creations/${CREATION[k] ?? CREATION[0]}.json`);
      log(`${p.cfg.name}: created fighter ${c.name} (style ${c.style}, ${c.data.length} chars packed${c.thumb ? ', with picture' : ''})`);
      if (c.thumb) p.lobby.send({ t: 'cs.thumb', matchId: found.matchId, png: c.thumb });
      p.lobby.send({ t: 'cs.lock', matchId: found.matchId, charId: 'creation', creation: { name: c.name, data: c.data }, owned: [] });
    }
  } else for (const p of [pa, pb]) p.lobby.send({ t: 'cs.lock', matchId: found.matchId, charId: pick() });
  const starts = await Promise.all([pa, pb].map(p => p.lobby.wait('match.start', 30000)));
  const st = starts[0];
  const who = side => st.players.find(x => x.side === side);
  log(`match ${st.matchId}: ${who(1).username} (${who(1).char}) vs ${who(2).username} (${who(2).char}), stage ${st.stage ?? '?'}; A is side ${starts[0].side}`);
  [pa, pb].forEach((p, i) => p.bridge.send({ ...starts[i], t: 'start', me: p.me.id, rendezvous: { host: LOBBY_HOST, port: RDV_PORT } }));
  for (const p of [pa, pb]) { const peer = await p.lobby.wait('match.peer', 20000); p.bridge.send({ ...peer, t: 'peer' }); }
  for (const p of [pa, pb]) {
    const l = await p.bridge.wait('linked', 25000);
    summary.push(`${p.cfg.name} linked: ping ${l.ping} ms, frame delay ${l.delay}`);
    p.lobby.send({ t: 'match.ready', matchId: st.matchId });
  }
  await pa.bridge.wait('battle', 120000, 'battle on A');
  summary.push(`battle on A ${((Date.now() - t0) / 1000).toFixed(0)} s after matchmaking`);
  if (CREATION) {   // the mod built both created fighters on A (sc6hook_creation_built.txt: <side> <hex> ok|differs|refused|none)
    await sleep(9000);
    const built = (() => { try { return fs.readFileSync(path.join(modA, 'sc6hook_creation_built.txt'), 'utf8').trim().split(/\r?\n/); } catch { return []; } })();
    summary.push(`A built: ${built.join(' | ') || 'nothing'}`);
    if (built.filter(l => / ok\b/.test(l)).length < 2) summary.push('FAILED: a created fighter was not built on A');
    // the intro (9 s), then the fight with its HUD nameplates (25 s, 40 s)
    for (const [name, wait] of [['creation_battle', 0], ['creation_hud1', 16000], ['creation_hud2', 15000]]) {
      await sleep(wait);
      try { execFileSync('python', ['-I', '-c', `import sys; sys.path.insert(0, 'tools'); import autorun as A; A.shot('${name}')`], { cwd: ROOT, stdio: 'ignore' }); summary.push(`screenshot: _lab/shots/${name}.png`); } catch { summary.push(`screenshot ${name} failed`); }
    }
  }
  if (CHAR) { await sleep(9000); try { execFileSync('python', ['-I', '-c', `import sys; sys.path.insert(0, 'tools'); import autorun as A; A.shot('char_${CHAR}')`], { cwd: ROOT, stdio: 'ignore' }); summary.push(`screenshot: _lab/shots/char_${CHAR}.png`); } catch { summary.push('screenshot failed'); } }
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
  if (OVERLAY) fs.writeFileSync(path.join(modA, 'sc6hook_pad.txt'), `seq=1899999999 on
wait 100
0 ${starts[0].side === 2 ? 'LEFT' : 'RIGHT'} 600000
`);
  log('battle started on A - waiting for the result (the scripted opponent fights; you can play side ' + starts[0].side + ')');
  const results = await Promise.all([pa, pb].map(p => p.bridge.wait('result', SECONDS * 1000, `result on ${p.cfg.name}`)));
  [pa, pb].forEach((p, i) => p.lobby.send({ t: 'match.report', matchId: st.matchId, winner: who(results[i].winnerSide).id }));
  const res = await pa.lobby.wait('match.result', 15000);
  summary.push(`results: A says side ${results[0].winnerSide}, B says side ${results[1].winnerSide}; server: ${res.reason}, winner ${st.players.find(x => x.id === res.winner)?.username ?? res.winner}`);
  rc = res.reason === 'reported' && results[0].winnerSide === results[1].winnerSide && !summary.some(x => x.startsWith('FAILED')) ? 0 : 1;
  if (OVERLAY && rc === 0) { rc = 1; rc = await overlayRounds(pa, pb, st, who); }
} catch (e) {
  if (!e?.done) summary.push('FAILED: ' + e.message);
} finally {
  try {   // the real game's GGPO stats (sc6hook.log next to the mod)
    const stats = fs.readFileSync(path.join(modA, 'sc6hook.log'), 'utf8').split(/\r?\n/).filter(l => l.includes('ggpo: frame='));
    if (stats.length) summary.push('A ' + stats.at(-1).replace(/^\[[^\]]*\]\s*/, '').slice(0, 190));
  } catch {}
  if (NETSIM) summary.unshift(`netsim ${NETSIM} (one-way delay ms, jitter ms, loss %) on both sides`);
  log('---- summary ----'); for (const s of summary) log(s);
  log(rc === 0 ? 'PASS' : 'FAIL', '(logs in _lab/two-launchers)');
  process.exit(rc);
}
