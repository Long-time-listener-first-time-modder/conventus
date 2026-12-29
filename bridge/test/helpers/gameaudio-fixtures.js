// SPDX-License-Identifier: MIT
// Synthetic CriWare files for the gameaudio tests: @UTF tables, AFS2 archives, ACB cue chains and HCA streams built
// from scratch with known contents. No real game data is used.
import { crc16 } from '../../src/gameaudio/hca.js';

const T = { u8: 0, s8: 1, u16: 2, s16: 3, u32: 4, s32: 5, u64: 6, f32: 8, str: 0xA, data: 0xB };
const SIZE = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 8, 8: 4, 0xA: 4, 0xB: 8 };

/** cols: [{ name, type: 'u8'|'u16'|..|'str'|'data', storage: 'row'|'const'|'zero', value? }], rows: [{ name: value }] */
export function makeUtf(tableName, cols, rows) {
  const strings = ['<NULL>\0', tableName + '\0'], strOff = s => { const at = strings.join('').length; strings.push(s + '\0'); return at; };
  const datas = []; let dataLen = 0;
  const dataOff = b => { const at = dataLen; datas.push(b); dataLen += b.length; return at; };
  const put = (type, v, out) => {
    const b = Buffer.alloc(SIZE[T[type]]);
    switch (type) {
      case 'u8': b.writeUInt8(v); break; case 's8': b.writeInt8(v); break;
      case 'u16': b.writeUInt16BE(v); break; case 's16': b.writeInt16BE(v); break;
      case 'u32': b.writeUInt32BE(v); break; case 's32': b.writeInt32BE(v); break;
      case 'u64': b.writeBigUInt64BE(BigInt(v)); break; case 'f32': b.writeFloatBE(v); break;
      case 'str': b.writeUInt32BE(strOff(v)); break;
      case 'data': if (v && v.length) { b.writeUInt32BE(dataOff(v)); b.writeUInt32BE(v.length, 4); } break;
    }
    out.push(b);
  };
  const colParts = [];
  for (const c of cols) {
    const flag = { zero: 0x10, const: 0x30, row: 0x50 }[c.storage ?? 'row'] | T[c.type];
    const h = Buffer.alloc(5); h[0] = flag; h.writeUInt32BE(strOff(c.name), 1); colParts.push(h);
    if (c.storage === 'const') put(c.type, c.value, colParts);
  }
  const rowParts = [];
  for (const r of rows) for (const c of cols) if ((c.storage ?? 'row') === 'row') put(c.type, r[c.name], rowParts);
  const rowWidth = cols.filter(c => (c.storage ?? 'row') === 'row').reduce((s, c) => s + SIZE[T[c.type]], 0);
  const colBuf = Buffer.concat(colParts), rowBuf = Buffer.concat(rowParts);
  const strBuf = Buffer.from(strings.join(''), 'latin1');
  const rowsAt = 0x18 + colBuf.length, strAt = rowsAt + rowBuf.length, dataAt = strAt + strBuf.length;
  const head = Buffer.alloc(0x20);
  head.write('@UTF', 0, 'latin1');
  head.writeUInt32BE(dataAt + dataLen, 4);
  head.writeUInt16BE(1, 8); head.writeUInt16BE(rowsAt, 10); head.writeUInt32BE(strAt, 12); head.writeUInt32BE(dataAt, 16);
  head.writeUInt32BE(strings[0].length, 20);               // table name: the 2nd string
  head.writeUInt16BE(cols.length, 24); head.writeUInt16BE(rowWidth, 26); head.writeUInt32BE(rows.length, 28);
  return Buffer.concat([head, colBuf, rowBuf, strBuf, ...datas]);
}

/** files: [[id, Buffer]] -> AFS2 archive with 2-byte ids, 4-byte offsets and the given alignment */
export function makeAfs2(files, align = 32) {
  const n = files.length, headLen = 16 + n * 2 + (n + 1) * 4;
  const head = Buffer.alloc(headLen);
  head.write('AFS2', 0, 'latin1'); head[4] = 1; head[5] = 4; head[6] = 2; head[7] = 0;
  head.writeUInt32LE(n, 8); head.writeUInt32LE(align, 12);
  files.forEach(([id], i) => head.writeUInt16LE(id, 16 + i * 2));
  const parts = [head]; let pos = headLen;
  files.forEach(([, data], i) => {
    head.writeUInt32LE(pos, 16 + n * 2 + i * 4);            // stored offsets are unaligned; readers align them up
    const start = Math.ceil(pos / align) * align;
    parts.push(Buffer.alloc(start - pos), data); pos = start + data.length;
  });
  head.writeUInt32LE(pos, 16 + n * 2 + n * 4);
  return Buffer.concat(parts);
}

/** MSB-first bit writer */
export class BitWriter {
  constructor() { this.bytes = []; this.acc = 0; this.n = 0; }
  write(v, bits) { for (let i = bits - 1; i >= 0; i--) { this.acc = (this.acc << 1) | ((v >> i) & 1); if (++this.n === 8) { this.bytes.push(this.acc); this.acc = 0; this.n = 0; } } }
  buffer(size) { const b = Buffer.alloc(size); Buffer.from(this.bytes).copy(b); if (this.n) b[this.bytes.length] = this.acc << (8 - this.n); return b; }
}

const chunk = (id, body) => Buffer.concat([Buffer.from(id, 'latin1'), body]);
/** HCA v2.0 header: { channels, rate, frames, frameSize, delay, padding, minRes, maxRes, bands, loop?, ciph? } */
export function makeHcaHeader(o) {
  const fmt = Buffer.alloc(12); fmt[0] = o.channels; fmt.writeUIntBE(o.rate, 1, 3); fmt.writeUInt32BE(o.frames, 4); fmt.writeUInt16BE(o.delay ?? 0, 8); fmt.writeUInt16BE(o.padding ?? 0, 10);
  const comp = Buffer.alloc(12); comp.writeUInt16BE(o.frameSize, 0); comp[2] = o.minRes ?? 1; comp[3] = o.maxRes ?? 15; comp[4] = 1; comp[5] = 0;
  comp[6] = o.bands ?? 128; comp[7] = o.bands ?? 128; comp[8] = o.stereoBands ?? 0; comp[9] = o.hfr ?? 0;
  const parts = [chunk('fmt\0', fmt), chunk('comp', comp)];
  if (o.loop) { const l = Buffer.alloc(12); l.writeUInt32BE(o.loop.start, 0); l.writeUInt32BE(o.loop.end, 4); l.writeUInt16BE(o.loop.startDelay ?? 0, 8); l.writeUInt16BE(o.loop.endPadding ?? 0, 10); parts.push(chunk('loop', l)); }
  const c = Buffer.alloc(2); c.writeUInt16BE(o.ciph ?? 0); parts.push(chunk('ciph', c));
  const body = Buffer.concat(parts), size = 8 + body.length + 4 + 2;   // + 'pad\0' + crc
  const head = Buffer.alloc(8); head.write('HCA\0', 0, 'latin1'); head.writeUInt16BE(0x200, 4); head.writeUInt16BE(size, 6);
  const h = Buffer.concat([head, body, Buffer.from('pad\0', 'latin1'), Buffer.alloc(2)]);
  h.writeUInt16BE(crc16(h.subarray(0, size - 2)), size - 2);
  return h;
}

/** One HCA frame, every channel the same: scalefactors sf[band] (6-bit, delta_bits 6), noise level 0, then for each of
 *  the 8 subframes the codes given by code(subframe, band, resolution) -> [value, bits]. */
export function makeHcaFrame({ channels, frameSize, bands = 128, sf, code, noise = 0 }) {
  const w = new BitWriter();
  w.write(0xFFFF, 16); w.write(noise, 9); w.write(0, 7);
  for (let c = 0; c < channels; c++) { w.write(6, 3); for (let i = 0; i < bands; i++) w.write(sf[i], 6); }
  for (let s = 0; s < 8; s++) for (let c = 0; c < channels; c++) for (let i = 0; i < bands; i++) { const [v, bits] = code(s, i); if (bits) w.write(v, bits); }
  const f = w.buffer(frameSize);
  f.writeUInt16BE(crc16(f.subarray(0, frameSize - 2)), frameSize - 2);
  return f;
}
