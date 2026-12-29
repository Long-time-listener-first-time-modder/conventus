// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ROSTER, STAGES } from '../src/roster.js';

// server/src/roster.js stays plain JS (the launcher ships it); the Rust core keeps its own copy (core/src/roster.rs).
test('Rust roster matches server/src/roster.js', () => {
  const native = createRequire(import.meta.url)('../src/sc6.node');
  assert.deepEqual(native.roster(), ROSTER);
  assert.deepEqual(native.stages(), STAGES);
});
