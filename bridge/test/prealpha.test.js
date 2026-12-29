// SPDX-License-Identifier: MIT
// Pre-alpha review (agents/history/2026-12-prealpha-findings.md): the peer link and the launcher's local server must not
// trust packets from anyone but the opponent / the launcher page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import dgram from 'node:dgram';
import { fileURLToPath } from 'node:url';
import { Agent } from '../src/agent.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PEER = 'SC6-CCCC-DDDD';

/** An agent with a match whose peer is known (127.0.0.1:peerPort) but not linked yet; nothing listens. */
async function matchSetup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-'));
  const agent = new Agent({ modDir: dir, log: () => {}, netcode: 'ggpo' });
  const udp = dgram.createSocket('udp4');
  await new Promise(r => udp.bind(0, '127.0.0.1', r));
  const m = { id: 'm1', me: 'SC6-AAAA-BBBB', side: 1, key: 'k', timers: [], udp, linked: false, series: true, phase: 'menu', round: 0,
    rendezvous: { host: '127.0.0.1', port: 7461 } };
  agent.match = m;
  const pkt = obj => Buffer.from(JSON.stringify({ matchId: 'm1', from: PEER, ...obj }));
  const done = () => { for (const t of m.timers) { clearInterval(t); clearTimeout(t); } agent.match = null; try { udp.close(); } catch {} fs.rmSync(dir, { recursive: true, force: true }); };
  return { agent, m, pkt, done };
}

test('B1 punch-ack from an address that is not the peer does not take over the link', async () => {
  const s = await matchSetup();
  try {
    s.agent.setPeer({ address: '127.0.0.1', port: 40000 }, PEER);
    s.agent.onUdp(s.m, s.pkt({ t: 'punch-ack', ts: Date.now() }), { address: '10.9.9.9', port: 5555 });
    assert.equal(s.m.linked, false, 'a stranger who knows the match id and the peer id must not link');
    s.agent.onUdp(s.m, s.pkt({ t: 'punch-ack', ts: Date.now() }), { address: '127.0.0.1', port: 40001 });   // NAT may change the port
    assert.equal(s.m.linked, true);
    assert.deepEqual(s.m.peerAddr, { address: '127.0.0.1', port: 40001 });
  } finally { s.done(); }
});

test('B1 a punch-ack from the peer\'s LAN address links too', async () => {
  const s = await matchSetup();
  try {
    s.agent.setPeer({ address: '203.0.113.7', port: 40000, local: { address: '192.168.1.20', port: 50000 } }, PEER);
    s.agent.onUdp(s.m, s.pkt({ t: 'punch-ack', ts: Date.now() }), { address: '192.168.1.20', port: 50000 });
    assert.equal(s.m.linked, true);
  } finally { s.done(); }
});

test('B1 once linked, control packets from anywhere but the peer address are ignored', async () => {
  const s = await matchSetup();
  let ended = 0;
  s.agent.seriesEnd = () => { ended++; };
  try {
    s.agent.setPeer({ address: '127.0.0.1', port: 40000 }, PEER);
    s.agent.onUdp(s.m, s.pkt({ t: 'punch-ack', ts: Date.now() }), { address: '127.0.0.1', port: 40000 });
    s.agent.onUdp(s.m, s.pkt({ t: 'leave', reason: 'left' }), { address: '127.0.0.1', port: 40999 });
    s.agent.onUdp(s.m, s.pkt({ t: 'ka', ct: 'Spoof' }), { address: '127.0.0.1', port: 40999 });
    assert.equal(ended, 0, 'a spoofed leave does not end the series');
    assert.equal(s.m.peerCtype, undefined);
    s.agent.onUdp(s.m, s.pkt({ t: 'leave', reason: 'left' }), { address: '127.0.0.1', port: 40000 });
    assert.equal(ended, 1);
  } finally { s.done(); }
});

test('B1 match.peer over UDP is only taken from the rendezvous server', async () => {
  const s = await matchSetup();
  try {
    s.m.rendezvousAddr = '127.0.0.1';
    const mp = { t: 'match.peer', peer: { address: '10.0.0.66', port: 1234 }, peerId: PEER };
    s.agent.onUdp(s.m, s.pkt(mp), { address: '10.0.0.66', port: 1234 });
    assert.equal(s.m.peer, undefined, 'anyone could otherwise choose our peer');
    s.agent.onUdp(s.m, s.pkt(mp), { address: '127.0.0.1', port: 7461 });
    assert.equal(s.m.peer.address, '10.0.0.66');
  } finally { s.done(); }
});

test('B2 only lockstep input packets (S6 type 2) cross from the opponent to our DLL', async () => {
  const s = await matchSetup();
  const dll = dgram.createSocket('udp4'), got = [];
  dll.on('message', b => got.push(b[3]));
  await new Promise(r => dll.bind(0, '127.0.0.1', r));
  const dllSock = dgram.createSocket('udp4');
  await new Promise(r => dllSock.bind(0, '127.0.0.1', r));
  Object.assign(s.agent, { dll: { address: '127.0.0.1', port: dll.address().port }, dllSock });
  try {
    Object.assign(s.m, { linked: true, peer: { id: PEER }, peerAddr: { address: '127.0.0.1', port: 40000 } });
    const from = { address: '127.0.0.1', port: 40000 };
    for (const type of [4, 5, 8, 2]) s.agent.onUdp(s.m, Buffer.from([0x53, 0x36, 1, type, 0, 0, 0, 0]), from);
    await sleep(150);
    assert.deepEqual(got, [2], 'an opponent must not draw our overlay, take our pad or feed the replay');
  } finally { dll.close(); dllSock.close(); s.done(); }
});

test('B4 overlay messages far ahead of the last one in order are not held', async () => {
  const s = await matchSetup();
  try {
    s.m.peerAddr = { address: '127.0.0.1', port: 40000 };
    for (let i = 0; i < 2000; i++) s.agent.recvPb(s.m, { t: 'pb', r: 0, seq: 1000 + i });
    assert.ok(s.m.pbHold.size <= 64, `held ${s.m.pbHold.size}`);
  } finally { s.done(); }
});

function request(url, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((res, rej) => {
    const r = http.request(url, { method, headers }, resp => { const b = []; resp.on('data', d => b.push(d)); resp.on('end', () => res({ status: resp.statusCode })); });
    r.on('error', rej); if (body) r.write(body); r.end();
  });
}

test('B3 theme changes refuse a DNS-rebound page (its Origin matches its own Host)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-')), themesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-th-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://example:1/ws', themesDir }).listen();
  try {
    const port = agent.wsPort, url = `http://127.0.0.1:${port}/themes/x/delete`;
    const rebound = await request(url, { method: 'POST', body: '{}', headers: { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` } });
    assert.equal(rebound.status, 403);
    const own = await request(url, { method: 'POST', body: '{}', headers: { Origin: `http://127.0.0.1:${port}` } });
    assert.notEqual(own.status, 403);
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(themesDir, { recursive: true, force: true }); }
});

test('R6 a punch is only answered to the peer\'s known addresses (no reflector)', async () => {
  const s = await matchSetup();
  const sent = [];
  s.m.udp.send = (b, port, address) => sent.push(address);
  try {
    s.agent.setPeer({ address: '203.0.113.7', port: 40000, local: { address: '192.168.1.20', port: 50000 } }, PEER);
    sent.length = 0;
    s.agent.onUdp(s.m, s.pkt({ t: 'punch', ts: 1 }), { address: '198.51.100.9', port: 7777 });
    assert.deepEqual(sent, [], 'a spoofed punch is not answered');
    s.agent.onUdp(s.m, s.pkt({ t: 'punch', ts: 1 }), { address: '203.0.113.7', port: 41234 });   // NAT may change the port
    s.agent.onUdp(s.m, s.pkt({ t: 'punch', ts: 1 }), { address: '192.168.1.20', port: 50000 });
    assert.deepEqual(sent, ['203.0.113.7', '192.168.1.20']);
  } finally { s.done(); }
});

test('R4 the rendezvous address is known once openUdp returns', async () => {
  const s = await matchSetup();
  try {
    try { s.m.udp.close(); } catch {}
    s.m.rendezvous = { host: 'localhost', port: 9 };
    await s.agent.openUdp();
    assert.equal(s.m.rendezvousAddr, '127.0.0.1');
  } finally { try { s.m.udp.close(); } catch {} s.done(); }
});

test('O3 the CLI bridge (no launcher UI) refuses WebSockets from foreign web pages', async () => {
  const { WebSocket } = await import('ws');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, lobbyUrl: 'wss://lobby.example:7460/ws' }).listen();
  const open = origin => new Promise(res => {
    const ws = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`, origin ? { headers: { Origin: origin } } : {});
    ws.once('open', () => { ws.close(); res('open'); }); ws.once('error', () => res('refused')); ws.once('unexpected-response', () => res('refused'));
  });
  try {
    assert.equal(await open('http://evil.example'), 'refused', 'any website could drive the bridge and upload the logs');
    assert.equal(await open('https://lobby.example:7460'), 'open', 'the lobby server serves the CLI UI');
    assert.equal(await open('http://localhost:7460'), 'open', 'a local dev server');
    assert.equal(await open(null), 'open', 'tools without an Origin');
  } finally { await agent.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PA-8 the launcher\'s HTTP server answers only its own Host (no DNS rebinding reads)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://example:1/ws' }).listen();
  try {
    const port = agent.wsPort, url = `http://127.0.0.1:${port}/config.json`;
    assert.equal((await request(url, { headers: { Host: `evil.example:${port}` } })).status, 403, 'a rebound page reads the mod folder path');
    assert.equal((await request(url)).status, 200);
    assert.equal((await request(url, { headers: { Host: `localhost:${port}` } })).status, 200);
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the launcher page refuses other websites: no popup or frame copy, no embedding (review 2026-12-21)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://example:1/ws' }).listen();
  const get = (p, headers = {}) => new Promise((res, rej) => {
    const r = http.request(`http://127.0.0.1:${agent.wsPort}${p}`, { headers }, resp => { resp.resume(); resp.on('end', () => res(resp)); });
    r.on('error', rej); r.end();
  });
  try {
    for (const site of ['cross-site', 'same-site']) {
      assert.equal((await get('/', { 'Sec-Fetch-Site': site })).statusCode, 403, `a ${site} page opened the launcher`);
      assert.equal((await get('/themes/index.json', { 'Sec-Fetch-Site': site })).statusCode, 403, `a ${site} page triggered a GET`);
    }
    for (const site of ['none', 'same-origin', undefined]) {
      const r = await get('/', site ? { 'Sec-Fetch-Site': site } : {});
      assert.equal(r.statusCode, 200, `the launcher window (${site})`);
      assert.equal(r.headers['x-frame-options'], 'DENY');
      assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
      assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin');
    }
    assert.equal((await get('/config.json', { 'Sec-Fetch-Site': 'same-origin' })).headers['cross-origin-resource-policy'], 'same-origin');
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PA-9 the spectator takes sp.in only from the rendezvous server', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-'));
  const agent = new Agent({ modDir: dir, log: () => {} });
  const rv = dgram.createSocket('udp4'), other = dgram.createSocket('udp4');
  await new Promise(r => rv.bind(0, '127.0.0.1', r)); await new Promise(r => other.bind(0, '127.0.0.1', r));
  try {
    await agent.spectate({ matchId: 'm9', key: 'sk', me: 'SC6-EEEE-EEEE', seed: 1, players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }], rendezvous: { host: '127.0.0.1', port: rv.address().port } });
    const sp = agent.spec, to = sp.udp.address().port;
    const sp_in = Buffer.from(JSON.stringify({ t: 'sp.in', matchId: 'm9', from: 0, inputs: [[1, 0], [2, 0]] }));
    other.send(sp_in, to, '127.0.0.1');
    await sleep(150);
    assert.equal(sp.next, 0, 'a stranger who knows the match id fed the spectator');
    rv.send(sp_in, to, '127.0.0.1');
    await sleep(150);
    assert.equal(sp.next, 2);
  } finally { agent.endSpectate('test'); rv.close(); other.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a spectator ignores a checksum that is not hex (it used to end the launcher)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6pre-'));
  const agent = new Agent({ modDir: dir, log: () => {} });
  const rv = dgram.createSocket('udp4');
  await new Promise(r => rv.bind(0, '127.0.0.1', r));
  try {
    await agent.spectate({ matchId: 'm8', key: 'sk', me: 'SC6-EEEE-EEEE', seed: 1, players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }], rendezvous: { host: '127.0.0.1', port: rv.address().port } });
    const sp = agent.spec;
    agent.dll = { port: 9, address: '127.0.0.1' };      // the game is up, so frames go out (specPump)
    for (const sum of ['zz', '', '12g4', 'x'.repeat(16)]) {
      const b = Buffer.from(JSON.stringify({ t: 'sp.in', matchId: 'm8', from: sp.next, inputs: [[1, 0], [2, 0]], sum }));
      assert.doesNotThrow(() => agent.onSpecUdp(sp, b), `sum ${JSON.stringify(sum)}`);
    }
    assert.equal(sp.next, 8);
    sp.sum = { at: sp.next - 1, v: 'zz' };              // even one already held is never parsed into a throw
    assert.doesNotThrow(() => agent.specPump(sp, 0));
  } finally { agent.endSpectate('test'); rv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('PA-10 the ranked test link takes probe.peer only from the rendezvous, and answers pings only from the peer', async () => {
  const { runProbe } = await import('../src/probe.js');
  const rv = dgram.createSocket('udp4'), other = dgram.createSocket('udp4'), heard = [];
  await new Promise(r => rv.bind(0, '127.0.0.1', r)); await new Promise(r => other.bind(0, '127.0.0.1', r));
  let probeAt = null;
  rv.on('message', (b, ri) => { probeAt = ri; });
  other.on('message', b => heard.push(JSON.parse(b.toString())));
  const ctl = {};
  const p = runProbe({ probeId: 'P9', me: 'A', peerId: 'B', key: 'ka', rendezvous: { host: '127.0.0.1', port: rv.address().port }, ms: 200, linkMs: 1500, control: ctl });
  try {
    while (!probeAt) await sleep(20);
    const say = o => other.send(Buffer.from(JSON.stringify(o)), probeAt.port, '127.0.0.1');
    say({ t: 'probe.peer', probeId: 'P9', peerId: 'B', peer: { address: '127.0.0.1', port: other.address().port } });
    say({ t: 'pp', id: 'P9', from: 'B', seq: 1, ts: 1 });
    await sleep(300);
    assert.deepEqual(heard, [], 'a stranger picked the peer or got a pong');
  } finally { ctl.cancel(); await p; rv.close(); other.close(); }
});
