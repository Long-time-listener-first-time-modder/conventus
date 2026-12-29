// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { practiceMissing } from '../src/practice.js';

test('practiceMissing names the scripted opponent files an install lacks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6prac-'));
  assert.deepEqual(practiceMissing(root), [path.join('hook', 'out', 'test_ggpo.exe'), path.join('bridge', 'src', 'netrelay.js')]);
  fs.mkdirSync(path.join(root, 'hook', 'out'), { recursive: true }); fs.mkdirSync(path.join(root, 'bridge', 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'hook', 'out', 'test_ggpo.exe'), ''); fs.writeFileSync(path.join(root, 'bridge', 'src', 'netrelay.js'), '');
  assert.deepEqual(practiceMissing(root), []);
});

test('Agent.practice refuses with a clear error before touching the game when the opponent is missing', async () => {
  const { Agent } = await import('../src/agent.js');
  let started = false;
  const sp = () => { throw new Error('must not spawn'); };
  sp.missing = () => [path.join('hook', 'out', 'test_ggpo.exe')];
  const a = Object.assign(Object.create(Agent.prototype), { spawnPractice: sp, start: async () => { started = true; }, log() {} });
  await assert.rejects(a.practice({ char: 'sophitia', opp: 'astaroth' }), /test opponent is not installed/);
  assert.equal(started, false);
});
