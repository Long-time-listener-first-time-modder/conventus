// SPDX-License-Identifier: MIT
// The plugin's link (src/cv-link.c, built as link_test) against the real launcher bridge: pairing with a code, the
// roster and voices, STATUS back to the launcher, coming back with the saved pairing, and a wrong secret refused.
//   cc -O2 -o link_test test/link_test.c src/cv-link.c src/cv-json.c src/cv-sha256.c -lpthread
//   node test/interop.mjs ./link_test [./obs_host ./conventus-obs.so]
// With obs_host (test/obs_host.c, Linux + libobs-dev) the built plugin itself is loaded into a headless libobs with
// that pairing, and the voice has to come out of its "Conventus commentator" source.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from '../../bridge/node_modules/ws/wrapper.mjs';
import { Agent } from '../../bridge/src/agent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const bin = path.resolve(process.argv[2] ?? path.join(here, '..', 'link_test'));
const host = process.argv[3] && path.resolve(process.argv[3]), mod = process.argv[4] && path.resolve(process.argv[4]);
const UI = path.join(here, '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = args => new Promise(res => execFile(bin, args, { timeout: 10000 }, (e, out) => res(out.trim().split('\n'))));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-interop-'));
const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, obsPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws', streamDir: path.join(tmp, 'stream') }).listen();
const ui = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`), fromBridge = [];
ui.on('message', d => fromBridge.push(JSON.parse(d.toString())));
await new Promise(r => ui.once('open', r));
const last = t => [...fromBridge].reverse().find(m => m.t === t);
let seq = 0;
const voice = setInterval(() => {                          // one commentator on slot 0, 20 ms frames of value 1234
  const b = Buffer.alloc(8 + 1920); b[0] = 0x43; b[1] = 0x56; b[2] = 1; b[3] = 0; b.writeUInt32LE(seq++, 4);
  for (let i = 0; i < 960; i++) b.writeInt16LE(1234, 8 + i * 2);
  ui.send(b);
}, 20);
try {
  ui.send(JSON.stringify({ t: 'voice-roster', voices: [{ slot: 0, id: 'p1', name: 'Kilik', live: true }] }));
  ui.send(JSON.stringify({ t: 'obs-pair' })); await sleep(150);
  const code = last('obs-status').code;
  const out1 = await run(['pair', String(agent.obsPort), code]);
  console.log(out1.join('\n'));
  const paired = out1.find(l => l.startsWith('paired '));
  assert.ok(paired, 'paired with the code');
  assert.ok(out1.includes('state 2'), 'connected');
  assert.ok(out1.includes('roster 0 Kilik'), 'the roster');
  assert.ok(out1.some(l => /^pcm 0 \d+ 960 1234$/.test(l)), 'a voice frame, whole');
  assert.ok(fromBridge.some(m => m.t === 'obs-status' && m.plugins?.[0]?.sources?.[0]?.level === -12.5), 'STATUS reached the launcher');
  const [, id, secret] = paired.split(' ');
  const out2 = await run(['resume', String(agent.obsPort), id, secret]);
  console.log(out2.join('\n'));
  assert.ok(out2.includes('state 2') && out2.some(l => l.startsWith('pcm 0 ')), 'back with the saved pairing: proofs both ways');
  if (host) {                                             // the real plugin in libobs: audio out of its source
    const cfg = path.join(tmp, 'obs-config');
    fs.mkdirSync(path.join(cfg, 'conventus-obs'), { recursive: true });
    fs.writeFileSync(path.join(cfg, 'conventus-obs', 'pairing.json'), JSON.stringify({ id, secret }));
    const env = { ...process.env, SC6_OBS_PORT: String(agent.obsPort) };
    const out = await new Promise(res => execFile(host, [mod, path.join(here, '..', 'data'), cfg], { timeout: 15000, env }, (e, o, er) => res((o + er).trim())));
    console.log(out);
    const m = /frames (\d+) nonzero (\d+)/.exec(out);
    assert.ok(m && Number(m[2]) > 48000, 'more than a second of the voice came out of the OBS source');
  }
  const out3 = await run(['resume', String(agent.obsPort), id, 'ab'.repeat(32)]);
  console.log(out3.join('\n'));
  assert.ok(!out3.includes('state 2') && !out3.some(l => l.startsWith('pcm')), 'a wrong secret: no connection, no audio');
  const out4 = await run(['pair', String(agent.obsPort), '000000']);
  assert.ok(out4.includes('state 3'), 'a wrong code: CV_BAD_CODE');
  ui.send(JSON.stringify({ t: 'obs-unpair' })); await sleep(100);
  const out5 = await run(['resume', String(agent.obsPort), id, secret]);
  assert.ok(out5.includes('unpaired'), 'forgotten in the launcher: the plugin drops its pairing');
  console.log('interop ok');
} finally {
  clearInterval(voice); ui.close(); await agent.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
