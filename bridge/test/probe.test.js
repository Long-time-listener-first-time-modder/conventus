// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { probeStats, runProbe } from '../src/probe.js';

test('probeStats: median ping, lost count, jitter', () => {
  assert.deepEqual(probeStats([40, 42, 44, NaN], 4), { ping: 42, lost: 1, jitter: 1 });
  assert.deepEqual(probeStats([NaN, NaN, NaN, NaN], 4), { ping: null, lost: 4, jitter: null });
  assert.deepEqual(probeStats([10, 30], 2), { ping: 20, lost: 0, jitter: 10 });
});

// A minimal stand-in for the lobby server's probe rendezvous (hub.onUdp -> 'probe.peer').
async function fakeRendezvous(probeId, keys) {
  const s = dgram.createSocket('udp4');
  await new Promise(r => s.bind(0, '127.0.0.1', r));
  const eps = {};
  s.on('message', (buf, rinfo) => {
    const p = JSON.parse(buf.toString());
    if (p.matchId !== probeId || keys[p.playerId] !== p.key) return;
    eps[p.playerId] = { address: rinfo.address, port: rinfo.port };
    const ids = Object.keys(keys);
    if (ids.every(id => eps[id])) for (const id of ids) {
      const other = ids.find(x => x !== id);
      s.send(JSON.stringify({ t: 'probe.peer', probeId, matchId: probeId, peer: eps[other], peerId: other }), eps[id].port, eps[id].address);
    }
  });
  return { port: s.address().port, close: () => s.close() };
}

test('two bridges probe each other over localhost: low ping, nothing lost', async () => {
  const rv = await fakeRendezvous('P1', { A: 'ka', B: 'kb' });
  const rendezvous = { host: '127.0.0.1', port: rv.port };
  const [ra, rb] = await Promise.all([
    runProbe({ probeId: 'P1', me: 'A', peerId: 'B', key: 'ka', rendezvous, ms: 400, linkMs: 3000, local: false }),
    runProbe({ probeId: 'P1', me: 'B', peerId: 'A', key: 'kb', rendezvous, ms: 400, linkMs: 3000, local: false }),
  ]);
  rv.close();
  for (const r of [ra, rb]) {
    assert.equal(r.failed, undefined);
    assert.ok(r.ping < 20, `ping ${r.ping}`);
    assert.equal(r.lost, 0);
  }
});

test('no peer within linkMs: failed', async () => {
  const rv = await fakeRendezvous('P2', { A: 'ka', B: 'kb' });
  const r = await runProbe({ probeId: 'P2', me: 'A', peerId: 'B', key: 'ka', rendezvous: { host: '127.0.0.1', port: rv.port }, ms: 200, linkMs: 600, local: false });
  rv.close();
  assert.deepEqual(r, { failed: true });
});

test('cancel ends a probe early as failed', async () => {
  const rv = await fakeRendezvous('P3', { A: 'ka', B: 'kb' });
  const ctl = {};
  const p = runProbe({ probeId: 'P3', me: 'A', peerId: 'B', key: 'ka', rendezvous: { host: '127.0.0.1', port: rv.port }, ms: 200, linkMs: 5000, local: false, control: ctl });
  setTimeout(() => ctl.cancel(), 100);
  assert.deepEqual(await p, { failed: true });
  rv.close();
});

test('Agent.probe refuses while a match is running', async () => {
  const { Agent } = await import('../src/agent.js');
  const out = [];
  await Agent.prototype.probe.call({ match: { id: 'm' }, toUi: o => out.push(o), log() {} }, { probeId: 'P9', peerId: 'B', key: 'k', rendezvous: { host: '127.0.0.1', port: 9 } });
  assert.deepEqual(out, [{ t: 'probe_result', probeId: 'P9', failed: true }]);
});
