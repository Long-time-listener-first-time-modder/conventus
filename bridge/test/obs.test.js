// SPDX-License-Identifier: MIT
// Stream Tech tools: the OBS overlay page's data (/obs/state.json) and the stream assets folder (/obs/assets/...).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Agent } from '../src/agent.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function rig() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6obs-'));
  const streamDir = path.join(tmp, 'stream');
  const opened = [];
  const agent = await new Agent({ modDir: tmp, wsPort: 0, dllPort: 0, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws',
    streamDir, openFolder: p => opened.push(p) }).listen();
  const base = `http://127.0.0.1:${agent.wsPort}`;
  const ui = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`);
  await new Promise(r => ui.once('open', r));
  const done = async () => { ui.close(); await agent.close(); fs.rmSync(tmp, { recursive: true, force: true }); };
  return { agent, base, ui, streamDir, opened, done };
}

test('obs state: nothing on stream until the launcher sends it, then exactly what it sent', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    assert.deepEqual(await (await fetch(`${r.base}/obs/state.json`)).json(), { live: false });
    const st = { live: true, title: 'Friday Cup', round: 'Winners final', bestOf: 3, a: { name: 'Bravo', seed: 2, wins: 1 }, b: { name: 'Charlie', seed: 3, wins: 0 } };
    r.ui.send(JSON.stringify({ t: 'obs', state: st }));
    await sleep(150);
    const res = await fetch(`${r.base}/obs/state.json`);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), st);
    assert.equal((await fetch(`${r.base}/obs.html`)).status, 200, 'the overlay page itself');
  } finally { await r.done(); }
});

test('obs assets: a picture from the stream assets folder; anything else or a path trick is refused', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    r.ui.send(JSON.stringify({ t: 'obs-folder' }));
    await sleep(150);
    assert.deepEqual(r.opened, [path.join(r.streamDir, 'assets')], 'Open folder makes and opens stream/assets');
    fs.writeFileSync(path.join(r.streamDir, 'assets', 'Bravo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(path.join(r.streamDir, 'secret.png'), 'no');
    const ok = await fetch(`${r.base}/obs/assets/Bravo.png`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/png');
    for (const bad of ['..%2Fsecret.png', '%2e%2e/secret.png', 'Bravo.txt', 'a%5C..%5Csecret.png', 'Missing.png'])
      assert.equal((await fetch(`${r.base}/obs/assets/${bad}`)).status, 404, bad);
  } finally { await r.done(); }
});

test('obs pages answer only the launcher\'s own host (DNS rebinding)', { timeout: 10000 }, async () => {
  const r = await rig();
  try {
    const http = await import('node:http');
    const code = await new Promise(res => http.get(`${r.base}/obs/state.json`, { headers: { host: 'evil.example:80' } }, x => res(x.statusCode)));
    assert.equal(code, 403);
  } finally { await r.done(); }
});
