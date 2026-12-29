// SPDX-License-Identifier: MIT
// Fake network conditions for the test harness (tools/two_launchers.js --netsim delay,jitter,loss).
// Shapes the datagrams a bridge sends to its peer: one-way delay, +/- jitter, random loss.
// Never active in a normal launcher: it needs SC6_HARNESS=1 in the environment as well as SC6_NETSIM.

export function parseNetsim(s) {
  if (typeof s !== 'string' || !s.trim()) return null;
  const p = s.split(',').map(x => Number(x.trim()));
  if (!p.length || p.some(x => !Number.isFinite(x) || x < 0)) return null;
  const [d = 0, j = 0, l = 0] = p;
  const cfg = { delayMs: Math.min(d, 2000), jitterMs: Math.min(j, 2000), lossPct: Math.min(l, 100) };
  return cfg.delayMs || cfg.jitterMs || cfg.lossPct ? cfg : null;
}

export function netsimFromEnv(env = process.env) {
  return env.SC6_HARNESS === '1' ? parseNetsim(env.SC6_NETSIM) : null;
}

/** send(fn): runs fn after the simulated delay, or never (lost). setTimer/rand are injectable for tests. */
export function createNetSim(cfg, { setTimer = (fn, ms) => setTimeout(fn, ms), rand = Math.random } = {}) {
  const st = { sent: 0, dropped: 0, delivered: 0 };
  return {
    cfg,
    send(fn) {
      st.sent++;
      if (cfg.lossPct > 0 && rand() < cfg.lossPct / 100) { st.dropped++; return; }
      const j = cfg.jitterMs ? (rand() * 2 - 1) * cfg.jitterMs : 0;
      setTimer(() => { st.delivered++; fn(); }, Math.max(0, Math.round(cfg.delayMs + j)));
    },
    stats: () => ({ ...st }),
  };
}
