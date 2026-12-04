// Full first boot through the launcher: game started hidden + muted, boot progress, parked on its main menu, then the
// art cache built from the game's files. Prints a timeline.
// Usage: node tools/boot_test.js [--fresh-art]      (--fresh-art deletes the launcher's own art cache first)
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
const artDir = path.join(process.env.LOCALAPPDATA, 'SC6Netplay', 'art');
if (process.argv.includes('--fresh-art')) fs.rmSync(artDir, { recursive: true, force: true });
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
  const end = Date.now() + 240000;
  const done = () => inbox.some(m => m.t === 'game' && m.state === 'ready') && inbox.some(m => m.t === 'art' && m.state !== 'preparing');
  while (Date.now() < end && !done()) { if (visible()) { everVisible = true; log('GAME WINDOW VISIBLE'); } await sleep(500); }
  let man = null; try { man = JSON.parse(fs.readFileSync(path.join(artDir, 'index.json'), 'utf8')); } catch {}
  const art = inbox.findLast(m => m.t === 'art');
  log(`done: ${done()}; art ${art?.state}${art?.text ? ' (' + art.text + ')' : ''}: ${man ? Object.keys(man.fighters).length : 0} fighters, ` +
      `${man ? Object.keys(man.stages).length : 0} stages; game window ever visible: ${everVisible}`);
  rc = done() && !everVisible && art?.state === 'ready' && man && Object.keys(man.fighters).length >= 20 ? 0 : 1;
  ws.close();
} catch (e) { log('FAILED: ' + e.message); }
finally {
  launcher.kill();
  log(rc === 0 ? 'PASS' : 'FAIL');
  process.exit(rc);
}
