// SPDX-License-Identifier: MIT
// One log file per launcher session (%LOCALAPPDATA%\SC6Netplay\logs), the last 10 kept. This is the launcher's own log
// (what the bridge already logs: game state, link, ping, overlay, match events) - the source for "Send report".
import fs from 'node:fs';
import path from 'node:path';

export const KEEP_LOGS = 10;
const NAME_RE = /^launcher-\d{8}-\d{6}\.log$/;
const p2 = n => String(n).padStart(2, '0');

/** Session logs in dir, newest first (names sort by time). */
export function listSessionLogs(dir) {
  try { return fs.readdirSync(dir).filter(f => NAME_RE.test(f)).sort().reverse().map(f => path.join(dir, f)); } catch { return []; }
}

/** Opens a new session log; deletes the oldest so at most KEEP_LOGS remain. Writing never throws. */
export function openSessionLog(dir, now = new Date()) {
  const name = `launcher-${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}.log`;
  const file = path.join(dir, name);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, '');
    for (const old of listSessionLogs(dir).slice(KEEP_LOGS)) fs.rmSync(old, { force: true });
  } catch {}
  return {
    path: file,
    write(line) {
      const t = new Date();
      const ts = `${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}.${String(t.getMilliseconds()).padStart(3, '0')}`;
      try { fs.appendFileSync(file, `[${ts}] ${line}\r\n`); } catch {}
    },
  };
}
