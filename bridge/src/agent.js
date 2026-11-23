// SC6 Netplay bridge agent: runs next to the game on each player's PC.
//
//   lobby UI  <-- ws://127.0.0.1:7462 -->  agent  <-- override.txt / result.txt -->  UE4SS mod (in game)
//                                            |
//                                            +-- UDP: rendezvous via lobby server, hole punch + ping to the peer
//
// UI -> agent:  start {matchId, side, seed, key, me, players:[{id, side, char}], rendezvous:{host, port}}
//               peer  {peer:{address, port, local?}, peerId}      (server's match.peer, forwarded by the UI)
//               end
// agent -> UI:  status {text}, linked {ping}, result {winnerSide}, error {text}
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ROSTER } from '../../server/src/roster.js';

const STYLE_BY_CHAR = new Map(ROSTER.filter(c => Number.isInteger(c.gameId)).map(c => [c.id, c.gameId]));

export const DEFAULT_MOD_DIR = 'E:\\Game Libraries\\SteamLibrary\\steamapps\\common\\SoulcaliburVI\\SoulcaliburVI\\Binaries\\Win64\\ue4ss\\Mods\\SC6NetplayProbe';

/** Server seeds are uint32; the game's RandomSeed is int32. */
export function toInt32(n) { return (Number(n) | 0); }

export function styleFor(charId) {
  const s = STYLE_BY_CHAR.get(charId);
  if (s === undefined) throw new Error(`no fight style for character "${charId}"`);
  return s;
}

export function overrideText(start) {
  const left = start.players.find(p => p.side === 1);
  const right = start.players.find(p => p.side === 2);
  if (!left || !right) throw new Error('start needs players on side 1 and 2');
  return `left=${styleFor(left.char)}\nright=${styleFor(right.char)}\nseed=${toInt32(start.seed)}\n`;
}

export function parseResult(text) {
  const o = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*(\w+)\s*=\s*(-?\d+)/);
    if (m) o[m[1]] = Number(m[2]);
  }
  return o;
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}

export class Agent {
  constructor({ modDir = DEFAULT_MOD_DIR, wsPort = 7462, wsHost = '127.0.0.1', pollMs = 250, linkTimeoutMs = 20000, log = console.log } = {}) {
    Object.assign(this, { modDir, wsPort, wsHost, pollMs, linkTimeoutMs, log });
    this.ui = null;
    this.match = null;
  }

  get overridePath() { return path.join(this.modDir, 'override.txt'); }
  get resultPath() { return path.join(this.modDir, 'result.txt'); }

  async listen() {
    this.wss = new WebSocketServer({ host: this.wsHost, port: this.wsPort });
    await new Promise((res, rej) => { this.wss.once('listening', res); this.wss.once('error', rej); });
    this.wsPort = this.wss.address().port;
    this.wss.on('connection', ws => {
      if (this.ui && this.ui.readyState === this.ui.OPEN) this.ui.close(4000, 'replaced by a newer UI connection');
      this.ui = ws;
      ws.on('message', data => {
        let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
        this.onUi(msg).catch(e => this.toUi({ t: 'error', text: e.message }));
      });
      ws.on('close', () => { if (this.ui === ws) this.ui = null; });
    });
    this.log(`bridge: UI socket ws://${this.wsHost}:${this.wsPort}, mod folder ${this.modDir}`);
    return this;
  }

  toUi(obj) { if (this.ui && this.ui.readyState === this.ui.OPEN) this.ui.send(JSON.stringify(obj)); }
  status(text) { this.log('bridge: ' + text); this.toUi({ t: 'status', text }); }

  async onUi(msg) {
    if (msg.t === 'start') return this.start(msg);
    if (msg.t === 'peer') return this.setPeer(msg.peer, msg.peerId);
    if (msg.t === 'end') return this.end('ended by UI');
  }

  // ---------- match lifecycle ----------
  async start(msg) {
    if (!msg.matchId || !msg.key || !msg.me || !Array.isArray(msg.players)) throw new Error('bad start message');
    this.end('new match');
    if (!fs.existsSync(this.modDir)) throw new Error(`SC6 Netplay mod folder not found: ${this.modDir}`);
    const text = overrideText(msg);
    const tmp = this.overridePath + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, this.overridePath);
    this.match = {
      id: msg.matchId, key: msg.key, me: msg.me, side: msg.side, startedSec: Math.floor(Date.now() / 1000),
      rendezvous: msg.rendezvous, peer: null, linked: false, reported: false, timers: [],
    };
    const lr = text.trim().replace(/\n/g, ' ');
    this.status(`Characters and seed set in the game (${lr}). Start an offline Versus match.`);
    this.watchResult();
    if (msg.rendezvous?.host && msg.rendezvous?.port) await this.openUdp();
  }

  end(reason) {
    const m = this.match;
    if (!m) return;
    for (const t of m.timers) clearInterval(t);
    try { m.udp?.close(); } catch {}
    try { fs.rmSync(this.overridePath, { force: true }); } catch {}
    this.match = null;
    this.log(`bridge: match ${m.id} closed (${reason}); override removed`);
  }

  async close() { this.end('agent closing'); await new Promise(r => this.wss ? this.wss.close(r) : r()); }

  // ---------- result from the mod ----------
  watchResult() {
    const m = this.match;
    const t = setInterval(() => {
      if (this.match !== m || m.reported) return;
      let txt; try { txt = fs.readFileSync(this.resultPath, 'utf8'); } catch { return; }
      const r = parseResult(txt);
      // only results written after this match started; WinnerIndex 0 = left = side 1
      if (!(r.time >= m.startedSec) || !(r.winnerIndex >= 0)) return;
      m.reported = true;
      const winnerSide = r.winnerIndex + 1;
      this.log(`bridge: result for match ${m.id}: side ${winnerSide} won`);
      this.toUi({ t: 'result', winnerSide });
      this.end('result reported');
    }, this.pollMs);
    m.timers.push(t);
  }

  // ---------- UDP rendezvous + hole punch ----------
  async openUdp() {
    const m = this.match;
    const udp = dgram.createSocket('udp4');
    m.udp = udp;
    await new Promise(res => udp.bind(0, res));
    const local = { address: lanAddress(), port: udp.address().port };
    udp.on('message', (buf, rinfo) => this.onUdp(m, buf, rinfo));
    udp.on('error', e => this.log('bridge: udp error ' + e.message));
    const hello = Buffer.from(JSON.stringify({ matchId: m.id, playerId: m.me, key: m.key, local }));
    const rv = setInterval(() => {
      if (this.match !== m || m.peer) return;
      udp.send(hello, m.rendezvous.port, m.rendezvous.host);
    }, 500);
    udp.send(hello, m.rendezvous.port, m.rendezvous.host);
    m.timers.push(rv);
    const started = Date.now();
    const watchdog = setInterval(() => {
      if (this.match !== m || m.linked) return;
      if (Date.now() - started > this.linkTimeoutMs) {
        this.toUi({ t: 'error', text: 'Could not reach your opponent over UDP (NAT/firewall). The match setup is still applied locally.' });
        clearInterval(watchdog);
      }
    }, 500);
    m.timers.push(watchdog);
    this.status('Looking for your opponent on the network…');
  }

  setPeer(peer, peerId) {
    const m = this.match;
    if (!m || !peer?.address || !peer?.port || m.peer) return;
    m.peer = { ...peer, id: peerId };
    this.log(`bridge: peer ${peerId} at ${peer.address}:${peer.port}${peer.local ? ` (lan ${peer.local.address}:${peer.local.port})` : ''}`);
    const targets = [peer];
    if (peer.local?.address && peer.local?.port) targets.push(peer.local);
    const punch = setInterval(() => {
      if (this.match !== m || m.linked) return;
      const pkt = Buffer.from(JSON.stringify({ t: 'punch', matchId: m.id, from: m.me, ts: Date.now() }));
      for (const tg of targets) m.udp?.send(pkt, tg.port, tg.address);
    }, 200);
    m.timers.push(punch);
  }

  onUdp(m, buf, rinfo) {
    if (this.match !== m || buf.length > 2048) return;
    let pkt; try { pkt = JSON.parse(buf.toString()); } catch { return; }
    if (pkt.t === 'match.peer' && pkt.matchId === m.id) return this.setPeer(pkt.peer, pkt.peerId);
    if (pkt.matchId !== m.id || !m.peer || pkt.from !== m.peer.id) return;
    if (pkt.t === 'punch') {
      m.udp.send(Buffer.from(JSON.stringify({ t: 'punch-ack', matchId: m.id, from: m.me, ts: pkt.ts })), rinfo.port, rinfo.address);
    } else if (pkt.t === 'punch-ack' && !m.linked) {
      m.linked = true;
      m.peerAddr = { address: rinfo.address, port: rinfo.port };
      const ping = Date.now() - pkt.ts;
      this.log(`bridge: linked with ${m.peer.id} via ${rinfo.address}:${rinfo.port}, ping ${ping} ms`);
      this.toUi({ t: 'linked', ping });
    }
  }
}

// ---------- CLI ----------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const modDir = process.env.SC6_MOD_DIR ?? DEFAULT_MOD_DIR;
  const agent = new Agent({ modDir, wsPort: Number(process.env.SC6_BRIDGE_PORT ?? 7462) });
  agent.listen().catch(e => { console.error('bridge: ' + e.message); process.exit(1); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => agent.close().then(() => process.exit(0)));
}
