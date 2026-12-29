// SPDX-License-Identifier: MIT
// CriWare HCA decoder (pure JS) for the launcher music: v2.0 streams without encryption (ciph 0), intensity stereo or
// high-frequency rebuild, which is what SOULCALIBUR VI's BGM uses. Anything else fails with a clear message.
// The IMDCT window is not a closed-form curve: it is read from the game's own exe (findHcaWindow), in memory only.
const SUB = 128, SUBFRAMES = 8, FRAME_SAMPLES = SUB * SUBFRAMES;

const CRC_TABLE = (() => { const t = new Uint16Array(256); for (let i = 0; i < 256; i++) { let r = i << 8; for (let b = 0; b < 8; b++) r = r & 0x8000 ? ((r << 1) ^ 0x8005) & 0xFFFF : (r << 1) & 0xFFFF; t[i] = r; } return t; })();
/** CRC-16 (poly 0x8005, init 0) as HCA headers and frames use; a whole block including its CRC sums to 0. */
export function crc16(b) { let c = 0; for (const x of b) c = ((c << 8) ^ CRC_TABLE[(c >> 8) ^ x]) & 0xFFFF; return c; }

// resolution from the noise curve position (curve positions past the end give 0)
const INVERT = [14, 14, 14, 14, 14, 14, 13, 13, 13, 13, 13, 13, 12, 12, 12, 12, 12, 12, 11, 11, 11, 11, 11, 11, 10, 10, 10, 10, 10, 10, 10,
  9, 9, 9, 9, 9, 9, 8, 8, 8, 8, 8, 8, 7, 6, 6, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const MAX_BITS = [0, 2, 3, 3, 4, 4, 4, 4, 5, 6, 7, 8, 9, 10, 11, 12];
// scalefactor step = 53/128 octave; resolution r quantizes to +-max(r) levels
const SCALE = Float64Array.from({ length: 64 }, (_, i) => Math.sqrt(128) * 2 ** ((53 / 128) * (i - 63)));
const MAXV = [0, 1, 2, 3, 4, 5, 6, 7, 15, 31, 63, 127, 255, 511, 1023, 2047];
const RANGE = Float64Array.from(MAXV, m => (m ? 2 / (2 * m + 1) : 0));
// resolutions 1-7: prefix codes, values in the order 0, +1, -1, +2, -2 ...; the shortest (one bit less) come first
const READ_BITS = new Uint8Array(128), READ_VAL = new Float64Array(128);
for (let r = 1; r < 8; r++) {
  const bits = MAX_BITS[r], m = MAXV[r], short = (1 << bits) - (2 * m + 1);
  const vals = [0]; for (let v = 1; v <= m; v++) vals.push(v, -v);
  for (let code = 0, vi = 0; code < 1 << bits; vi++) {
    const len = vi < short ? bits - 1 : bits, n = len < bits ? 2 : 1;
    for (let k = 0; k < n; k++, code++) { READ_BITS[r * 16 + code] = len; READ_VAL[r * 16 + code] = vals[vi]; }
  }
}
// orthonormal DCT-IV, N = 128
const DCT = (() => { const m = new Float64Array(SUB * SUB), s = Math.sqrt(2 / SUB); for (let n = 0; n < SUB; n++) for (let k = 0; k < SUB; k++) m[n * SUB + k] = s * Math.cos(Math.PI / SUB * (n + 0.5) * (k + 0.5)); return m; })();

/** One subframe's IMDCT with the overlap: spectra (128) -> 128 samples; prev (128) carries into the next call. */
export function imdct(spec, prev, window, out = new Float64Array(SUB)) {
  const y = new Float64Array(SUB);
  for (let n = 0; n < SUB; n++) { let a = 0; const row = n * SUB; for (let k = 0; k < SUB; k++) a += DCT[row + k] * spec[k]; y[n] = a; }
  const H = SUB / 2;
  for (let i = 0; i < H; i++) {
    out[i] = window[i] * y[i + H] + prev[i];
    out[i + H] = window[i + H] * y[SUB - 1 - i] - prev[i + H];
    prev[i] = window[SUB - 1 - i] * y[H - i - 1];
    prev[i + H] = window[H - i - 1] * y[i];
  }
  return out;
}

class Bits {
  constructor(b) { this.b = b; this.p = 0; }
  read(n) { let v = 0; for (let i = 0; i < n; i++, this.p++) v = (v << 1) | ((this.b[this.p >> 3] >> (7 - (this.p & 7))) & 1); return v; }
  skip(n) { this.p += n; }
}

/** HCA header: { version, headerSize, channels, sampleRate, frames, delay, padding, frameSize, minRes, maxRes, ... } */
export function parseHcaHeader(buf) {
  const id = o => String.fromCharCode(...buf.subarray(o, o + 4).map(c => c & 0x7F));
  if (buf.length < 8 || id(0) !== 'HCA\0') throw new Error('not an HCA stream');
  const h = { version: buf.readUInt16BE(4), headerSize: buf.readUInt16BE(6), ciph: 0, ath: null, loop: null, stereoBands: 0, hfr: 0, tracks: 1 };
  if (crc16(buf.subarray(0, h.headerSize))) throw new Error('HCA header checksum mismatch');
  for (let p = 8; p + 4 <= h.headerSize - 2; ) {
    const c = id(p);
    if (c === 'fmt\0') { h.channels = buf[p + 4]; h.sampleRate = buf.readUIntBE(p + 5, 3); h.frames = buf.readUInt32BE(p + 8); h.delay = buf.readUInt16BE(p + 12); h.padding = buf.readUInt16BE(p + 14); p += 16; }
    else if (c === 'comp') { h.frameSize = buf.readUInt16BE(p + 4); h.minRes = buf[p + 6]; h.maxRes = buf[p + 7]; h.tracks = buf[p + 8]; h.bands = buf[p + 10]; h.baseBands = buf[p + 11]; h.stereoBands = buf[p + 12]; h.hfr = buf[p + 13]; p += 16; }
    else if (c === 'dec\0') throw new Error('HCA v1 "dec" streams are not supported');
    else if (c === 'loop') { h.loop = { start: buf.readUInt32BE(p + 4), end: buf.readUInt32BE(p + 8), startDelay: buf.readUInt16BE(p + 12), endPadding: buf.readUInt16BE(p + 14) }; p += 16; }
    else if (c === 'ath\0') { h.ath = buf.readUInt16BE(p + 4); p += 6; }
    else if (c === 'ciph') { h.ciph = buf.readUInt16BE(p + 4); p += 6; }
    else if (c === 'rva\0') { h.volume = buf.readFloatBE(p + 4); p += 8; }
    else if (c === 'vbr\0') throw new Error('HCA VBR streams are not supported');
    else if (c === 'comm') { p += 5 + buf[p + 4]; }
    else break;                                                       // 'pad\0' (or unknown): header padding follows
  }
  if (!h.channels || !h.frameSize) throw new Error('HCA header without fmt/comp');
  return h;
}

/** Decodes a whole HCA stream: { sampleRate, channels, pcm: Int16Array interleaved, loop: { start, end } | null }
 *  (sample positions after the encoder delay). window: the 128-float IMDCT window (findHcaWindow). */
export function decodeHca(buf, { window }) {
  const h = parseHcaHeader(buf);
  if (h.ciph !== 0) throw new Error(`encrypted HCA (cipher type ${h.ciph}) is not supported`);
  if (h.version < 0x200 || h.version >= 0x300) throw new Error('HCA version ' + h.version.toString(16) + ' is not supported');
  if (h.ath) throw new Error('HCA ATH curve type ' + h.ath + ' is not supported');
  if (h.stereoBands || h.hfr) throw new Error('HCA intensity stereo / high-frequency bands are not supported');
  if (h.minRes === 0) throw new Error('HCA noise fill (min resolution 0) is not supported');
  if (!window || window.length !== SUB) throw new Error('no HCA IMDCT window');
  const C = h.channels, bands = h.baseBands, total = h.frames * FRAME_SAMPLES;
  const out = new Float32Array(total * C);
  const ch = Array.from({ length: C }, () => ({ sf: new Uint8Array(SUB), res: new Uint8Array(SUB), gain: new Float64Array(SUB), spec: new Float64Array(SUB), prev: new Float64Array(SUB) }));
  const wave = new Float64Array(SUB);
  for (let f = 0; f < h.frames; f++) {
    const at = h.headerSize + f * h.frameSize, frame = buf.subarray(at, at + h.frameSize);
    if (frame.length < h.frameSize) throw new Error(`HCA stream truncated at frame ${f}`);
    if (frame.readUInt16BE(0) !== 0xFFFF || crc16(frame)) throw new Error(`HCA frame ${f} is damaged`);
    const br = new Bits(frame); br.skip(16);
    const noise = br.read(9), boundary = br.read(7), packed = (noise << 8) - boundary;
    for (const c of ch) {
      const delta = br.read(3);
      if (delta >= 6) for (let i = 0; i < bands; i++) c.sf[i] = br.read(6);
      else if (delta > 0) {
        const esc = (1 << delta) - 1; let v = br.read(6); c.sf[0] = v;
        for (let i = 1; i < bands; i++) {
          const d = br.read(delta);
          if (d === esc) v = br.read(6); else { v = v + d - (esc >> 1); if (v < 0 || v > 63) throw new Error(`HCA frame ${f}: bad scalefactor`); }
          c.sf[i] = v;
        }
      } else c.sf.fill(0);
      for (let i = 0; i < bands; i++) {
        let r = 0; const s = c.sf[i];
        if (s > 0) {
          const pos = ((packed + i) >> 8) + 1 - ((5 * s) >> 1);
          r = pos < 0 ? 15 : pos < INVERT.length ? INVERT[pos] : 0;
          r = Math.min(h.maxRes, Math.max(h.minRes, r));
        }
        c.res[i] = r; c.gain[i] = SCALE[s] * RANGE[r];
      }
    }
    for (let s = 0; s < SUBFRAMES; s++) {
      for (const c of ch) {
        for (let i = 0; i < bands; i++) {
          const r = c.res[i], bits = MAX_BITS[r];
          let q = 0;
          if (r > 7) { const code = br.read(bits); q = (code >> 1) * (code & 1 ? -1 : 1); if (!q) br.skip(-1); }
          else if (r > 0) { const code = br.read(bits); br.skip(READ_BITS[r * 16 + code] - bits); q = READ_VAL[r * 16 + code]; }
          c.spec[i] = c.gain[i] * q;
        }
        c.spec.fill(0, bands);
      }
      if (br.p > (h.frameSize - 2) * 8) throw new Error(`HCA frame ${f} overruns its bits`);
      for (let k = 0; k < C; k++) {
        imdct(ch[k].spec, ch[k].prev, window, wave);
        const base = (f * FRAME_SAMPLES + s * SUB) * C + k;
        for (let i = 0; i < SUB; i++) out[base + i * C] = wave[i];
      }
    }
  }
  const start = h.delay, end = total - h.padding;
  const pcm = new Int16Array((end - start) * C);
  for (let i = 0; i < pcm.length; i++) { const v = Math.round(out[start * C + i] * 32768); pcm[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v; }
  const loop = h.loop && { start: h.loop.start * FRAME_SAMPLES + h.loop.startDelay - h.delay, end: Math.min(end - start, h.loop.end * FRAME_SAMPLES + FRAME_SAMPLES - h.loop.endPadding - h.delay) };
  return { sampleRate: h.sampleRate, channels: C, pcm, loop };
}

/** The HCA IMDCT window from the game exe: 128 floats, rising |w| with w[i]^2 + w[127-i]^2 = 1 and the second half
 *  stored negative. Found next to the decoder's resolution table (2/3, 2/5, 2/7 ...). Returns null if not found. */
export function findHcaWindow(exe) {
  const ok = o => {
    if (o < 0 || o + 512 > exe.length) return false;
    for (let i = 0; i < 128; i++) {
      const a = exe.readFloatLE(o + i * 4), b = exe.readFloatLE(o + (127 - i) * 4);
      if (!(Math.abs(a * a + b * b - 1) < 1e-5) || (i < 64 ? !(a > 0) : !(a < 0))) return false;
      if (i > 0 && i < 64 && !(a > exe.readFloatLE(o + i * 4 - 4))) return false;
    }
    return true;
  };
  const pat = Buffer.alloc(12); pat.writeFloatLE(2 / 3, 0); pat.writeFloatLE(2 / 5, 4); pat.writeFloatLE(2 / 7, 8);
  for (let at = exe.indexOf(pat); at >= 0; at = exe.indexOf(pat, at + 1))
    for (let o = at - 512; o >= Math.max(0, at - 0x2000); o -= 4) if (ok(o)) return Float64Array.from({ length: 128 }, (_, i) => exe.readFloatLE(o + i * 4));
  return null;
}

/** 16-bit PCM WAV file. */
export function encodeWav({ sampleRate, channels, pcm }) {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22); h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
