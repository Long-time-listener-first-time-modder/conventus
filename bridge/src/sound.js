// SPDX-License-Identifier: MIT
// The game's sound settings for the DLL (Options > Sound): the launcher sends { t: 'sound', sound }, the bridge checks them
// (ui/sound.js), copies the chosen ear profile into the mod folder and then writes one line to <mod>/sc6hook_sound.txt.
// hook/sound.inc.c reads both and answers in sc6hook_soundstate.txt.
import fs from 'node:fs';
import path from 'node:path';
import { normalizeSound, soundLine } from '../../ui/sound.js';

export const SOUND_FILE = 'sc6hook_sound.txt';
export const EARS_FILE = 'sc6hook_ears.mhr';
export const STATE_FILE = 'sc6hook_soundstate.txt';

function put(file, data) { fs.writeFileSync(file + '.tmp', data); fs.renameSync(file + '.tmp', file); }

/** Writes the profile (when it changed) and then the line; returns the line. A profile that is not there means 3D sound off. */
export function writeSoundFile(modDir, earsDir, settings) {
  let s = normalizeSound(settings);
  if (s.profile) {
    let data = null; try { data = fs.readFileSync(path.join(earsDir, s.profile + '.mhr')); } catch {}
    if (!data) s = normalizeSound({ ...s, hrtf: false, profile: null });
    else {
      let old = null; try { old = fs.readFileSync(path.join(modDir, EARS_FILE)); } catch {}
      if (!old || !old.equals(data)) put(path.join(modDir, EARS_FILE), data);
    }
  }
  const line = soundLine(s);
  put(path.join(modDir, SOUND_FILE), line + '\n');
  return line;
}

/** What the DLL could do: { state: off | ok | unsupported | surround | noprofile, delay (ms in use), slower }, or null. */
export function readSoundState(modDir) {
  let t; try { t = fs.readFileSync(path.join(modDir, STATE_FILE), 'utf8'); } catch { return null; }
  const m = /^state=(off|ok|unsupported|surround|noprofile) delay=(\d{1,3}) slower=([01])\s*$/.exec(t);
  return m ? { state: m[1], delay: Number(m[2]), slower: m[3] === '1' } : null;
}
