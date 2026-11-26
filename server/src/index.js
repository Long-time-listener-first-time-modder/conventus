// SC6 Netplay server: HTTP (serves the UI), WebSocket (/ws) for the lobby protocol, UDP for P2P rendezvous.
import http from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { AccountStore } from './accounts.js';
import { Hub } from './hub.js';
import { handleReport } from './reports.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.SC6_PORT ?? 7460);
const UDP_PORT = Number(process.env.SC6_UDP_PORT ?? 7461);
const DATA = process.env.SC6_DATA ?? path.join(here, '..', 'data', 'accounts.json');
const REPORTS = process.env.SC6_REPORTS ?? path.join(path.dirname(DATA), 'reports');   // tester reports (POST /report)
const UI_DIR = path.resolve(process.env.SC6_UI ?? path.join(here, '..', '..', 'ui'));
// Optional: folder of portraits the user extracted from their own install (never shipped).
const PORTRAITS = process.env.SC6_PORTRAITS ? path.resolve(process.env.SC6_PORTRAITS) : null;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.webp': 'image/webp' };

function serveFile(root, rel, res) {
  const file = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

const accounts = new AccountStore(DATA);
const hub = new Hub(accounts, { minVersion: process.env.SC6_MIN_VERSION || null, downloadUrl: process.env.SC6_DOWNLOAD_URL || null,
  offerMs: Number(process.env.SC6_OFFER_MS) || undefined, log: line => console.log(`[${new Date().toISOString().slice(11, 19)}] ${line}`) });

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, online: hub.online.size })); return; }
  if (url.pathname === '/report' && req.method === 'POST') return handleReport(req, res, { accounts, dir: REPORTS });
  if (url.pathname.startsWith('/portraits/')) {
    if (!PORTRAITS) { res.writeHead(404).end(); return; }
    return serveFile(PORTRAITS, url.pathname.slice('/portraits'.length), res);
  }
  serveFile(UI_DIR, url.pathname === '/' ? '/index.html' : url.pathname, res);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
let nextConn = 1;
wss.on('connection', (ws, req) => {
  const id = nextConn++;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  hub.connect(id, obj => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); }, { address: req.socket.remoteAddress });
  ws.on('message', data => {
    let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
    hub.handle(id, msg);
  });
  ws.on('close', () => hub.disconnect(id));
});
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 15000).unref();

const udp = dgram.createSocket('udp4');
hub.udpSend = (ep, obj) => udp.send(Buffer.from(JSON.stringify(obj)), ep.port, ep.address);
udp.on('message', (buf, rinfo) => {
  if (buf.length > 1024) return;
  let pkt; try { pkt = JSON.parse(buf.toString()); } catch { return; }
  hub.onUdp(pkt, rinfo);
});
udp.bind(UDP_PORT);

setInterval(() => hub.tickMatchmaking(), 1000).unref();

server.listen(PORT, () => {
  console.log(`SC6 Netplay server  http://localhost:${PORT}  ws:/ws  udp:${UDP_PORT}`);
  console.log(`  accounts: ${DATA}`);
  console.log(`  ui:       ${UI_DIR}`);
  if (PORTRAITS) console.log(`  portraits: ${PORTRAITS}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { accounts.save(); process.exit(0); });
