import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAD_ICONS, padIcon } from '../../ui/pad-icons.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');

test('every controller button has its icon file', () => {
  assert.deepEqual(Object.keys(PAD_ICONS).sort(), ['A', 'B', 'LB', 'LT', 'MENU', 'RB', 'RT', 'VIEW', 'X', 'Y']);
  for (const f of Object.values(PAD_ICONS)) assert.ok(fs.existsSync(path.join(UI, 'icons', 'pad', `${f}.png`)), f);
});

test('padIcon: the icon as a mask painted in the text colour, with a label for screen readers', () => {
  const h = padIcon('A');
  assert.match(h, /class="pbw"/);
  assert.match(h, /class="pbi"/);
  assert.match(h, /--i:url\(icons\/pad\/a\.png\)/);
  assert.match(h, /aria-label="A"/);
  assert.equal(padIcon('Z'), '');
});
