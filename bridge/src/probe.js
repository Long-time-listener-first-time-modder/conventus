// SPDX-License-Identifier: MIT
// Ranked test link (ranked mode design 2026-11-26): before a match is offered, the two bridges link up through the
// lobby server's rendezvous exactly like a match does, then ping each other for a short while. The result
// (median ping, lost pings, jitter) goes back to the hub, which turns it into signal bars and checks the filters.
import dgram from 'node:dgram';
import dns from 'node:dns';

export const PROBE_PINGS = 20;

/** samples: round-trip ms per ping, NaN = lost. */
export function probeStats(samples, sent) {
  const got = samples.filter(Number.isFinite).sort((a, b) => a - b);
  const lost = sent - got.length;
  if (!got.length) return { ping: null, lost, jitter: null };
  const mid = got.length >> 1;
  const median = got.length % 2 ? got[mid] : (got[mid - 1] + got[mid]) / 2;
  const jitter = got.reduce((s, x) => s + Math.abs(x - median), 0) / got.length;
  return { ping: Math.round(median), lost, jitter: Math.round(jitter) };
}

/**
 * Runs one test link. Resolves { ping, lost, jitter } or { failed: true } (no link within linkMs, or cancelled).
 * @param {{probeId:string, me:string, peerId:string, key:string, rendezvous:{host:string,port:number},
 *          ms:number, linkMs:number, local:{address:string,port?:number}|false, control?:object}} o
 *   control: gets .cancel() (ends the probe as failed) and .peer(peer) (peer endpoint from the WebSocket side).
 */
export function runProbe({ probeId, me, peerId, key, rendezvous, ms = 2000, linkMs = 5000, local = false, control = {} }) {
  return new Promise(resolve => {
    const udp = dgram.createSocket('udp4');
    const timers = [];
    let done = false, peer = null, linkedAddr = null, rvAddr = null;
    const samples = new Array(PROBE_PINGS).fill(NaN);
    const finish = r => {
      if (done) return; done = true;
      for (const t of timers) { clearInterval(t); clearTimeout(t); }
      try { udp.close(); } catch {}
      resolve(r);
    };
    control.cancel = () => finish({ failed: true });
    const send = (obj, port, address) => { try { udp.send(Buffer.from(JSON.stringify(obj)), port, address); } catch {} };
    const setPeer = p => {
      if (peer || !p?.address || !p?.port) return;
      peer = p;
      const targets = [p];
      if (p.local?.address && p.local?.port) targets.push(p.local);
      timers.push(setInterval(() => { if (!linkedAddr) for (const tg of targets) send({ t: 'pp', id: probeId, from: me, seq: 0, ts: Date.now() }, tg.port, tg.address); }, 100));
    };
    control.peer = setPeer;
    const measure = () => {
      const every = Math.max(10, Math.floor(ms / PROBE_PINGS));
      let seq = 0;
      const tick = setInterval(() => {
        if (++seq > PROBE_PINGS) { clearInterval(tick); timers.push(setTimeout(() => finish(probeStats(samples, PROBE_PINGS)), Math.min(1000, every * 5))); return; }
        send({ t: 'pp', id: probeId, from: me, seq, ts: Date.now() }, linkedAddr.port, linkedAddr.address);
      }, every);
      timers.push(tick);
    };
    udp.on('error', () => finish({ failed: true }));
    udp.on('message', (buf, rinfo) => {
      if (done || buf.length > 2048) return;
      let p; try { p = JSON.parse(buf.toString()); } catch { return; }
      // probe.peer only from the rendezvous; the rest only from the peer's known IPs (findings PA-10, as R4 / R6)
      if (p.t === 'probe.peer') { if (p.probeId === probeId && p.peerId === peerId && rinfo.address === rvAddr && rinfo.port === rendezvous.port) setPeer(p.peer); return; }
      if (p.id !== probeId || p.from !== peerId || ![peer?.address, peer?.local?.address].includes(rinfo.address)) return;
      if (p.t === 'pp') return send({ t: 'pa', id: probeId, from: me, seq: p.seq, ts: p.ts }, rinfo.port, rinfo.address);
      if (p.t !== 'pa') return;
      if (!linkedAddr) { linkedAddr = { address: rinfo.address, port: rinfo.port }; measure(); return; }
      if (p.seq >= 1 && p.seq <= PROBE_PINGS && Number.isNaN(samples[p.seq - 1])) samples[p.seq - 1] = Date.now() - p.ts;
    });
    udp.bind(0, async () => {
      try { rvAddr = (await dns.promises.lookup(rendezvous.host, { family: 4 })).address; } catch {}
      if (done) return;
      const hello = { matchId: probeId, playerId: me, key, ...(local ? { local: { address: local.address, port: udp.address().port } } : {}) };
      send(hello, rendezvous.port, rendezvous.host);
      timers.push(setInterval(() => { if (!peer) send(hello, rendezvous.port, rendezvous.host); }, 500));
      timers.push(setTimeout(() => { if (!linkedAddr) finish({ failed: true }); }, linkMs));
    });
  });
}
