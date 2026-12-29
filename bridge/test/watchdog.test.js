// SPDX-License-Identifier: MIT
// Launcher watchdog (bridge/src/watchdog.js): closes the game when the launcher dies without Exit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWatchdog } from '../src/watchdog.js';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wd-')), 'launcher-exit.marker');

test('launcher gone without Exit: the game is closed', async () => {
  let n = 0, closed = 0;
  const r = await runWatchdog({ pid: 1, marker: tmp(), isAlive: () => n++ < 2, onGone: async () => { closed++; }, pollMs: 5 });
  assert.equal(r, 'closed'); assert.equal(closed, 1);
});

test('clean Exit (marker written): the game is left to the launcher, the marker removed', async () => {
  const marker = tmp(); fs.writeFileSync(marker, 'exit\n');
  let closed = 0, win = 0;
  const r = await runWatchdog({ pid: 1, marker, isAlive: () => false, onGone: async () => { closed++; }, onWindow: async () => { win++; }, pollMs: 5 });
  assert.equal(r, 'clean'); assert.equal(closed, 0); assert.equal(fs.existsSync(marker), false);
  assert.equal(win, 1, 'the launcher window is closed even then (it would hang on its closing screen)');
});
