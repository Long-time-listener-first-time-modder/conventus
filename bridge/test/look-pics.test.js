// SPDX-License-Identifier: MIT
// Every fighter's colours and weapons have a picture for the select screen (ui/look-pics), and together they stay small.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ROSTER } from '../../server/src/roster.js';
import { looksOf, colorPic, weaponPic } from '../../ui/looks.js';

const UI = new URL('../../ui/', import.meta.url);
test('each color and weapon of each fighter has its picture (Azwel: no weapons, he only summons them in an attack)', () => {
  const ids = ROSTER.map(c => c.id).filter(id => looksOf(id).colors);
  assert.ok(ids.length >= 29);
  const want = ids.flatMap(id => [...Array.from({ length: looksOf(id).colors }, (_, i) => colorPic(id, i)), ...Array.from({ length: id === 'azwel' ? 0 : looksOf(id).weapons }, (_, i) => weaponPic(id, i))]);
  assert.deepEqual(want.filter(f => !fs.existsSync(new URL(f, UI))), []);
  const bytes = want.reduce((n, f) => n + fs.statSync(new URL(f, UI)).size, 0);
  assert.ok(bytes < 25e6, `${(bytes / 1e6).toFixed(1)} MB`);
});
