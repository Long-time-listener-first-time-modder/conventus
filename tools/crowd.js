// Crowd load test for a live lobby (docs/design/specs/2026-12-17-live-bots-design.md, approach 3): many light
// lobby-only clients (no bridge, no matches, no reports) doing what idle players do, while the lobby's answer time
// and the server's CPU / memory are measured.
//
//   node tools/crowd.js --lobby-host lobby.example.com [--count 100] [--step 25] [--step-s 60] [--hold-s 120] [--hall] [--chat-pct 10]
//   --hall: everyone in one lobby, "Crowd Hall" (200 fighter seats, the rest join as spectators); client 1 records the
//   hall's chat (_lab/crowd/chat.log, lines per second per stage); at the end everyone chats at once (the burst).
//
// Clients reach the lobby through an SSH tunnel (plink -L 7471:127.0.0.1:7460 root@H, the key loaded in Pageant), so the
// server's per-address limits do not apply. Accounts are named bot_cNNN (removed with the other bot_ accounts).
// It adds --step clients every --step-s seconds up to --count, holds --hold-s, then stops and writes
// _lab/crowd/summary.json. Test only: nothing here ships.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const { VERSION, NETCODE } = await import('file:///' + path.join(ROOT, 'bridge', 'src', 'config.js').replace(/\\/g, '/'));
const OUT = path.join(ROOT, '_lab', 'crowd');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const HOST = opt('--lobby-host', null);
if (!HOST) { console.error('usage: node tools/crowd.js --lobby-host <ip> [--count 100] [--step 25] [--step-s 60] [--hold-s 120]'); process.exit(1); }
const COUNT = Math.min(1000, Number(opt('--count', 100))), STEP = Number(opt('--step', 25));
const STEP_S = Number(opt('--step-s', 60)), HOLD_S = Number(opt('--hold-s', 120));
const HALL = argv.includes('--hall'), CHAT_PCT = Number(opt('--chat-pct', 8));
const PER = Math.max(2, Number(opt('--per', 16)));   // people per small lobby (not --hall)
const MEM_STOP = Number(opt('--mem-stop', 600));        // stop adding clients once the server uses this many MB
const PORT = 7471, LOBBY = `ws://127.0.0.1:${PORT}/ws`;
const PLINK = process.env.SC6_PLINK ?? 'C:\\Program Files\\PuTTY\\plink.exe';
const LINES = ['hi all', 'anyone for casual?', 'gg', 'lag is fine', 'who is up for ranked', 'brb'];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rnd = (a, b) => a + crypto.randomInt(b - a + 1);
fs.mkdirSync(OUT, { recursive: true });

const health = () => new Promise(res => http.get(`http://127.0.0.1:${PORT}/health`, { timeout: 2000 }, r => res(r.statusCode === 200))
  .on('error', () => res(false)).on('timeout', function () { this.destroy(); res(false); }));
const procs = [];
process.on('exit', () => { for (const p of procs) try { p.kill(); } catch {} });

if (await health()) { console.error(`crowd: port ${PORT} is already in use`); process.exit(1); }
procs.push(spawn(PLINK, ['-batch', '-N', '-L', `${PORT}:127.0.0.1:7460`, `root@${HOST}`], { stdio: 'ignore', windowsHide: true }));
for (let i = 0; i < 50 && !(await health()); i++) await sleep(300);
if (!(await health())) { console.error('crowd: the tunnel did not come up (is your key loaded in Pageant?)'); process.exit(1); }

const accFile = path.join(OUT, 'accounts.json');
const acc = fs.existsSync(accFile) ? JSON.parse(fs.readFileSync(accFile, 'utf8')) : {};
const saveAcc = () => fs.writeFileSync(accFile, JSON.stringify(acc, null, 1));

// what was measured, per stage (number of clients wanted)
const st = { rtt: [], errors: {}, drops: 0, online: 0, joinMs: [], chat: [] };
const chatLog = fs.createWriteStream(path.join(OUT, 'chat.log'));
const T0 = Date.now();
const stages = [];
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))]; };

class Client {
  constructor(i) { this.i = i; this.name = `bot_c${String(i + 1).padStart(3, '0')}`; this.password = acc[this.name] ?? 'crowd-' + crypto.randomBytes(6).toString('hex'); this.alive = true; }
  send(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  start() {
    this.t0 = Date.now();
    this.ws = new WebSocket(LOBBY);
    this.ws.on('message', d => { let m; try { m = JSON.parse(d.toString()); } catch { return; } this.on(m); });
    this.ws.on('close', () => { if (this.online) { st.online--; this.online = false; } if (this.alive) { st.drops++; setTimeout(() => this.alive && this.start(), 5000); } });
    this.ws.on('error', () => {});
  }
  on(m) {
    if (m.t === 'lobby.list') st.lobbyCount = m.lobbies?.length ?? 0;
    if (m.t === 'hello') return this.send({ t: acc[this.name] ? 'login' : 'register', username: this.name, password: this.password, version: VERSION, netcode: NETCODE });
    if (m.t === 'error') {
      if (m.re === 'login' && m.code !== 'slow_down') { delete acc[this.name]; return this.send({ t: 'register', username: this.name, password: this.password, version: VERSION, netcode: NETCODE }); }
      if (m.code === 'lobby_full' && !this.lobby) setTimeout(() => this.send({ t: 'lobby.list' }), 1000);   // seats filled meanwhile: look again (then watch)
      const k = `${m.re ?? '?'}:${m.code ?? '?'}`; st.errors[k] = (st.errors[k] ?? 0) + 1; return;
    }
    if (m.t === 'welcome') {
      acc[this.name] = this.password; saveAcc();
      this.online = true; st.online++; st.joinMs.push(Date.now() - this.t0);
      this.send({ t: 'lobby.list' });
      if (!this.looping) { this.looping = true; this.loop(); }
      return;
    }
    if (m.t === 'pong' && Number.isFinite(m.ts)) return void st.rtt.push(Date.now() - m.ts);
    if (m.t === 'lobby.chat' && this.i === 0 && !m.system) { st.chat.push(Date.now()); chatLog.write(`${((Date.now() - T0) / 1000).toFixed(1)}s ${m.name}: ${m.text}\n`); return; }
    if (m.t === 'lobby.list' && !this.lobby && HALL) {
      const hall = (m.lobbies ?? []).find(l => l.name === 'Crowd Hall');
      if (hall) this.send({ t: 'lobby.join', lobbyId: hall.id, spectate: hall.players >= hall.maxPlayers || undefined });
      else if (this.i === 0) this.send({ t: 'lobby.create', name: 'Crowd Hall', maxPlayers: 50 });
      else setTimeout(() => this.send({ t: 'lobby.list' }), 2000);
      return;
    }
    if (m.t === 'lobby.list' && !this.lobby) {
      const rooms = (m.lobbies ?? []).filter(l => /^Crowd \d+$/.test(l.name) && (l.players ?? 0) < Math.min(l.maxPlayers ?? PER, PER));
      if (this.i % PER === 0) this.send({ t: 'lobby.create', name: `Crowd ${this.i / PER + 1}`, maxPlayers: PER });
      else if (rooms.length) this.send({ t: 'lobby.join', lobbyId: rooms[crypto.randomInt(rooms.length)].id });
      else setTimeout(() => !this.lobby && this.send({ t: 'lobby.list' }), 2000);
      return;
    }
    if (m.t === 'lobby.state') { this.lobby = m.lobby ?? m; return; }
    if (m.t === 'lobby.left') { this.lobby = null; }
  }
  async loop() {
    while (this.alive) {
      await sleep(rnd(3000, 8000));
      if (!this.online) continue;
      const r = crypto.randomInt(100);
      if (r < 35) this.send({ t: 'ping', ts: Date.now() });
      else if (r < 50) this.send({ t: 'lobby.list' });
      else if (r < 62) this.send({ t: 'leaderboard', ladder: 'purist' });
      else if (r < 72) this.send({ t: 'tn.list' });
      else if (r >= 100 - CHAT_PCT && this.lobby) this.send({ t: 'lobby.chat', text: LINES[crypto.randomInt(LINES.length)] + ' #' + this.i });
      else if (r < 80 && this.lobby) this.send({ t: 'lobby.chat', text: LINES[crypto.randomInt(LINES.length)] });
      else if (r < 90 && this.lobby) this.send({ t: 'lobby.looking', on: crypto.randomInt(2) === 1 });
      else this.send({ t: 'ping', ts: Date.now() });
    }
  }
  stop() { this.alive = false; try { this.ws.close(); } catch {} }
}

// the server's CPU % and memory (MB), read over SSH
const serverLoad = () => new Promise(res => execFile(PLINK, ['-batch', `root@${HOST}`, 'ps -o %cpu=,rss= -p "$(pgrep -f /opt/sc6netplay | head -1)"; cat /proc/loadavg'],
  { timeout: 15000, windowsHide: true }, (e, out) => {
    const l = String(out ?? '').trim().split('\n');
    const [cpu, rss] = (l[0] ?? '').trim().split(/\s+/).map(Number);
    res({ cpu, memMB: Math.round(rss / 1024), load: (l[1] ?? '').split(' ')[0] });
  }));

async function measure(want, seconds) {
  st.rtt = []; st.errors = {}; st.chat = [];
  const loads = [];
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) { await sleep(Math.min(20000, end - Date.now())); loads.push(await serverLoad()); }
  const s = { clients: want, online: st.online, lobbies: st.lobbyCount, drops: st.drops, pingN: st.rtt.length, p50: pct(st.rtt, 50), p95: pct(st.rtt, 95), max: pct(st.rtt, 100),
    errors: { ...st.errors }, chatPerS: chatRate(st.chat, seconds), chatPeak1s: chatPeak(st.chat), serverCpu: Math.max(...loads.map(x => x.cpu || 0)), serverMemMB: Math.max(...loads.map(x => x.memMB || 0)), load: loads.at(-1)?.load };
  stages.push(s);
  console.log(`crowd: chat ${s.chatPerS} lines/s, peak ${s.chatPeak1s} in one second`);
  console.log(`crowd: ${s.online}/${want} online, ${s.lobbies} lobbies  ping p50 ${s.p50} ms p95 ${s.p95} ms max ${s.max} ms (${s.pingN})  server cpu ${s.serverCpu}% mem ${s.serverMemMB} MB load ${s.load}  drops ${s.drops}  errors ${JSON.stringify(s.errors)}`);
}

const chatRate = (a, sec) => Math.round(a.length / sec * 10) / 10;
const chatPeak = a => { const b = {}; for (const t of a) b[Math.floor(t / 1000)] = (b[Math.floor(t / 1000)] ?? 0) + 1; return Math.max(0, ...Object.values(b)); };
const clients = [];
console.log(`crowd: up to ${COUNT} clients on ${HOST} (+${STEP} every ${STEP_S} s, hold ${HOLD_S} s)`);
await measure(0, 20);                      // the baseline: the bots only
for (let n = STEP; n <= COUNT; n += STEP) {
  while (clients.length < n) { const c = new Client(clients.length); clients.push(c); c.start(); await sleep(150); }
  await measure(n, n === COUNT ? HOLD_S : STEP_S);
  const last = stages.at(-1);
  if (last.serverMemMB >= MEM_STOP || (last.p95 ?? 0) > 3000) { console.log(`crowd: stopping at ${n} (server ${last.serverMemMB} MB, p95 ${last.p95} ms)`); break; }
}
if (HALL) {   // the burst: everyone says something within two seconds
  st.chat = []; st.errors = {};
  chatLog.write('--- burst: everyone chats at once ---\n');
  for (const c of clients) setTimeout(() => c.lobby && c.send({ t: 'lobby.chat', text: 'BURST ' + LINES[crypto.randomInt(LINES.length)] + ' #' + c.i }), crypto.randomInt(2000));
  await sleep(15000);
  const b = { burst: true, clients: clients.length, delivered: st.chat.length, seconds: st.chat.length ? (Math.max(...st.chat) - Math.min(...st.chat)) / 1000 : 0, peak1s: chatPeak(st.chat), errors: { ...st.errors } };
  stages.push(b);
  console.log(`crowd: burst ${b.delivered}/${b.clients} lines seen by the recorder over ${b.seconds} s, peak ${b.peak1s}/s, errors ${JSON.stringify(b.errors)}`);
}
for (const c of clients) c.stop();
fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ host: HOST, joinMsP50: pct(st.joinMs, 50), joinMsP95: pct(st.joinMs, 95), stages }, null, 1));
console.log(`crowd: done, summary in _lab/crowd/summary.json (join p50 ${pct(st.joinMs, 50)} ms, p95 ${pct(st.joinMs, 95)} ms)`);
await sleep(1000);
process.exit(0);
