// SPDX-License-Identifier: MIT
// Pure helpers for tournament commentary in the launcher (ui/commentary.js). No DOM, no audio here: tested with node
// (bridge/test/commentary-view.test.js). Design: docs/design/specs/2026-12-20-obs-commentary-design.md

export const VOICE_SLOTS = 8;
export const MIX_CHUNKS = 5;                 // 20 ms Opus frames per sp.au packet: one packet every 100 ms
export const REPORT_FRESH_MS = 2000;         // a commentator's frame report older than this no longer stamps the mix
const EXTRAP_FRAMES = 30;                    // a report is carried forward at 60 frames a second, at most this far

const roles = t => t?.me?.roles ?? [];

/** What this launcher does for the tournament's commentary. */
export function commentaryRole(t, me) {
  const r = roles(t);
  const tech = r.includes('tech'), commentator = r.includes('commentator');
  return { tech, commentator, host: !!me && tech && t?.voiceHost === me, hostId: t?.voiceHost ?? null, panel: tech || commentator };
}

/** Listening in the game by default: plain viewers yes (their saved choice, on unless they turned it off). The crew
 *  no: a Stream's or Stream Tech's game sound goes into OBS, which already gets the commentary, and a Commentator
 *  would hear their own voice 2 s late. */
export function listenDefault(t, saved) {
  const r = roles(t);
  if (r.includes('tech') || r.includes('stream') || r.includes('commentator')) return false;
  return saved !== '0';
}

/** The saved commentary volume, 0-100 in steps of 5 (default 70). */
export function volumeFrom(saved) {
  const v = Number(saved);
  if (saved === null || saved === undefined || saved === '' || !Number.isFinite(v)) return 70;
  return Math.max(0, Math.min(100, Math.round(v / 5) * 5));
}

/** Slots 0-7 for the commentators on air, stable: someone keeps theirs while on air; a newcomer takes the lowest free. */
export function assignSlots(prev, ids) {
  const out = new Map();
  for (const id of ids) if (prev.has(id) && prev.get(id) < VOICE_SLOTS) out.set(id, prev.get(id));
  const used = new Set(out.values());
  for (const id of ids) {
    if (out.has(id)) continue;
    let s = 0; while (used.has(s)) s++;
    if (s >= VOICE_SLOTS) break;
    out.set(id, s); used.add(s);
  }
  return out;
}

/** The replay frame a report {m, f, at} points to at `now` (60 frames a second, capped). */
export const frameAt = (rep, now) => rep.f + Math.round(Math.min(Math.max(0, now - rep.at) * 0.06, EXTRAP_FRAMES));

/** The stamp for mix audio received at `now`: the freshest commentator report -> {matchId, f}, or null (no
 *  commentator is watching the set in their game: the mix then goes to OBS only, not to viewers). */
export function stampFor(reports, now) {
  let best = null;
  for (const r of reports) if (r && now - r.at <= REPORT_FRESH_MS && (!best || r.at > best.at)) best = r;
  return best ? { matchId: best.m, f: frameAt(best, now) } : null;
}

/** A commentator's frame report from their data channel: {m, f} checked. */
export function parseReport(text, now) {
  let j; try { j = JSON.parse(text); } catch { return null; }
  if (typeof j?.m !== 'string' || !j.m || j.m.length > 64 || !Number.isInteger(j.f) || j.f < 0 || j.f >= 120_000) return null;
  return { m: j.m, f: j.f, at: now };
}

/** Groups encoded Opus frames into sp.au packets: push(b64, stamp) returns a packet {matchId, f, a} once MIX_CHUNKS
 *  frames of one game are in, or when the game changes (the old game's frames go out first). A frame with no stamp
 *  ends the packet in progress and is not sent. */
export class MixPacker {
  constructor() { this.cur = null; }
  push(b64, stamp) {
    let out = null;
    if (!stamp || (this.cur && this.cur.matchId !== stamp.matchId)) { out = this.flush(); if (!stamp) return out; }
    if (!this.cur) this.cur = { matchId: stamp.matchId, f: stamp.f, a: [] };
    this.cur.a.push(b64);
    if (this.cur.a.length >= MIX_CHUNKS) return this.flush() ?? out;
    return out;
  }
  flush() { const c = this.cur; this.cur = null; return c?.a.length ? c : null; }
}

/** Bytes -> base64 (no btoa on big inputs needed: Opus frames are under 400 bytes). */
export function toB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return typeof btoa === 'function' ? btoa(s) : Buffer.from(u8).toString('base64');
}
export function fromB64(b64) {
  const s = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

/** One voice's 20 ms for the bridge: 'C','V',1, slot | u32 seq | int16 samples (floats -1..1 clipped). */
export function voicePacket(slot, seq, f32) {
  const b = new ArrayBuffer(8 + f32.length * 2), v = new DataView(b);
  v.setUint8(0, 0x43); v.setUint8(1, 0x56); v.setUint8(2, 1); v.setUint8(3, slot); v.setUint32(4, seq >>> 0, true);
  for (let i = 0; i < f32.length; i++) {
    const x = Math.max(-1, Math.min(1, f32[i]));
    v.setInt16(8 + i * 2, x < 0 ? x * 32768 : x * 32767, true);
  }
  return b;
}

/** Voice for a commentator: mono Opus up to 32 kbit/s with in-band error correction (the SDP's opus fmtp line). */
export function opusVoice(sdp) {
  const m = /a=rtpmap:(\d+) opus\/48000[^\r\n]*/i.exec(sdp ?? '');
  if (!m) return sdp;
  const pt = m[1], want = { stereo: '0', 'sprop-stereo': '0', useinbandfec: '1', maxaveragebitrate: '32000' };
  const re = new RegExp(`a=fmtp:${pt} ([^\\r\\n]*)`);
  const f = re.exec(sdp);
  if (!f) return sdp.replace(m[0], `${m[0]}\r\na=fmtp:${pt} ${Object.entries(want).map(([k, v]) => `${k}=${v}`).join(';')}`);
  const params = new Map(f[1].split(';').filter(Boolean).map(p => { const [k, ...v] = p.split('='); return [k.trim(), v.join('=')]; }));
  for (const [k, v] of Object.entries(want)) params.set(k, v);
  return sdp.replace(f[0], `a=fmtp:${pt} ${[...params].map(([k, v]) => `${k}=${v}`).join(';')}`);
}

/** Push to talk: the saved mode ('open' | 'key' | 'pad'), key code and pad button. */
export function talkSetting(mode, key, pad) {
  const m = ['open', 'key', 'pad'].includes(mode) ? mode : 'open';
  return { mode: m, key: typeof key === 'string' && key ? key : 'KeyV', pad: Number.isInteger(Number(pad)) && pad !== null && pad !== '' ? Number(pad) : 4 };
}

/** The Browser Source addresses for each voice on air (the fallback without the plugin). */
export function voicePages(origin, key, voices) {
  return voices.map(v => ({ slot: v.slot, name: v.name, url: `${origin}/obs-voice.html?k=${encodeURIComponent(key)}&slot=${v.slot}` }));
}

/** A level meter's width from a peak (0..1): -60 dB -> 0 %, 0 dB -> 100 %. */
export function meterPct(peak) {
  if (!(peak > 0)) return 0;
  const db = 20 * Math.log10(peak);
  return Math.max(0, Math.min(100, Math.round((db + 60) / 60 * 100)));
}
