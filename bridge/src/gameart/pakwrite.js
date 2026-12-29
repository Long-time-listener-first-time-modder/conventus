// SPDX-License-Identifier: MIT
// A plain UE4 pak (version 4, as SOULCALIBUR VI's own): files stored as they are, nothing encrypted, SHA-1 hashes the
// engine checks. Used for the health bar pak the launcher puts in Content/Paks/~mods.
import fs from 'node:fs';
import crypto from 'node:crypto';

const MAGIC = 0x5A6F12E1, VERSION = 4;
const sha1 = b => crypto.createHash('sha1').update(b).digest();
const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const i64 = v => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
/** FString: ASCII as is, anything else as UTF-16 (negative length), both with their terminator */
function fstr(s) {
  if (/^[\x00-\x7f]*$/.test(s)) return Buffer.concat([i32(s.length + 1), Buffer.from(s + '\0', 'latin1')]);
  return Buffer.concat([i32(-(s.length + 1)), Buffer.from(s + '\0', 'utf16le')]);
}
/** FPakEntry for version 4, stored: offset, size, size, no compression, hash, not encrypted, block size 0 */
const entry = (off, data, hash) => Buffer.concat([i64(off), i64(data.length), i64(data.length), i32(0), hash, Buffer.from([0]), i32(0)]);

/** files: [{ name (path under the mount point), data }] -> the pak's bytes. */
export function buildPak(files, mount = '../../../') {
  const parts = [], index = []; let pos = 0;
  for (const { name, data } of files) {
    const hash = sha1(data);
    const head = entry(0, data, hash);                 // the copy before the data carries offset 0, as UnrealPak writes it
    parts.push(head, data);
    index.push(fstr(name), entry(pos, data, hash));
    pos += head.length + data.length;
  }
  const ix = Buffer.concat([fstr(mount), i32(files.length), ...index]);
  const footer = Buffer.concat([Buffer.from([0]), i32(MAGIC), i32(VERSION), i64(pos), i64(ix.length), sha1(ix)]);
  return Buffer.concat([...parts, ix, footer]);
}

/** The same pak written file by file, for paks too big to hold in memory: files is any (async) iterable, asked for one
 *  file at a time, and the launcher stays alive in between. `out` is complete or missing. */
export async function writePakFiles(out, files, mount = '../../../') {
  const fd = await fs.promises.open(out + '.tmp', 'w'), index = []; let pos = 0, n = 0;
  try {
    for await (const { name, data } of files) {
      const hash = sha1(data), head = entry(0, data, hash);
      await fd.writeFile(head); await fd.writeFile(data);
      index.push(fstr(name), entry(pos, data, hash)); pos += head.length + data.length; n++;
    }
    const ix = Buffer.concat([fstr(mount), i32(n), ...index]);
    await fd.writeFile(ix); await fd.writeFile(Buffer.concat([Buffer.from([0]), i32(MAGIC), i32(VERSION), i64(pos), i64(ix.length), sha1(ix)]));
    await fd.close();
  } catch (e) { await fd.close().catch(() => {}); fs.rmSync(out + '.tmp', { force: true }); throw e; }
  fs.renameSync(out + '.tmp', out);
  return pos;
}

/** Writes the pak next to `out` and moves it into place (a half-written pak never sits where the game looks). */
export function writePak(out, files, mount) {
  fs.writeFileSync(out + '.tmp', buildPak(files, mount));
  fs.renameSync(out + '.tmp', out);
}
