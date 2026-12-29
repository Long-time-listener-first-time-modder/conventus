// SPDX-License-Identifier: MIT
// Simulated network between two sc6hook.dll instances (Options > Help > Test match, and tests).
// Listens on two localhost UDP ports (one per "PC"), learns each DLL's address from its HELLO packet, and forwards
// INPUT packets from one side to the other with configurable one-way latency, jitter and loss.
//   node bridge/src/netrelay.js --a 7481 --b 7482 --latency 40 --jitter 15 --loss 0.05 --seconds 20 [--raw 1]
// --raw 1: forward every datagram (GGPO sessions); each side's address is learned from its first packet.
import dgram from 'node:dgram';

const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > 0 ? Number(process.argv[i + 1]) : def; };
const cfg = { a: arg('a', 7481), b: arg('b', 7482), latency: arg('latency', 0), jitter: arg('jitter', 0), loss: arg('loss', 0), seconds: arg('seconds', 30), raw: arg('raw', 0) };
const stats = { a2b: 0, b2a: 0, dropped: 0, hello: 0 };
const peers = {};
const socks = {};

for (const side of ['a', 'b']) {
  const s = dgram.createSocket('udp4');
  socks[side] = s;
  s.on('message', (buf, rinfo) => {
    if (!cfg.raw) {
      if (buf.length < 4 || buf[0] !== 0x53 || buf[1] !== 0x36) return;      // 'S6'
    }
    peers[side] = { address: rinfo.address, port: rinfo.port };
    if (!cfg.raw && buf[3] === 1) { stats.hello++; return; }                 // HELLO
    const other = side === 'a' ? 'b' : 'a';
    if (Math.random() < cfg.loss) { stats.dropped++; return; }
    const delay = Math.max(0, cfg.latency + (Math.random() * 2 - 1) * cfg.jitter);
    setTimeout(() => {
      const p = peers[other];
      if (!p) return;
      socks[other].send(buf, p.port, p.address);
      stats[side === 'a' ? 'a2b' : 'b2a']++;
    }, delay);
  });
  s.bind(cfg[side], '127.0.0.1');
}
console.log(`netrelay: a=${cfg.a} b=${cfg.b} latency=${cfg.latency}ms jitter=${cfg.jitter}ms loss=${cfg.loss}${cfg.raw ? ' raw' : ''}`);
setTimeout(() => { console.log('netrelay: ' + JSON.stringify(stats)); process.exit(0); }, cfg.seconds * 1000);
