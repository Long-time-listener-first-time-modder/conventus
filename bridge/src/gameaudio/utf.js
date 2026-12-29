// SPDX-License-Identifier: MIT
// CriWare @UTF tables (the container of .acb/.acf files): big-endian, typed columns stored per row, as one constant,
// or not at all (zero). Nested tables and AFS2 archives are 'data' cells.
const SIZE = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 8, 7: 8, 8: 4, 9: 8, 0xA: 4, 0xB: 8 };

/** Parses an @UTF table: { name, rows: [{ column: value }] }. Strings are text, data cells Buffers (empty if none). */
export function parseUtf(buf) {
  if (buf.length < 0x20 || buf.toString('latin1', 0, 4) !== '@UTF') throw new Error('not an @UTF table');
  const t = buf.subarray(8, 8 + buf.readUInt32BE(4));
  const rowsAt = t.readUInt16BE(2), strAt = t.readUInt32BE(4), dataAt = t.readUInt32BE(8);
  const nameOff = t.readUInt32BE(12), ncols = t.readUInt16BE(16), width = t.readUInt16BE(18), nrows = t.readUInt32BE(20);
  const str = o => { const s = strAt + o; const e = t.indexOf(0, s); return t.toString('utf8', s, e < 0 ? t.length : e); };
  const read = (type, p) => {
    switch (type) {
      case 0: return t.readUInt8(p); case 1: return t.readInt8(p);
      case 2: return t.readUInt16BE(p); case 3: return t.readInt16BE(p);
      case 4: return t.readUInt32BE(p); case 5: return t.readInt32BE(p);
      case 6: return Number(t.readBigUInt64BE(p)); case 7: return Number(t.readBigInt64BE(p));
      case 8: return t.readFloatBE(p); case 9: return t.readDoubleBE(p);
      case 0xA: return str(t.readUInt32BE(p));
      case 0xB: { const o = t.readUInt32BE(p), n = t.readUInt32BE(p + 4); return t.subarray(dataAt + o, dataAt + o + n); }
      default: throw new Error('unknown @UTF column type ' + type);
    }
  };
  const cols = []; let p = 0x18;
  for (let i = 0; i < ncols; i++) {
    const flag = t[p], type = flag & 0x0F; const name = str(t.readUInt32BE(p + 1)); p += 5;
    if (!(type in SIZE)) throw new Error('unknown @UTF column type ' + type);
    const col = { name, type, storage: flag & 0xF0 };
    if (col.storage === 0x30) { col.value = read(type, p); p += SIZE[type]; }       // one value for every row
    cols.push(col);
  }
  const rows = [];
  for (let r = 0; r < nrows; r++) {
    let q = rowsAt + r * width; const row = {};
    for (const c of cols) {
      if (c.storage === 0x50) { row[c.name] = read(c.type, q); q += SIZE[c.type]; }
      else if (c.storage === 0x30) row[c.name] = c.value;
      else row[c.name] = c.type === 0xB ? Buffer.alloc(0) : c.type === 0xA ? '' : 0;
    }
    rows.push(row);
  }
  return { name: str(nameOff), rows };
}
