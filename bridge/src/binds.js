// Button bindings for the DLL (Options > Controls): the launcher sends { t: 'binds', binds }, the bridge writes one line
// to <mod>/sc6hook_binds.txt and the DLL (hook/binds.inc.c) reads it within 250 ms, also mid-fight. Checked here with the
// same rules as the launcher (ui/binds.js), so a bad message can never press a button that was not bound.
import fs from 'node:fs';
import path from 'node:path';
import { bindsLine } from '../../ui/binds.js';

export const BINDS_FILE = 'sc6hook_binds.txt';

/** Writes the bindings file atomically (temp + rename); returns the line written. */
export function writeBindsFile(modDir, binds) {
  const file = path.join(modDir, BINDS_FILE), line = bindsLine(binds);
  fs.writeFileSync(file + '.tmp', line + '\n');
  fs.renameSync(file + '.tmp', file);
  return line;
}
