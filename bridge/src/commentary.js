// SPDX-License-Identifier: MIT
// Tournament commentary in the bridge (design docs/design/specs/2026-12-20-obs-commentary-design.md).
//
// Stream Tech's PC: the launcher page receives each commentator's voice (WebRTC) and sends it here as 20 ms PCM frames
// (binary WebSocket messages, voiceFrame below). The bridge passes them to the paired Conventus OBS plugin over a local
// TCP link (127.0.0.1:7463, ObsLink) and to the Browser Source fallback page (ui/obs-voice.html, /obs/voice socket).
// The launcher's commentary mix (Opus, stamped with match frames) goes from here to the lobby server as sp.au (UDP).
//
// Viewer's PC: sp.au packets from the lobby server wait in an AuQueue until the spectated replay reaches their frame,
// then go to the launcher page, which plays them beside the game's own sound.
//
// The OBS link (all numbers little endian): frame = u32 length (type + payload) | u8 type | payload.
//   1 HELLO     plugin -> bridge  JSON {v:1, name, nonce, id} (paired) or {v:1, name, nonce, code} (pairing)
//   2 CHALLENGE bridge -> plugin  JSON {nonce, proof: HMAC-SHA256(secret, "bridge:" + plugin nonce)}   (paired only)
//   3 PROVE     plugin -> bridge  JSON {proof: HMAC-SHA256(secret, "plugin:" + bridge nonce)}           (paired only)
//   4 WELCOME   bridge -> plugin  JSON {ok:true, voices, id?, secret?}  (id and secret only when it just paired)
//   5 DENY      bridge -> plugin  JSON {error: 'unpaired' | 'bad_code' | 'busy' | 'bad_proof'}, then the bridge closes
//   6 ROSTER    bridge -> plugin  JSON {voices: [{slot, id, name, live, muted}]}
//   7 PCM       bridge -> plugin  u8 slot | u32 seq | int16 samples, 48 kHz mono
//   8 STATUS    plugin -> bridge  JSON {sources: [{slot, active, level}]}  (level: peak dBFS over the last 0.5 s)
// The proofs mean the plugin only takes audio from a bridge that knows its secret, and the bridge only sends to a
// plugin that paired with a code shown in the launcher: another program on the PC can't feed the stream.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const OBS = { HELLO: 1, CHALLENGE: 2, PROVE: 3, WELCOME: 4, DENY: 5, ROSTER: 6, PCM: 7, STATUS: 8 };
export const OBS_FRAME_MAX = 64 * 1024;
export const PCM_RATE = 48000;
export const PCM_SAMPLES = 960;                 // 20 ms
export const VOICE_SLOTS = 8;                   // most commentators per tournament (tn_roles.rs ROLES)
const PAIR_CODE_MS = 5 * 60_000;
const PAIR_CODE_TRIES = 5;
const PLUGINS_MAX = 4;                          // OBS installs paired at once (the oldest is dropped)
const LINKS_MAX = 4;                            // plugin connections at once
const HANDSHAKE_MS = 5000;

// ---------- framing ----------
export function obsFrame(type, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload ?? {}));
  const head = Buffer.alloc(5);
  head.writeUInt32LE(body.length + 1, 0);
  head[4] = type;
  return Buffer.concat([head, body]);
}

/** Splits a TCP stream into frames: push(chunk) -> [{type, body}]; throws on a frame over OBS_FRAME_MAX. */
export class FrameReader {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32LE(0);
      if (n < 1 || n > OBS_FRAME_MAX) throw new Error('bad frame length ' + n);
      if (this.buf.length < 4 + n) break;
      out.push({ type: this.buf[4], body: this.buf.subarray(5, 4 + n) });
      this.buf = this.buf.subarray(4 + n);
    }
    return out;
  }
}

export const hmac = (secret, text) => crypto.createHmac('sha256', Buffer.from(secret, 'hex')).update(text).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hexOk = (s, n) => typeof s === 'string' && new RegExp(`^[0-9a-f]{${n}}$`).test(s);

// ---------- the launcher's voice frames ----------
/** A voice frame from the launcher page: 'C','V',1, slot | u32 seq | int16 samples. null when malformed. */
export function voiceFrame(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8 + 2 || buf[0] !== 0x43 || buf[1] !== 0x56 || buf[2] !== 1) return null;
  const slot = buf[3];
  if (slot >= VOICE_SLOTS || (buf.length - 8) % 2 || buf.length - 8 > PCM_SAMPLES * 2 * 3) return null;
  return { slot, seq: buf.readUInt32LE(4), pcm: buf.subarray(8) };
}

/** The voice list the launcher sends (voice-roster), cleaned: at most VOICE_SLOTS, short names. */
export function cleanRoster(voices) {
  if (!Array.isArray(voices)) return [];
  const seen = new Set();
  return voices.filter(v => v && Number.isInteger(v.slot) && v.slot >= 0 && v.slot < VOICE_SLOTS && !seen.has(v.slot) && seen.add(v.slot))
    .slice(0, VOICE_SLOTS)
    .map(v => ({ slot: v.slot, id: String(v.id ?? '').slice(0, 64), name: String(v.name ?? '').slice(0, 32), live: !!v.live, muted: !!v.muted }));
}

/** The commentary mix the launcher sends (voice-mix): {matchId, f, a} cleaned for sp.au, or null. */
export function cleanMix(m) {
  if (typeof m?.matchId !== 'string' || !m.matchId || m.matchId.length > 64) return null;
  if (!Number.isInteger(m.f) || m.f < 0 || m.f >= 120_000) return null;
  if (!Array.isArray(m.a) || !m.a.length || m.a.length > 6) return null;
  if (!m.a.every(x => typeof x === 'string' && x.length && x.length <= 400 && /^[A-Za-z0-9+/=_-]+$/.test(x))) return null;
  return { matchId: m.matchId, f: m.f, a: m.a };
}

// ---------- viewer: commentary waits for its frame ----------
/** sp.au packets waiting for the replay. The game's mod reports the frame it plays every 250 ms; between reports the
 *  frame is estimated at 60 a second, never more than `extrapCap` past the last report, so when the replay stalls for
 *  inputs the commentary stalls with it. A packet plays once its frame is reached; one already `lateFrames` behind is
 *  dropped; one absurdly far ahead (`aheadFrames`) too. Without a playhead (an older mod) packets play at once. */
export class AuQueue {
  constructor({ max = 100, lateFrames = 45, aheadFrames = 1800, extrapCap = 20 } = {}) {
    Object.assign(this, { max, lateFrames, aheadFrames, extrapCap });
    this.q = []; this.dropped = 0;
  }
  push(p) {
    if (!Number.isInteger(p?.f) || !Array.isArray(p.a)) return;
    if (this.q.some(x => x.f === p.f)) return;                 // a duplicate (UDP)
    this.q.push({ f: p.f, a: p.a });
    this.q.sort((x, y) => x.f - y.f);
    while (this.q.length > this.max) { this.q.shift(); this.dropped++; }
  }
  /** The frame on screen now, estimated (null: no playhead). */
  est(played, playedAt, now) {
    if (!Number.isInteger(played)) return null;
    return played + Math.min(Math.max(0, now - playedAt) * 0.06, this.extrapCap);
  }
  /** Packets due at frame `est` (in frame order); drops the late and the absurd. */
  take(est) {
    if (est === null) { const all = this.q; this.q = []; return all; }
    const out = [];
    this.q = this.q.filter(p => {
      if (p.f < est - this.lateFrames || p.f > est + this.aheadFrames) { this.dropped++; return false; }
      if (p.f <= est) { out.push(p); return false; }
      return true;
    });
    return out;
  }
  clear() { this.q = []; }
}

// ---------- pairing ----------
/** obs-pairing.json in the stream folder: {pageKey, plugins: [{id, secret, name, at}]}. The page key goes in the
 *  Browser Source addresses (obs-voice.html?k=...), the plugin secrets prove each side of the OBS link. */
export class PairingStore {
  constructor(file) {
    this.file = file;
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    this.pageKey = hexOk(d.pageKey, 32) ? d.pageKey : crypto.randomBytes(16).toString('hex');
    this.plugins = Array.isArray(d.plugins) ? d.plugins.filter(p => hexOk(p?.id, 16) && hexOk(p?.secret, 64)).slice(-PLUGINS_MAX) : [];
    this.code = null;
    if (!hexOk(d.pageKey, 32)) this.save();
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ pageKey: this.pageKey, plugins: this.plugins }, null, 1));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch {}
  }
  /** A new 6-digit code for 5 minutes (the old one stops working). */
  newCode(now = Date.now()) {
    this.code = { code: String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'), until: now + PAIR_CODE_MS, tries: 0 };
    return { code: this.code.code, until: this.code.until };
  }
  /** A plugin typed `code`: a new pairing {id, secret}, or null (wrong, used, expired; 5 wrong tries end the code). */
  redeem(code, name, now = Date.now()) {
    const c = this.code;
    if (!c || now > c.until) { this.code = null; return null; }
    if (typeof code !== 'string' || code.replace(/\D/g, '') !== c.code) { if (++c.tries >= PAIR_CODE_TRIES) this.code = null; return null; }
    this.code = null;
    const p = { id: crypto.randomBytes(8).toString('hex'), secret: crypto.randomBytes(32).toString('hex'), name: String(name ?? 'OBS').slice(0, 32), at: now };
    this.plugins = [...this.plugins, p].slice(-PLUGINS_MAX);
    this.save();
    return p;
  }
  find(id) { return this.plugins.find(p => p.id === id) ?? null; }
  forget() { this.plugins = []; this.code = null; this.save(); }
}

// ---------- the OBS link ----------
/** The TCP server the Conventus OBS plugin connects to (127.0.0.1 only). onChange() runs when links or statuses change. */
export class ObsLink {
  constructor({ store, port = 7463, host = '127.0.0.1', log = () => {}, onChange = () => {}, roster = () => [] }) {
    Object.assign(this, { store, port, host, log, onChange, roster });
    this.links = new Set();
    this.server = null;
  }
  async listen() {
    this.server = net.createServer(sock => this.accept(sock));
    await new Promise((res, rej) => { this.server.once('error', rej); this.server.listen(this.port, this.host, () => { this.server.off('error', rej); res(); }); });
    this.port = this.server.address().port;
    return this;
  }
  close() {
    for (const l of this.links) l.sock.destroy();
    this.links.clear();
    return new Promise(r => this.server ? this.server.close(() => r()) : r());
  }
  /** Paired plugins connected now, with what they report. */
  status() {
    return [...this.links].filter(l => l.ok).map(l => ({ name: l.name, sources: l.sources ?? [] }));
  }
  accept(sock) {
    if (this.links.size >= LINKS_MAX) { sock.end(obsFrame(OBS.DENY, { error: 'busy' })); return; }
    const l = { sock, ok: false, reader: new FrameReader(), name: 'OBS', nonce: null, pair: null };
    this.links.add(l);
    sock.setNoDelay(true);
    const timer = setTimeout(() => { if (!l.ok) sock.destroy(); }, HANDSHAKE_MS);
    const deny = error => { sock.end(obsFrame(OBS.DENY, { error })); l.dead = true; };
    sock.on('data', chunk => {
      if (l.dead) return;
      let frames;
      try { frames = l.reader.push(chunk); } catch { sock.destroy(); return; }
      for (const f of frames) {
        if (l.dead) return;
        let j = null;
        if (f.type !== OBS.PCM) { try { j = JSON.parse(f.body.toString()); } catch { return deny('bad_frame'); } }
        if (!l.ok) {
          if (f.type === OBS.HELLO && !l.nonce) {
            if (!hexOk(j?.nonce, 32)) return deny('bad_frame');
            l.name = String(j.name ?? 'OBS').slice(0, 32);
            if (j.code !== undefined) {
              const p = this.store.redeem(String(j.code), l.name);
              if (!p) return deny('bad_code');
              l.ok = true; l.pair = p;
              this.log(`bridge: OBS plugin paired (${l.name})`);
              sock.write(obsFrame(OBS.WELCOME, { ok: true, id: p.id, secret: p.secret, voices: this.roster() }));
              this.onChange();
              continue;
            }
            const p = this.store.find(j.id);
            if (!p) return deny('unpaired');
            l.pair = p; l.nonce = crypto.randomBytes(16).toString('hex');
            sock.write(obsFrame(OBS.CHALLENGE, { nonce: l.nonce, proof: hmac(p.secret, 'bridge:' + j.nonce) }));
            continue;
          }
          if (f.type === OBS.PROVE && l.nonce) {
            if (!same(j?.proof, hmac(l.pair.secret, 'plugin:' + l.nonce))) return deny('bad_proof');
            l.ok = true;
            this.log(`bridge: OBS plugin connected (${l.name})`);
            sock.write(obsFrame(OBS.WELCOME, { ok: true, voices: this.roster() }));
            this.onChange();
            continue;
          }
          return deny('bad_frame');
        }
        if (f.type === OBS.STATUS && Array.isArray(j?.sources)) {
          l.sources = j.sources.slice(0, 32).filter(s => Number.isInteger(s?.slot)).map(s => ({ slot: s.slot, active: !!s.active, level: Number.isFinite(s.level) ? Math.max(-120, Math.min(0, s.level)) : -120 }));
          this.onChange();
        }
      }
    });
    const gone = () => { clearTimeout(timer); if (this.links.delete(l) && l.ok) { this.log(`bridge: OBS plugin gone (${l.name})`); this.onChange(); } };
    sock.on('close', gone);
    sock.on('error', () => sock.destroy());
  }
  /** A voice's PCM to every connected plugin (dropped for a link whose socket is backed up). */
  pcm(slot, seq, samples) {
    if (!this.links.size) return;
    const body = Buffer.alloc(5 + samples.length);
    body[0] = slot; body.writeUInt32LE(seq >>> 0, 1); samples.copy(body, 5);
    const fr = obsFrame(OBS.PCM, body);
    for (const l of this.links) if (l.ok && l.sock.writableLength < 256 * 1024) l.sock.write(fr);
  }
  sendRoster(voices) { const fr = obsFrame(OBS.ROSTER, { voices }); for (const l of this.links) if (l.ok) l.sock.write(fr); }
  /** Unpair everything: drop the links. */
  forget() { this.store.forget(); for (const l of this.links) l.sock.destroy(); this.links.clear(); this.onChange(); }
}
