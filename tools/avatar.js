// SPDX-License-Identifier: MIT
// tools/avatar.js - the server owner removes (or allows again) a player's picture, without a restart: the lobby reads
// <avatars dir>/blocked.txt on every upload and download.
//   node tools/avatar.js --remove <playerId> | --allow <playerId> | --list   [--dir lobby-data/avatars]
import fs from 'node:fs';
import path from 'node:path';

export function avatarTool(args, dir) {
  const list = path.join(dir, 'blocked.txt');
  const read = () => (fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const [op, id] = args;
  if (op === '--list') return read().join('\n') || '(none blocked)';
  if (!id || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw new Error('usage: --remove <playerId> | --allow <playerId> | --list');
  fs.mkdirSync(dir, { recursive: true });
  if (op === '--remove') {
    fs.rmSync(path.join(dir, id + '.webp'), { force: true });
    const b = read(); if (!b.includes(id)) fs.writeFileSync(list, [...b, id].join('\n') + '\n');
    return `removed ${id}'s picture; new uploads refused until --allow`;
  }
  if (op === '--allow') { fs.writeFileSync(list, read().filter(x => x !== id).map(x => x + '\n').join('')); return `${id} may upload a picture again`; }
  throw new Error('usage: --remove <playerId> | --allow <playerId> | --list');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) {
  const a = process.argv.slice(2); const di = a.indexOf('--dir');
  const dir = di >= 0 ? a.splice(di, 2)[1] : path.join(process.cwd(), 'lobby-data', 'avatars');
  try { console.log(avatarTool(a, dir)); } catch (e) { console.error(e.message); process.exit(1); }
}
