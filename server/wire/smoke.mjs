// SPDX-License-Identifier: MIT
// Over-the-wire smoke test for a lobby server (Node or Rust): real WebSocket, UDP and HTTP.
//   node server/wire/smoke.mjs <command...>       starts the server itself on ports 17460/17461 with a temp accounts file
//   e.g. node server/wire/smoke.mjs node server/src/index.js
//        node server/wire/smoke.mjs rust-server/target/release/conventus-server.exe
// Prints one line per check and exits 1 on any failure.
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import WebSocket from 'ws';

const PORT = 17460, UDP = 17461, HTTP = `http://127.0.0.1:${PORT}`, WS = `ws://127.0.0.1:${PORT}/ws`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6-smoke-'));
const [cmd, ...args] = process.argv.slice(2);
const srv = spawn(cmd, args, { env: { ...process.env, SC6_PORT: String(PORT), SC6_UDP_PORT: String(UDP), SC6_DATA: path.join(tmp, 'accounts.json'), SC6_REPORTS: path.join(tmp, 'reports') }, stdio: ['ignore', 'pipe', 'pipe'] });
let srvLog = '';
srv.stdout.on('data', d => { srvLog += d; }); srv.stderr.on('data', d => { srvLog += d; });

let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} - ${name}${ok ? '' : ' ' + extra}`); if (!ok) failed++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitHealth() {
  for (let i = 0; i < 100; i++) { try { const r = await fetch(`${HTTP}/health`); if (r.ok) return r; } catch {} await sleep(100); }
  throw new Error('server did not start:\n' + srvLog);
}

function client() {
  const ws = new WebSocket(WS), inbox = [], waiters = [];
  ws.on('message', d => {
    const m = JSON.parse(d.toString()); inbox.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  });
  const c = {
    ws, inbox,
    open: () => new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }),
    send: m => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    next: (t, ms = 3000) => {
      const have = inbox.find(m => m.t === t && !m._seen);
      if (have) { have._seen = true; return Promise.resolve(have); }
      return new Promise((res, rej) => {
        const w = { pred: m => m.t === t && !m._seen, res: m => { m._seen = true; clearTimeout(timer); res(m); } };
        const timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error(`no ${t} within ${ms} ms`)); }, ms);
        waiters.push(w);
      });
    },
    close: () => ws.close(),
  };
  return c;
}

function udpClient() {
  const s = dgram.createSocket('udp4'), got = [];
  s.on('message', b => got.push(JSON.parse(b.toString())));
  return { s, got, send: obj => s.send(Buffer.from(JSON.stringify(obj)), UDP, '127.0.0.1'), bind: () => new Promise(r => s.bind(0, '127.0.0.1', r)) };
}

try {
  const h = await (await waitHealth()).json();
  check('/health', h.ok === true && h.online === 0, JSON.stringify(h));
  const home = await fetch(`${HTTP}/`);
  check('GET / serves the UI', home.status === 200 && (await home.text()).includes('<html') && home.headers.get('content-type').startsWith('text/html'));
  check('GET /nope.js is 404', (await fetch(`${HTTP}/nope.js`)).status === 404);
  check('GET /../server/package.json stays inside the UI', (await fetch(`${HTTP}/../server/package.json`)).status === 404);

  const a = client(), b = client();
  await Promise.all([a.open(), b.open()]);
  check('hello with roster', (await a.next('hello')).roster?.length === 29);
  a.send({ t: 'lobby.list' });
  check('not logged in -> error', (await a.next('error')).code === 'not_logged_in');
  const sfx = Math.random().toString(36).slice(2, 8);
  a.send({ t: 'register', username: `smA_${sfx}`, password: 'hunter22' });
  b.send({ t: 'register', username: `smB_${sfx}`, password: 'hunter22' });
  const wa = await a.next('welcome'), wb = await b.next('welcome');
  check('register -> welcome with SC6 id', /^SC6-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(wa.player.id) && wa.player.pw === undefined);

  // malformed frames never kill the connection
  a.send('not json'); a.send('[]'); a.send('{"t":5}'); a.send({ t: 'no.such' });
  check('unknown message -> error unknown', (await a.next('error')).code === 'unknown');
  a.send({ t: 'ping', ts: 42 });
  check('ping -> pong after junk', (await a.next('pong')).ts === 42);

  // same account on a second connection kicks the first
  const a2 = client(); await a2.open(); await a2.next('hello');
  a2.send({ t: 'login', username: `SMA_${sfx}`, password: 'hunter22' });
  await a2.next('welcome');
  check('second login kicks the first connection', !!(await a.next('kicked')));
  a.close();
  const A = a2;
  const h2 = await (await fetch(`${HTTP}/health`)).json();
  check('/health counts online players', h2.online === 2, JSON.stringify(h2));

  // casual match through to the UDP rendezvous
  A.send({ t: 'mm.queue', mode: 'casual' }); b.send({ t: 'mm.queue', mode: 'casual' });
  const fa = await A.next('mm.found', 4000), fb = await b.next('mm.found', 4000);
  check('casual queue -> mm.found for both', fa.matchId === fb.matchId && fa.side + fb.side === 3);
  A.send({ t: 'cs.lock', matchId: fa.matchId, charId: 'random' }); b.send({ t: 'cs.lock', matchId: fa.matchId, charId: 'kilik' });
  const sa = await A.next('match.start'), sb = await b.next('match.start');
  check('match.start with keys and resolved chars', !!sa.key && sa.players.every(p => p.char && p.char !== 'random'));
  const ua = udpClient(), ub = udpClient(); await ua.bind(); await ub.bind();
  ua.send({ matchId: fa.matchId, playerId: wa.player.id, key: sa.key, local: { ip: '10.0.0.1', port: 1 } });
  ub.send({ matchId: fa.matchId, playerId: wb.player.id, key: sb.key });
  const pa = await A.next('match.peer'), pb = await b.next('match.peer');
  await sleep(200);
  check('UDP rendezvous -> match.peer over WS', pa.peerId === wb.player.id && pb.peerId === wa.player.id && pb.peer.local?.ip === '10.0.0.1');
  check('UDP rv.ack + match.peer over UDP', ua.got.some(m => m.t === 'rv.ack') && ua.got.some(m => m.t === 'match.peer' && m.peerId === wb.player.id));
  ua.send({ matchId: fa.matchId, playerId: wa.player.id, key: 'wrong' });
  ua.s.send(Buffer.alloc(2000, 32), UDP, '127.0.0.1');
  A.send({ t: 'match.ready', matchId: fa.matchId }); b.send({ t: 'match.ready', matchId: fa.matchId });
  await A.next('match.playing');
  A.send({ t: 'match.report', matchId: fa.matchId, winner: wa.player.id }); b.send({ t: 'match.report', matchId: fa.matchId, winner: wa.player.id });
  const ra = await A.next('match.result');
  check('reported result', ra.winner === wa.player.id && ra.reason === 'reported' && ra.player.wins === 1);
  ua.s.close(); ub.s.close();

  // reports
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ meta: {}, files: [{ name: 'x.log', text: 'hi' }] })));
  const r1 = await fetch(`${HTTP}/report`, { method: 'POST', headers: { Authorization: `Bearer ${wb.token}` }, body: gz });
  check('POST /report -> 201', r1.status === 201 && /^[0-9a-f]{6}$/.test((await r1.json()).id));
  check('POST /report without login -> 401', (await fetch(`${HTTP}/report`, { method: 'POST', body: gz })).status === 401);
  check('POST /report too big -> 413', (await fetch(`${HTTP}/report`, { method: 'POST', headers: { Authorization: `Bearer ${wb.token}` }, body: Buffer.alloc(2 * 1024 * 1024 + 1) })).status === 413);

  // the accounts file is written in the Node format
  await sleep(1600);
  A.close(); b.close();
  srv.kill('SIGINT');
  await new Promise(r => { srv.once('exit', r); setTimeout(r, 3000); });
  const file = JSON.parse(fs.readFileSync(path.join(tmp, 'accounts.json'), 'utf8'));
  check('accounts file has both players and sessions', file.players.length === 2 && Object.keys(file.sessions).length >= 3);
} catch (e) {
  check('smoke run', false, e.message);
} finally {
  if (srv.exitCode === null) srv.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
