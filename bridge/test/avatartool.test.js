// SPDX-License-Identifier: MIT
// avatartool.test.js - tools/avatar.js: remove / allow a player's picture through blocked.txt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { avatarTool } from '../../tools/avatar.js';

test('remove deletes the picture and blocks once; allow unblocks', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'av-')); fs.writeFileSync(path.join(d, 'p1.webp'), 'x');
  avatarTool(['--remove', 'p1'], d); avatarTool(['--remove', 'p1'], d);
  assert.equal(fs.existsSync(path.join(d, 'p1.webp')), false);
  assert.equal(fs.readFileSync(path.join(d, 'blocked.txt'), 'utf8'), 'p1\n');
  avatarTool(['--allow', 'p1'], d);
  assert.equal(fs.readFileSync(path.join(d, 'blocked.txt'), 'utf8'), '');
  assert.throws(() => avatarTool(['--remove', '../x'], d));
});
