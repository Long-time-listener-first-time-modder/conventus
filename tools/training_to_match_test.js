// Ranked spike (plan Task 0): can a match start straight from the game's Training mode? Launcher (no window) + real
// game: open Training, then start a Practice match (scripted test opponent, the same direct-start path a ranked match
// uses) while Training is up; expect the battle scene. Repeats N runs, going back to the main menu between them.
// Usage: node tools/training_to_match_test.js [runs=5]   (lobby server not needed)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WebSocket = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(`[${new Date().toTimeString().slice(0, 8)}]`, ...a);
fs.mkdirSync(path.join(ROOT, '_lab'), { recursive: true });
const out = fs.openSync(path.join(ROOT, '_lab', 'training-to-match-launcher.log'), 'w');
const launcher = spawn(process.execPath, ['bridge/src/launcher.js'], { cwd: ROOT, env: { ...process.env, SC6_NO_EDGE: '1' }, stdio: ['ignore', out, out] });
const shot = name => { try { execFileSync('python', ['tools/autorun.py', 'shot', name], { cwd: ROOT, stdio: 'ignore' }); } catch {} };
const RUNS = Number(process.argv[2] ?? 5);

let rc = 1;
const results = [];
try {
  await sleep(1500);
  const ws = new WebSocket('ws://127.0.0.1:7462');
  const inbox = [];
  let gameState = null;
  ws.on('message', d => { const m = JSON.parse(d.toString()); inbox.push(m); if (m.t === 'game') gameState = m.state; });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const wait = async (pred, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { const i = inbox.findIndex(pred); if (i >= 0) return inbox.splice(i, 1)[0]; await sleep(100); } throw new Error('timeout: ' + what); };
  const waitState = async (st, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (gameState === st) return; await sleep(200); } throw new Error(`timeout: game state ${st} (now ${gameState})`); };
  const cfg = await (await fetch('http://127.0.0.1:7462/config.json')).json();
  if (gameState === 'battle') fs.writeFileSync(path.join(cfg.modDir, 'sc6probe_menu.txt'), 'menu' + String.fromCharCode(10));   // left over from an earlier run
  await waitState('ready', 150000);
  for (let run = 1; run <= RUNS; run++) {
    inbox.length = 0;
    log(`run ${run}: asking for Training`);
    ws.send(JSON.stringify({ t: 'training' }));
    await wait(m => m.t === 'training' && m.state === 'open', 60000, 'training open');
    await sleep(3000);
    shot(`ttm_${run}_training`);
    log(`run ${run}: Training open; starting the match from Training`);
    const t0 = Date.now();
    ws.send(JSON.stringify({ t: 'practice', char: 'sophitia', opp: 'astaroth' }));
    await waitState('battle', 120000);
    const secs = (Date.now() - t0) / 1000;
    await sleep(Number(process.env.TTM_SHOT_DELAY ?? 4000));
    shot(`ttm_${run}_battle`);
    const alive = gameState === 'battle';
    log(`run ${run}: battle scene after ${secs.toFixed(1)} s; still in battle 4 s later: ${alive}`);
    results.push({ run, secs, alive });
    ws.send(JSON.stringify({ t: 'end' }));
    fs.writeFileSync(path.join(cfg.modDir, 'sc6probe_menu.txt'), 'menu' + String.fromCharCode(10));   // the mod's own way back to the main menu
    await waitState('ready', 90000);
    await sleep(2000);
  }
  rc = results.every(r => r.alive) && results.length === RUNS ? 0 : 1;
  ws.close();
} catch (e) {
  log('FAILED: ' + e.message); shot('ttm_fail');
} finally {
  launcher.kill();
  log(JSON.stringify(results));
  log(rc === 0 ? 'PASS' : 'FAIL');
  process.exit(rc);
}
