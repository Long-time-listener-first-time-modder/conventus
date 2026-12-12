// Launcher watchdog: a small detached process the launcher starts (launcher.js). When the launcher process goes away
// without its menu's Exit (a crash, Task Manager, a closed console), it closes the game and the launcher's window too,
// so a game is never left running on its own, reading the pad (2026-12-11). The menu's Exit writes the marker file
// first and decides about the game itself (it leaves alone a game that was running before the launcher).
//   node watchdog.js --pid <launcher pid> --marker <file> --profile <launcher Edge profile> [--log <file>]
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const run = (cmd, args) => new Promise(res => execFile(cmd, args, { windowsHide: true }, (err, out) => res(err ? '' : out)));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Waits for `pid` to end; then, unless `marker` exists (a clean Exit), runs onGone(). Returns 'clean' | 'closed'. */
export async function runWatchdog({ pid, marker, isAlive = alive, onGone, pollMs = 1000 }) {
  while (isAlive(pid)) await sleep(pollMs);
  await sleep(Math.min(pollMs, 500));
  if (marker && fs.existsSync(marker)) { try { fs.rmSync(marker, { force: true }); } catch {} return 'clean'; }
  await onGone();
  return 'closed';
}

/** The game (asked to close, then forced after 10 s) and the launcher's Edge window. */
async function closeAll(profile, log) {
  log('watchdog: the launcher stopped without Exit - closing SOULCALIBUR VI and the launcher window');
  await run('taskkill', ['/IM', 'SoulcaliburVI.exe']);
  for (let i = 0; i < 20; i++) {
    if (!/SoulcaliburVI\.exe/i.test(await run('tasklist', ['/FI', 'IMAGENAME eq SoulcaliburVI.exe', '/NH']))) break;
    await sleep(500);
  }
  await run('taskkill', ['/IM', 'SoulcaliburVI.exe', '/F']);
  if (profile) await run('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ` +
    `Where-Object { $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opt = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
  const logFile = opt('log');
  const log = line => { if (logFile) { try { const d = new Date(); fs.appendFileSync(logFile, `[${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}] ${line}\n`); } catch {} } };
  const pid = Number(opt('pid'));
  if (pid > 0) runWatchdog({ pid, marker: opt('marker'), onGone: () => closeAll(opt('profile'), log) }).then(() => process.exit(0));
}
