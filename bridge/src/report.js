// SPDX-License-Identifier: MIT
// "Send report": collects only the mod's own logs (pre-alpha installer design 2026-11-26). Sources, and nothing else:
// the launcher's last 2 session logs, the DLL's sc6hook.log, our mod's + error lines from UE4SS.log, and Windows' own
// records of crashes of the game. The Windows user name in paths, any session token and IP addresses are removed before
// anything leaves the PC (and only on the player's click). tools/reports.js turns the reports into a fix list.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { listSessionLogs } from './logfile.js';
import { NETCODE } from './config.js';

const KB = 1024;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** extraNames: other names the profile folder may have (it can differ from the login name: John.DESKTOP-AB1, 8.3 names). */
export function redact(text, userName, extraNames = []) {
  let out = String(text);
  for (const name of [userName, ...extraNames].filter(Boolean)) {
    out = out.replace(new RegExp(`([\\\\/]Users[\\\\/])${esc(name)}(?=[\\\\/]|$)`, 'gim'), '$1%USERNAME%');
  }
  out = out.replace(/("token"\s*:\s*")[^"]*(")/gi, '$1[redacted]$2').replace(/(token=)[^\s&"']+/gi, '$1[redacted]');
  // IPv4 addresses (the opponent's too); this PC's own 127.x says nothing about anybody
  out = out.replace(/(?<![\w.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w]|\.\d)/g, (ip, a, b, c, d) => {
    if ([a, b, c, d].some(n => n > 255) || +a === 127) return ip;
    return +a === 10 || (+a === 192 && +b === 168) || (+a === 172 && b >= 16 && b <= 31) ? '[lan-ip]' : '[ip]';
  });
  return out;
}

/** Our mod's lines plus UE4SS errors / crashes. */
export function ue4ssLines(text) {
  return String(text).split(/\r?\n/).filter(l => /\[SC6Probe\]|error|fatal|crash/i.test(l)).join('\n');
}

/** The mod log without its idle 5-second counter lines: the size limit then covers more play. */
export function hookLines(text) {
  return String(text).split(/\r?\n/).filter(l => !l.includes('] stats: calls ')).join('\n');
}

/** Windows' crash (event 1000) and hang (1002) records of the game as text, newest first; null = none. No paths. */
export function crashText(crashes) {
  const word = s => String(s ?? '').replace(/[^\w.+-]/g, '_').slice(0, 60) || '?';
  const lines = (crashes ?? []).map(({ time, id, p = [] }) => id === 1000
    ? `[${time}] crash module=${word(p[3])} version=${word(p[4])} code=${word(p[6])} offset=${word(p[7]).replace(/^0+(?=.)/, '')}`
    : `[${time}] hang`);
  return lines.length ? lines.join('\n') : null;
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
export function collectReport({ logsDir, modDir, ue4ssLogPath, versions, sys, note, playerId, crashes = [], userName = os.userInfo().username }) {
  const files = [];
  const extra = [path.basename(os.homedir())];   // the profile folder, when it is not the login name
  const add = (name, text) => { if (text != null) files.push({ name, text: redact(text, userName, extra) }); };
  for (const f of listSessionLogs(logsDir).slice(0, 2)) add(path.basename(f), readTail(f, 256 * KB));
  const hook = readTail(path.join(modDir, 'sc6hook.log'), 4096 * KB);
  if (hook != null) add('sc6hook.log', tail(hookLines(hook), 512 * KB));
  // per-frame state checksums of the last GGPO battle (gsums=1): hook/ggposums.py compares the two PCs' reports
  add('sc6hook_sums.txt', readTail(path.join(modDir, 'sc6hook_sums.txt'), 1024 * KB));
  const ue = readTail(ue4ssLogPath, 16 * 1024 * KB);
  if (ue != null) add('UE4SS-filtered.log', tail(ue4ssLines(ue), 512 * KB));
  const crash = crashText(crashes);
  if (crash) files.push({ name: 'game-crashes.txt', text: crash });   // built from single words; a module version is no IP
  return { files, meta: { versions: { netcode: NETCODE, ...versions }, sys, tz: -new Date().getTimezoneOffset(), note: redact(String(note ?? '').slice(0, 2000), userName, extra), playerId, created: new Date().toISOString() } };
}

/** Windows version + GPU names (crash context for the report). */
export function systemInfo() {
  return new Promise(res => {
    execFile('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name'], { timeout: 8000, windowsHide: true },
      (err, out) => res({ windows: `${os.type()} ${os.release()}`, gpus: err ? [] : String(out).split(/\r?\n/).map(s => s.trim()).filter(Boolean) }));
  });
}

/** The last 10 crash / hang records Windows kept for the game in 14 days: [{ time (local), id, p: [event values] }]. */
export function gameCrashes() {
  const q = "*[System[(EventID=1000 or EventID=1002) and TimeCreated[timediff(@SystemTime) <= 1209600000]] and EventData[Data='SoulcaliburVI.exe']]";
  const ps = `$ErrorActionPreference='SilentlyContinue'; ConvertTo-Json -Compress -Depth 3 @(Get-WinEvent -LogName Application -FilterXPath "${q}" -MaxEvents 10 | ForEach-Object { @{ time = $_.TimeCreated.ToString('yyyy-MM-dd HH:mm:ss', [cultureinfo]::InvariantCulture); id = $_.Id; p = @($_.Properties | ForEach-Object { [string]$_.Value }) } })`;
  return new Promise(res => {
    execFile('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { timeout: 8000, windowsHide: true }, (err, out) => {
      try { const r = JSON.parse(out); res(Array.isArray(r) ? r : []); } catch { res([]); }
    });
  });
}
