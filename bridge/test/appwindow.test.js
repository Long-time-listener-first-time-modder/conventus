// SPDX-License-Identifier: MIT
// The launcher window's browser: which one is used, its private settings, and the clean-up of a profile that Edge had
// signed in by itself (2026-12-19: a new profile took over the player's Microsoft account with all saved passwords).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBrowser, appArgs, prepareProfile, windowProcesses } from '../src/appwindow.js';

const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
const has = (...files) => p => files.includes(p);
const EDGE = 'C:\\PF86\\Microsoft\\Edge\\Application\\msedge.exe';
const CHROME = 'C:\\PF\\Google\\Chrome\\Application\\chrome.exe';
const BRAVE = 'C:\\L\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';

test('browser: Edge first, then the other Chromium browsers, else none', () => {
  assert.equal(findBrowser({ env, exists: has(BRAVE, CHROME, EDGE) }), EDGE);
  assert.equal(findBrowser({ env, exists: has(BRAVE, CHROME) }), CHROME);
  assert.equal(findBrowser({ env, exists: has(BRAVE) }), BRAVE);
  assert.equal(findBrowser({ env, exists: () => false }), null);
});

test('browser: SC6_BROWSER wins when the file is there', () => {
  const e = { ...env, SC6_BROWSER: 'D:\\x\\chromium.exe' };
  assert.equal(findBrowser({ env: e, exists: has(EDGE, 'D:\\x\\chromium.exe') }), 'D:\\x\\chromium.exe');
  assert.equal(findBrowser({ env: e, exists: has(EDGE) }), EDGE);
});

test('window arguments: no account sign-in, no sync, no extensions', () => {
  const a = appArgs('u', 'p');
  for (const f of ['--disable-sync', '--allow-browser-signin=false', '--disable-extensions']) assert.ok(a.includes(f), f);
  const off = a.filter(x => x.startsWith('--disable-features='));
  assert.equal(off.length, 1, 'a second --disable-features would replace the first');
  assert.match(off[0], /msImplicitSignin/);
});

function profile(prefs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6prof-')), def = path.join(dir, 'Default');
  fs.mkdirSync(path.join(def, 'Local Storage'), { recursive: true });
  fs.writeFileSync(path.join(def, 'Local Storage', 'data'), 'login');
  for (const f of ['Login Data', 'Login Data-journal', 'Web Data', 'History', 'Bookmarks']) fs.writeFileSync(path.join(def, f), 'x');
  fs.mkdirSync(path.join(def, 'Sync Data')); fs.writeFileSync(path.join(def, 'Sync Data', 'a'), 'x');
  if (prefs !== undefined) fs.writeFileSync(path.join(def, 'Preferences'), prefs);
  return { dir, def, has: f => fs.existsSync(path.join(def, f)), prefs: () => JSON.parse(fs.readFileSync(path.join(def, 'Preferences'), 'utf8')) };
}

test('profile: a new one starts with sign-in, password saving and autofill off', () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc6prof-')), 'launcher');
  prepareProfile(dir);
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'Default', 'Preferences'), 'utf8'));
  assert.equal(p.signin.allowed, false);
  assert.equal(p.signin.allowed_on_next_startup, false);
  assert.equal(p.credentials_enable_service, false);
  assert.equal(p.autofill.profile_enabled, false);
  assert.equal(p.autofill.credit_card_enabled, false);
});

test('profile: one that was signed in loses the synced copies, the launcher data stays', () => {
  const p = profile(JSON.stringify({ account_info: [{ x: 1 }], zoom: 3, autofill: { other: 1 } }));
  assert.equal(prepareProfile(p.dir), 'cleaned');
  for (const f of ['Login Data', 'Login Data-journal', 'Web Data', 'History', 'Bookmarks', 'Sync Data']) assert.equal(p.has(f), false, f);
  assert.equal(p.has('Local Storage/data'), true, 'the launcher login and options');
  assert.equal(p.prefs().zoom, 3, 'other settings stay');
  assert.equal(p.prefs().autofill.other, 1);
});

test('profile: one that was never signed in keeps its files', () => {
  const p = profile('{}');
  assert.equal(prepareProfile(p.dir), 'ready');
  assert.equal(p.has('Login Data'), true);
});

test('profile: a file still in use is cleaned on the next start, although the account is gone by then', () => {
  const p = profile(JSON.stringify({ account_info: [{}] }));
  const busy = () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  assert.equal(prepareProfile(p.dir, { rm: busy }), 'pending');
  fs.writeFileSync(path.join(p.def, 'Preferences'), '{}');
  assert.equal(prepareProfile(p.dir), 'cleaned');
  assert.equal(p.has('Login Data'), false);
  fs.writeFileSync(path.join(p.def, 'Login Data'), 'x');
  assert.equal(prepareProfile(p.dir), 'ready', 'only once');
});

test('profile: a damaged settings file does not stop the launcher', () => {
  const p = profile('{oops');
  assert.equal(prepareProfile(p.dir), 'ready');
  assert.equal(p.prefs().signin.allowed, false);
});

test('window processes: found by the browser in use and the profile, quotes escaped', () => {
  const q = windowProcesses('C:\\b\\brave.exe', "C:\\o'neil\\launcher");
  assert.match(q, /Name='brave\.exe'/);
  assert.match(q, /o''neil\\launcher\*/);
});

test('nothing else names Edge: launcher and watchdog use the browser that was found', () => {
  for (const f of ['launcher.js', 'watchdog.js'])
    assert.doesNotMatch(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), /msedge/i, f);
});

test('in a browser tab (no app window) F11 is free for full screen; in the launcher window it stays blocked', async () => {
  const { blockedKey } = await import('../../ui/lockdown.js');
  assert.equal(blockedKey({ key: 'F11' }, true), false);
  assert.equal(blockedKey({ key: 'F5' }, true), true);
  assert.equal(blockedKey({ key: 'F11' }), true);
});

test('setup names the same browsers as the launcher', () => {
  const iss = fs.readFileSync(new URL('../../installer/sc6netplay.iss', import.meta.url), 'utf8');
  for (const exe of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe', 'Vivaldi\\Application\\vivaldi.exe', 'Chromium\\Application\\chrome.exe'])
    assert.ok(iss.includes(exe), exe);
});
