// SPDX-License-Identifier: MIT
// Ear profiles (ui/ears/*.mhr): how sound from each direction reaches one person's two ears. OpenAL Soft's MinPHR02 format at 48 kHz; the
// same reading and the same maths as the DLL (hook/sound.inc.c), so the ear test sounds like the game.
export const RATE = 48000;
const TAPS = 33;                       // 32 samples and one for the fraction of a delay

/** Reads a profile: { ear(degrees, + = right) -> { left, right, delayLeft, delayRight }, level }. `level` makes a sound in front as loud as before. */
export function parseMhr(buf) {
  const v = new DataView(buf), need = n => { if (n > buf.byteLength) throw new Error('ear profile: file too short'); };
  need(19);
  if (String.fromCharCode(...new Uint8Array(buf, 0, 8)) !== 'MinPHR02') throw new Error('ear profile: not a MinPHR02 file');
  const bytes = v.getUint8(12) ? 3 : 2, taps = v.getUint8(14), rings = v.getUint8(18);
  if (v.getUint32(8, true) !== RATE || v.getUint8(13) !== 1 || v.getUint8(15) !== 1 || !taps || taps > 32 || rings < 5 || !(rings & 1)) throw new Error('ear profile: kind not supported');
  need(19 + rings);
  const count = Array.from(new Uint8Array(buf, 19, rings)), sum = a => a.reduce((x, y) => x + y, 0), total = sum(count);
  const base = sum(count.slice(0, rings >> 1)), n = count[rings >> 1], data = 19 + rings, delays = data + total * taps * 2 * bytes;     // the ring at ear height
  if (!n) throw new Error('ear profile: no ring at ear height');
  need(delays + total * 2);
  const sample = (i, s, e) => { const p = data + ((i * taps + s) * 2 + e) * bytes; return bytes === 2 ? v.getInt16(p, true) / 32768 : ((v.getInt8(p + 2) << 16) | v.getUint16(p, true)) / 8388608; };
  const cache = new Map();
  const ear = degrees => {
    const a = ((Math.round(degrees) % 360) + 360) % 360; let r = cache.get(a); if (r) return r;
    const t = a / 360 * n, i0 = Math.floor(t) % n, fr = t - Math.floor(t), out = [];
    for (let e = 0; e < 2; e++) {
      const h = new Float32Array(taps); let d = 0;
      for (const [i, g] of [[base + i0, 1 - fr], [base + (i0 + 1) % n, fr]]) { d += g * v.getUint8(delays + i * 2 + e); for (let s = 0; s < taps; s++) h[s] += g * sample(i, s, e); }
      const whole = Math.floor(d), f = d - whole, o = new Float32Array(TAPS); for (let s = 0; s < taps; s++) { o[s] += h[s] * (1 - f); o[s + 1] += h[s] * f; }
      out.push(o, whole);
    }
    r = { left: out[0], delayLeft: out[1], right: out[2], delayRight: out[3] }; cache.set(a, r); return r;
  };
  let p = 0, k = 0; const f = ear(0);
  for (let z = 100; z < 1500; z += 25, k++) for (const h of [f.left, f.right]) { let re = 0, im = 0; h.forEach((x, s) => { const w = 2 * Math.PI * z * s / RATE; re += x * Math.cos(w); im += x * Math.sin(w); }); p += (re * re + im * im) / 2; }
  return { ear, level: 1 / Math.sqrt(p / k) };
}
