// SPDX-License-Identifier: MIT
// Accounts - facade over the Rust core (rust-server/core/src/accounts.rs). Records come back as live views: reads
// go to the native store, writes (rec.x = v / delete rec.x) are sent back to it.
import { native } from './addon.js';

export class AccountError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const ok = r => { if (r.error) throw new AccountError(r.error.code, r.error.message); return r.ok; };

function recordView(n, id) {
  const cur = () => n.accountGet(id) ?? {};
  return new Proxy({}, {
    get: (_, k) => (typeof k === 'string' ? cur()[k] : undefined),
    set: (_, k, v) => { n.accountSet(id, k, v === undefined ? null : v); return true; },
    deleteProperty: (_, k) => { n.accountDelete(id, k); return true; },
    has: (_, k) => k in cur(),
    ownKeys: () => Reflect.ownKeys(cur()),
    getOwnPropertyDescriptor: (_, k) => { const c = cur(); return k in c ? { value: c[k], writable: true, enumerable: true, configurable: true } : undefined; },
  });
}

export class AccountStore {
  /** @param {string|null} file  JSON file to persist to; null = memory only (tests). */
  constructor(file = null) {
    this._n = new native.NHub(file ?? null);
    const n = this._n;
    const view = id => (n.accountGet(id) === null ? undefined : recordView(n, id));
    this.players = {
      get: view,
      has: id => n.accountGet(id) !== null,
      keys: () => n.accountIds()[Symbol.iterator](),
      values: () => n.accountIds().map(view)[Symbol.iterator](),
      get size() { return n.accountIds().length; },
    };
  }
  save() { this._n.save(); }
  saveSoon() { this._n.saveSoon(); }
  register(username, password) { return ok(this._n.register(username ?? null, password ?? null)); }
  login(username, password) { return ok(this._n.login(username ?? null, password ?? null)); }
  resume(token) { return ok(this._n.resume(token ?? null)); }
  logout(token) { this._n.logout(String(token)); }
  playerForToken(token) { return this._n.playerForToken(token ?? null) ?? null; }
  get(id) { return this.players.get(id); }
  publicProfile(id) { return this._n.publicProfile(String(id)) ?? null; }
}
