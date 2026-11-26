// Accounts: registration, login, sessions, unique player IDs. Persisted to a JSON file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { withRankedDefaults, reliability } from './ranked.js';
import { rankFor, RANKS } from './rating.js';

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const USERNAME_RE = /^[A-Za-z0-9_\-]{3,16}$/;

export class AccountError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function randomId() {
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  return `SC6-${s.slice(0, 4)}-${s.slice(4)}`;
}

function hashPassword(password, salt = crypto.randomBytes(16)) {
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString('base64'), hash: hash.toString('base64') };
}

function verifyPassword(password, rec) {
  const salt = Buffer.from(rec.salt, 'base64');
  const expected = Buffer.from(rec.hash, 'base64');
  const got = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(got, expected);
}

export class AccountStore {
  /** @param {string|null} file  JSON file to persist to; null = memory only (tests). */
  constructor(file = null) {
    this.file = file;
    this.players = new Map();   // playerId -> record
    this.byName = new Map();    // lowercase username -> playerId
    this.sessions = new Map();  // token -> { playerId, expires }
    this._saveTimer = null;
    if (file && fs.existsSync(file)) this._load();
  }

  _load() {
    const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    for (const p of data.players ?? []) {
      this.players.set(p.id, withRankedDefaults(p));
      this.byName.set(p.username.toLowerCase(), p.id);
    }
    const now = Date.now();
    for (const [token, s] of Object.entries(data.sessions ?? {})) {
      if (s.expires > now) this.sessions.set(token, s);
    }
  }

  save() {
    if (!this.file) return;
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({
      players: [...this.players.values()],
      sessions: Object.fromEntries(this.sessions),
    }, null, 1));
    fs.renameSync(tmp, this.file);
  }

  /** Debounced save so a burst of rating updates writes once. */
  saveSoon() {
    if (!this.file || this._saveTimer) return;
    this._saveTimer = setTimeout(() => this.save(), 500);
    this._saveTimer.unref?.();
  }

  register(username, password) {
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
      throw new AccountError('bad_username', 'Name must be 3-16 letters, digits, _ or -.');
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      throw new AccountError('bad_password', 'Password must be 6-128 characters.');
    }
    if (this.byName.has(username.toLowerCase())) {
      throw new AccountError('name_taken', 'That name is already taken.');
    }
    let id;
    do { id = randomId(); } while (this.players.has(id));
    const rec = {
      id, username,
      pw: hashPassword(password),
      created: Date.now(),
      rating: 1500, wins: 0, losses: 0, rankedGames: 0, casualGames: 0,
      title: 'Wandering Soul',
    };
    withRankedDefaults(rec);
    this.players.set(id, rec);
    this.byName.set(username.toLowerCase(), id);
    const token = this._newSession(id);
    this.save();
    return { player: this.publicProfile(id), token };
  }

  login(username, password) {
    const id = typeof username === 'string' ? this.byName.get(username.toLowerCase()) : undefined;
    const rec = id && this.players.get(id);
    if (!rec || typeof password !== 'string' || !verifyPassword(password, rec.pw)) {
      throw new AccountError('bad_login', 'Wrong name or password.');
    }
    const token = this._newSession(id);
    this.saveSoon();
    return { player: this.publicProfile(id), token };
  }

  resume(token) {
    const s = typeof token === 'string' && this.sessions.get(token);
    if (!s || s.expires < Date.now()) throw new AccountError('bad_session', 'Session expired. Please log in.');
    return { player: this.publicProfile(s.playerId), token };
  }

  logout(token) { this.sessions.delete(token); this.saveSoon(); }

  /** The player a live session token belongs to, else null (HTTP endpoints such as POST /report). */
  playerForToken(token) {
    const s = typeof token === 'string' && this.sessions.get(token);
    return s && s.expires >= Date.now() ? s.playerId : null;
  }

  _newSession(playerId) {
    const token = crypto.randomBytes(24).toString('base64url');
    this.sessions.set(token, { playerId, expires: Date.now() + SESSION_TTL_MS });
    return token;
  }

  get(id) { return this.players.get(id); }

  publicProfile(id) {
    const p = this.players.get(id);
    if (!p) return null;
    const { pw, recent, filters, ...pub } = p;
    const rank = rankFor(p.rating);
    return { ...pub, rank: p.placementLeft > 0 ? 'Unranked (placement)' : rank.name, rankIndex: rank.index,
      peakRankName: RANKS[p.peakRank]?.name ?? rank.name, reliability: reliability(p) };
  }
}
