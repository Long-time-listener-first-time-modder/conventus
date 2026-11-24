// Scripted test opponent for practice matches on one PC: tools/netrelay.js (UDP 7581 <-> 7582, no added latency) and
// hook/out/test_ggpo.exe as GGPO peer, side 2 (UDP 7592), playing the scripted inputs of hook/ggpo_script.h.
// The game's DLL (ctl: mode=ggpo side=1 gport=7591 gremote=7581) talks to the relay; the relay forwards to the peer.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function spawnPractice({ root = ROOT, seconds = 3600, log = console.log } = {}) {
  const opts = { stdio: 'ignore', windowsHide: true };
  const relay = spawn(process.execPath, [path.join(root, 'tools', 'netrelay.js'), '--a', '7581', '--b', '7582', '--latency', '0',
    '--jitter', '0', '--loss', '0', '--seconds', String(seconds), '--raw', '1'], opts);
  const peer = spawn(path.join(root, 'hook', 'out', 'test_ggpo.exe'), ['peer', '2', '7592', '7582', String(seconds), '1'], opts);
  for (const [name, p] of [['relay', relay], ['test opponent', peer]]) p.on('error', e => log(`bridge: practice ${name} failed: ${e.message}`));
  log('bridge: practice test opponent started (scripted GGPO peer)');
  return { kill() { for (const p of [relay, peer]) { try { p.kill(); } catch {} } } };
}
