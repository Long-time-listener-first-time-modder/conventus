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

test('highlight: the main button is gold-edged until highlighted, so it never looks highlighted when it is not', () => {
  assert.match(css, /body\[data-look="game"\] \.btn-gilt \{ background: var\(--t-button\); border: 3px double var\(--t-selected\); color: var\(--t-title\); \}/);
  assert.match(css, /body\[data-look="game"\] :is\(\.btn:hover:not\(\.pad-nav \*\), \.btn:focus-visible, \.pad-nav \.btn:focus\) \{ background: var\(--t-selected\);/);
  assert.ok(!/\.btn-gilt, \.btn-gilt:hover:not\(\.pad-nav \*\), \.btn:focus-visible\) \{ background: var\(--t-selected\)/.test(css), 'no solid gold main button at rest');
});
