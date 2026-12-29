// SPDX-License-Identifier: MIT
// Cooked UE4 Texture2D (.uexp with the top mip inline) -> RGBA pixels. Formats SOULCALIBUR VI's UI art uses:
// PF_DXT1, PF_DXT5 and PF_B8G8R8A8.

const c565 = v => [((v >> 11) & 31) * 255 / 31 | 0, ((v >> 5) & 63) * 255 / 63 | 0, (v & 31) * 255 / 31 | 0];

export function decodeTexture(uexp) {
  const at = uexp.indexOf('PF_');
  if (at < 4) throw new Error('no texture data');
  const flen = uexp.readInt32LE(at - 4);
  const format = uexp.subarray(at, at + flen - 1).toString('latin1');
  if (!['PF_DXT1', 'PF_DXT5', 'PF_B8G8R8A8'].includes(format)) throw new Error(`unsupported pixel format ${format}`);
  // FString format, FirstMip, NumMips, bCooked, then the first mip: bulk flags, count, size on disk, offset (int64),
  // the data, SizeX, SizeY
  let p = at + flen + 12;
  const size = uexp.readInt32LE(p + 8); p += 20;
  if (size < 0 || p + size + 8 > uexp.length) throw new Error('truncated texture data');
  const data = uexp.subarray(p, p + size); p += size;
  const w = uexp.readInt32LE(p), h = uexp.readInt32LE(p + 4);
  if (!(w >= 1 && w <= 8192 && h >= 1 && h <= 8192)) throw new Error(`bad texture size ${w}x${h}`);
  const need = format === 'PF_B8G8R8A8' ? w * h * 4 : Math.ceil(w / 4) * Math.ceil(h / 4) * (format === 'PF_DXT1' ? 8 : 16);
  if (data.length < need) throw new Error(`truncated texture data (${data.length} of ${need} bytes)`);
  const rgba = Buffer.alloc(w * h * 4);
  if (format === 'PF_B8G8R8A8') {
    for (let i = 0; i < w * h; i++) { rgba[i * 4] = data[i * 4 + 2]; rgba[i * 4 + 1] = data[i * 4 + 1]; rgba[i * 4 + 2] = data[i * 4]; rgba[i * 4 + 3] = data[i * 4 + 3]; }
    return { w, h, rgba, format };
  }
  const dxt5 = format === 'PF_DXT5', bs = dxt5 ? 16 : 8;
  const alpha = new Array(16).fill(255);
  for (let by = 0, q = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4, q += bs) {
    let c = q;
    if (dxt5) {
      const a0 = data[q], a1 = data[q + 1], ap = [a0, a1];
      for (let i = 2; i < 8; i++) ap.push(a0 > a1 ? ((8 - i) * a0 + (i - 1) * a1) / 7 | 0 : i < 6 ? ((6 - i) * a0 + (i - 1) * a1) / 5 | 0 : i === 6 ? 0 : 255);
      let bits = 0n; for (let i = 0; i < 6; i++) bits |= BigInt(data[q + 2 + i]) << BigInt(8 * i);
      for (let i = 0; i < 16; i++) alpha[i] = ap[Number((bits >> BigInt(3 * i)) & 7n)];
      c = q + 8;
    }
    const v0 = data.readUInt16LE(c), v1 = data.readUInt16LE(c + 2), k0 = c565(v0), k1 = c565(v1);
    const four = dxt5 || v0 > v1;
    const pal = [k0, k1, four ? k0.map((x, i) => (2 * x + k1[i]) / 3 | 0) : k0.map((x, i) => (x + k1[i]) / 2 | 0),
      four ? k0.map((x, i) => (x + 2 * k1[i]) / 3 | 0) : [0, 0, 0]];
    const idx = data.readUInt32LE(c + 4);
    for (let i = 0; i < 16; i++) {
      const x = bx + (i & 3), y = by + (i >> 2); if (x >= w || y >= h) continue;
      const k = (idx >> (2 * i)) & 3, o = (y * w + x) * 4;
      rgba[o] = pal[k][0]; rgba[o + 1] = pal[k][1]; rgba[o + 2] = pal[k][2];
      rgba[o + 3] = dxt5 ? alpha[i] : (!four && k === 3 ? 0 : 255);
    }
  }
  return { w, h, rgba, format };
}
