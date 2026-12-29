// SPDX-License-Identifier: MIT
// The list behind the launcher's Downloads window: reads a folder of .sc6ground, .sc6theme and .sc6bars files, checks each
// one as the launcher does, and writes packs.json and the pictures (a pack's own preview) into the output folder. Upload
// the files to the releases first, packs.json last: it goes on the release "downloads" (bridge/src/downloads.js).
//   node tools/make_packs_list.js <out> <folder>[=<release>] ...      release: where that folder's files are, else "downloads"
// A file whose content changed since the packs.json already in <out> gets the next version number.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkCatalog } from '../bridge/src/downloads.js';
import { readGround, cookedSize } from '../bridge/src/ground.js';
import { readZip } from '../bridge/src/themes.js';

const [out, ...folders] = process.argv.slice(2);
if (!folders.length) { console.error('node tools/make_packs_list.js <out> <folder>[=<release>] ...'); process.exit(1); }
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const TYPE = { '.sc6ground': 'ground', '.sc6theme': 'theme', '.sc6bars': 'bars' };
fs.mkdirSync(out, { recursive: true });
let old = []; try { old = checkCatalog(JSON.parse(fs.readFileSync(path.join(out, 'packs.json'), 'utf8'))); } catch {}
const packs = [];
for (const f of folders) {
  const [dir, release] = f.split('=');
  for (const file of fs.readdirSync(dir).filter(n => TYPE[path.extname(n)]).sort()) {
    const buf = fs.readFileSync(path.join(dir, file)), type = TYPE[path.extname(file)], id = path.parse(file).name, sha256 = sha(buf), was = old.find(p => p.key === `${type}/${id}`);
    const p = { type, id, version: !was ? 1 : was.sha256 === sha256 ? was.version : was.version + 1, size: buf.length, sha256, file, ...(release ? { release } : {}) };
    if (type === 'ground') { const { info } = readGround(buf); Object.assign(p, { name: info.name, author: 'Conventus', disk: cookedSize(info) }, info.textures.some(t => t.over) ? { type: 'ground-layers' } : {}); }
    else {
      const files = readZip(buf, { maxTotal: 600 << 20 }), j = JSON.parse(files.find(e => e.name === (type === 'bars' ? 'bars.json' : 'theme.json')).data.toString('utf8'));
      Object.assign(p, { name: j.name, author: j.author ?? '' });
      const own = ['.jpg', '.png'].map(x => path.join(dir, id + x)).find(x => fs.existsSync(x)), pic = own ? fs.readFileSync(own) : files.find(e => e.name === j.preview)?.data;   // a picture beside the pack wins
      if (pic) { const name = `${type}-${id}${pic[0] === 0xff ? '.jpg' : '.png'}`; fs.writeFileSync(path.join(out, name), pic); p.picture = { file: name, size: pic.length, sha256: sha(pic) }; }
    }
    packs.push(p);
  }
}
const ok = checkCatalog({ format: 1, packs });
if (ok.length !== packs.length) { console.error('Refused by the launcher\'s own check:', packs.filter(p => !ok.some(o => o.key === `${p.type}/${p.id}`)).map(p => p.file).join(', ')); process.exit(1); }
for (const p of ok) if (packs.find(x => x.type.split('-')[0] === p.type && x.id === p.id).picture && !p.picture) console.warn(`${p.key}: the picture is too big and is left out by the launcher (2 MB at most)`);
fs.writeFileSync(path.join(out, 'packs.json'), JSON.stringify({ format: 1, packs }, null, 1));
console.log(`${packs.length} packs, ${(packs.reduce((n, p) => n + p.size, 0) / 1e6).toFixed(0)} MB -> ${path.join(out, 'packs.json')}`);
