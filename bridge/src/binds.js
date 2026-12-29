// SPDX-License-Identifier: MIT
// Button bindings for the DLL (Options > Controls): the launcher sends { t: 'binds', binds }, the bridge writes one line
// to <mod>/sc6hook_binds.txt and the DLL (hook/binds.inc.c) reads it within 250 ms, also mid-fight. Checked here with the
// same rules as the launcher (ui/binds.js), so a bad message can never press a button that was not bound.
import fs from 'node:fs';
import path from 'node:path';
import { bindsLine } from '../../ui/binds.js';
import { padsFile } from '../../ui/pads.js';

export const BINDS_FILE = 'sc6hook_binds.txt';
export const PADS_FILE = 'sc6hook_pads.txt';

/** Writes the bindings file atomically (temp + rename); returns the line written. */
export function writeBindsFile(modDir, binds) {
  const file = path.join(modDir, BINDS_FILE), line = bindsLine(binds);
  fs.writeFileSync(file + '.tmp', line + '\n');
  fs.renameSync(file + '.tmp', file);
  return line;
}

/** The button numbers of controllers that are not Xbox-type (ui/pads.js), for the DLL (hook/pads.inc.c); true = it changed. */
export function writePadsFile(modDir, maps, icons, seen) {
  const file = path.join(modDir, PADS_FILE), text = padsFile(maps, icons, seen);
  try { if (fs.readFileSync(file, 'utf8') === text) return false; } catch {}
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
  return true;
}
