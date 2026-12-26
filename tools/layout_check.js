// Layout check: opens every launcher screen, tab and window at many window sizes and reports controls that overlap, leave
// the window or sit under the button legend, and pages that scroll. Runs on this PC only: its own lobby server, launcher
// and hidden Edge, a stand-in game, and a temp folder it removes. The real game, your account and your settings are not used.
//   cd rust-server && cargo build --release      (once)
//   node tools/layout_check.js [--shots <folder>] [--size 1280x720[,1920x1080]] [--port 7680] [--app installer/out/stage/app]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const SIZES = arg('--size') ? arg('--size').split(',').map(x => x.split('x').map(Number))
  : [[1024, 768], [1280, 720], [1280, 800], [1366, 768], [1600, 900], [1920, 1080], [1920, 1200], [2560, 1080], [2560, 1440], [3440, 1440], [3840, 2160]];
const SHOTS = arg('--shots');
const APP = arg('--app') && path.resolve(arg('--app'));     // a packaged launcher (installer/out/stage/app) instead of this checkout
const P = Number(arg('--port') ?? 7680);                                              // ports P..P+6
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'conventus-layout-'));
const kids = [];
const start = (exe, args, env = {}) => { const c = spawn(exe, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'ignore', windowsHide: true }); kids.push(c); return c; };

// the page's side: helpers for the steps, and the check itself
const HELPERS = `const W = t => new Promise(r => setTimeout(r, t)), Q = s => document.querySelector(s), QA = s => [...document.querySelectorAll(s)],
  vis = x => x.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }), top = () => QA('dialog[open]').at(-1) || Q('.screen:not([hidden])'),
  B = t => [...top().querySelectorAll('button')].find(b => vis(b) && b.textContent.trim().toLowerCase().startsWith(t.toLowerCase())),
  back = () => Q('.screen:not([hidden]) .back').click(), key = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));`;
const CHECK = `const root = top(), bad = [], name = e => (e.id || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24) || e.className || e.tagName).replace(/\\s+/g, ' ');
  if (document.scrollingElement.scrollHeight > innerHeight + 2) bad.push('the page scrolls');
  const clip = e => {                                        // the part of e that its scrolling or clipping parents show
    const r = e.getBoundingClientRect(), b = { l: r.left, t: r.top, r: r.right, b: r.bottom, own: false };
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowY !== 'visible') {
      const q = p.getBoundingClientRect(); b.l = Math.max(b.l, q.left); b.t = Math.max(b.t, q.top); b.r = Math.min(b.r, q.right); b.b = Math.min(b.b, q.bottom); b.own ||= /auto|scroll/.test(getComputedStyle(p).overflowY); }
    return b; };
  const els = [...root.querySelectorAll('button, input, select, textarea, h1, h2, h3, h4, p, label, .frame, .tile')].filter(vis).map(e => ({ e, b: clip(e) })).filter(x => x.b.r - x.b.l > 2 && x.b.b - x.b.t > 2);
  for (const { e, b } of els) if (b.r > innerWidth + 1 || b.b > innerHeight + 1 || b.l < -1 || b.t < -1) bad.push('outside the window: ' + name(e));
  const L = Q('#pad-hints'), lr = L && vis(L) && L.children.length ? L.getBoundingClientRect() : null;
  if (lr && root.tagName !== 'DIALOG') for (const { e, b } of els) if (b.b > lr.top + 2 && b.r > lr.left + 2 && b.l < lr.right) bad.push('under the button legend: ' + name(e));
  if (root.tagName === 'DIALOG' && getComputedStyle(root).overflowY === 'visible') { const f = root.getBoundingClientRect(); for (const { e, b } of els) if (b.b > f.bottom + 1 || b.r > f.right + 1) bad.push('outside its frame: ' + name(e)); }
  const c = els.filter(x => !x.e.matches('.frame'));
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
    const a = c[i], d = c[j]; if (a.e.contains(d.e) || d.e.contains(a.e) || a.e.closest('label') && a.e.closest('label') === d.e.closest('label')) continue;
    const w = Math.min(a.b.r, d.b.r) - Math.max(a.b.l, d.b.l), h = Math.min(a.b.b, d.b.b) - Math.max(a.b.t, d.b.t), z = Math.min(innerHeight / 900, 1);
    if (w > 6 * z && h > 6 * z) bad.push('overlap: ' + name(a.e) + ' / ' + name(d.e)); }
  return { screen: root.id || root.className, seen: els.length, bad: [...new Set(bad)] };`;

const options = ['game', 'screen', 'lighting', 'sound', 'controls', 'bars', 'launcher', 'help', 'account', 'advanced'];
const STEPS = [
  ['main menu', ''],
  ['announce a tournament', `B('Announce').click()`],
  ['tournaments', `top().close(); await W(200); B('Tournament').click(); await W(500)`],
  ['create tournament', `B('Create tournament').click()`],
  ['tournament', `const n = Q('#tn-create-form input'); n.value = 'Layout Cup'; B('Create').click(); await W(900)`],
  ['tournament, organizer', `B('Organizer').click()`],
  ['tournament, stream crew', `B('Stream crew').click()`],
  ['tournament, download', `B('Download').click()`],
  ['casual', `top().close(); await W(200); back(); await W(400); back(); await W(400); Q('[data-go=casual]').click()`],
  ['lobby browser', `Q('[data-go=browser]').click(); await W(400)`],
  ['ranked', `back(); await W(400); back(); await W(400); Q('[data-go=ranked]').click()`],
  ['friends', `back(); await W(400); Q('[data-go=friends]').click()`],
  ...options.map((t, i) => [`options, ${t}`, (i ? '' : `back(); await W(400); Q('[data-go=options]').click(); await W(500); `) + `Q('#screen-options [data-tab=${t}]').click()`]),
  ['smoother motion', `Q('#screen-options [data-tab=game]').click(); await W(200); localStorage.removeItem('sc6.smooth'); const b = Q('#gfx-smooth'), v = () => localStorage.getItem('sc6.smooth');
    b.checked = false; b.closest('label').click(); await W(100); if (!b.checked || v() !== '1') throw new Error('mouse: ' + v()); b.focus(); b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await W(100); if (b.checked || v() !== '0') throw new Error('Enter / A: ' + v());
    key('ArrowDown'); await W(100); if (document.activeElement === b) throw new Error('the focus does not move on'); key('ArrowUp'); await W(100); if (document.activeElement !== b) throw new Error('focus did not come back: ' + document.activeElement?.id)`],
  // a stand-in controller the launcher does not know: its first press opens the setup; the buttons answer it, one is taken twice
  ['ear test, start', `{ const p = Q('#snd-profile'); p.value = ''; p.dispatchEvent(new Event('change')); } Q('#screen-options [data-tab=sound]').click(); await W(200); const h = Q('#snd-hrtf'); h.focus(); h.click(); await W(700); if (!Q('#eartest-dialog').open || h.checked) throw new Error('3D sound without a profile did not open the ear test');`],
  ['ear test, compare', `Q('#et-ok').click(); await W(900); Q('#et-b').click(); await W(100); if (Q('#et-ok').textContent !== 'Choose B' || Q('#et-b').getAttribute('aria-pressed') !== 'true') throw new Error('B is not the one heard')`],
  ['ear test, result', `const x = await (await fetch('ears/index.json')).json(), r = p => p === 'irc_1002' ? -1 : x.near.irc_1002.indexOf(p); let n = 0;
    while (/^Comparison/.test(Q('#et-ask').textContent) && n++ < 20) { const [a, b] = Q('#eartest-dialog').dataset.pair.split(' '); Q(r(a) < r(b) ? '#et-a' : '#et-b').click(); Q('#et-ok').click(); await W(350); }
    if (n !== 11 || !/^IRC 1002 fits/.test(Q('#et-ask').textContent)) throw new Error('after ' + n + ': ' + Q('#et-ask').textContent)`],
  ['ear test, saved', `Q('#et-ok').click(); await W(400); const v = JSON.parse(localStorage.getItem('sc6.sound')); if (Q('#eartest-dialog').open || !v.hrtf || v.profile !== 'irc_1002' || !Q('#snd-hrtf').checked || Q('#snd-profile').value !== 'irc_1002' || document.activeElement?.id !== 'snd-hrtf') throw new Error('not saved: ' + JSON.stringify(v) + ' focus ' + document.activeElement?.id)`],
  ['fighter lighting', `Q('#screen-options [data-tab=lighting]').click(); await W(200); localStorage.removeItem('sc6.stageLight'); Q('#stage-light-open').click(); await W(500);
    const v = () => localStorage.getItem('sc6.stageLight'), s = Q('#sl-stage'); s.value = 'STG002'; s.dispatchEvent(new Event('change')); await Promise.all([Q('#sl-own'), Q('#sl-sug')].map(i => i.decode())); Q('#sl-suggested').click();
    if (!/"STG002".*"tint":true/.test(v()) || !Q('#sl-tint').checked) throw new Error('suggested not saved: ' + v()); Q('#sl-reset').click(); if (v() !== '{}' || Q('#sl-tint').checked) throw new Error('not reset: ' + v());
    s.value = 'STG004'; s.dispatchEvent(new Event('change')); Q('#sl-tint').click(); if (localStorage.getItem('sc6.light.fire') !== '1' || !Q('#lit-fire').checked || v() !== '{}') throw new Error('Astral Chaos: not the Firelight switch');
    Q('#sl-reset').click(); if (localStorage.getItem('sc6.light.fire') !== '0' || Q('#lit-fire').checked) throw new Error('Firelight not reset'); s.value = 'STG002'; s.dispatchEvent(new Event('change'));`],
  ['fighter lighting, closed', `Q('#sl-done').click(); await W(300); if (Q('#stage-light').open || document.activeElement?.id !== 'stage-light-open') throw new Error('focus ' + document.activeElement?.id)`],
  ['downloads, ground textures', `Q('#screen-options [data-tab=game]').click(); await W(200); Q('#ground-open').focus(); Q('#ground-open').click(); await W(1500);
    if (document.activeElement?.dataset.dl !== 'ground' || !/Download [(]/.test(document.activeElement.textContent)) throw new Error('focus ' + document.activeElement?.outerHTML)`],
  ['downloads, question', `document.activeElement.click(); await W(300)`],
  ['downloads, health bars', `Q('#dl-ask-no').click(); await W(200); key('TabNext'); key('TabNext'); await W(600); const b = Q('#dl-list [data-dl]'); if (b !== document.activeElement) throw new Error('the first pack is not highlighted');
    if (b.textContent === 'Download') { b.click(); for (let i = 0; i < 40 && !/^Conventus Gilt is installed/.test(Q('#dl-status').textContent); i++) await W(200); }
    if (document.activeElement.textContent !== 'Installed') throw new Error('not installed: ' + Q('#dl-status').textContent); key('ArrowDown'); await W(300); if (document.activeElement.dataset.dl !== 'bars/pack-2') throw new Error('down: ' + document.activeElement?.outerHTML)`],
  ['downloads, running', `Q('#dl-job').hidden = false; Q('#dl-job-text').textContent = 'Ground textures: 222 MB of 1.6 GB (46.8 MB/s)'; Q('#dl-bar').value = .3`],
  ['downloads, closed', `Q('#dl-job').hidden = true; key('Escape'); await W(300); if (Q('#downloads').open || document.activeElement?.id !== 'ground-open') throw new Error('focus ' + document.activeElement?.id)`],
  ['controller setup', `Q('#screen-options [data-tab=controls]').click(); localStorage.removeItem('sc6.pads'); const rest = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1.29];
    const pad = window.standIn = { index: 0, id: 'Stand-in Stick (Vendor: 1209 Product: ' + (0x5000 + innerWidth * 3 + innerHeight).toString(16) + ')', mapping: '', connected: true, buttons: [], axes: rest };
    window.press = async (b, ax) => { pad.buttons = Array.from({ length: 14 }, (_, i) => ({ pressed: i === b, value: i === b ? 1 : 0 })); if (ax) pad.axes = rest.with(...ax); await W(120); pad.buttons = pad.buttons.map(() => ({ pressed: false, value: 0 })); pad.axes = rest; await W(120); };
    navigator.getGamepads = () => [pad]; await press(5); if (!Q('#padsetup-dialog').open) throw new Error('the first press did not open the setup');
    await press(7); await press(7)`],
  ['controller ready', `for (const b of [3, 2, 1, 0, 4, 6, 9, 10, 11]) await press(b); for (let i = 0; i < 2; i++) { Q('#ps-skip').click(); await W(60); }
    for (const v of [-1, 1 / 7, 5 / 7, -3 / 7]) await press(-1, [9, v]); for (let i = 0; i < 4; i++) { Q('#ps-skip')?.click(); await W(60); } await W(300);
    if (Q('#padsetup-dialog').open) throw new Error('the setup did not finish');
    const f = document.activeElement; await press(-1, [9, 1 / 7]); if (document.activeElement === f) throw new Error('the set-up controller does not move the focus');
    if (document.documentElement.dataset.pad !== 'any') throw new Error('the button icons did not follow the controller'); navigator.getGamepads = () => []`],
  ['profile', `back(); await W(400); B('View my profile').click(); await W(400)`],
  ['edit profile', `B('Edit profile').click(); await W(300)`],
  ['practice fighter select', `QA('dialog[open]').forEach(d => d.close()); await W(200); Q('[data-go=casual]').click(); await W(400); Q('#practice-btn').click(); await W(900)`],
  ['color and weapon', `key('ArrowRight'); await W(200); key('Enter'); await W(500)`],
  ['back at the main menu', `for (let i = 0; i < 6 && document.body.dataset.screen === 'select'; i++) { key('Escape'); await W(400); } back(); await W(400)`],
];

let ws, id = 0; const waiting = new Map();
const call = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
const run = async js => { const r = await call('Runtime.evaluate', { expression: `(async () => { ${HELPERS} ${js} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description ?? 'script error').split('\n')[0]); return r.result.value; };

async function main() {
  const server = path.join(ROOT, 'rust-server', 'target', 'release', 'conventus-server.exe');
  if (!fs.existsSync(server)) throw new Error('Build the lobby server first: cd rust-server && cargo build --release');
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map(d => path.join(d ?? '', 'Microsoft/Edge/Application/msedge.exe')).find(f => fs.existsSync(f));
  if (!edge) throw new Error('Microsoft Edge was not found');
  const mod = path.join(tmp, 'game', 'Binaries', 'Win64', 'ue4ss', 'Mods', 'SC6NetplayProbe'); fs.mkdirSync(mod, { recursive: true });
  start(server, ['--port', P, '--udp-port', P + 1].map(String), { SC6_DATA: path.join(tmp, 'accounts.json') });
  // a stand-in for the release page behind the Downloads window: the launcher's own health bar pack under several names
  const pack = fs.readFileSync(path.join(ROOT, 'bridge', 'src', 'healthbars-packs', 'conventus-gilt.sc6bars')), sha256 = crypto.createHash('sha256').update(pack).digest('hex');
  const packs = [{ type: 'ground', id: 'stage', name: 'Stage', version: 1, size: 9e7, disk: 1e8, sha256, file: 'stage.sc6ground' },
    ...Array.from({ length: 12 }, (_, i) => ({ type: 'bars', id: `pack-${i + 1}`, name: i ? `Health bars with quite a long name ${i + 1}` : 'Conventus Gilt', author: 'Ember_Vale', version: 1, size: pack.length, sha256, file: 'pack.sc6bars' }))];
  http.createServer((q, r) => r.end(q.url.endsWith('/packs.json') ? JSON.stringify({ format: 1, packs }) : pack)).listen(P + 6, '127.0.0.1').unref();
  start(APP ? path.join(APP, 'node', 'node.exe') : process.execPath, [path.join(APP ?? ROOT, 'bridge', 'src', 'launcher.js')], { LOCALAPPDATA: path.join(tmp, 'app'), SC6_FAKE_GAME: '1', SC6_MOD_DIR: mod, SC6_NO_EDGE: '1', SC6_NO_UPDATE_CHECK: '1',
    SC6_BRIDGE_PORT: P + 2, SC6_DLL_PORT: P + 3, SC6_GGPO_PORT: P + 4, SC6_LOBBY: `ws://127.0.0.1:${P}/ws`, SC6_PROFILE: path.join(tmp, 'profile'), SC6_LOGS: path.join(tmp, 'logs'), SC6_DOWNLOADS: `http://127.0.0.1:${P + 6}` });
  await sleep(4000);
  start(edge, ['--headless=new', `--remote-debugging-port=${P + 5}`, `--user-data-dir=${path.join(tmp, 'edge')}`, '--no-first-run', '--disable-extensions', '--mute-audio', '--hide-scrollbars', `http://127.0.0.1:${P + 2}/`]);
  let page; for (let i = 0; i < 40 && !page; i++) { await sleep(500); try { page = (await (await fetch(`http://127.0.0.1:${P + 5}/json`)).json()).find(p => p.type === 'page' && p.url.includes(String(P + 2))); } catch {} }
  if (!page) throw new Error('the launcher page did not open');
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.once('open', r));
  ws.on('message', d => { const m = JSON.parse(d); waiting.get(m.id)?.(m.result ?? {}); waiting.delete(m.id); });
  await sleep(3000);
  const size = (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await size(1920, 1080);
  await run(`navigator.getGamepads = () => []; QA('dialog[open]').forEach(d => d.close())`);   // a controller in use on this PC must not open its setup here
  await run(`key('Enter'); await W(3500); const t = QA('#screen-login .tab').find(x => /new|register|create/i.test(x.textContent)); t.click(); await W(300);
    const f = Q('#login-form'); f.elements.username.value = 'Layout_Test'; for (const i of f.querySelectorAll('input[type=password]')) i.value = 'layout-check-1'; Q('#login-submit').click(); await W(2500);
    if (document.body.dataset.screen !== 'home') throw new Error('not logged in: ' + Q('#login-err').textContent)`);
  let problems = 0;
  for (const [w, h] of SIZES) {
    await size(w, h); await sleep(700); const lines = []; let seen = 0;
    for (const [name, js] of STEPS) {
      try {
        await run(js); await sleep(600);
        const r = await run(CHECK); seen += r.seen; for (const b of r.bad) lines.push(`${name}: ${b}`);
        if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); const s = await call('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); fs.writeFileSync(path.join(SHOTS, `${w}x${h} ${name}.jpg`), Buffer.from(s.data, 'base64')); }
      } catch (e) { lines.push(`${name}: could not open it (${e.message})`); }
    }
    // leave the made-up tournament, so the next size can create its own
    await run(`Q('[data-go=tournaments], #tn-leave')`).catch(() => {});
    problems += lines.length; console.log(`${w}x${h}: ${lines.length ? lines.length + ' problems\n  ' + lines.join('\n  ') : `ok (${STEPS.length} screens, ${seen} controls and texts)`}`);
  }
  console.log(problems ? `${problems} problems` : 'All screens fit at every size.');
  return problems ? 1 : 0;
}
let code = 1;
try { code = await main(); } catch (e) { console.error(e.message); }
ws?.close(); for (const k of kids) k.kill();
await sleep(1500); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch {}
process.exit(code);
