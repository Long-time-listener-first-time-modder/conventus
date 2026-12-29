// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TOKENS, validateTheme } from '../../ui/themes.js';
import { FILES, OUT, PARTS } from '../../tools/make_theme_template.js';

test('the template documents every themeable setting, and names the part it changes', () => {
  const f = FILES();
  for (const t of TOKENS) {
    assert.ok(f['README.md'].includes(`\`${t.key}\``), `README lists ${t.key}`);
    assert.ok(PARTS[t.key], `a part is described for ${t.key}`);
    assert.ok(f['preview.html'].includes(`"key":"${t.key}"`), `preview knows ${t.key}`);
  }
  assert.deepEqual(Object.keys(PARTS).sort(), TOKENS.map(t => t.key).sort(), 'no stale part descriptions');
});

test('theme.json in the template is a valid theme with every non-file setting', () => {
  const j = JSON.parse(FILES()['theme.json']);
  const r = validateTheme(j);
  assert.ok(r.ok); assert.deepEqual(r.errors, []);
  // a layout is made in the launcher
  for (const t of TOKENS.filter(t => t.kind !== 'file' && t.kind !== 'layout')) assert.ok(t.key in j.values, t.key);
});

test('committed docs/theme-template files are up to date (run: node tools/make_theme_template.js)', () => {
  for (const [name, text] of Object.entries(FILES())) {
    assert.equal(fs.readFileSync(path.join(OUT, name), 'utf8'), text, `${name} is stale`);
  }
});
