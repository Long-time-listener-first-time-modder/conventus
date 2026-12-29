// SPDX-License-Identifier: MIT
// fetch.js - copies the reports that are not here yet from the lobby server, over the owner's own SSH login.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const REMOTE_DIR = '/var/lib/sc6netplay/reports';
export const NAME_RE = /^\d{8}-[A-Za-z0-9_-]{1,80}\.json\.gz$/;     // the names rust-server's store_report gives

function run(cmd, args, input) {
  const r = spawnSync(cmd, args, { input, stdio: [input ? 'pipe' : 'inherit', 'pipe', 'inherit'], maxBuffer: 1024 * 1024 * 1024, windowsHide: true });
  if (r.error) throw new Error(`${cmd} did not start: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} failed (exit ${r.status})`);
  return r.stdout;
}

/** Returns how many new reports were copied. */
export function fetchReports({ server, rawDir, exec = run }) {
  if (!/^[A-Za-z0-9_][\w.@-]*$/.test(server)) throw new Error('the server must look like user@host');
  fs.mkdirSync(rawDir, { recursive: true });
  const names = String(exec('ssh', [server, `ls -1 ${REMOTE_DIR}`])).split(/\r?\n/).filter(n => NAME_RE.test(n) && !fs.existsSync(path.join(rawDir, n)));
  for (let i = 0; i < names.length; i += 200) {               // one login per 200 files
    const part = names.slice(i, i + 200);
    const tar = exec('ssh', [server, `tar -C ${REMOTE_DIR} -cf - ${part.join(' ')}`]);
    exec(process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar', ['-xf', '-', '-C', rawDir, ...part], tar);
  }
  return names.length;
}
