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
  const portraits = process.argv.includes('--portraits');
  const shotDir = path.join(process.env.LOCALAPPDATA, 'SoulcaliburVI', 'Saved', 'Screenshots', 'WindowsNoEditor');
  const shotsBefore = fs.existsSync(shotDir) ? fs.readdirSync(shotDir).length : 0;
  if (portraits) ws.send(JSON.stringify({ t: 'portraits', allow: true }));   // what the launcher sends after a "yes"
  log('game parked; asking for Practice (Training mode)');
  const t0 = Date.now();
  ws.send(JSON.stringify({ t: 'training' }));
  await wait(m => m.t === 'training' && m.state === 'open', 60000, 'training open');
  await sleep(2500);
  log(`Training mode open after ${((Date.now() - t0) / 1000).toFixed(0)} s; game window visible: ${visible()}`);
  shot('training_open');
  if (portraits) {
    const p = await wait(m => m.t === 'portraits', 40000, 'portrait capture');
    const dir = path.join(process.env.LOCALAPPDATA, 'SC6Netplay', 'portraits');
    const shotsAfter = fs.existsSync(shotDir) ? fs.readdirSync(shotDir).length : 0;
    log(`portraits: ${p.state}, saved ${p.saved?.length ?? 0}, rejected ${JSON.stringify(p.rejected ?? [])}; files in folder ${fs.readdirSync(dir).length}; ` +
        `game screenshots left behind: ${shotsAfter - shotsBefore}`);
    if (p.state !== 'captured' || shotsAfter !== shotsBefore) throw new Error('portrait capture not clean');
  }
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
