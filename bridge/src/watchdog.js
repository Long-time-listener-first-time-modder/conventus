// SPDX-License-Identifier: MIT
// Launcher watchdog: a small detached process the launcher starts (launcher.js). When the launcher process goes away
// without its menu's Exit (a crash, Task Manager, a closed console), it closes the game and the launcher's window too,
// so a game is never left running on its own, reading the pad (2026-12-11). The menu's Exit writes the marker file
// first and decides about the game itself (it leaves alone a game that was running before the launcher).
//   node watchdog.js --pid <launcher pid> --marker <file> --profile <launcher window's profile> --browser <its exe> [--log <file>]
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { windowProcesses } from './appwindow.js';
import { closeGameProcess } from './closegame.js';

const run = (cmd, args) => new Promise(res => execFile(cmd, args, { windowsHide: true }, (err, out) => res(err ? '' : out)));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Waits for `pid` to end; then, unless `marker` exists (a clean Exit), runs onGone(). Either way the launcher's own
 *  window goes (onWindow): a launcher stopped from outside left it on its "closing" screen (2026-12-11).
 *  Returns 'clean' | 'closed'. */
export async function runWatchdog({ pid, marker, isAlive = alive, onGone, onWindow = async () => {}, pollMs = 1000 }) {
  while (isAlive(pid)) await sleep(pollMs);
  await sleep(Math.min(pollMs, 500));
  if (marker && fs.existsSync(marker)) { try { fs.rmSync(marker, { force: true }); } catch {} await onWindow(); return 'clean'; }
  await onGone();
  await onWindow();
  return 'closed';
}

/** The game (asked to close, forced when it does not). */
async function closeGame(log) {
  log('watchdog: the launcher stopped without Exit - closing SOULCALIBUR VI');
  const pid = async () => Number((await run('tasklist', ['/FI', 'IMAGENAME eq SoulcaliburVI.exe', '/FO', 'CSV', '/NH'])).match(/"SoulcaliburVI\.exe","(\d+)"/i)?.[1] ?? 0);
  const game = await pid();
  if (game) log(`watchdog: game ${await closeGameProcess(game, { running: async () => await pid() > 0 })}`);
}
/** The launcher's window (its own profile folder): gone with the launcher. */
async function closeWindow(profile, browser) {
  if (profile && browser) await run('powershell', ['-NoProfile', '-Command', `${windowProcesses(browser, profile)} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opt = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
  const logFile = opt('log');
  const log = line => { if (logFile) { try { const d = new Date(); fs.appendFileSync(logFile, `[${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}] ${line}\n`); } catch {} } };
  const pid = Number(opt('pid'));
  if (pid > 0) runWatchdog({ pid, marker: opt('marker'), onGone: () => closeGame(log), onWindow: () => closeWindow(opt('profile'), opt('browser')) }).then(() => process.exit(0));
}
