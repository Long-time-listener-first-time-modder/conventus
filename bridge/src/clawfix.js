// SPDX-License-Identifier: MIT
// Customized Nightmare's claw. The game's own Nightmare has long claw fingers in his skeleton; a customized fighter starts
// from one shared body with normal ones, and since a bone that is already there stays, the claw's own bones are ignored
// and its fingers look pulled in. (MODLOG 2026-12-27.)
//
// The game reads a fighter's skeleton files in groups, by their path: shared bodies first. So Nightmare's two claw arms get
// a copy of the shared body with the claw's fingers, under a name that holds the shared body's path. It is made from the
// player's own game files, in one small pak in Content\Paks\~mods, before a game start. The fight's hit data uses no finger bones.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildPak } from './gameart/pakwrite.js';
import { artStamp } from './gameart/extract.js';
import { openGame, MODS_DIR } from './healthbars.js';

const C = 'SoulcaliburVI/Content/';
export const CLAW_PAK = 'zzz_ConventusClaw_P.pak';
export const BODY_FILE = C + 'Battle/nmd/Creation/01_Nude/c_nude_001_m.nmd';
export const ARM_FILE = C + 'Battle/nmd/Creation/19_Regular/011/inner_r011_m_H_Chest.nmd';
export const CLAW_FILE = BODY_FILE + '_r011_claw1.nmd';                 // as long as ARM_FILE: it takes its place in the arms' files
export const PARTS = ['r_011_CreationInner', 'r_111_CreationInner'].map(n => C + 'Creation/RegularCustomize/Parts/' + n);
/** sha256 of the changed files, one after the other */
export const RESULT = '356dff90ecba0ef4a04f79aa99ccb198f7eaa95ac8c813ee1a6fe9064aaf7a68';
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

/** name -> number of a skeleton file's bones. A bone is 0x70 bytes from 0x20 on (rotation, position, ... name's place at
 *  0x30); their 64-byte matrices start where 0x10 says. Names: every letter 0x40 higher, '@' ends one. */
function bones(d) {
  if (d.length < 0x90 || d.toString('latin1', 0, 3) !== 'NMD') throw new Error('not a skeleton file');
  const m = new Map(), n = d.readUInt16LE(10);
  for (let i = 0; i < n; i++) { const at = d.readUInt32LE(0x20 + 0x70 * i + 0x30), end = d.indexOf(0x40, at); m.set([...d.subarray(at, end < 0 ? d.length : end)].map(c => String.fromCharCode((c - 0x40) & 255)).join(''), i); }
  return m;
}

/** the shared body with the claw arm's right thumb, index and middle finger */
export function clawBody(body, arm) {
  const d = Buffer.from(body), to = bones(d), from = bones(arm), md = d.readUInt32LE(0x10), ma = arm.readUInt32LE(0x10); let n = 0;
  for (const [name, i] of from) {
    if (!/^(OYA|HITO|NAKA)\d_R/.test(name) || !to.has(name)) continue;
    const k = to.get(name); n++;
    arm.copy(d, 0x20 + 0x70 * k, 0x20 + 0x70 * i, 0x40 + 0x70 * i); arm.copy(d, md + 64 * k, ma + 64 * i, ma + 64 * i + 64);
  }
  if (n !== 10) throw new Error(`${n} finger bones instead of 10`);
  return d;
}

/** read(path) -> the game's file or null; the pak's files */
export function clawFiles(read) {
  const get = p => { const b = read(p); if (!b) throw new Error('missing in the game: ' + p.split('/').pop()); return b; };
  const own = Buffer.from(ARM_FILE.slice(C.length)), claw = Buffer.from(CLAW_FILE.slice(C.length));
  return [{ name: CLAW_FILE, data: clawBody(get(BODY_FILE), get(ARM_FILE)) }, ...PARTS.flatMap(p => {
    const data = Buffer.from(get(p + '.uexp')), at = data.indexOf(own);
    if (at < 0 || own.length !== claw.length) throw new Error('the claw arm is not the known one');
    claw.copy(data, at);
    return [{ name: p + '.uasset', data: get(p + '.uasset') }, { name: p + '.uexp', data }];
  })];
}

export const clawMethods = {
  clawPakPath() { return path.join(this.gameDir, MODS_DIR, CLAW_PAK); },
  /** before a game start: the pak fits the game files; never stops the start. this.clawFix: where its stamp is kept (launcher.js) */
  clawPrepare() {
    if (!this.clawFix) return;
    const pak = this.clawPakPath();
    try {
      const stamp = (this.clawStampFn ?? artStamp)(this.gameDir) + '|1';
      try { const j = JSON.parse(fs.readFileSync(this.clawFix, 'utf8')); if (j.stamp === stamp && sha(fs.readFileSync(pak)) === j.sha256) return; } catch {}
      const game = (this.openGameFn ?? openGame)(this.gameDir); let files;
      try { files = clawFiles(p => game.file(p)); } finally { game.close(); }
      if (sha(Buffer.concat(files.map(f => f.data))) !== (this.clawResult ?? RESULT)) throw new Error('the game\'s files are not the ones this was made for');
      const bytes = buildPak(files);
      fs.mkdirSync(path.dirname(pak), { recursive: true });
      fs.writeFileSync(pak + '.new', bytes); fs.renameSync(pak + '.new', pak);
      fs.mkdirSync(path.dirname(this.clawFix), { recursive: true });
      fs.writeFileSync(this.clawFix, JSON.stringify({ stamp, sha256: sha(bytes) }));
      this.log?.('bridge: customized Nightmare has his full claw');
    } catch (e) {
      try { fs.rmSync(pak, { force: true }); } catch {}
      this.log?.('bridge: customized Nightmare\'s claw stays as the game has it - ' + e.message);
    }
  },
};
