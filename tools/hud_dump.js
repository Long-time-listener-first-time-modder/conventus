// Copies the game's fight HUD files (everything under HUD/Cockpit, plus the HUD's widget and material files) out of the
// player's own SOULCALIBUR VI paks into one zip, with a list of every HUD file and each texture's mip table. For looking
// into how the game lays out and draws the HUD at each screen size (health bar packs). Reads only; nothing is changed.
//   node tools/hud_dump.js "C:\Program Files (x86)\Steam\steamapps\common\SoulcaliburVI" "%USERPROFILE%\Desktop\hud-dump.zip"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openPak, pakIndexHead } from '../bridge/src/gameart/pak.js';
import { findKey } from '../bridge/src/gameart/extract.js';
import { textureLayout } from '../bridge/src/gameart/texwrite.js';
import { writeZip } from '../bridge/src/themes.js';

/** Which HUD files go into the zip: the whole cockpit folder, and anything else under HUD/ that is not a big texture. */
export const wanted = (entry, size) => /(?:^|\/)hud\/cockpit\//i.test(entry) || (/(?:^|\/)hud\//i.test(entry) && !/\.ubulk$/i.test(entry) && size <= 256 << 10);

export function hudDump(gameDir, { maxTotal = 200 << 20 } = {}) {
  const dir = path.join(gameDir, 'Content', 'Paks');
  const paks = fs.readdirSync(dir).filter(f => /\.pak$/i.test(f)).sort().map(f => path.join(dir, f));
  let head = null;
  for (const p of paks) { try { head = pakIndexHead(p); break; } catch {} }
  const key = head && findKey(fs.readFileSync(path.join(gameDir, 'Binaries', 'Win64', 'SoulcaliburVI.exe')), head);
  if (!key) throw new Error('the pak key was not found in the game exe');
  const out = [], list = [], seen = new Set();
  let total = 0;
  try {
    for (const p of [...paks].reverse()) {                     // a later (patch) pak wins
      let pk; try { pk = openPak(p, key); } catch { continue; }
      try {
        for (const [n, e] of pk.entries) {
          if (!/(?:^|\/)hud\//i.test(n) || seen.has(n.toLowerCase())) continue;
          seen.add(n.toLowerCase());
          const size = Number(e.usize ?? e.size);
          let note = '';
          if (/\.uexp$/i.test(n)) {
            try {
              const ua = pk.entries.has(n.slice(0, -5) + '.uasset') ? pk.read(n.slice(0, -5) + '.uasset') : Buffer.alloc(0);
              const L = textureLayout(pk.read(n), ua.length);
              note = `texture ${L.format} ${L.w}x${L.h} mips ${L.mips.map(m => `${m.w}x${m.h}:${m.where}`).join(' ')}`;
            } catch {}
          }
          list.push(`${path.basename(p)}\t${n}\t${size}${note ? '\t' + note : ''}`);
          if (wanted(n, size) && total + size <= maxTotal) {
            const data = pk.read(n); total += data.length;
            out.push({ name: 'files/' + n.replace(/^(\.\.\/)+/, ''), data });
          }
        }
      } finally { pk.close(); }
    }
  } finally { key.fill(0); }
  list.sort((a, b) => a.split('\t')[1].localeCompare(b.split('\t')[1]));
  out.unshift({ name: 'hud-list.txt', data: Buffer.from('pak\tfile\tbytes\ttexture\r\n' + list.join('\r\n') + '\r\n') });
  return { zip: writeZip(out), files: out.length - 1, listed: list.length, bytes: total };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [gameDir, outFile] = process.argv.slice(2);
  if (!gameDir || !outFile) { console.log('usage: node tools/hud_dump.js <SoulcaliburVI folder> <out.zip>'); process.exit(2); }
  const r = hudDump(gameDir);
  fs.writeFileSync(outFile, r.zip);
  console.log(`${r.listed} HUD files listed, ${r.files} copied (${(r.bytes / 1048576).toFixed(1)} MB) -> ${outFile}`);
}
