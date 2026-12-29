// SPDX-License-Identifier: MIT
// Version guard, launcher side (docs/design/specs/2026-12-10-version-guard-design.md).
// Every build carries one netcode stamp: NETCODE (config.js), SC6_NETCODE in sc6hook.dll (exported marker
// "SC6HOOK-BUILD netcode=N;") and MOD_NETCODE in the Lua mod. The launcher keeps a copy of its own mod files
// (bundleDir: the repo, or <app>/ in an installed build, same relative paths) and checks the game folder against it:
//   - game closed, files differ        -> copy the launcher's files over (repair), state ok
//   - files differ, no usable copy     -> 'mismatch' (online off)
//   - game running an older build      -> 'restart' (what the game process loaded: sc6hook_info.txt / sc6probe_info.txt,
//                                         written at load, trusted only when newer than the game process)
//   - the hook refused the game's code -> 'game-updated' (SOULCALIBUR VI changed under this build)
import fs from 'node:fs';
import path from 'node:path';

export const MOD_FILES = {
  dll: { mod: 'sc6hook.dll', bundle: 'hook/out/sc6hook.dll' },
  lua: { mod: 'Scripts/main.lua', bundle: 'game/ue4ss/SC6NetplayProbe/Scripts/main.lua' },
};

export const MESSAGES = {
  mismatch: "The Conventus game files don't match this launcher. Download Conventus again from GitHub and reinstall it. Online matches are off until then.",
  restart: 'Restart SOULCALIBUR VI to finish updating Conventus. Online matches are off until the game restarts.',
  'game-updated': 'SOULCALIBUR VI was updated and this Conventus build does not support it yet. Download the newest Conventus from GitHub. Online matches are off until then.',
};

const MARK = Buffer.from('SC6HOOK-BUILD netcode=');

/** The stamp in a sc6hook.dll image; 0 = none (a build from before the version guard). */
export function dllNetcode(buf) {
  const i = buf.indexOf(MARK);
  if (i < 0) return 0;
  const m = /^(\d{1,6});/.exec(buf.subarray(i + MARK.length, i + MARK.length + 8).toString('latin1'));
  return m ? Number(m[1]) : 0;
}

/** The stamp in main.lua ("local MOD_NETCODE = N"); 0 = none. */
export function luaNetcode(text) {
  const m = /^local MOD_NETCODE = (\d{1,6})\s*$/m.exec(text);
  return m ? Number(m[1]) : 0;
}

const stampOf = (kind, file) => {
  try { return kind === 'dll' ? dllNetcode(fs.readFileSync(file)) : luaNetcode(fs.readFileSync(file, 'utf8')); } catch { return 0; }
};

/** key=value lines of an info file the game process wrote at load, or null if missing / older than that process. */
function loadedInfo(file, game) {
  try {
    if (!game?.startMs || fs.statSync(file).mtimeMs < game.startMs - 1000) return null;
    return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
  } catch { return null; }
}

/**
 * Check (and when possible repair) the mod files in the game folder.
 * @param {{modDir: string, bundleDir: string, netcode: number, game?: {startMs: number}|null}} o  game = the running
 *   game process (null when it is closed)
 * @returns {{state: 'ok'|'mismatch'|'restart'|'game-updated', message: string|null, repaired: string[], disk: object}}
 */
export function checkModFiles({ modDir, bundleDir, netcode, game = null }) {
  const repaired = [], disk = {};
  let mismatch = false;
  for (const [kind, f] of Object.entries(MOD_FILES)) {
    const target = path.join(modDir, f.mod);
    disk[kind] = stampOf(kind, target);
    if (disk[kind] === netcode) continue;
    const src = path.join(bundleDir, f.bundle);
    if (stampOf(kind, src) !== netcode) { mismatch = true; continue; }        // never copy a file of another build
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = target + '.vg-new';
      fs.copyFileSync(src, tmp);
      fs.renameSync(tmp, target);                                             // fails while the game holds the DLL
      disk[kind] = netcode; repaired.push(kind);
    } catch { mismatch = true; }
  }
  const hook = loadedInfo(path.join(modDir, 'sc6hook_info.txt'), game);
  const mod = loadedInfo(path.join(modDir, 'sc6probe_info.txt'), game);
  let state = 'ok';
  if (hook?.hooks?.startsWith('refused')) state = 'game-updated';
  else if (game && ((hook && Number(hook.netcode) !== netcode) || (mod && Number(mod.netcode) !== netcode))) state = 'restart';
  else if (mismatch) state = game ? 'restart' : 'mismatch';
  if (state === 'restart' && mismatch && !game) state = 'mismatch';
  return { state, message: MESSAGES[state] ?? null, repaired, disk };
}
