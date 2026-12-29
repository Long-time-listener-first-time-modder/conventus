// SPDX-License-Identifier: MIT
// CriWare AFS2 archives (.awb, or embedded in an .acb as AwbFile): numbered files at aligned offsets.

/** Map of file id -> Buffer (a view into buf). */
export function parseAfs2(buf) {
  if (buf.length < 16 || buf.toString('latin1', 0, 4) !== 'AFS2') throw new Error('not an AFS2 archive');
  const offSize = buf[5], idSize = buf[6], n = buf.readUInt32LE(8), align = buf.readUInt32LE(12) & 0xFFFF || 1;
  const ids = 16, offs = ids + n * idSize;
  const off = i => (offSize === 2 ? buf.readUInt16LE(offs + i * 2) : buf.readUInt32LE(offs + i * offSize));
  const files = new Map();
  for (let i = 0; i < n; i++) {
    const id = idSize === 4 ? buf.readUInt32LE(ids + i * 4) : buf.readUInt16LE(ids + i * 2);
    const start = Math.ceil(off(i) / align) * align, end = off(i + 1);
    if (end > buf.length || start > end) throw new Error(`AFS2 file ${id} is out of range`);
    files.set(id, buf.subarray(start, end));
  }
  return files;
}
