// SPDX-License-Identifier: MIT
// Synthetic UE4 game files for the gameart tests: a v4 pak with an AES-encrypted index and encrypted entries (stored
// or zlib), and cooked Texture2D .uexp payloads. No real game data is used.
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const pad16 = b => Buffer.concat([b, Buffer.alloc((16 - (b.length % 16)) % 16)]);
const enc = (key, b) => { const c = crypto.createCipheriv('aes-256-ecb', key, null); c.setAutoPadding(false); return Buffer.concat([c.update(pad16(b)), c.final()]); };
const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const i64 = v => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
const fstr = s => Buffer.concat([i32(s.length + 1), Buffer.from(s + '\0', 'latin1')]);

function entryRecord(off, size, usize, comp, blocks) {
  const parts = [i64(off), i64(size), i64(usize), i32(comp), Buffer.alloc(20)];
  if (comp) { parts.push(i32(blocks.length)); for (const [s, t] of blocks) parts.push(i64(s), i64(t)); }
  parts.push(Buffer.from([1]), i32(comp ? 65536 : 0));
  return Buffer.concat(parts);
}

/** files: { name: Buffer | { data: Buffer, zlib: true } } -> writes a pak at `out` */
export function makePak(out, files, key, mount = '../../../') {
  const chunks = []; let pos = 0; const index = [];
  for (const [name, spec] of Object.entries(files)) {
    const data = Buffer.isBuffer(spec) ? spec : spec.data;
    const comp = !Buffer.isBuffer(spec) && spec.zlib ? 1 : 0;
    if (!comp) {
      const body = enc(key, data);
      const hdrLen = entryRecord(0, 0, 0, 0, []).length;
      const rec = entryRecord(pos, data.length, data.length, 0, []);
      index.push([name, rec]); chunks.push(rec, body); pos += hdrLen + body.length;
    } else {
      const z = zlib.deflateSync(data);
      const hdrLen = entryRecord(0, 0, 0, 1, [[0, 0]]).length;
      const start = pos + hdrLen, blocks = [[start, start + z.length]];
      const rec = entryRecord(pos, z.length, data.length, 1, blocks);
      index.push([name, rec]); chunks.push(rec, enc(key, z)); pos += hdrLen + pad16(z).length;
    }
  }
  const plain = Buffer.concat([fstr(mount), i32(index.length), ...index.flatMap(([n, r]) => [fstr(n), r])]);
  const encIndex = enc(key, plain);
  const footer = Buffer.concat([Buffer.alloc(16), Buffer.from([1]), i32(0x5A6F12E1), i32(4), i64(pos), i64(encIndex.length), Buffer.alloc(20)]);
  fs.writeFileSync(out, Buffer.concat([...chunks, encIndex, footer]));
}

/** A cooked Texture2D .uexp: some property bytes, then the platform data the decoder reads. */
export function makeUexp(format, w, h, data) {
  return Buffer.concat([Buffer.alloc(24, 0x11), i32(w), i32(h), i32(1), fstr(format), i32(0), i32(1), i32(1),
    i32(0x48), i32(data.length), i32(data.length), i64(0), data, i32(w), i32(h), Buffer.alloc(8)]);
}

/** One DXT5 block: alpha endpoints a0/a1 with all indices 0 (alpha = a0), colour endpoints c0/c1 (RGB565), all indices 0. */
export function dxt5Block(a0, a1, c0, c1) {
  const b = Buffer.alloc(16); b[0] = a0; b[1] = a1; b.writeUInt16LE(c0, 8); b.writeUInt16LE(c1, 10); return b;
}

/** A stage texture package as the game ships it ({ uasset, uexp }): the header fields ground.js moves, the imported size
 *  among the properties, one inline mip. pad: a longer header, as another build of the game would have. */
export function gameTexture(format, size, name = 'T_Tex', pad = 0) {
  const pix = Buffer.alloc(Math.max(1, size / 4) ** 2 * (format === 'PF_DXT1' ? 8 : 16), 5), uasset = Buffer.alloc(440 + pad, 0x20); uasset.write(name, 416 + pad, 'latin1');
  const uexp = Buffer.concat([Buffer.alloc(8, 0x11), i32(size), i32(size), Buffer.alloc(8 + pad, 0x11), i64(0), i32(size), i32(size), i32(1), fstr(format), i32(0), i32(1), i32(1),
    i32(0x48), i32(pix.length), i32(pix.length), i64(0), pix, i32(size), i32(size), Buffer.alloc(12, 7)]);
  uexp.writeInt32LE(uasset.length + uexp.length - 12, uexp.indexOf('PF_') - 20);
  uasset.writeInt32LE(uasset.length + uexp.length - 4, 169); uasset.writeInt32LE(uexp.length - 4, 404);
  return { uasset, uexp };
}
