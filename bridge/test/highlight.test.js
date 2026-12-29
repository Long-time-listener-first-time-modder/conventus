// SPDX-License-Identifier: MIT
// The highlighted control (pointed at, or where the keys / pad are) always stands out: its words turn crimson, and only
// it is solid gold, in both looks (0.2.0-alpha test: a focused Cancel and the gold Exit beside it looked alike).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOKENS, BUILTIN, themeVars, fullValues } from '../../ui/themes.js';

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui', 'style.css'), 'utf8');

test('highlight: a theme colour, crimson by default', () => {
  const t = TOKENS.find(t => t.key === 'highlight');
  assert.equal(t?.kind, 'color');
  assert.equal(t.def, 'rgba(255,70,54,1)');
  assert.equal(themeVars(fullValues(BUILTIN.default))['--t-highlight'], 'rgba(255,70,54,1)');
  assert.match(css, /:root \{ --hl: rgba\(255,70,54,1\);/);
  assert.match(css, /body\[data-look="game"\] \{ --hl: var\(--t-highlight\);/);
});

test('highlight: buttons, tabs, keyboard keys, menu items, toggles and back links all turn crimson', () => {
  assert.match(css, /:is\(\.btn:hover:not\(\.pad-nav \*\), \.btn:focus-visible, \.pad-nav \.btn:focus, \.tab:focus-visible, \.pad-nav \.tab:focus, \.osk-key:focus\):not\(:disabled\) \{\s*color: var\(--hl\);/);
  assert.match(css, /\.menu-item:hover:not\(\.pad-nav \*\) b, \.menu-item:focus b, \.menu-item:focus-visible b \{ color: var\(--hl\);/);
  assert.match(css, /body\[data-look="game"\] :is\(\.menu-item:hover:not\(\.pad-nav \*\), \.menu-item:focus, \.menu-item:focus-visible\) b \{ color: var\(--hl\);/);
  assert.match(css, /\.toggle-row:focus-within > span[^{]*\{ color: var\(--hl\);/);
  assert.match(css, /body\[data-look="game"\] \.osk-key:focus \{[^}]*color: var\(--hl\);/);
  assert.match(css, /\.back:is\(:hover:not\(\.pad-nav \*\), :focus-visible\) \{ color: var\(--hl\);/);
});

test('default look: slanted buttons and bars that fade out, as in the Dark look', () => {
  assert.match(css, /body\[data-look="game"\] \.menu-item \{[^}]*clip-path: polygon\(16px 0, 100% 0, calc\(100% - 16px\) 100%, 0 100%\)/);
  assert.match(css, /\n\.btn \{[^}]*clip-path: polygon\(8px 0, 100% 0, calc\(100% - 8px\) 100%, 0 100%\)/);
  assert.match(css, /body\[data-look="game"\] \.btn \{ background: var\(--t-button\); border: 1px solid var\(--t-border\); color: var\(--t-text\); \}/);
  assert.ok(!/body\[data-look="game"\] \.btn \{[^}]*clip-path: none/.test(css), 'keeps the slant');
  assert.match(css, /body\[data-look="game"\] \.btn-gilt \{[^}]*background: linear-gradient\(180deg/);
  assert.match(css, /body\[data-look="game"\] \.menu-item \{ background: linear-gradient\(90deg, var\(--t-button\), transparent\);/);
  assert.match(css, /body\[data-look="game"\] \.toggle-row \{ background: linear-gradient\(90deg, var\(--t-button\), transparent\);/);
  assert.match(css, /\.toggle-row:focus-within\) \{ outline: none; text-shadow: none;\s*background: linear-gradient\(90deg, var\(--t-selected\) 0%/);
});

test('default look: every panel has ornamented corners (bracket, finer inner bracket, corner stud)', () => {
  assert.ok(!/body\[data-look="game"\] \.frame::before, body\[data-look="game"\] \.frame::after \{ display: none; \}/.test(css));
  const before = css.match(/body\[data-look="game"\] \.frame::before \{ inset: -5px;[^}]*\}/)?.[0] ?? '';
  for (const c of ['left 0px top 0px', 'right 0px top 0px', 'left 0px bottom 0px', 'right 0px bottom 0px', 'left 7px top 7px', 'right 7px bottom 7px'])
    assert.ok(before.includes(c), c);
  assert.match(before, /background-repeat: no-repeat;/);
  const after = css.match(/body\[data-look="game"\] \.frame::after \{ inset: -9px;[^}]*\}/)?.[0] ?? '';
  assert.equal((after.match(/radial-gradient/g) ?? []).length, 4, 'a stud on each corner');
  assert.match(css, /dialog\.frame \{[^}]*overflow: visible;/);
});
