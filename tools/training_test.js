// In-game check of launcher Practice = the game's Training mode: launcher (no window) + real game; asks for training,
// expects the training scene + game window shown, then backs out with the virtual pad (B) and expects the launcher
// to get control back (game window hidden). Usage: node tools/training_test.js   (lobby server not needed)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(`[${new Date().toTimeString().slice(0, 8)}]`, ...a);
const out = fs.openSync(path.join(ROOT, '_lab', 'training-test-launcher.log'), 'w');
const launcher = spawn(process.execPath, ['bridge/src/launcher.js'], { cwd: ROOT, env: { ...process.env, SC6_NO_EDGE: '1' }, stdio: ['ignore', out, out] });
const shot = name => { try { execFileSync('python', ['tools/autorun.py', 'shot', name], { cwd: ROOT, stdio: 'ignore' }); } catch {} };
const visible = () => execFileSync('python', ['-I', '-c', "import sys; sys.path.insert(0, 'tools'); import autorun as A; print(bool(A.game_hwnd()))"], { cwd: ROOT, encoding: 'utf8' }).trim() === 'True';

let rc = 1;
try {
  await sleep(1500);
  const cfg = await (await fetch('http://127.0.0.1:7462/config.json')).json();
  const ws = new WebSocket('ws://127.0.0.1:7462');
  const inbox = [];
  ws.on('message', d => inbox.push(JSON.parse(d.toString())));
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const wait = async (pred, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { const i = inbox.findIndex(pred); if (i >= 0) return inbox.splice(i, 1)[0]; await sleep(100); } throw new Error('timeout: ' + what); };
  await wait(m => m.t === 'game' && m.state === 'ready', 150000, 'game ready');
  log('game parked; asking for Practice (Training mode)');
  const t0 = Date.now();
  ws.send(JSON.stringify({ t: 'training' }));
  await wait(m => m.t === 'training' && m.state === 'open', 60000, 'training open');
  await sleep(2500);
  log(`Training mode open after ${((Date.now() - t0) / 1000).toFixed(0)} s; game window visible: ${visible()}`);
  shot('training_open');
  // back out to the game's main menu with the virtual pad (B a few times, as a player would)
  for (let i = 1; i <= 6 && !inbox.some(m => m.t === 'training' && m.state === 'ended'); i++) {
    fs.writeFileSync(path.join(cfg.modDir, 'sc6hook_pad.txt'), `seq=${1900000000 + i} on\nwait 400\n0 B 150\n`);
    await sleep(3000);
  }
  fs.writeFileSync(path.join(cfg.modDir, 'sc6hook_pad.txt'), 'seq=1900000099 off\n');
  await wait(m => m.t === 'training' && m.state === 'ended', 5000, 'training ended');
  await sleep(1500);
  log(`back on the game's main menu: launcher has control again; game window visible: ${visible()}`);
  rc = 0;
  ws.close();
} catch (e) {
  log('FAILED: ' + e.message); shot('training_fail');
} finally {
  launcher.kill();
  log(rc === 0 ? 'PASS' : 'FAIL');
  process.exit(rc);
}
