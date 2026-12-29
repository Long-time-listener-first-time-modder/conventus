// SPDX-License-Identifier: MIT
// Closing SOULCALIBUR VI properly. The launcher keeps the game's window hidden, and Windows' polite close (taskkill
// without /F) only reaches visible windows: every close from the menus ended in a forced kill (Steam: exit code 1).
// So the game's own window is asked directly. A restart then waits for Steam Cloud: starting the game again at once
// cancelled Steam's upload of the saves (2026-12-27).
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { regValue } from './steampic.js';

const run = (cmd, args) => new Promise(res => execFile(cmd, args, { windowsHide: true }, () => res()));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** WM_CLOSE to the game's own window, hidden or not. */
function askWindow(pid) {
  const cs = 'using System;using System.Text;using System.Runtime.InteropServices;public static class C{delegate bool E(IntPtr h,IntPtr l);' +
    '[DllImport("user32.dll")]static extern bool EnumWindows(E e,IntPtr l);[DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);' +
    '[DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetClassName(IntPtr h,StringBuilder s,int n);[DllImport("user32.dll")]static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);' +
    'public static void Go(uint pid){EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p==pid){var s=new StringBuilder(64);GetClassName(h,s,64);if(s.ToString()=="UnrealWindow")PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);}return true;},IntPtr.Zero);}}';
  return run('powershell', ['-NoProfile', '-Command', `Add-Type -TypeDefinition '${cs}'; [C]::Go(${Number(pid)})`]);
}

/** Asks the game to close, forces it after waitMs. running() -> is it still there. 'closed' | 'forced' */
export async function closeGameProcess(pid, { running, ask = askWindow, force = p => run('taskkill', ['/PID', String(p), '/F']), waitMs = 15000, stepMs = 500 }) {
  await ask(pid);
  for (const end = Date.now() + waitMs; await running();) {
    if (Date.now() >= end) { await force(pid); return 'forced'; }
    await sleep(stepMs);
  }
  return 'closed';
}

const steamCloudLog = () => { const dir = regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath'); return dir ? path.join(dir, 'logs', 'cloud_log.txt') : ''; };

/** Call it before the close; the function it returns waits until Steam has finished sending the saves (its own log says
 *  so): 'synced' | 'no sync' (none began within idleMs: Steam Cloud is off) | 'timeout'. */
export function cloudWait(file = steamCloudLog()) {
  const size = () => { try { return fs.statSync(file).size; } catch { return 0; } };
  const from = size();
  const news = () => {
    try { const b = fs.readFileSync(file); return b.subarray(b.length >= from ? from : 0).toString('utf8').split('\n').filter(l => l.includes('[AppID 544750]')); } catch { return []; }   // shorter: Steam began a new log
  };
  return async ({ maxMs = 15000, idleMs = 2500, stepMs = 250 } = {}) => {
    for (const t0 = Date.now(); ;) {
      const lines = news(), at = lines.findIndex(l => /Starting sync \(.*AC Exit/.test(l));
      if (at >= 0 && lines.slice(at).some(l => /Upload complete/.test(l))) return 'synced';
      if (at < 0 && Date.now() - t0 >= idleMs) return 'no sync';
      if (Date.now() - t0 >= maxMs) return 'timeout';
      await sleep(stepMs);
    }
  };
}
