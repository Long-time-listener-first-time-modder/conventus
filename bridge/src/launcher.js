// SPDX-License-Identifier: MIT
// SC6 Netplay launcher: the bridge agent + the launcher UI in a browser app window + the game preloaded in the background.
//   npm run launcher        (SC6_LOBBY=ws://host:7460/ws, SC6_MOD_DIR, SC6_BRIDGE_PORT as for the bridge)
import { DEFAULT_PACK, MORE_PACKS } from './healthbars-agent.js';
import { netsimFromEnv } from './netsim.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile, spawn } from 'node:child_process';
import { Agent, DEFAULT_MOD_DIR, findModDir, gameProcess, launchGame } from './agent.js';
import { ROOT, spawnPractice } from './practice.js';
import { FakeGame } from './fakegame.js';
import { loadConfig, VERSION } from './config.js';
import { closeGameProcess, cloudWait } from './closegame.js';
import { createUpdateChecker } from './updatecheck.js';
import { openSessionLog } from './logfile.js';
import { appArgs, findBrowser, prepareProfile, windowProcesses } from './appwindow.js';
import { fileURLToPath } from 'node:url';

// SC6_PROFILE: the launcher window's browser profile (its login); a second launcher on one PC needs its own
const PROFILE = process.env.SC6_PROFILE ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'launcher');
// SC6_NO_GAME=1: UI only (no game launch, no window) - for working on the launcher screens
// SC6_NO_EDGE=1: no window (the UI is opened elsewhere, e.g. for automated tests)
const noGame = process.env.SC6_NO_GAME === '1';
const noEdge = noGame || process.env.SC6_NO_EDGE === '1';
const browser = noEdge ? null : findBrowser();   // null without noEdge: the page opens in the default browser
const port = Number(process.env.SC6_BRIDGE_PORT ?? 7462);
// SC6_FAKE_GAME=1: a simulated opponent PC (tools/two_launchers.js): FakeGame in SC6_MOD_DIR instead of the real game,
// scripted GGPO peer, result copied from SC6_FAKE_RESULT_FROM (the real game's result.txt)
const fake = process.env.SC6_FAKE_GAME === '1'
  ? new FakeGame({ modDir: process.env.SC6_MOD_DIR ?? path.join(ROOT, '_lab', 'fake-moddir'), resultFrom: process.env.SC6_FAKE_RESULT_FROM ?? null })
  : null;

function openWindow(url) {
  if (noEdge) { console.log(`launcher: no window - open ${url} in a browser`); return; }
  if (!browser) {
    agent.log('launcher: no Edge, Chrome, Brave, Vivaldi or Chromium found - opening the launcher in the default browser');
    execFile('rundll32', ['url.dll,FileProtocolHandler', url], () => {});
    return;
  }
  try {
    const profile = prepareProfile(PROFILE);
    if (profile !== 'ready') agent.log(`launcher: browser account data in the launcher profile: ${profile}`);
  } catch (e) { agent.log(`launcher: could not prepare the window's profile (${e.code ?? e.message})`); }
  agent.log(`launcher: window in ${path.basename(browser)}`);
  // borderless full screen by default (Alt+F4 closes, and closes the game too); SC6_WINDOWED=1 for a normal 1280x760 window
  spawn(browser, appArgs(url, PROFILE, { windowed: process.env.SC6_WINDOWED === '1' }), { detached: true, stdio: 'ignore' }).unref();
}

/** A launcher already serving on this port (e.g. its window was closed but it kept running)? */
function launcherRunning() {
  return new Promise(res => {
    http.get(`http://127.0.0.1:${port}/config.json`, { timeout: 1500 }, r => {
      let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b).launcher === true); } catch { res(false); } });
    }).on('error', () => res(false)).on('timeout', function () { this.destroy(); res(false); });
  });
}

const modDir = fake ? fake.modDir : process.env.SC6_MOD_DIR ?? findModDir() ?? DEFAULT_MOD_DIR;
fake?.start();
// this session's log file (Send report reads it); SC6_LOGS overrides the folder
const sessionLog = openSessionLog(process.env.SC6_LOGS ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'logs'));
const agent = new Agent({
  log: line => { console.log(line); sessionLog.write(line); },
  modDir,
  wsPort: port,
  dllPort: Number(process.env.SC6_DLL_PORT ?? 7471),
  ggpoPort: Number(process.env.SC6_GGPO_PORT ?? 7472),
  obsPort: fake ? null : Number(process.env.SC6_OBS_PORT ?? 7463),   // the Conventus OBS plugin's link (commentary); none for the stand-in
  netcode: process.env.SC6_NETCODE === 'lockstep' ? 'lockstep' : 'ggpo',
  direct: true,
  launch: noGame || fake ? null : launchGame,
  firstRunCheck: !noGame && !fake,                // the game never reached its main menu here: a guide first (firstrun.js)
  music: !fake,
  updateCheck: fake || process.env.SC6_NO_UPDATE_CHECK === '1' ? null : createUpdateChecker({ file: path.join(path.dirname(PROFILE), 'update.json'), version: VERSION }),
  font: !fake,                                    // the in-game overlay font from the game files, before the game starts
  uiDir: path.join(ROOT, 'ui'),
  lobbyUrl: loadConfig(ROOT).lobby,               // installed builds: app/config.json; SC6_LOBBY wins
  gameProcess: fake ? () => fake.process() : gameProcess,
  windowControl: !noGame && !fake,
  spawnPractice,
  onQuit: () => quit(),
  // after the game's own Rematch (Random Stage): close the game; the watchdog starts it again, parked and hidden
  restartGame: noGame || fake ? null : () => restartGame(),
  onBootCover: on => launcherTopmost(on),
  versionGuard: fake ? null : { bundleDir: ROOT },   // the mod files this launcher shipped with (repo / installed app)
  netsim: netsimFromEnv(),                        // test harness only (SC6_HARNESS=1 + SC6_NETSIM), never in a normal launcher
});
if (!fake && !noGame) agent.barsDefault = DEFAULT_PACK, agent.barsMore = MORE_PACKS, agent.ringEdges = path.join(path.dirname(PROFILE), 'ring-edge.json'), agent.clawFix = path.join(path.dirname(PROFILE), 'claw.json'), agent.creatorUi = path.join(path.dirname(PROFILE), 'creator-ui.json');   // the in-game look this launcher ships with (healthbars-agent.js)
// a fake-game launcher keeps the game's settings and hdr.json in its own mod folder: never this PC's real files
if (fake) Object.assign(agent, fake.settingsFiles(), { downloadsDir: path.join(modDir, 'downloads'), downloadsNet: process.env.SC6_DOWNLOADS ? { base: process.env.SC6_DOWNLOADS } : undefined });   // SC6_DOWNLOADS: a test server instead of the release page
agent.logsDir = path.dirname(sessionLog.path);                    // Send report reads this session's logs
sessionLog.write(`launcher: version ${VERSION}`);                   // a report holds two sessions: each names its own version
// the window closed from the taskbar / Alt+F4 / a crash and did not come back: exit fully, like the menu's Exit (the
// game closes too). Alt+F4 / Close tell the bridge first (the page's /closing beacon), so that takes about a second.
if (!noEdge) setInterval(() => { if (agent.orphaned() && !agent.quitting) { agent.log('launcher: window closed - exiting'); quit(); } }, 500).unref();
agent.closeGameFn = noGame || fake ? null : () => closeGame(true);
agent.focusWindowFn = () => focusWindow();
agent.placeLauncherFn = rect => placeWindow(rect);   // Options > Game > Screen: the launcher goes there too   // Options > game graphics: restart to apply

// While the game starts, the launcher window is always-on-top: the game creates its window a moment before its mod can
// hide it (2026-11-25), and this keeps even that moment behind the launcher. Released once the game is parked, so the
// launcher never covers other apps the rest of the time.
let topmostWanted = false;
function launcherTopmost(on) {
  topmostWanted = on;
  if (!browser) return;
  const ps = `Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);'; ` +
    `${windowProcesses(browser, PROFILE)} | ` +
    `ForEach-Object { $h = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle; if ($h -and $h -ne 0) { [W.U]::SetWindowPos($h, [IntPtr](${on ? -1 : -2}), 0, 0, 0, 0, 0x13) | Out-Null } }`;
  execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true }, () => {});
}

/** Moves the launcher window to a screen rect (physical px: the DLL's screen list): Options > Game > Screen. */
function placeWindow({ left, top, width, height }) {
  if (!browser) return;
  const n = v => Math.round(Number(v));
  const ps = `Add-Type -Namespace W -Name P -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f); [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);'; ` +
    `[W.P]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null; ` +
    `${windowProcesses(browser, PROFILE)} | ` +
    `ForEach-Object { $h = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle; if ($h -and $h -ne 0) { [W.P]::SetWindowPos($h, [IntPtr]::Zero, ${n(left)}, ${n(top)}, ${n(width)}, ${n(height)}, 0x14) | Out-Null } }`;
  execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true }, () => {});
}

/** Brings the launcher window to the front (restored if minimised): a second start of the launcher calls this. Windows
 *  lets only the foreground app hand the foreground on, so a plain SetForegroundWindow from here was refused (2026-12-21):
 *  this attaches to the foreground window's input first, which Windows accepts. (The game's DLL does the same from inside
 *  the game when a hidden game window holds the foreground.) */
function focusWindow() {
  if (!browser) return;
  const ps = `Add-Type -Namespace W -Name F -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); ` +
    `[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p); ` +
    `[DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool on); [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h); [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();'; ` +
    `${windowProcesses(browser, PROFILE)} | ` +
    `ForEach-Object { $h = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle; if ($h -and $h -ne 0) { if ([W.F]::IsIconic($h)) { [W.F]::ShowWindow($h, 9) | Out-Null }; ` +
    `$fg = [W.F]::GetForegroundWindow(); $ft = [W.F]::GetWindowThreadProcessId($fg, [IntPtr]::Zero); $me = [W.F]::GetCurrentThreadId(); ` +
    `if ($ft -and $ft -ne $me) { [W.F]::AttachThreadInput($me, $ft, $true) | Out-Null }; [W.F]::BringWindowToTop($h) | Out-Null; [W.F]::SetForegroundWindow($h) | Out-Null; ` +
    `if ($ft -and $ft -ne $me) { [W.F]::AttachThreadInput($me, $ft, $false) | Out-Null } } }`;
  execFile('powershell', ['-NoProfile', '-Command', ps], { windowsHide: true }, () => {});
}

/** Asks the launcher already on this port to bring its window forward; false when it has no window open. */
function askRunningToFocus() {
  return new Promise(res => {
    const req = http.request(`http://127.0.0.1:${port}/focus`, { method: 'POST', timeout: 2000 }, r => {
      let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b).open === true); } catch { res(false); } });
    });
    req.on('error', () => res(false)).on('timeout', function () { this.destroy(); res(false); });
    req.end();
  });
}

// Exit from the launcher menu: close the game if the launcher started it (a game that was already running is left
// alone), close the launcher window, stop.
const run = (cmd, args) => new Promise(res => execFile(cmd, args, { windowsHide: true }, () => res()));
async function closeGame(again = false) {   // again: it is started again after this, so Steam Cloud gets the time to send the saves
  const proc = await gameProcess();
  if (!proc) return;
  const cloud = again ? cloudWait() : null;
  const how = await closeGameProcess(proc.pid, { running: async () => !!(await gameProcess()) });
  agent.log(`launcher: game ${how}`);
  if (cloud) { agent.lastRelaunch = Date.now(); agent.log(`launcher: Steam Cloud: ${await cloud()}`); }
}
async function restartGame() {
  agent.setWindow('hide');
  agent.lastRelaunch = Date.now();              // the watchdog must not relaunch while the game is still closing
  await closeGame(true);
  agent.lastRelaunch = 0;                       // closed: the next game poll (state 'missing') starts it again
}
async function quit() {
  agent.log('launcher: exit requested');
  try { fs.writeFileSync(EXIT_MARKER, 'exit\n'); } catch {}   // the watchdog: a clean Exit, it leaves the game to us
  agent.quitting = true;   // no watchdog restart of the game while (and after) it is closed
  await agent.goodbye(!fake && (agent.startedGame || agent.lastRelaunch > 0) ? closeGame() : null);
  if (browser) await run('powershell', ['-NoProfile', '-Command', `${windowProcesses(browser, PROFILE)} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`]);
  shutdown();
}

try {
  await agent.listen();
} catch (e) {
  if (e.code === 'EADDRINUSE' && await launcherRunning()) {
    // its window is open: only bring it forward. Opening a second window with the same profile reloaded the
    // running window, and the running launcher took that for the window closing and exited (2026-12-11).
    if (await askRunningToFocus()) console.log('launcher: already running - its window was brought forward');
    else { console.log('launcher: already running - opening its window'); openWindow(`http://127.0.0.1:${port}/`); }
    process.exit(0);
  }
  console.error(`launcher: could not start (${e.code ?? e.message}). Is another Conventus launcher running on port ${port}?`);
  process.exit(1);
}
const url = `http://127.0.0.1:${agent.wsPort}/`;

// the watchdog: if this process ends without the menu's Exit (a crash, Task Manager), it closes the game and the
// window too (watchdog.js). Not for the fake game / no-game setups (tests, two_launchers).
const EXIT_MARKER = path.join(path.dirname(PROFILE), 'launcher-exit.marker');
try { fs.rmSync(EXIT_MARKER, { force: true }); } catch {}
if (!noGame && !fake) {
  spawn(process.execPath, [fileURLToPath(new URL('./watchdog.js', import.meta.url)), '--pid', String(process.pid), '--marker', EXIT_MARKER,
    '--profile', PROFILE, '--browser', browser ?? '', '--log', sessionLog.path], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// preload: the mod parks the game on its main menu; the DLL keeps the window hidden until a battle starts
if (noGame || fake) {
  agent.log(fake ? `launcher: simulated opponent PC (fake game in ${modDir})` : 'launcher: SC6_NO_GAME=1 - not starting the game');
} else if (fs.existsSync(modDir)) {
  if (agent.firstRunPending) agent.log('launcher: first run - SOULCALIBUR VI has no save data yet; the launcher shows the first-start guide');
  else if (!(await gameProcess())) { agent.setWindow('hide'); launcherTopmost(true); await agent.relaunchGame(); }
  else {
    // it was left running (e.g. by a launcher that closed): back behind the launcher, so it never reads the pad while
    // the launcher is in front (2026-12-11: menu presses in the launcher started the game's story mode)
    agent.log('launcher: the game is already running - it is used as it is (hidden behind the launcher)');
    agent.setWindow('hide');
  }
} else {
  agent.log(`launcher: mod folder not found (${modDir}) - set SC6_MOD_DIR; the launcher runs without the game`);
}

// UE4SS's debug consoles open their own windows on top of the launcher and keep the foreground: mouse and gamepad
// input then goes to them, not the launcher (2026-11-25). Warn if they are on.
try {
  const ini = fs.readFileSync(path.join(modDir, '..', '..', 'UE4SS-settings.ini'), 'utf8');
  const on = ['ConsoleEnabled', 'GuiConsoleEnabled', 'GuiConsoleVisible'].filter(k => new RegExp(`^${k}\\s*=\\s*1`, 'm').test(ini));
  if (on.length) agent.log(`launcher: WARNING - UE4SS debug console is on (${on.join(', ')} = 1 in UE4SS-settings.ini): it steals focus from the launcher; set them to 0`);
} catch {}
openWindow(url);
agent.log(`launcher: ${url}`);
// the window takes a moment to appear: apply on-top once it exists (and again shortly after, to be sure)
for (const ms of [1500, 4000]) setTimeout(() => { if (topmostWanted) launcherTopmost(true); }, ms);
// on exit the window file goes away (close), so a game started later without the launcher is never hidden; the DLL
// also ignores a stale one if this process dies without cleaning up
let closing = false;
const shutdown = () => { if (closing) return; closing = true; try { fs.writeFileSync(EXIT_MARKER, 'exit\n'); } catch {}   // an orderly close: agent.close() decides about the game
  fake?.stop(); agent.close().finally(() => process.exit(0)); };
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, shutdown);
process.on('exit', () => { fake?.stop(); if (!fake) { try { fs.rmSync(path.join(modDir, 'sc6hook_window.txt'), { force: true }); } catch {} } });
