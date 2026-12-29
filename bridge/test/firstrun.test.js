// SPDX-License-Identifier: MIT
// Item 9: first-run check. The game writes SaveGames\<id>\GAME.sav once it reaches its main menu; before that the
// launcher shows a guide and neither starts the game hidden nor starts a match.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { fileURLToPath } from 'node:url';
import { gameSaveFound } from '../src/firstrun.js';
import { Agent } from '../src/agent.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6first-'));

test('gameSaveFound: GAME.sav in any SaveGames subfolder', () => {
  const dir = tmp();
  try {
    assert.equal(gameSaveFound(path.join(dir, 'missing')), false, 'no SaveGames folder at all');
    assert.equal(gameSaveFound(dir), false, 'empty');
    fs.mkdirSync(path.join(dir, '76561190000000000'));
    fs.writeFileSync(path.join(dir, 'GAME.sav'), 'x');                     // not in a subfolder: does not count
    assert.equal(gameSaveFound(dir), false, 'a subfolder without GAME.sav');
    fs.writeFileSync(path.join(dir, '76561190000000000', 'OTHER.sav'), 'x');
    assert.equal(gameSaveFound(dir), false);
    fs.writeFileSync(path.join(dir, '76561190000000000', 'GAME.sav'), 'x');
    assert.equal(gameSaveFound(dir), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

async function setup(withSave) {
  const saves = tmp(), mod = tmp();
  if (withSave) { fs.mkdirSync(path.join(saves, 'id')); fs.writeFileSync(path.join(saves, 'id', 'GAME.sav'), 'x'); }
  const launched = [];
  let proc = null;
  const agent = await new Agent({ modDir: mod, wsPort: 0, dllPort: 0, gamePollMs: 30, log: () => {}, uiDir: UI, lobbyUrl: 'ws://x:1/ws',
    windowControl: true, firstRunCheck: true, saveGamesDir: saves, relaunchDebounceMs: 0,
    gameProcess: async () => proc, launch: async () => { launched.push(fs.existsSync(path.join(mod, 'sc6probe_park.txt')) ? 'parked' : 'shown'); } }).listen();
  const ws = new WebSocket(`ws://127.0.0.1:${agent.wsPort}`);
  const inbox = []; ws.on('message', d => inbox.push(JSON.parse(d.toString())));
  await new Promise(r => ws.once('open', r));
  const until = async pred => { for (let i = 0; i < 200; i++) { const m = inbox.find(pred); if (m) return m; await sleep(20); } throw new Error('timeout ' + JSON.stringify(inbox)); };
  const done = async () => { ws.close(); await agent.close(); fs.rmSync(saves, { recursive: true, force: true }); fs.rmSync(mod, { recursive: true, force: true }); };
  return { agent, saves, mod, launched, inbox, until, send: m => ws.send(JSON.stringify(m)), done, setProc: p => { proc = p; } };
}

test('first run: guide shown, the game is not started hidden, no match; Start the game starts it shown; Check again hands over', async () => {
  const s = await setup(false);
  try {
    assert.equal((await s.until(m => m.t === 'firstrun')).needed, true);
    await sleep(120);
    assert.deepEqual(s.launched, [], 'the watchdog does not start (and park) the game');
    assert.equal(fs.existsSync(path.join(s.mod, 'sc6hook_window.txt')), false, 'nothing hides the game');
    s.send({ t: 'start', matchId: 'm1' });
    assert.match((await s.until(m => m.t === 'error')).text, /first-start screens/);
    s.send({ t: 'firstrun-start-game' });
    await sleep(80);
    assert.deepEqual(s.launched, ['shown'], 'started through Steam, not parked');
    s.send({ t: 'firstrun-check' });
    const still = await s.until(m => m.t === 'firstrun' && m.checked);
    assert.equal(still.needed, true, 'no GAME.sav yet');
    fs.mkdirSync(path.join(s.saves, 'id')); fs.writeFileSync(path.join(s.saves, 'id', 'GAME.sav'), 'x');
    s.inbox.length = 0;
    s.send({ t: 'firstrun-check' });
    assert.equal((await s.until(m => m.t === 'firstrun' && m.checked)).needed, false);
    await sleep(80);
    assert.equal(s.launched.at(-1), 'parked', 'now the launcher starts the game in the background as usual');
  } finally { await s.done(); }
});

test('first run: with save data the launcher works as before', async () => {
  const s = await setup(true);
  try {
    assert.equal((await s.until(m => m.t === 'firstrun')).needed, false);
    await sleep(120);
    assert.equal(s.launched[0], 'parked', 'the watchdog starts the game parked');
  } finally { await s.done(); }
});

test('first run: the launcher UI has the guide with Start the game / Check again', () => {
  const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');
  for (const id of ['screen-firstrun', 'fr-start', 'fr-check']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /Go through its first-start screens yourself/);
  const app = fs.readFileSync(path.join(UI, 'app.js'), 'utf8');
  assert.match(app, /t: 'firstrun-start-game'/); assert.match(app, /t: 'firstrun-check'/);
  assert.match(app, /if \(S\.firstRun\) return 'Start SOULCALIBUR VI once/, 'no match / practice / creator before the first run');
});
