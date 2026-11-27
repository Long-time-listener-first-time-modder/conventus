// "Send report": collects only the mod's own logs (pre-alpha installer design 2026-11-26). Sources, and nothing else:
// the launcher's last 2 session logs, the DLL's sc6hook.log, and our mod's + error lines from UE4SS.log. The Windows user
// name in paths and any session token are removed before anything leaves the PC (and only on the player's click).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { listSessionLogs } from './logfile.js';

const KB = 1024;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** extraNames: other names the profile folder may have (it can differ from the login name: John.DESKTOP-AB1, 8.3 names). */
export function redact(text, userName, extraNames = []) {
  let out = String(text);
  for (const name of [userName, ...extraNames].filter(Boolean)) {
    out = out.replace(new RegExp(`([\\\\/]Users[\\\\/])${esc(name)}(?=[\\\\/]|$)`, 'gim'), '$1%USERNAME%');
  }
  out = out.replace(/("token"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2').replace(/(token=)[^\s&"']+/gi, '$1[redacted]');
  return out;
}

/** Our mod's lines plus UE4SS errors / crashes. */
export function ue4ssLines(text) {
  return String(text).split(/\r?\n/).filter(l => /\[SC6Probe\]|error|fatal|crash/i.test(l)).join('\n');
}

const tail = (s, max) => (s.length > max ? s.slice(s.length - max) : s);
function readTail(file, max) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    try {
      const len = Math.min(st.size, max), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      return buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

/** @returns {{files: {name: string, text: string}[], meta: object}} */
export function collectReport({ logsDir, modDir, ue4ssLogPath, versions, sys, note, playerId, userName = os.userInfo().username }) {
  const files = [];
  const extra = [path.basename(os.homedir())];   // the profile folder, when it is not the login name
  const add = (name, text) => { if (text != null) files.push({ name, text: redact(text, userName, extra) }); };
  for (const f of listSessionLogs(logsDir).slice(0, 2)) add(path.basename(f), readTail(f, 256 * KB));
  add('sc6hook.log', readTail(path.join(modDir, 'sc6hook.log'), 512 * KB));
  // per-frame state checksums of the last GGPO battle (gsums=1): tools/ggposums.py compares the two PCs' reports
  add('sc6hook_sums.txt', readTail(path.join(modDir, 'sc6hook_sums.txt'), 1024 * KB));
  const ue = readTail(ue4ssLogPath, 16 * 1024 * KB);
  if (ue != null) add('UE4SS-filtered.log', tail(ue4ssLines(ue), 512 * KB));
  return { files, meta: { versions, sys, note: redact(String(note ?? '').slice(0, 2000), userName, extra), playerId, created: new Date().toISOString() } };
}

/** Windows version + GPU names (crash context for the report). */
export function systemInfo() {
  return new Promise(res => {
    execFile('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name'], { timeout: 8000, windowsHide: true },
      (err, out) => res({ windows: `${os.type()} ${os.release()}`, gpus: err ? [] : String(out).split(/\r?\n/).map(s => s.trim()).filter(Boolean) }));
  });
}
