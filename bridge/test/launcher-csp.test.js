// SPDX-License-Identifier: MIT
// Security review 2026-12-21: a hostile or hacked lobby server must not be able to run script in the launcher page.
// Two layers: the page's Content-Security-Policy runs only the launcher's own script files (no inline script, no
// on...= attributes, no javascript: links), and values from the server are escaped before they go into HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const read = f => fs.readFileSync(path.join(UI, f), 'utf8');

test('the launcher page runs only its own script files', () => {
  const html = read('index.html');
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)?.[1];
  assert.ok(csp, 'no Content-Security-Policy');
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.ok(html.indexOf(csp) < html.indexOf('<script'), 'the policy comes before the first script');
  for (const [, attrs] of html.matchAll(/<script([^>]*)>/g)) assert.match(attrs, /\bsrc="/, `an inline script: <script${attrs}>`);
  assert.ok(fs.existsSync(path.join(UI, 'boot.js')));
  assert.match(read('boot.js'), /sc6\.lookCache/, 'the theme cache is applied before the first paint');
});

test('no on...= attribute or javascript: link in the page or the HTML the launcher builds', () => {
  for (const f of ['index.html', ...fs.readdirSync(UI).filter(f => f.endsWith('.js'))]) {
    const src = read(f);
    assert.doesNotMatch(src, /<[a-z][^>]*\son[a-z]+=["']/i, `${f}: an inline event handler (blocked by the policy)`);
    assert.doesNotMatch(src, /javascript:/i, f);
  }
});

test('numbers and words from the lobby server are escaped before they go into HTML', () => {
  const raw = /\$\{(?:p|l|m|o|t|s|c|i|lv)\.(?:rating|wins|losses|players|maxPlayers|spectators|ping|reliability|count|size|state|seed|bestOf|used|uses|rank|casualGames|locked|id|art)\}/;
  for (const f of ['app.js', 'tournament.js', 'healthbars.js', 'avatar.js']) {
    for (const [n, line] of read(f).split(/\r?\n/).entries()) if (!/\.textContent = |toast\(/.test(line)) assert.doesNotMatch(line, raw, `${f}:${n + 1}: ${line.trim().slice(0, 120)}`);
  }
});
