// SPDX-License-Identifier: MIT
// Minimal RGBA PNG encoder (8-bit, no filtering) for the launcher's art cache.
import zlib from 'node:zlib';

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

export function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A much smaller PNG of the same picture in at most `colors` colours (median cut), the first one fully clear. */
export function encodePalettePng(w, h, rgba, colors) {
  const n = w * h, px = Buffer.from(rgba), drawn = [];
  for (let i = 0; i < n; i++) {                                  // edges: clear, half or solid
    const a = px[i * 4 + 3], q = a < 64 ? 0 : a < 192 ? 128 : 255;
    px[i * 4 + 3] = q; if (q) drawn.push(i);
  }
  const box = list => {
    let best = 0, ch = 0;
    for (let c = 0; c < 4; c++) { let lo = 255, hi = 0; for (const i of list) { const v = px[i * 4 + c]; if (v < lo) lo = v; if (v > hi) hi = v; } if (hi - lo > best) { best = hi - lo; ch = c; } }
    return { list, ch, range: best, score: best * list.length ** 0.4 };
  };
  const boxes = drawn.length ? [box(drawn)] : [];
  while (boxes.length && boxes.length < colors - 1) {
    const b = boxes.reduce((x, y) => (y.score > x.score ? y : x));
    if (!b.range) break;
    let sum = 0; for (const i of b.list) sum += px[i * 4 + b.ch];
    const mean = sum / b.list.length;                            // two groups round the mean: both have pixels, as the range is not 0
    boxes.splice(boxes.indexOf(b), 1, box(b.list.filter(i => px[i * 4 + b.ch] <= mean)), box(b.list.filter(i => px[i * 4 + b.ch] > mean)));
  }
  const plte = Buffer.alloc((boxes.length + 1) * 3), trns = Buffer.alloc(boxes.length + 1), raw = Buffer.alloc((w + 1) * h);
  boxes.forEach((b, k) => {
    const s = [0, 0, 0, 0]; for (const i of b.list) { for (let c = 0; c < 4; c++) s[c] += px[i * 4 + c]; raw[Math.floor(i / w) * (w + 1) + 1 + i % w] = k + 1; }
    for (let c = 0; c < 3; c++) plte[(k + 1) * 3 + c] = Math.round(s[c] / b.list.length);
    trns[k + 1] = Math.round(s[3] / b.list.length);
  });
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 3;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte), chunk('tRNS', trns),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
