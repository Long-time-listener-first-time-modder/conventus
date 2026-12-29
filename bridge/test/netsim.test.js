// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNetsim, createNetSim, netsimFromEnv } from '../src/netsim.js';

function fake() {
  let t = 0; const q = [];
  return {
    now: () => t,
    setTimer: (fn, ms) => q.push({ at: t + ms, fn }),
    advance(ms) { const end = t + ms; for (;;) { q.sort((a, b) => a.at - b.at); if (!q.length || q[0].at > end) break; const e = q.shift(); t = Math.max(t, e.at); e.fn(); } t = end; },
    pending: () => q.length,
  };
}

test('parseNetsim: delay,jitter,loss; bad input is off', () => {
  assert.deepEqual(parseNetsim('150,20,2'), { delayMs: 150, jitterMs: 20, lossPct: 2 });
  assert.deepEqual(parseNetsim('80'), { delayMs: 80, jitterMs: 0, lossPct: 0 });
  assert.equal(parseNetsim(''), null);
  assert.equal(parseNetsim('abc'), null);
  assert.equal(parseNetsim('0,0,0'), null);
  assert.deepEqual(parseNetsim('9999,9999,500'), { delayMs: 2000, jitterMs: 2000, lossPct: 100 });
});

test('delay: delivered exactly after delayMs, not before', () => {
  const c = fake(); const got = [];
  const sim = createNetSim({ delayMs: 150, jitterMs: 0, lossPct: 0 }, { setTimer: c.setTimer, rand: () => 0.5 });
  sim.send(() => got.push(c.now()));
  c.advance(149); assert.equal(got.length, 0);
  c.advance(1); assert.deepEqual(got, [150]);
});

test('jitter: delay spread over +/- jitterMs', () => {
  const c = fake(); const got = [];
  const rs = [0, 1, 0.5]; let i = 0;
  const sim = createNetSim({ delayMs: 100, jitterMs: 20, lossPct: 0 }, { setTimer: c.setTimer, rand: () => rs[i++ % 3] });
  for (let k = 0; k < 3; k++) sim.send(() => got.push(c.now()));
  c.advance(200);
  assert.deepEqual(got, [80, 100, 120]);          // rand 0 -> -20, 0.5 -> 0, 1 -> +20
});

test('delay never goes below zero', () => {
  const c = fake(); let n = 0;
  const sim = createNetSim({ delayMs: 5, jitterMs: 50, lossPct: 0 }, { setTimer: c.setTimer, rand: () => 0 });
  sim.send(() => n++); c.advance(0); assert.equal(n, 1);
});

test('loss: dropped when rand < lossPct/100; stats count', () => {
  const c = fake(); let n = 0;
  const rs = [0.01, 0.5, 0.019, 0.02]; let i = 0;       // loss roll first, then jitter roll
  const sim = createNetSim({ delayMs: 10, jitterMs: 0, lossPct: 2 }, { setTimer: c.setTimer, rand: () => rs[i++] });
  sim.send(() => n++);       // roll 0.01 < 0.02 -> dropped
  sim.send(() => n++);       // 0.5 -> kept (jitter 0 so no second roll)
  sim.send(() => n++);       // 0.019 -> dropped
  sim.send(() => n++);       // 0.02 -> kept
  c.advance(10);
  assert.equal(n, 2);
  assert.deepEqual(sim.stats(), { sent: 4, dropped: 2, delivered: 2 });
});

test('packets keep arrival order only when jitter allows (reordering is possible)', () => {
  const c = fake(); const got = [];
  const rs = [1, 0]; let i = 0;
  const sim = createNetSim({ delayMs: 50, jitterMs: 40, lossPct: 0 }, { setTimer: c.setTimer, rand: () => rs[i++] });
  sim.send(() => got.push('a')); c.advance(5); sim.send(() => got.push('b'));
  c.advance(200);
  assert.deepEqual(got, ['b', 'a']);
});

test('netsimFromEnv: needs SC6_HARNESS=1 as well as SC6_NETSIM', () => {
  assert.equal(netsimFromEnv({ SC6_NETSIM: '150,20,2' }), null);
  assert.equal(netsimFromEnv({ SC6_HARNESS: '1' }), null);
  assert.deepEqual(netsimFromEnv({ SC6_HARNESS: '1', SC6_NETSIM: '150,20,2' }), { delayMs: 150, jitterMs: 20, lossPct: 2 });
});

test('Agent.peerUdp: shaped only when a netsim is configured', async () => {
  const { Agent } = await import('../src/agent.js');
  const sent = [];
  const mk = netsim => { const a = new Agent({ netsim, log: () => {} }); const m = { udp: { send: (b, p, h) => sent.push([b.toString(), p, h]) }, peerAddr: { port: 9, address: '1.2.3.4' } }; return [a, m]; };
  const [plain, m1] = mk(null);
  plain.peerUdp(m1, Buffer.from('x')); assert.deepEqual(sent, [['x', 9, '1.2.3.4']]);
  const [sim, m2] = mk({ delayMs: 40, jitterMs: 0, lossPct: 0 });
  sim.peerUdp(m2, Buffer.from('y')); assert.equal(sent.length, 1);
  await new Promise(r => setTimeout(r, 120));
  assert.deepEqual(sent[1], ['y', 9, '1.2.3.4']);
});
