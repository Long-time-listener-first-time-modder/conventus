// SPDX-License-Identifier: MIT
// The launcher's app window: which browser shows it, its private profile and its command line. Everything that depends on
// the browser or on Windows paths is here (a Linux / Steam Deck version adds its browsers to BROWSERS). The flags turn off browser functions a page cannot block itself
// (pinch zoom, swipe back / forward, the translate bar, first-run and default-browser prompts); ui/lockdown.js blocks
// the rest in the page (zoom and reload keys, find, print, developer tools, back / forward, context menu, drag and drop).

import fs from 'node:fs';
import path from 'node:path';

export const APP_FLAGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',   // the menu music
  '--disable-pinch',                              // touchpad / touch-screen pinch zoom
  '--overscroll-history-navigation=0',            // two-finger swipe back / forward
  '--disable-features=OverscrollHistoryNavigation,TouchpadOverscrollHistoryNavigation,Translate,msEdgeTranslate,msUndersideButton,msHubApps,msImplicitSignin',
  // the launcher's profile stays a plain local one: Edge signed a new profile in to the player's Microsoft account by
  // itself and copied the saved passwords into it (2026-12-19)
  '--disable-sync',
  '--allow-browser-signin=false',
  '--disable-extensions',
  '--disable-session-crashed-bubble',             // no "restore pages?" bar after a crash
];

// Chromium browsers (only they have an app window), in order of preference: [folder in the environment, path]
const BROWSERS = {
  win32: ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe',
    'BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Vivaldi\\Application\\vivaldi.exe', 'Chromium\\Application\\chrome.exe']
    .flatMap(exe => ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].map(dir => [dir, exe])),
};

/** The browser for the launcher window (full path), or null when there is none. SC6_BROWSER=<exe> picks one. */
export function findBrowser({ env = process.env, exists = fs.existsSync, platform = 'win32' } = {}) {
  if (env.SC6_BROWSER && exists(env.SC6_BROWSER)) return env.SC6_BROWSER;
  return (BROWSERS[platform] ?? []).filter(([dir]) => env[dir]).map(([dir, exe]) => `${env[dir]}\\${exe}`).find(p => exists(p)) ?? null;
}

/** The browser's arguments for the launcher window. windowed: a normal 1280x760 window instead of borderless full screen. */
export function appArgs(url, profile, { windowed = false } = {}) {
  const mode = windowed ? ['--window-size=1280,760'] : ['--start-fullscreen'];
  return [`--app=${url}`, `--user-data-dir=${profile}`, ...mode, ...APP_FLAGS];
}

const PRIVATE_PREFS = {
  signin: { allowed: false, allowed_on_next_startup: false },
  credentials_enable_service: false, credentials_enable_autosignin: false,
  profile: { password_manager_enabled: false },
  autofill: { enabled: false, profile_enabled: false, credit_card_enabled: false },
};
// what a signed-in browser copies into a profile; the launcher's own data is in Local Storage
const SYNCED = /^(Login Data|Web Data|Account Web Data|History|Bookmarks|AccountBookmarks|Sync Data|Extensions|(Edge|Google) Profile Picture)/;

const merge = (to, from) => {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === 'object') merge(to[k] = to[k] && typeof to[k] === 'object' ? to[k] : {}, v); else to[k] = v;
  }
  return to;
};

/** Before the window opens: no sign-in, no password saving or autofill in the launcher's profile. A profile the browser
 *  had signed in loses the copies of the account's passwords, history and so on (the account keeps them; nothing is
 *  synced any more). Returns 'ready' | 'cleaned' | 'pending' (files in use: the next start tries again). */
export function prepareProfile(profile, { rm = f => fs.rmSync(f, { recursive: true, force: true }) } = {}) {
  const dir = path.join(profile, 'Default'), file = path.join(dir, 'Preferences'), mark = path.join(profile, 'sc6-clean-pending');
  fs.mkdirSync(dir, { recursive: true });
  let prefs = {};
  try { const p = JSON.parse(fs.readFileSync(file, 'utf8')); if (p && typeof p === 'object') prefs = p; } catch {}
  let state = 'ready';
  if (prefs.account_info?.length || fs.existsSync(mark)) {
    fs.writeFileSync(mark, '');
    state = 'cleaned';
    for (const f of fs.readdirSync(dir).filter(n => SYNCED.test(n))) { try { rm(path.join(dir, f)); } catch { state = 'pending'; } }
    if (state === 'cleaned') fs.rmSync(mark, { force: true });
  }
  fs.writeFileSync(file, JSON.stringify(merge(prefs, PRIVATE_PREFS)));
  return state;
}

/** PowerShell: the processes of the launcher window (this browser, this profile). */
export function windowProcesses(browser, profile) {
  const q = s => s.replace(/'/g, "''");
  return `Get-CimInstance Win32_Process -Filter "Name='${q(path.win32.basename(browser))}'" | Where-Object { $_.CommandLine -like '*${q(profile)}*' }`;
}
