// SPDX-License-Identifier: MIT
// Closing the game (bridge/src/closegame.js): asked at its own window, forced only when it does not go, and a restart
// waits for Steam Cloud.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeGameProcess, cloudWait } from '../src/closegame.js';

const LINE = '[2026-12-27 00:23:22] [AppID 544750] ';
const logFile = () => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-')), 'cloud_log.txt'); fs.writeFileSync(f, LINE + 'Upload complete, result OK\n'); return f; };

test('closeGameProcess: the window is asked; the game is only forced when it stays', async () => {
  const did = []; let up = 3;
  const o = { ask: async pid => did.push('ask ' + pid), force: async pid => { did.push('force ' + pid); up = 0; }, running: async () => up-- > 0, stepMs: 1 };
  assert.equal(await closeGameProcess(7, { ...o, waitMs: 1000 }), 'closed'); assert.deepEqual(did, ['ask 7']);
  up = Infinity; did.length = 0;
  assert.equal(await closeGameProcess(8, { ...o, waitMs: 20 }), 'forced'); assert.deepEqual(did, ['ask 8', 'force 8']);
});

test('cloudWait: waits for the upload of this close, whatever its result, not for an older one', async () => {
  const f = logFile(), w = cloudWait(f); let done = null;
  const p = w({ maxMs: 3000, idleMs: 1000, stepMs: 5 }).then(r => { done = r; });
  fs.appendFileSync(f, LINE + 'Starting sync (up,AC Exit,)\n[x] [AppID 10] Upload complete, result OK\n'); await new Promise(r => setTimeout(r, 60));
  assert.equal(done, null);
  fs.appendFileSync(f, LINE + 'Upload complete, result Failure\n'); await p; assert.equal(done, 'synced');
});

test('cloudWait: Steam Cloud off, no log, or a new log file: goes on, never longer than the limit', async () => {
  assert.equal(await cloudWait(logFile())({ maxMs: 500, idleMs: 20, stepMs: 5 }), 'no sync');
  assert.equal(await cloudWait(path.join(os.tmpdir(), 'no-such-log.txt'))({ maxMs: 500, idleMs: 20, stepMs: 5 }), 'no sync');
  const f = logFile(), w = cloudWait(f); fs.appendFileSync(f, LINE + 'Starting sync (up,AC Exit,)\n');
  assert.equal(await w({ maxMs: 40, idleMs: 20, stepMs: 5 }), 'timeout');
  const g = logFile(); fs.appendFileSync(g, 'old\n'.repeat(200)); const v = cloudWait(g); fs.writeFileSync(g, LINE + 'Starting sync (up,AC Exit,)\n' + LINE + 'Upload complete, result OK\n');
  assert.equal(await v({ maxMs: 500, idleMs: 50, stepMs: 5 }), 'synced');
});
