// SPDX-License-Identifier: MIT
// Ranked: both PCs play with one input delay, agreed over the link and locked for the whole match and its rematches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Agent } from '../src/agent.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 6000) => { for (const t = Date.now(); Date.now() - t < ms; await sleep(20)) if (f()) return true; return false; };
const players = [{ id: 'A', side: 1, char: 'taki' }, { id: 'B', side: 2, char: 'voldo' }];

/** Two bridges linked on this PC. `lag`: how long each one's pings take; `drop(id, packet, n)`: lose this packet. */
async function pair({ mode = 'ranked', lag = { A: 0, B: 0 }, drop = () => false, old = null, fixedDelay = null, linkTimeoutMs = 20000 } = {}, body) {
  const all = {}, tmps = [];
  try {
    for (const id of ['A', 'B']) {
      const modDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6delay-')); tmps.push(modDir);
      const lines = [], ui = [];
      const agent = await new Agent({ modDir, wsPort: 0, dllPort: 0, pollMs: 50, netcode: 'ggpo', fixedDelay, linkTimeoutMs, log: l => lines.push(l) }).listen();
      const real = agent.netUdp.bind(agent), toUi = agent.toUi.bind(agent);
      let n = 0;
      agent.toUi = m => { ui.push(m); toUi(m); };
      agent.netUdp = (m, buf, port, address) => {
        const p = JSON.parse(buf);
        if (id === old) { if (p.t === 'delay') return; delete p.ad; }                 // a launcher from before the agreement
        if (drop(id, p, n++)) return;
        setTimeout(() => { if (agent.match === m && m.udp) real(m, Buffer.from(JSON.stringify(p)), port, address); }, p.t === 'punch' ? lag[id] : 0);
      };
      const ctl = () => { try { return fs.readFileSync(path.join(modDir, 'sc6hook_ctl.txt'), 'utf8'); } catch { return ''; } };
      all[id] = { agent, lines, ui, ctl, delay: () => Number(ctl().match(/ gdelay=(\d+)/)?.[1]) };
    }
    for (const id of ['A', 'B'])
      await all[id].agent.start({ t: 'start', matchId: 'rd1', key: 'k', me: id, side: id === 'A' ? 1 : 2, seed: 1, mode, players, rendezvous: { host: '127.0.0.1', port: 9 } });
    assert.ok(await until(() => all.A.agent.match.udp && all.B.agent.match.udp));
    const at = id => ({ address: '127.0.0.1', port: all[id].agent.match.udp.address().port });
    all.A.agent.setPeer(at('B'), 'B'); all.B.agent.setPeer(at('A'), 'A');
    await body(all.A, all.B);
  } finally {
    for (const x of Object.values(all)) await x.agent.close();
    for (const t of tmps) fs.rmSync(t, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
const linked = async (a, b) => assert.ok(await until(() => a.delay() && b.delay()), `both linked: ${a.ctl()} | ${b.ctl()}`);
/** The step for the worse of the two readings (a busy PC measures a little more than the lag set here). */
const agreed = (a, b) => Agent.ggpoDelayFor(Math.max(a.agent.match.agree.mine, b.agent.match.agree.mine));

test('ranked: both PCs take the delay of the worse ping reading, with no change per round', { timeout: 20000 }, () =>
  pair({ lag: { A: 0, B: 95 } }, async (a, b) => {
    await linked(a, b);
    const want = agreed(a, b);
    assert.ok(want >= 3); assert.equal(a.delay(), want); assert.equal(b.delay(), want);
    for (const x of [a, b]) {
      assert.doesNotMatch(x.ctl(), /gadapt/);
      assert.equal(x.ui.filter(m => m.t === 'linked').length, 1);
      assert.equal(x.ui.find(m => m.t === 'linked').delay, want);
      x.agent.rematchGo(x.agent.match, 'rd2');
      assert.equal(x.delay(), want); assert.doesNotMatch(x.ctl(), /gadapt/);
    }
  }));

test('ranked: lost packets do not split the two delays', { timeout: 20000 }, () => {
  const n = { A: 0, B: 0 };
  return pair({ lag: { A: 60, B: 0 }, drop: (id, p) => p.t === 'delay' && n[id]++ < (id === 'A' ? 5 : 2) }, async (a, b) => {
    await linked(a, b);
    assert.ok(agreed(a, b) >= 2); assert.equal(a.delay(), agreed(a, b)); assert.equal(b.delay(), agreed(a, b));
  });
});

test('ranked: one slow first answer does not set the delay for the match', { timeout: 20000 }, () => {
  let first = true;
  return pair({}, async (a, b) => {
    const real = a.agent.netUdp;
    a.agent.netUdp = (m, buf, port, address) => {
      const p = JSON.parse(buf);
      if (p.t === 'punch' && first) { first = false; p.ts -= 300; buf = Buffer.from(JSON.stringify(p)); }
      real(m, buf, port, address);
    };
    await linked(a, b);
    assert.ok(a.agent.match.agree.mine < 250); assert.equal(a.delay(), agreed(a, b)); assert.equal(b.delay(), agreed(a, b));
  });
});

test('ranked: a delay set by hand on one PC is not used', { timeout: 20000 }, () =>
  pair({ fixedDelay: 0 }, async (a, b) => { await linked(a, b); assert.ok(a.delay() >= 1); assert.equal(a.delay(), agreed(a, b)); assert.equal(b.delay(), agreed(a, b)); }));

test('ranked against a launcher without the agreement still starts, as before', { timeout: 20000 }, () =>
  pair({ old: 'B' }, async a => { assert.ok(await until(() => a.delay() >= 1)); assert.match(a.ctl(), /gadapt=/); }));

test('ranked: an opponent that never names its delay is reported like a failed link, once', { timeout: 20000 }, () => {
  let sent = 0;
  return pair({ linkTimeoutMs: 2500, drop: (id, p) => { if (id === 'A' && p.t === 'delay') sent++; return id === 'B' && p.t === 'delay'; } }, async a => {
    const errors = () => a.ui.filter(m => m.t === 'error').length;
    assert.ok(await until(() => errors() > 0));
    const n = sent; await sleep(400);
    assert.equal(sent, n, 'no more packets after giving up'); assert.equal(errors(), 1); assert.match(a.lines.join('\n'), /no input delay agreed/); assert.doesNotMatch(a.ctl(), /mode=ggpo/);
  });
});

test('ranked: an answer with a broken time stamp is not a ping reading', { timeout: 20000 }, () => {
  const n = { B: 0 };
  return pair({ drop: (id, p) => { if (p.t === 'punch-ack' && id === 'B' && n.B++ < 5) delete p.ts; return false; } }, async (a, b) => {
    await linked(a, b);
    assert.ok(a.agent.match.agree.mine >= 0); assert.equal(a.delay(), agreed(a, b)); assert.equal(b.delay(), agreed(a, b));
  });
});

test('casual keeps each PC\'s own delay that follows the ping', { timeout: 20000 }, () =>
  pair({ mode: 'casual', lag: { A: 0, B: 95 } }, async (a, b) => {
    await linked(a, b);
    assert.ok(b.delay() >= 3); assert.match(a.ctl(), /gadapt=/);
  }));
