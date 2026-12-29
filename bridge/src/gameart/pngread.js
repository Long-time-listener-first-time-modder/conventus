// SPDX-License-Identifier: MIT
// PNG -> RGBA pixels, for health bar packs (pictures players make in any paint program). Greyscale, grey + alpha,
// RGB, RGBA and palette pictures, 1-16 bits, not interlaced (Adam7 is refused with a clear message). A 16-bit sample
// keeps its top byte. Only the chunks a picture needs are read; a damaged one is refused, never guessed at.
import zlib from 'node:zlib';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
export const PNG_MAX_SIDE = 4096;

/** Is this a PNG at all (the signature)? */
export const isPng = buf => Buffer.isBuffer(buf) && buf.length > 8 && buf.subarray(0, 8).equals(SIG);

/** { w, h } from the header alone, or null. */
export function pngSize(buf) {
  if (!isPng(buf) || buf.length < 24 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };

/** buf -> { w, h, rgba } (8 bits per channel, straight alpha). Throws Error with a plain reason. */
export function decodePng(buf) {
  if (!isPng(buf)) throw new Error('not a PNG picture');
  let p = 8, hdr = null, plte = null, trns = null; const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('latin1', p + 4, p + 8);
    if (p + 12 + len > buf.length) throw new Error('the PNG is cut short');
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') hdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], type: data[9], interlace: data[12] };
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!hdr) throw new Error('the PNG has no header');
  const { w, h, depth, type, interlace } = hdr;
  if (!(w >= 1 && h >= 1 && w <= PNG_MAX_SIDE && h <= PNG_MAX_SIDE)) throw new Error(`the picture is ${w}x${h}; at most ${PNG_MAX_SIDE}x${PNG_MAX_SIDE}`);
  if (interlace) throw new Error('interlaced PNGs are not supported: save it again without interlacing');
  const chans = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!chans || ![1, 2, 4, 8, 16].includes(depth) || (type !== 0 && type !== 3 && depth < 8) || (type === 3 && depth > 8)) throw new Error('unsupported PNG colour type');
  if (type === 3 && !plte) throw new Error('the PNG palette is missing');
  const bpp = Math.max(1, (chans * depth) >> 3), stride = Math.ceil((w * chans * depth) / 8);
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: (stride + 1) * h + 1024 }); }
  catch { throw new Error('the PNG picture data is damaged'); }
  if (raw.length < (stride + 1) * h) throw new Error('the PNG picture data is cut short');
  const rows = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[dst + x - bpp] : 0, b = y ? rows[dst - stride + x] : 0, c = x >= bpp && y ? rows[dst - stride + x - bpp] : 0;
      const v = raw[src + x];
      rows[dst + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : f === 4 ? v + paeth(a, b, c) : NaN) & 255;
      if (f > 4) throw new Error('the PNG picture data is damaged');
    }
  }
  const sample = (y, i) => {                      // the i-th sample of row y, scaled to 0..255 (palette: the index)
    const r = y * stride;
    if (depth === 8) return rows[r + i];
    if (depth === 16) return rows[r + i * 2];
    const bits = depth * i, v = (rows[r + (bits >> 3)] >> (8 - depth - (bits & 7))) & ((1 << depth) - 1);
    return type === 3 ? v : Math.round(v * 255 / ((1 << depth) - 1));
  };
  const rawSample16 = (y, i) => depth === 16 ? rows.readUInt16BE(y * stride + i * 2) : null;
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, s = x * chans;
    if (type === 3) {
      const k = sample(y, s); if (k * 3 + 2 >= plte.length) throw new Error('the PNG uses a colour its palette does not have');
      rgba[o] = plte[k * 3]; rgba[o + 1] = plte[k * 3 + 1]; rgba[o + 2] = plte[k * 3 + 2]; rgba[o + 3] = trns && k < trns.length ? trns[k] : 255;
    } else if (type === 0 || type === 4) {
      const g = sample(y, s); rgba[o] = rgba[o + 1] = rgba[o + 2] = g;
      let a = type === 4 ? sample(y, s + 1) : 255;
      if (type === 0 && trns?.length >= 2) {           // one grey value is clear
        const key = trns.readUInt16BE(0), v = depth === 16 ? rawSample16(y, s) : Math.round(g * ((1 << depth) - 1) / 255);
        if (v === key) a = 0;
      }
      rgba[o + 3] = a;
    } else {
      rgba[o] = sample(y, s); rgba[o + 1] = sample(y, s + 1); rgba[o + 2] = sample(y, s + 2);
      let a = type === 6 ? sample(y, s + 3) : 255;
      if (type === 2 && trns?.length >= 6) {
        const k = [trns.readUInt16BE(0), trns.readUInt16BE(2), trns.readUInt16BE(4)];
        const v = depth === 16 ? [rawSample16(y, s), rawSample16(y, s + 1), rawSample16(y, s + 2)] : [rgba[o], rgba[o + 1], rgba[o + 2]];
        if (v[0] === k[0] && v[1] === k[1] && v[2] === k[2]) a = 0;
      }
      rgba[o + 3] = a;
    }
  }
  return { w, h, rgba };
}
