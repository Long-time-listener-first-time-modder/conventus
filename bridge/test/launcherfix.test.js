// SPDX-License-Identifier: MIT
// 0.2.0-alpha launcher fixes: on-screen keyboard, spatial pad navigation, B one level back, browser lockdown, Alt+F4
// closing the game, Character Creation exit without the game's menu showing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { blockedKey, navButton } from '../../ui/lockdown.js';
import { nearestInDirection, backTarget, firstOption, backStep, isTab } from '../../ui/spatial-nav.js';
import { oskApply, isTextField, OSK_PAGES } from '../../ui/osk.js';
import { appArgs } from '../src/appwindow.js';
import { Agent } from '../src/agent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const UI = path.join(here, '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const key = (k, mods = {}) => ({ key: k, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...mods });

// ---------- 7: browser functions locked out ----------
test('lockdown: zoom, find, print, source, save, reload, full screen, dev tools, back / forward are blocked', () => {
  for (const k of ['+', '=', '-', '0', 'f', 'p', 'u', 's', 'r', 'F', 'P']) assert.equal(blockedKey(key(k, { ctrlKey: true })), true, `Ctrl+${k}`);
  for (const k of ['F5', 'F11', 'F12', 'F3', 'F1', 'F7']) assert.equal(blockedKey(key(k)), true, k);
  for (const k of ['I', 'J', 'C']) assert.equal(blockedKey(key(k, { ctrlKey: true, shiftKey: true })), true, `Ctrl+Shift+${k}`);
  assert.equal(blockedKey(key('R', { ctrlKey: true, shiftKey: true })), true, 'hard reload');
  assert.equal(blockedKey(key('ArrowLeft', { altKey: true })), true, 'Alt+Left = back');
  assert.equal(blockedKey(key('ArrowRight', { altKey: true })), true, 'Alt+Right = forward');
  assert.equal(blockedKey(key('BrowserBack')), true);
  assert.equal(navButton({ button: 3 }), true); assert.equal(navButton({ button: 4 }), true); assert.equal(navButton({ button: 0 }), false);
});

test('lockdown: typing, arrows, Enter, Esc, Tab, the clipboard keys and Alt+F4 still work', () => {
  for (const k of ['a', 'Z', '1', ' ', '-', 'Enter', 'Escape', 'Tab', 'Backspace', 'ArrowLeft', 'ArrowDown', 'PageUp', 'q', 'e'])
    assert.equal(blockedKey(key(k)), false, k);
  for (const k of ['a', 'c', 'v', 'x', 'z', 'y']) assert.equal(blockedKey(key(k, { ctrlKey: true })), false, `Ctrl+${k}`);
  assert.equal(blockedKey(key('F4', { altKey: true })), false, 'Alt+F4 must close the launcher');
});

test('lockdown: installed in the launcher, with the pinch / swipe / translate flags on the Edge window', () => {
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(app, /installLockdown\(\)/);
  assert.doesNotMatch(app, /\bprompt\(/, 'no browser prompt (not usable with a pad): the locked lobby asks in a dialog');
  const args = appArgs('http://127.0.0.1:7462/', 'C:\\p');
  assert.equal(args[0], '--app=http://127.0.0.1:7462/');
  for (const f of ['--disable-pinch', '--overscroll-history-navigation=0', '--start-fullscreen', '--no-first-run', '--autoplay-policy=no-user-gesture-required'])
    assert.ok(args.includes(f), f);
  assert.ok(args.some(a => /^--disable-features=.*OverscrollHistoryNavigation/.test(a)));
  assert.ok(appArgs('u', 'p', { windowed: true }).includes('--window-size=1280,760'));
  const launcher = fs.readFileSync(path.join(here, '..', 'src', 'launcher.js'), 'utf8');
  assert.match(launcher, /appArgs\(/);
});

test('scroll bars are hidden in every theme', () => {
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  assert.match(css, /\*\s*\{\s*scrollbar-width:\s*none;\s*\}/);
  assert.match(css, /::-webkit-scrollbar\s*\{\s*display:\s*none;\s*\}/);
  assert.doesNotMatch(css, /scrollbar-width:\s*thin/);
  assert.match(fs.readFileSync(path.join(UI, 'app.js'), 'utf8'), /padScroll\(ry \* 18\)/, 'the right stick scrolls lists');
});

test('main menu: the highlighted item has crimson, outlined letters (not dark text on the gold)', () => {
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  const rule = css.match(/body\[data-look="game"\] :is\(\.menu-item:hover:not\(\.pad-nav \*\), \.menu-item:focus, \.menu-item:focus-visible\) b \{([^}]*)\}/);
  assert.ok(rule, 'highlighted menu word rule');
  assert.match(rule[1], /color:\s*var\(--hl\)/);
  assert.match(rule[1], /-webkit-text-stroke:\s*1px var\(--hl-ol\)/);
  assert.match(rule[1], /text-shadow:/);
});

// ---------- 3: spatial navigation ----------
// the login card as it sits on screen: two tabs side by side, then fields, the button, the server field
const R = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h });
const LOGIN = { login: R(700, 200, 150, 40), register: R(850, 200, 150, 40), user: R(700, 280, 300, 36), pass: R(700, 350, 300, 36), submit: R(700, 440, 300, 44) };
const go = (from, dir, opts) => {
  const names = Object.keys(LOGIN).filter(n => n !== from);
  const i = nearestInDirection(LOGIN[from], names.map(n => LOGIN[n]), dir, opts);
  return i < 0 ? null : names[i];
};

test('spatial nav: each direction goes to the nearest control that way on screen', () => {
  assert.equal(go('login', 'right'), 'register');
  assert.equal(go('register', 'left'), 'login');
  assert.equal(go('register', 'down'), 'user');
  assert.equal(go('user', 'down'), 'pass');
  assert.equal(go('pass', 'down'), 'submit');
  assert.equal(go('submit', 'up'), 'pass');
  assert.equal(go('login', 'left'), null, 'nothing to the left: stay');
  assert.equal(go('user', 'right'), null);
  assert.equal(go('submit', 'down'), 'login', 'a column loops round from the bottom');
  assert.equal(go('submit', 'down', { wrap: false }), null);
});

test('spatial nav: a control straight ahead beats a closer one off to the side', () => {
  const from = R(0, 0, 100, 40);
  const straight = R(0, 300, 100, 40), aside = R(400, 60, 100, 40);
  assert.equal(nearestInDirection(from, [aside, straight], 'down'), 1);
});

// ---------- 4: B one level back ----------
test('B: inside a region it goes back to the region\'s control; at the top level there is nothing to go back to', () => {
  const queue = { id: 'toggle-queue', disabled: false, hidden: false, contains: () => false };
  const doc = { querySelectorAll: sel => (sel === '#toggle-queue' ? [queue] : []) };
  const chat = { dataset: { backTo: '#toggle-queue' }, ownerDocument: doc };
  const input = { closest: () => chat };
  assert.equal(backTarget(input, () => true), queue);
  const top = { closest: () => null };
  assert.equal(backTarget(top, () => true), null);
  assert.equal(backTarget(queue === input ? input : { closest: () => chat, ...queue }, () => true), queue);
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  assert.match(html, /class="frame chat" data-back-to="#toggle-queue"/, 'lobby chat -> Join the queue');
  assert.doesNotMatch(html, /data-back-to="[^"]*(\.tab|#tn-tabs)/, 'B never stops on a tab: it goes to Menu / return');
});

// ---------- 1: on-screen keyboard ----------
test('on-screen keyboard: types at the cursor, deletes, moves the cursor, shift, space, maxlength', () => {
  let st = { value: 'ab', caret: 2, shift: false, sym: false };
  st = oskApply(st, 'c'); assert.deepEqual([st.value, st.caret], ['abc', 3]);
  st = oskApply(st, 'left'); st = oskApply(st, 'left'); st = oskApply(st, 'x'); assert.deepEqual([st.value, st.caret], ['axbc', 2]);
  st = oskApply(st, 'back'); assert.deepEqual([st.value, st.caret], ['abc', 1]);
  st = oskApply(st, 'shift'); st = oskApply(st, 'q'); assert.equal(st.value, 'aQbc');
  st = oskApply(st, 'shift'); st = oskApply(st, 'space'); assert.equal(st.value, 'aQ bc');
  st = oskApply({ value: '', caret: 0, shift: false, sym: false }, 'back'); assert.deepEqual([st.value, st.caret], ['', 0]);
  st = oskApply({ value: 'abc', caret: 3, shift: false, sym: false }, 'z', 3); assert.equal(st.value, 'abc', 'maxlength');
  st = oskApply({ value: 'abc', caret: 0, shift: false, sym: false }, 'right'); assert.equal(st.caret, 1);
  st = oskApply(st, 'sym'); assert.equal(st.sym, true);
  assert.ok(OSK_PAGES.sym.flat().includes(':') && OSK_PAGES.sym.flat().includes('/'), 'a server address can be typed');
});

test('on-screen keyboard: text fields only', () => {
  for (const type of ['text', 'password', 'search', 'url', '']) assert.equal(isTextField({ tagName: 'INPUT', type }), true, type);
  assert.equal(isTextField({ tagName: 'TEXTAREA' }), true);
  for (const type of ['checkbox', 'range', 'color', 'file']) assert.equal(isTextField({ tagName: 'INPUT', type }), false, type);
  assert.equal(isTextField({ tagName: 'INPUT', type: 'text', disabled: true }), false);
  assert.equal(isTextField({ tagName: 'BUTTON' }), false);
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(app, /isTextField\(el\)\) \{ osk\.open\(el\)/, 'A on a text field opens the keyboard');
  assert.match(app, /if \(osk\.isOpen\(\)\) \{ osk\.padKey\(key\)/, 'the pad drives the keyboard while it is open');
});

// ---------- 8: Alt+F4 closes the game too ----------
test('orphaned: a window that said it is closing (Alt+F4) ends the launcher within ~1.5 s, even mid-match', () => {
  const a = Object.assign(Object.create(Agent.prototype), { ui: null, match: { id: 'm' }, uiSeen: true });
  a.uiClosingAt = 1_000_000; a.uiLostAt = 1_000_050;
  assert.equal(a.orphaned(1_000_500), false, 'not before the short grace');
  assert.equal(a.orphaned(1_001_600), true);
  a.uiClosingAt = 900_000;                                       // an old beacon (a reload long ago) does not count
  assert.equal(a.orphaned(1_001_600), false);
});

function post(url, headers = {}) {
  return new Promise((res, rej) => {
    const u = new URL(url);
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'content-length': 0, ...headers } }, x => { x.resume(); x.on('end', () => res(x.statusCode)); });
    r.on('error', rej); r.end();
  });
}

test('/closing: the page\'s beacon, then the window going away, makes the launcher exit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws' }).listen();
  agent.closingGraceMs = 50;
  try {
    const base = `http://127.0.0.1:${agent.wsPort}`;
    const ws = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`); await new Promise(r => ws.once('open', r));
    assert.equal(await post(base + '/closing', { origin: 'http://evil.example' }), 403, 'another site cannot close it');
    assert.equal(agent.uiClosingAt ?? null, null);
    assert.equal(await post(base + '/closing', { origin: base }), 204);
    ws.close(); await sleep(150);
    assert.equal(agent.orphaned(), true);
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- 5: leaving Character Creation ----------
test('character creator: leaving it hides the game and puts the launcher on top at once (no main menu flash)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const cover = [];
  const agent = await new Agent({
    modDir: dir, wsPort: 0, dllPort: 0, gamePollMs: 1000, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', windowControl: true,
    gameProcess: async () => ({ pid: 1, startMs: Date.now() - 60000 }), onBootCover: on => cover.push(on),
  }).listen();
  agent.creationWatchMs = 20; agent.coverOffMs = 60;
  const scene = s => fs.writeFileSync(path.join(dir, 'sc6probe_scene.txt'), s);
  const win = () => { try { return fs.readFileSync(path.join(dir, 'sc6hook_window.txt'), 'utf8'); } catch { return null; } };
  try {
    scene('MainMenuScene_C_0'); await agent.pollGame();
    await agent.openCreation();
    scene('CreationScene_C_0'); await agent.pollGame();
    assert.equal(win(), 'show');
    cover.length = 0;
    scene('LoadingScene_C_0');                                 // on the way out; the game poll has not run yet
    await sleep(80);
    assert.equal(win(), 'hide', 'hidden by the fast watch, before the next game poll');
    assert.equal(cover[0], true, 'launcher on top');
    await agent.pollGame();                                    // a busy scene on the way must not show the game again
    assert.equal(win(), 'hide');
    scene('MainMenuScene_C_1'); await agent.pollGame();
    assert.equal(agent.creationMode, null);
    assert.equal(win(), 'hide');
    await sleep(100);
    assert.equal(cover.at(-1), false, 'the launcher stops being always-on-top again');
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('character creator: the game says it is leaving before its loading screen; a note from an earlier visit does not count', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({
    modDir: dir, wsPort: 0, dllPort: 0, gamePollMs: 1000, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', windowControl: true,
    gameProcess: async () => ({ pid: 1, startMs: Date.now() - 60000 }), onBootCover: () => {},
  }).listen();
  agent.creationWatchMs = 20; agent.coverOffMs = 60;
  const put = (f, s) => fs.writeFileSync(path.join(dir, f), s), win = () => fs.readFileSync(path.join(dir, 'sc6hook_window.txt'), 'utf8');
  try {
    put('sc6probe_scene.txt', 'MainMenuScene_C_0'); await agent.pollGame();
    put('sc6hook_creator_left.txt', '1');                      // left over
    await agent.openCreation();
    put('sc6probe_scene.txt', 'CreationScene_C_0'); await agent.pollGame();
    await sleep(80);
    assert.equal(win(), 'show');
    put('sc6hook_creator_left.txt', '1');                      // the scene file still says Character Creation
    await sleep(80);
    assert.equal(win(), 'hide');
    await agent.pollGame();
    assert.equal(win(), 'hide', 'the poll does not show the fading game again');
    put('sc6probe_scene.txt', 'MainMenuScene_C_1'); await agent.pollGame();
    assert.equal(agent.creationMode, null);
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- 2026-12-15: leaving Practice (Training) ----------
test('practice: back on the game\'s main menu hides the game and puts the launcher on top at once (no main menu flash)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const cover = [];
  const agent = await new Agent({
    modDir: dir, wsPort: 0, dllPort: 0, gamePollMs: 1000, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', windowControl: true,
    gameProcess: async () => ({ pid: 1, startMs: Date.now() - 60000 }), onBootCover: on => cover.push(on),
  }).listen();
  agent.trainingWatchMs = 20; agent.coverOffMs = 60;
  const scene = s => fs.writeFileSync(path.join(dir, 'sc6probe_scene.txt'), s);
  const win = () => { try { return fs.readFileSync(path.join(dir, 'sc6hook_window.txt'), 'utf8'); } catch { return null; } };
  fs.writeFileSync(path.join(dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
  try {
    scene('MainMenuScene_C_0'); await agent.pollGame();
    await agent.openTraining({ left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    scene('TrainingBattleSetupScene_C_0'); await agent.pollGame();
    assert.notEqual(win(), 'show', 'the training setup scene stays hidden');
    scene('TrainingBattleScene_C_0'); await agent.pollGame();
    assert.equal(win(), 'show');
    cover.length = 0;
    scene('MainMenuScene_C_1');                                 // back on the main menu; the game poll has not run yet
    await sleep(80);
    assert.equal(win(), 'hide', 'hidden by the fast watch, before the next game poll');
    assert.equal(cover[0], true, 'launcher on top');
    await agent.pollGame();
    assert.equal(agent.trainingMode, null);
    // the game's own character select (it loads stages wrong on the way back): never shown, the game starts afresh
    let restarts = 0; agent.restartGame = async () => { restarts++; };
    await agent.openTraining({ left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    scene('TrainingBattleScene_C_2'); await agent.pollGame(); assert.equal(win(), 'show');
    scene('TrainingBattleSetupScene_C_1'); await sleep(80);
    assert.equal(win(), 'hide'); assert.equal(restarts, 1);
    assert.equal(win(), 'hide');
    await sleep(100);
    assert.equal(cover.at(-1), false, 'the launcher stops being always-on-top again');
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('practice: a match found while waiting in Training stops the fast watch (the main menu on the way is not "leaving")', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({
    modDir: dir, wsPort: 0, dllPort: 0, gamePollMs: 1000, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', windowControl: true,
    gameProcess: async () => ({ pid: 1, startMs: Date.now() - 60000 }), onBootCover: () => {},
  }).listen();
  agent.trainingWatchMs = 20;
  const scene = s => fs.writeFileSync(path.join(dir, 'sc6probe_scene.txt'), s);
  fs.writeFileSync(path.join(dir, 'direct_training.json'), JSON.stringify({ StageSetting: { StageCode: 'STG018' } }));
  try {
    scene('MainMenuScene_C_0'); await agent.pollGame();
    await agent.openTraining({ left: 'mitsurugi', right: 'kilik', stage: 'STG003' });
    scene('TrainingBattleScene_C_0'); await agent.pollGame();
    const t = agent.trainingMode;
    assert.ok(t?.watch, 'watching while Training is open');
    // what start() does for a match accepted in Training
    clearTimeout(t.timer); clearInterval(t.watch); agent.trainingMode = null;
    scene('MainMenuScene_C_1'); await sleep(60);
    assert.equal(t.leaving, undefined);
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('pad A clicks inside a pop-up on the select screen (Created fighters window, Buy DLC)', () => {
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(app, /const inOpenDialog = el => !!el\?\.closest\?\.\('dialog\[open\]:not\(#osk\)'\);/);
  assert.match(app, /if \(key === 'Enter' && el && el !== document\.body && \(inUpdateBanner\(el\) \|\| inOpenDialog\(el\) \|\| S\.screen !== 'title' && S\.screen !== 'select'\)\) \{ el\.click\(\); return; \}/);
});

test('practice splash: the launcher shows it while the game loads Training, not its menu', () => {
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8'), html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  assert.match(html, /<section class="screen" id="screen-training" hidden>[\s\S]*id="ts-fighters"[\s\S]*id="ts-status"/);
  const next = app.slice(app.indexOf('function trainingNext('), app.indexOf('function showTrainingSplash('));
  assert.match(next, /showTrainingSplash\(shown\);/);
  assert.doesNotMatch(next, /go\('casual'\);\s*toast\('Opening Training/, 'no longer back to the Casual menu while it loads');
  // off the splash to the menu it came from: Casual, or Options for Adjust in Practice (HDR)
  assert.match(app, /if \(m\.t === 'error' && !S\.start\) \{ if \(S\.screen === 'training'\) \{ go\('casual'\);/);
});

test('pad in use: the mouse lets go of the launcher (no pointer, no hover); the game window in front keeps the pad', () => {
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(app, /if \(gameInFront\(\)\) continue;/, 'no launcher navigation while the game is in front');
  // ... which means shown and the launcher unfocused: while the game boots it is "shown" behind the launcher's cover,
  // and A on the title screen must still work
  assert.match(app, /const gameInFront = \(\) => S\.gameShown && !document\.hasFocus\(\);/);
  assert.match(app, /if \(fresh\.length \|\| Math\.abs\(ry\) > 0\.25\) \{ S\.keysLast = false; setPadNav\(true\); \}/);
  assert.match(app, /S\.gameShown = m\.state === 'show'/);
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  assert.match(css, /body\.pad-nav, body\.pad-nav \* \{ cursor: none !important; \}/);
  assert.match(css, /body\.pad-nav #app, body\.pad-nav dialog \{ pointer-events: none; \}/);
  assert.doesNotMatch(css.replace(/:hover:not\(\.pad-nav \*\)/g, ''), /:hover/, 'every hover highlight switches off while the pad is in use');
});

test('character select: both fighters\' pictures in Practice, only yours (left) in other modes', () => {
  const app = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui', 'app.js'), 'utf8');
  const style = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui', 'style.css'), 'utf8');
  assert.match(app, /classList\.toggle\('one-side', !\['practice', 'training'\]\.includes\(S\.match\?\.mode\) \|\| !!S\.match\.ladder\)/);
  assert.match(style, /\.cs\.one-side \.cs-side\.p2 \.cs-portrait, \.cs\.one-side \.cs-side\.p2::after \{ display: none; \}/);
});

test('an unowned DLC fighter opens the Buy pop-up (Steam store page) instead of only a toast', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /<dialog class="frame" id="dlc-dialog">.*id="dlc-no".*id="dlc-buy">Open in Steam</);
  assert.equal((app.match(/lockedPick\(gridItems\(\)\[/g) ?? []).length, 2);   // click and confirm (keys / pad)
  assert.match(app, /S\.bridge\.send\(\{ t: 'store', id: d\.dataset\.id \}\)/);
  // keys and pad reach it too: the cursor skips only locks that can't be bought
  assert.match(app, /moveCursor\(S\.cursor, dir, S\.gridRows \?\? \[\], isBlocked\)/);
  assert.match(app, /const isBlocked = i => isLocked\(i\) && !buyable\(gridItems\(\)\[i\]\);/);
});

test('after a fighter: Color then Weapon then Confirm (A / Enter), B / Esc back a step; mouse, keys and pad', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /id="cs-look".*id="cs-look-colors".*id="cs-look-weapons"/s);
  assert.match(html, /id="cs-back" data-sfx="cancel" hidden>Back</);
  // every mode: online lock, Practice and both Training sides go through openLook (stages and Random skip it)
  assert.match(app, /const then = fn => item\.stage \? fn\(\{\}\) : openLook\(item\.id, fn\);/);
  assert.match(app, /then\(look => startPractice\(item\.id, look\)\)/);
  assert.match(app, /then\(look => trainingNext\(look\)\)/);
  assert.match(app, /send\(\{ t: 'cs\.lock', matchId: S\.match\.id, charId: item\.id, owned: ownedList\(\), stages: true, ruins: S\.ringEdge, \.\.\.look \}\)/);
  // keys / pad (the pad sends the same keys): left / right choose, Enter next, Esc back; clicks pick and move on
  assert.match(app, /if \(S\.look\) \{[^]*?ArrowLeft: -1, ArrowRight: 1[^]*?lookNext\(\)[^]*?lookBack\(\)/);
  assert.match(app, /\$\('#cs-lock'\)\.onclick = \(\) => S\.look \? lookNext\(\)/);
  assert.match(app, /\$\('#cs-back'\)\.onclick = \(\) => lookBack\(\);/);
  assert.match(app, /S\.screen === 'select' && S\.look\) h\.push\(\[HINT\.DPAD, 'Choose'\]/);
});

test('OSK: LT held types capitals (held), L3 toggles caps lock (caps); holding LT with caps on types small letters', async () => {
  const { oskApply, oskUpper } = await import('../../ui/osk.js');
  const s0 = { value: '', caret: 0, shift: false, sym: false };
  assert.equal(oskApply({ ...s0, held: true }, 'a').value, 'A');
  const c = oskApply(s0, 'caps');
  assert.equal(c.caps, true);
  const two = oskApply(oskApply(c, 'a'), 'b');
  assert.equal(two.value, 'AB', 'caps lock stays on');
  assert.equal(oskApply({ ...c, held: true }, 'a').value, 'a', 'shift with caps lock: small');
  assert.equal(oskApply(c, 'caps').caps, false);
  assert.equal(oskUpper({ caps: false, shift: false, held: false }), false);
  assert.equal(oskApply({ ...s0, held: true }, '1').value, '1');
});

// ---------- 2026-12-11: starting the launcher again while it runs ----------
test('/focus: a second launcher start brings the window forward and never makes the running launcher exit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws' }).listen();
  let focused = 0; agent.focusWindowFn = () => focused++;
  const focus = (headers = {}) => new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: agent.wsPort, path: '/focus', method: 'POST', headers: { 'content-length': 0, ...headers } }, x => {
      let b = ''; x.on('data', d => b += d); x.on('end', () => res({ status: x.statusCode, body: b ? JSON.parse(b) : null }));
    });
    r.on('error', rej); r.end();
  });
  try {
    assert.deepEqual((await focus()).body, { open: false }, 'no window yet: the second start opens one');
    assert.equal(focused, 0);
    const ws = new WebSocket(`ws://127.0.0.1:${agent.wsPort}?w=1`); await new Promise(r => ws.once('open', r));
    assert.deepEqual((await focus()).body, { open: true });
    assert.equal(focused, 1);
    assert.equal(agent.uiClosingAt ?? null, null, 'not taken for the window closing');
    assert.equal(agent.orphaned(), false);
    assert.equal((await focus({ origin: 'http://evil.example' })).status, 403, 'pages cannot call it');
    ws.close();
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('launcher closing while a watched fight is on screen sends the game back to its main menu', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', direct: true }).listen();
  agent.spec = { id: 's1', timers: [], udp: { close() {} } };
  agent.game.lastScene = 'VersusBattleScene_C_0';
  await agent.close();
  try { assert.equal(fs.readFileSync(path.join(dir, 'sc6probe_menu.txt'), 'utf8'), 'menu\n'); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('watching a fight that sends no game data (bot vs bot) stops after a while, tells the launcher, and sends the game to its menu', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', direct: true }).listen();
  agent.specNoDataMs = 80;
  const ui = []; agent.toUi = m => ui.push(m);
  try {
    await agent.spectate({ matchId: 'mx', key: 'k', me: 'p', players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }], rendezvous: { host: '127.0.0.1', port: 9 }, seed: 1 });
    assert.ok(agent.spec, 'watching');
    await sleep(200);
    assert.equal(agent.spec, null, 'the replay was stopped');
    assert.ok(ui.some(m => m.t === 'spec-nodata' && m.matchId === 'mx'));
    assert.equal(fs.readFileSync(path.join(dir, 'sc6probe_menu.txt'), 'utf8'), 'menu\n');
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('watching: the game comes forward only once the replay plays (not in setup or loading)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', direct: true, windowControl: true,
    gameProcess: async () => ({ pid: 1, startMs: Date.now() - 60000 }) }).listen();
  const scene = s => fs.writeFileSync(path.join(dir, 'sc6probe_scene.txt'), s);
  const win = () => fs.readFileSync(path.join(dir, 'sc6hook_window.txt'), 'utf8');
  try {
    scene('MainMenuScene_C_0'); await agent.pollGame();
    await agent.spectate({ matchId: 'mw', key: 'k', me: 'p', players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }], rendezvous: { host: '127.0.0.1', port: 9 }, seed: 1 });
    agent.setWindow('hide');
    agent.specNeed(594);                                   // the DLL still reports the last fight's frame
    scene('VersusBattleSetupScene_C_0'); await agent.pollGame();
    agent.specNeed(594);
    assert.equal(win(), 'hide', 'not during the setup, even with the old fight\'s frame');
    scene('VersusBattleScene_C_0'); await agent.pollGame();
    agent.specNeed(594);
    assert.equal(win(), 'hide', 'loaded but the new replay has not moved');
    agent.specNeed(0); agent.specNeed(12);
    assert.equal(win(), 'show');
    scene('MainMenuScene_C_0'); await agent.pollGame();
    assert.equal(win(), 'hide', 'the game left the fight: back behind the launcher');
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('watching a new fight while the game still shows the last one: back to the main menu first, then a fresh start', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', direct: true }).listen();
  agent.toUi = () => {};
  const msg = id => ({ matchId: id, key: 'k', me: 'p', players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }], rendezvous: { host: '127.0.0.1', port: 9 }, seed: 1 });
  try {
    agent.game.state = 'battle';
    const p = agent.spectate({ ...msg('m2'), round: 1 });
    await sleep(100);
    assert.equal(fs.readFileSync(path.join(dir, 'sc6probe_menu.txt'), 'utf8'), 'menu\n', 'sent to its main menu');
    assert.ok(!fs.existsSync(agent.directPath), 'no start until it is there');
    agent.game.state = 'ready';
    await p;
    assert.equal(agent.spec?.id, 'm2');
    assert.ok(fs.existsSync(agent.directPath), 'then started like any watch');
    assert.ok(!fs.existsSync(path.join(dir, 'sc6probe_menu.txt')));
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('watching: a fight on screen whose replay stops moving ends the watch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fix-'));
  const agent = await new Agent({ modDir: dir, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', direct: true, windowControl: true }).listen();
  agent.specStallMs = 60;
  const ui = []; agent.toUi = m => ui.push(m);
  try {
    await agent.spectate({ matchId: 'ms', key: 'k', me: 'p', players: [{ id: 'a', side: 1, char: 'taki' }, { id: 'b', side: 2, char: 'voldo' }], rendezvous: { host: '127.0.0.1', port: 9 }, seed: 1 });
    agent.game.state = 'battle';
    agent.specNeed(0); agent.specNeed(30);
    assert.ok(agent.spec.shown);
    await sleep(250);
    assert.equal(agent.spec, null, 'stopped');
    assert.ok(ui.some(m => m.t === 'spec-nodata' && m.stalled));
  } finally { await agent.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Options > Game: Background blur toggle, saved in sc6.bgBlur, sent on change and on connect', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(html, /<label class="toggle-row"><input type="checkbox" class="toggle" id="gfx-blur"><span>Background blur<small>/);
  assert.match(app, /localStorage\.getItem\('sc6\.bgBlur'\) !== '0'/, 'on unless switched off');
  const onopen = app.slice(app.indexOf("t: 'game-volume', value: gameVolume()") - 200, app.indexOf("t: 'game-volume', value: gameVolume()") + 300);
  assert.match(onopen, /t: 'game-blur', on: bgBlur\(\)/, 'sent when the launcher connects');
  assert.match(app, /\$\('#gfx-blur'\)\.onchange = [^\n]*localStorage\.setItem\('sc6\.bgBlur'[^\n]*t: 'game-blur'/, 'sent on change');
});

test('Options: the Game tab holds the screen, the graphics and HDR, with one Apply; Advanced holds lighting, ground textures, health bars and troubleshooting', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  const tabs = [...html.matchAll(/data-tab="(\w+)"/g)].map(m => m[1]);
  assert.deepEqual(tabs.slice(0, 12), ['game', 'sound', 'controls', 'launcher', 'help', 'account', 'advanced', 'graphics', 'screen', 'lighting', 'bars', 'trouble']);   // the last five: the sections of Game and Advanced
  const panel = name => { const i = html.indexOf(`data-panel="${name}"`); return html.slice(i, html.indexOf('<div class="tab-panel', i + 10)); };
  for (const id of ['hdr-screen', 'hdr-opts', 'screen-setup-open']) assert.match(panel('screen'), new RegExp(`id="${id}"`), id + ' on Screen and HDR');
  for (const p of ['graphics', 'screen']) assert.ok(html.indexOf(`data-panel="${p}"`) > html.indexOf('data-panel="game"') && html.indexOf(`data-panel="${p}"`) < html.indexOf('data-panel="sound"'));
  for (const id of ['stage-light-open', 'ground-open']) assert.match(panel('lighting'), new RegExp(`id="${id}"`), id); assert.match(panel('trouble'), /id="opt-server"/);
  for (const p of ['lighting', 'bars', 'trouble']) assert.ok(html.indexOf(`data-panel="${p}"`) > html.indexOf('data-panel="advanced"'));
  assert.match(app, /switchTab\(e\.key === 'ZonePrev' \? -1 : 1, true\)/, 'LT / RT step through the sections'); assert.match(app, /querySelectorAll\(':scope > \[data-panel\]'\)/, 'a tab only switches its own pages');
  for (const id of ['gfx-res', 'gfx-mode', 'gfx-vsync', 'gfx-quality', 'gfx-aa', 'gfx-scale', 'gfx-blur', 'gfx-apply']) assert.match(panel('graphics'), new RegExp(`id="${id}"`), id + ' on Graphics');
  assert.match(panel('graphics'), /<option value="200">Overkill \(200%\)<\/option>/);
  assert.match(panel('graphics'), /<option value="steady">Steady TAA<\/option>/);
  assert.match(css, /\.options \{ max-width: 1100px;/);
  assert.match(app, /t: 'game-aa', mode: gameAa\(\)/, 'anti-aliasing sent on connect');
  assert.match(app, /scale: Number\(\$\('#gfx-scale'\)\.value\)/, 'render scale saved with the screen profile');
});

test('Options > Lighting: seven switches, all off by default, sent on change and on connect', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  const i = html.indexOf('data-panel="lighting"');
  assert.ok(i > 0, 'the panel is there');
  const panel = html.slice(i, html.indexOf('<div class="tab-panel', i + 10));
  for (const [k, name] of [['soft', 'Soft shadows'], ['contact', 'Contact shadows'], ['distant', 'Distant shadows'], ['ambient', 'Deeper ambient shading'], ['bounce', 'Brighter bounce light'], ['glow', 'Glowing eyes and weapons'], ['fire', 'Firelight on Astral Chaos']]) {
    assert.match(panel, new RegExp(`<label class="toggle-row"><input type="checkbox" class="toggle" id="lit-${k}"><span>${name}<small>`), name);
  }
  assert.match(app, /const gameLight = k => localStorage\.getItem\('sc6\.light\.' \+ k\) === '1';/, 'off unless switched on');
  const at = app.indexOf("t: 'game-volume', value: gameVolume()");
  assert.match(app.slice(at, at + 900), /for \(const k of LIGHT_KEYS\) S\.bridge\.send\(\{ t: 'game-light', key: k, on: gameLight\(k\) \}\)/, 'sent when the launcher connects');
  assert.match(app, /\$\('#lit-' \+ k\)\.onchange = [^\n]*localStorage\.setItem\('sc6\.light\.' \+ k[^\n]*t: 'game-light', key: k/, 'sent on change');
  assert.match(app, /\['sound', 'lighting', 'bars'\]\) [^\n]*\.hidden = !CONFIG\?\.launcher/, 'only in the launcher');
});

test('Dropdowns show left and right chevrons and step with a click on a chevron', () => {
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  const rule = css.slice(css.indexOf('/* dropdowns: ‹ value ›'));
  assert.match(rule, /appearance: none/, 'no down arrow');
  assert.match(rule, /background-image: url\("data:image\/svg\+xml[^)]*\), url\("data:image\/svg\+xml/, 'a chevron each side');
  assert.match(rule, /background-position: left [^,]+, right /);
  assert.match(rule, /select\.editing[^{]*\{[^}]*background-image/, 'the chevrons brighten while changing');
  assert.match(app, /addEventListener\('mousedown', e => \{[^\n]*chevronSide\(/, 'mouse steps on a chevron');
});

test('a screen starts on its first option, never on Menu / return; B highlights that button, then leaves', () => {
  const el = (...cls) => ({ matches: sel => cls.some(c => sel.split(', ').includes(c)) });
  const back = el('.back'), a = el(), tab = el('[role=tab]'), marked = el('[data-autofocus]');
  assert.equal(firstOption([back, a, el()]), a);
  assert.equal(isTab(tab), true); assert.equal(isTab(a), false);
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(app, /offsetParent !== null && !isTab\(el\)\)/, 'the d-pad passes over the tabs');
  assert.match(app, /t\.click\(\); focusPage\(t\);/, 'LB / RB, LT / RT open a tab and highlight its first option');
  for (const f of ['index.html', 'look.js', 'tournament.js']) for (const m of fs.readFileSync(path.join(UI, f), 'utf8').matchAll(/<button[^>]*class="tab\b[^>]*>/g)) assert.match(m[0], /role="tab"/, f);
  assert.equal(firstOption([back, a, marked]), marked);
  assert.equal(firstOption([back]), back);
  assert.equal(firstOption([]), null);
  assert.equal(backStep(a, back), 'focus');
  assert.equal(backStep(back, back), 'leave');
});
