// SPDX-License-Identifier: MIT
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
 * The same texture with room for a w x h picture: { uexp, uasset }, its pixels empty (writeTexture fills them). Only for a picture the
 * game cuts by proportion, not by pixels, and only the kind its UI uses: B8G8R8A8, one mip, inside the .uexp. Three places in the .uexp
 * hold the size, four numbers count bytes: where the picture's data ends, the data's length (twice) and, in the .uasset, the object's
 * length and where the data after it starts.
 */
export function growTexture({ uexp, uasset }, w, h) {
  const L = textureLayout(uexp, uasset.length), m = L.mips[0], pf = uexp.indexOf('PF_');
  if (L.format !== 'PF_B8G8R8A8' || L.mips.length !== 1 || m.where !== 'inline') throw new Error('this picture cannot be given another size');
  const size = w * h * 4, more = size - m.size, tail = m.at + m.size;
  const out = Buffer.concat([uexp.subarray(0, m.at), Buffer.alloc(size), uexp.subarray(tail)]);
  if (uexp.readInt32LE(pf - 20) !== uasset.length + tail + 8 || uexp.readInt32LE(m.at - 16) !== m.size || uexp.readInt32LE(m.at - 12) !== m.size) throw new Error('this picture is stored in an unknown way');
  out.writeInt32LE(uasset.length + tail + 8 + more, pf - 20); out.writeInt32LE(w, pf - 16); out.writeInt32LE(h, pf - 12);
  out.writeInt32LE(size, m.at - 16); out.writeInt32LE(size, m.at - 12);
  out.writeInt32LE(w, m.at + size); out.writeInt32LE(h, m.at + size + 4);
  const head = Buffer.from(uasset);
  for (const was of [uexp.length - 4, uasset.length + uexp.length - 4]) {
    const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(was));
    const at = head.indexOf(b);
    if (at < 0 || head.indexOf(b, at + 1) >= 0) throw new Error('this picture is stored in an unknown way');
    head.writeBigInt64LE(BigInt(was + more), at);
  }
  return { uexp: out, uasset: head };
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
