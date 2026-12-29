// SPDX-License-Identifier: MIT
// Reader for SOULCALIBUR VI's UE4 pak files (version 4): AES-256-ECB encrypted index, entries stored or zlib-compressed
// (block offsets absolute in the file), entry data encrypted. Only what the launcher's art cache needs. An unencrypted
// pak (the health bar pak, pakwrite.js) reads without a key.
import fs from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const MAGIC = 0x5A6F12E1;

function decrypt(key, buf) {
  const d = crypto.createDecipheriv('aes-256-ecb', key, null); d.setAutoPadding(false);
  return Buffer.concat([d.update(buf), d.final()]);
}

function footer(fd) {
  const size = fs.fstatSync(fd).size;
  if (size < 45) throw new Error('not a pak file');
  const f = Buffer.alloc(45); fs.readSync(fd, f, 0, 45, size - 45);       // bEncryptedIndex, then the 44-byte FPakInfo
  if (f.readUInt32LE(1) !== MAGIC) throw new Error('not a pak file');
  const version = f.readInt32LE(5);
  if (version !== 4) throw new Error(`unsupported pak version ${version}`);
  return { off: Number(f.readBigUInt64LE(9)), size: Number(f.readBigUInt64LE(17)), encrypted: f[0] !== 0 };
}

/** The first 32 bytes of the encrypted index: enough to check a candidate key (see validKey). */
export function pakIndexHead(pakPath) {
  const fd = fs.openSync(pakPath, 'r');
  try { const { off } = footer(fd); const b = Buffer.alloc(32); fs.readSync(fd, b, 0, 32, off); return b; }
  finally { fs.closeSync(fd); }
}

/** A key is right when the index decrypts to a sane mount-point FString (length, then text ending in NUL). */
export function validKey(key, head) {
  if (key?.length !== 32) return false;
  const p = decrypt(key, head.subarray(0, 32)); const n = p.readInt32LE(0);
  if (n < 2 || n > 27) return n >= 28 && n < 512 && p.subarray(4, 7).toString('latin1') === '../';
  return p[4 + n - 1] === 0 && /^[\x20-\x7e]+$/.test(p.subarray(4, 4 + n - 1).toString('latin1'));
}

export function openPak(pakPath, key) {
  const fd = fs.openSync(pakPath, 'r');
  try {
    const { off, size, encrypted } = footer(fd);
    const raw = Buffer.alloc(size); fs.readSync(fd, raw, 0, size, off);
    if (encrypted && !validKey(key, raw)) throw new Error('bad key for ' + pakPath);
    const ix = encrypted ? decrypt(key, raw) : raw; let p = 0;
    const i32 = () => { const v = ix.readInt32LE(p); p += 4; return v; };
    const i64 = () => { const v = Number(ix.readBigInt64LE(p)); p += 8; return v; };
    const str = () => {
      const n = i32();
      if (n < 0) { const s = ix.subarray(p, p - n * 2 - 2).toString('utf16le'); p += -n * 2; return s; }
      const s = ix.subarray(p, p + n - 1).toString('latin1'); p += n; return s;
    };
    const mount = str(), count = i32(), entries = new Map();
    for (let k = 0; k < count; k++) {
      const name = str();
      const e = { off: i64(), size: i64(), usize: i64(), comp: i32() }; p += 20;
      if (e.comp) { const n = i32(); e.blocks = []; for (let b = 0; b < n; b++) e.blocks.push([i64(), i64()]); }
      e.enc = ix[p++]; e.bsize = i32();
      entries.set(name, e);
    }
    const align = (e, n) => (e.enc ? Math.ceil(n / 16) * 16 : n);
    const chunk = (e, at, n) => { const b = Buffer.alloc(align(e, n)); fs.readSync(fd, b, 0, b.length, at); return (e.enc ? decrypt(key, b) : b).subarray(0, n); };
    function read(name) {
      const e = entries.get(name); if (!e) return null;
      if (!e.comp) {
        const hdr = 8 * 3 + 4 + 20 + 1 + 4;
        return chunk(e, e.off + hdr, e.size);
      }
      if (e.comp !== 1) throw new Error(`unsupported compression ${e.comp} for ${name}`);
      return Buffer.concat(e.blocks.map(([s, t]) => zlib.inflateSync(chunk(e, s, t - s))));
    }
    return { mount, entries, read, close: () => fs.closeSync(fd) };
  } catch (err) { fs.closeSync(fd); throw err; }
}
