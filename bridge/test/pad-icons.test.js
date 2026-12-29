// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAMILY_ICONS, PAD_ICONS, dpadIcon, padIcon } from '../../ui/pad-icons.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');

test('every controller button has its icon file', () => {
  assert.deepEqual(Object.keys(PAD_ICONS).sort(), ['A', 'B', 'LB', 'LT', 'MENU', 'RB', 'RT', 'VIEW', 'X', 'Y']);
  for (const f of Object.values(PAD_ICONS)) assert.ok(fs.existsSync(path.join(UI, 'icons', 'pad', `${f}.png`)), f);
});

test('padIcon: the icon as a mask painted in the text colour, with a label for screen readers', () => {
  const h = padIcon('A');
  assert.match(h, /class="pbw"/);
  assert.match(h, /class="pbi"/);
  assert.match(h, /--xb:url\(icons\/pad\/a\.png\)/);
  assert.match(h, /aria-label="A"/);
  assert.equal(padIcon('Z'), '');
});

test('dpadIcon: a cross; the directions that do nothing are faded, the others have an arrow', () => {
  const lr = dpadIcon('left', 'right'), all = dpadIcon('up', 'right', 'down', 'left');
  assert.equal(lr.match(/class="pbd-off"/g).length, 2); assert.equal(lr.match(/class="pbd-a"/g).length, 2);
  assert.doesNotMatch(all, /pbd-off/); assert.equal(all.match(/class="pbd-a"/g).length, 4);
  assert.match(lr, /aria-label="D-pad left right"/);
});

test('icon sets: every file is there, each icon carries all its looks, and the page picks one', () => {
  for (const [fam, l] of Object.entries(FAMILY_ICONS)) for (const f of l) assert.ok(fs.existsSync(path.join(UI, 'icons', 'pad', fam, `${f}.png`)), `${fam}/${f}`);
  assert.match(padIcon('A'), /--ps:url\(icons\/pad\/ps\/a\.png\);--ns:url\(icons\/pad\/ns\/a\.png\);--any:url\(icons\/pad\/any\/a\.png\)/);
  assert.doesNotMatch(padIcon('LB'), /--any/);                        // no own picture: the Xbox one
  const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
  for (const fam of Object.keys(FAMILY_ICONS)) assert.match(css, new RegExp(`:root\\[data-pad=${fam}\\] \\.pbi[^{]*\\{ --i: var\\(--${fam}, var\\(--xb\\)\\)`));
});
