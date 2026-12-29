// SPDX-License-Identifier: MIT
// FakeGame: the "opponent PC's game" for two-launcher tests on one machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeGame } from '../src/fakegame.js';
import { readGameSettings } from '../src/gamesettings.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(pred, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (pred()) return true; await sleep(20); } return false; }

function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6fake-'));
  const spawns = [];
  const game = new FakeGame({ modDir: dir, pollMs: 20, setupMs: 60, battleMs: 120, log: () => {},
    spawnPeer: args => { const h = { args, killed: false, kill() { h.killed = true; } }; spawns.push(h); return h; }, ...opts });
  const read = n => { try { return fs.readFileSync(path.join(dir, n), 'utf8'); } catch { return null; } };
  return { dir, game, spawns, read, done: () => { game.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('parks on the main menu and reports a process', async () => {
  const s = setup();
  try {
    s.game.start();
    assert.equal(s.read('sc6probe_scene.txt'), 'MainMenuScene_C_0');
    const p = await s.game.process();
    assert.ok(p.pid > 0 && p.startMs <= Date.now());
  } finally { s.done(); }
});

test('direct trigger -> setup scene -> battle scene, numbered per match', async () => {
  const s = setup();
  try {
    s.game.start();
    fs.writeFileSync(path.join(s.dir, 'sc6probe_direct.txt'), 'match=m1\n');
    assert.ok(await until(() => s.read('sc6probe_scene.txt') === 'VersusBattleSetupScene_C_0'));
    assert.equal(fs.existsSync(path.join(s.dir, 'sc6probe_direct.txt')), false, 'trigger consumed');
    assert.ok(await until(() => s.read('sc6probe_scene.txt') === 'VersusBattleScene_C_0'));
    fs.writeFileSync(path.join(s.dir, 'sc6probe_direct.txt'), 'match=m2\n');
    assert.ok(await until(() => s.read('sc6probe_scene.txt') === 'VersusBattleScene_C_1'));
  } finally { s.done(); }
});

test('mode=ggpo starts the scripted peer on the DLL ports; mode=off stops it', async () => {
  const s = setup();
  try {
    s.game.start();
    fs.writeFileSync(path.join(s.dir, 'sc6hook_ctl.txt'), 'mode=ggpo side=2 gport=7474 gremote=7473 gdelay=2 gpdelay=2 timeout=5000\n');
    assert.ok(await until(() => s.spawns.length === 1));
    assert.deepEqual(s.spawns[0].args, ['peer', '2', '7474', '7473', '900', '2']);
    fs.writeFileSync(path.join(s.dir, 'sc6hook_ctl.txt'), 'mode=off\n');
    assert.ok(await until(() => s.spawns[0].killed));
  } finally { s.done(); }
});

test('a rematch peer starts only after the old one has exited (its UDP port is bound exclusively)', async () => {
  const s = setup({ spawnPeer: args => { const h = { args, killed: false, kill() { h.killed = true; } }; h.exited = new Promise(r => { h.exit = r; }); s.spawns.push(h); return h; } });
  try {
    s.game.start();
    fs.writeFileSync(path.join(s.dir, 'sc6hook_ctl.txt'), 'mode=ggpo side=2 gport=7474 gremote=7473 gdelay=2\n');
    assert.ok(await until(() => s.spawns.length === 1));
    fs.writeFileSync(path.join(s.dir, 'sc6hook_ctl.txt'), 'mode=ggpo side=2 gport=7474 gremote=7473 gdelay=1\n');
    assert.ok(await until(() => s.spawns[0].killed));
    await sleep(150);
    assert.equal(s.spawns.length, 1, 'no second peer while the first still holds the port');
    s.spawns[0].exit();
    assert.ok(await until(() => s.spawns.length === 2));
  } finally { s.done(); }
});

test('copies a fresh result from the real game', async () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6real-'));
  const s = setup({ resultFrom: path.join(real, 'result.txt') });
  try {
    fs.writeFileSync(path.join(real, 'result.txt'), 'winnerIndex=0\ntime=1\n');     // old result: present before start
    s.game.start();
    await sleep(100);
    assert.equal(s.read('result.txt'), null);
    fs.writeFileSync(path.join(real, 'result.txt'), `winnerIndex=1\ntime=${Math.floor(Date.now() / 1000)}\n`);
    assert.ok(await until(() => /winnerIndex=1/.test(s.read('result.txt') ?? '')));
  } finally { s.done(); fs.rmSync(real, { recursive: true, force: true }); }
});

test("settings files stay in the stand-in's own mod folder, made once, never overwritten", () => {
  const s = setup();
  try {
    const f = s.game.settingsFiles();
    for (const k of ['hdrFile', 'engineIniFile', 'gameSettingsFile']) assert.ok(f[k].startsWith(path.join(s.dir, 'settings') + path.sep), k);
    assert.equal(fs.readFileSync(f.engineIniFile, 'utf8'), '');
    assert.deepEqual(readGameSettings(f.gameSettingsFile), { width: 1920, height: 1080, mode: 'borderless', vsync: false, fps: 60, quality: 3 });
    fs.writeFileSync(f.engineIniFile, '[SystemSettings]\r\nr.HDR.EnableHDROutput=1\r\n');
    s.game.settingsFiles();
    assert.match(fs.readFileSync(f.engineIniFile, 'utf8'), /EnableHDROutput=1/, 'a second call keeps what was written');
  } finally { s.done(); }
});
