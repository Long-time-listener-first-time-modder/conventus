// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSessionLog, listSessionLogs } from '../src/logfile.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6log-'));

test('writes timestamped lines to launcher-YYYYMMDD-HHMMSS.log', () => {
  const d = tmp();
  const log = openSessionLog(d, new Date(2026, 10, 26, 9, 5, 7));
  log.write('bridge: hello');
  assert.equal(path.basename(log.path), 'launcher-20261126-090507.log');
  assert.match(fs.readFileSync(log.path, 'utf8'), /^\[\d\d:\d\d:\d\d\.\d{3}\] bridge: hello\r?\n$/);
});

test('keeps only the 10 newest logs', () => {
  const d = tmp();
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(d, `launcher-202611${String(10 + i)}-000000.log`), 'x');
  openSessionLog(d, new Date(2026, 10, 26, 12, 0, 0));
  const left = listSessionLogs(d);
  assert.equal(left.length, 10);
  assert.equal(path.basename(left[0]), 'launcher-20261126-120000.log');
  assert.ok(!left.some(f => f.includes('20261110') || f.includes('20261111') || f.includes('20261112')));
});

test('a log that cannot be written never throws', () => {
  const log = openSessionLog(path.join(tmp(), 'missing', '\0bad'));
  assert.doesNotThrow(() => log.write('x'));
});
