// Full first boot through the launcher, as a player with portrait consent and no portraits yet sees it: game started
// hidden + muted, boot progress, silent portrait capture, back to the main menu. Prints a timeline.
// Usage: node tools/boot_test.js [--no-portraits]      (deletes nothing but the launcher's own portraits folder)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s]`, ...a);
const portraits = !process.argv.includes('--no-portraits');
const pdir = path.join(process.env.LOCALAPPDATA, 'SC6Netplay', 'portraits');
const shotDir = path.join(process.env.LOCALAPPDATA, 'SoulcaliburVI', 'Saved', 'Screenshots', 'WindowsNoEditor');
if (portraits) fs.rmSync(pdir, { recursive: true, force: true });
const shotsBefore = fs.existsSync(shotDir) ? fs.readdirSync(shotDir).length : 0;
const out = fs.openSync(path.join(ROOT, '_lab', 'boot-test-launcher.log'), 'w');
const launcher = spawn(process.execPath, ['bridge/src/launcher.js'], { cwd: ROOT, env: { ...process.env, SC6_NO_EDGE: '1' }, stdio: ['ignore', out, out] });
const visible = () => execFileSync('python', ['-I', 'tools/game_onscreen.py'], { cwd: ROOT, encoding: 'utf8' }).trim() === 'True';   // on screen, not cloaked
let rc = 1, everVisible = false;
try {
  await sleep(1200);
  const ws = new WebSocket('ws://127.0.0.1:7462');
  const inbox = [];
  ws.on('message', d => { const m = JSON.parse(d.toString()); inbox.push(m); if (m.t !== 'status') log('launcher <-', JSON.stringify(m)); });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.send(JSON.stringify({ t: 'portraits', allow: portraits }));
  const end = Date.now() + 240000;
  const done = () => portraits ? inbox.some(m => m.t === 'boot' && m.step === 'done') : inbox.some(m => m.t === 'game' && m.state === 'ready');
  while (Date.now() < end && !done()) { if (visible()) { everVisible = true; log('GAME WINDOW VISIBLE'); } await sleep(500); }
  const n = fs.existsSync(pdir) ? fs.readdirSync(pdir).length : 0;
  const shotsAfter = fs.existsSync(shotDir) ? fs.readdirSync(shotDir).length : 0;
  log(`done: ${done()}; portraits ${n}; game screenshots left ${shotsAfter - shotsBefore}; game window ever visible: ${everVisible}`);
  rc = done() && !everVisible && shotsAfter === shotsBefore && (!portraits || n === 29) ? 0 : 1;
  ws.close();
} catch (e) { log('FAILED: ' + e.message); }
finally {
  launcher.kill();
  log(rc === 0 ? 'PASS' : 'FAIL');
  process.exit(rc);
}
