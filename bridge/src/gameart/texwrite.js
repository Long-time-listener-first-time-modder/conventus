// A cooked UE4 Texture2D (.uexp, plus its .ubulk when a mip lives there) with new pixels: every mip is rebuilt from
// one RGBA picture and written over the old mip's bytes, in the same format and size, so no offset in the package moves
// (the .uasset stays as it is). Only what SOULCALIBUR VI's UI art uses: PF_DXT1, PF_DXT5, PF_B8G8R8A8, mips inline or in
// the .ubulk. A mip at the end of the package (its offset counts from the .uasset's start) is listed but not rewritten:
// a wrong guess there would damage the file, so such a texture is refused until one is seen in the real game files.
import { resize, encodePixels, formatSize } from './texencode.js';

const FORMATS = ['PF_DXT1', 'PF_DXT5', 'PF_B8G8R8A8'];
const BULK = { atEnd: 0x01, zlib: 0x02, unused: 0x20, separate: 0x100, size64: 0x2000 };

/**
 * The texture's layout: { w, h, format, mips: [{ w, h, where: 'inline'|'end'|'ubulk'|'none', at, size }] }.
 * uassetSize: the .uasset's length (a mip at the end of the file counts its offset from the start of the .uasset).
 */
export function textureLayout(uexp, uassetSize = 0) {
  const at = uexp.indexOf('PF_');
  if (at < 16) throw new Error('not a texture');
  const flen = uexp.readInt32LE(at - 4);
  const format = uexp.subarray(at, at + flen - 1).toString('latin1');
  if (!FORMATS.includes(format)) throw new Error(`unsupported pixel format ${format}`);
  const w = uexp.readInt32LE(at - 16), h = uexp.readInt32LE(at - 12);
  let p = at + flen;
  const numMips = uexp.readInt32LE(p + 4); p += 8;                // FirstMip, NumMips
  if (!(numMips >= 1 && numMips <= 16)) throw new Error('bad mip count');
  const mips = [];
  for (let i = 0; i < numMips; i++) {
    p += 4;                                                        // bCooked
    const flags = uexp.readUInt32LE(p); p += 8;                    // flags, element count
    const size = flags & BULK.size64 ? Number(uexp.readBigInt64LE(p)) : uexp.readInt32LE(p); p += flags & BULK.size64 ? 8 : 4;
    const off = Number(uexp.readBigInt64LE(p)); p += 8;
    if (flags & BULK.zlib) throw new Error('packed mips are not supported');
    let where, pos = 0;
    if (flags & BULK.unused || size <= 0) where = 'none';
    else if (flags & BULK.separate) { where = 'ubulk'; pos = off; }
    else if (flags & BULK.atEnd) { where = 'end'; pos = off - uassetSize; }
    else { where = 'inline'; pos = p; p += size; }
    const mw = uexp.readInt32LE(p), mh = uexp.readInt32LE(p + 4); p += 8;
    if (!(mw >= 1 && mh >= 1 && mw <= 8192 && mh <= 8192)) throw new Error(`bad mip size ${mw}x${mh}`);
    if (where !== 'none' && size !== formatSize(format, mw, mh)) throw new Error(`mip ${i} is ${size} bytes, not the ${formatSize(format, mw, mh)} its size needs`);
    if (where === 'inline' && p > uexp.length) throw new Error('truncated texture data');
    if (where === 'end' && (pos < 0 || pos + size > uexp.length)) throw new Error(`mip ${i} lies outside the file`);
    mips.push({ w: mw, h: mh, where, at: pos, size });
  }
  if (!mips.some(m => m.where !== 'none')) throw new Error('the texture has no pixel data here');
  return { w, h, format, mips };
}

/**
 * New .uexp (and .ubulk, when one is given and used) with `pic` ({w,h,rgba}) in every mip; the picture is resized to
 * each mip's size. Returns { uexp, ubulk, resized } (resized: the picture's size was not the texture's).
 */
export function writeTexture({ uexp, ubulk = null, uassetSize = 0 }, pic) {
  const L = textureLayout(uexp, uassetSize);
  const out = Buffer.from(uexp), bulk = ubulk ? Buffer.from(ubulk) : null;
  const top = L.mips.find(m => m.where !== 'none');
  if (L.mips.some(m => m.where === 'end')) throw new Error('the game stores this picture in a way Conventus cannot rewrite yet');
  for (const m of L.mips) {
    if (m.where === 'none') continue;
    const target = m.where === 'ubulk' ? bulk : out;
    if (!target) throw new Error('the texture keeps its pixels in a .ubulk file that is missing');
    if (m.at < 0 || m.at + m.size > target.length) throw new Error('a mip lies outside its file');
    const px = resize(pic.rgba, pic.w, pic.h, m.w, m.h);
    encodePixels(L.format, m.w, m.h, px).copy(target, m.at);
  }
  return { uexp: out, ubulk: bulk, format: L.format, w: top.w, h: top.h, resized: pic.w !== top.w || pic.h !== top.h };
}
