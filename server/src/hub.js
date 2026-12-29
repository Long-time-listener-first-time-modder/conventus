// SPDX-License-Identifier: MIT
// Hub - facade over the Rust core (rust-server/core/src/hub). Same API as the original server/src/hub.js: the native
// hub keeps all state; every call passes this hub's clock in and delivers the native outbox to the send callbacks.
import { native } from './addon.js';

export class HubError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function compareVersions(a, b) {
  const n = v => String(v).split('-')[0].split('.').map(x => parseInt(x, 10) || 0);
  const x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

export class Hub {
  constructor(accounts, { now = () => Date.now(), random = null, minVersion = null, downloadUrl = null, log = () => {}, offerMs, netcode = null, launcherKeys = [], chatNeedsGame = false } = {}) {
    this.accounts = accounts;
    this._n = accounts._n;
    this.now = now;
    this.log = log;
    this.udpSend = null;
    this._sends = new Map();
    this._n.configure({ minVersion, downloadUrl, netcode, launcherKeys, chatNeedsGame, offerMs: offerMs ?? null, fixedRandom: typeof random === 'function' ? random() : null });
  }
  _out(list) {
    for (const o of list) {
      if (o.k === 'ws') this._sends.get(o.c)?.(o.m);
      else if (o.k === 'udp') this.udpSend?.(o.ep, o.m);
      else if (o.k === 'feed') this.onFeed?.(o.id, o.m);   // a public tournament's live feed event (tn_scale.rs)
      else this.log(o.s);
    }
  }
  connect(connId, send, remote = {}) { this._sends.set(connId, send); this._out(this._n.connect(connId, remote ?? {}, this.now())); }
  disconnect(connId) { this._out(this._n.disconnect(connId, this.now())); this._sends.delete(connId); }
  handle(connId, msg) {
    if (!msg || typeof msg !== 'object') return;
    this._out(this._n.handle(connId, msg, this.now()));
  }
  onUdp(packet, endpoint) { this._out(this._n.onUdp(packet ?? null, { address: endpoint?.address, port: endpoint?.port }, this.now())); }
  tickMatchmaking() { this._out(this._n.tick(this.now())); }
  _startMatch(players, mode) { const r = this._n.startMatch(players, mode, this.now()); this._out(r.out); return r.match; }
  get matches() { return new Map(Object.entries(this._n.matches())); }
  get tournaments() { return new Map(Object.entries(this._n.tournaments())); }
  /** Tournament backup (rust-server/core/src/hub/tn_roles.rs): the saved form, and loading one (replaces all). */
  tnSnapshot() { return this._n.tnSnapshot(); }
  tnRestore(v) { return this._n.tnRestore(v, this.now()); }
  get online() { const n = this._n; return { get size() { return n.onlineCount(); } }; }
  get queues() {
    const q = kind => {
      const a = this._n.queue(kind);
      a.push = (...e) => { for (const x of e) this._n.queuePush(kind, x); return a.length + e.length; };
      return a;
    };
    return { casual: q('casual'), ranked: q('ranked') };
  }
}
