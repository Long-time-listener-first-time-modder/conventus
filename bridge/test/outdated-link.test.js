// SPDX-License-Identifier: MIT
// Security review 2026-12-21: the "outdated" error's download link is the GitHub releases page the bridge opens, never
// an address from the lobby server (a hostile lobby could show players a fake installer link).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
test("the outdated message never links the server's address", () => {
  const app = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  const at = app.indexOf("if (m.code === 'outdated' ||"), block = app.slice(at, app.indexOf('return;', at));
  assert.ok(at > 0);
  assert.doesNotMatch(block, /m\.url/, 'the server picks the download link');
  assert.match(block, /t: 'releases-open'/);
  const agent = fs.readFileSync(path.join(ROOT, 'bridge', 'src', 'agent.js'), 'utf8');
  assert.match(agent, /msg\.t === 'releases-open'\) return this\.openUrl\?\.\(this\.update\?\.url \?\? RELEASES_PAGE\)/);
});
