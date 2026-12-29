// SPDX-License-Identifier: MIT
// The official launcher's proof (bridge/src/launcherproof.js): the installer's seal gives the key back only while the
// launcher's files are the ones we built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launcherKey, makeSeal, proofFor } from '../src/launcherproof.js';

const KEY = crypto.randomBytes(32).toString('hex');
function app() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-'));
  for (const f of ['bridge/src/agent.js', 'ui/app.js', 'ui/img/a.png', 'server/src/roster.js', 'hook/out/sc6hook.dll']) { fs.mkdirSync(path.join(d, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(d, f), f); }
  fs.writeFileSync(path.join(d, 'launcher.seal'), makeSeal(d, KEY));
  return d;
}

test('an untouched installation gets the key; settings and extra files do not matter', () => {
  const d = app(); assert.equal(launcherKey(d), KEY);
  fs.writeFileSync(path.join(d, 'config.json'), '{}'); fs.writeFileSync(path.join(d, 'ui/left-over.js'), 'old');
  assert.equal(launcherKey(d), KEY);
  assert.ok(!fs.readFileSync(path.join(d, 'launcher.seal'), 'utf8').includes(KEY));
});

test('a changed or missing file: no working key', () => {
  const d = app(); fs.appendFileSync(path.join(d, 'ui/app.js'), '//'); assert.notEqual(launcherKey(d), KEY);
  const e = app(); fs.rmSync(path.join(e, 'hook/out/sc6hook.dll')); assert.notEqual(launcherKey(e), KEY);
});

test('from the source: the key file if there is one, else no proof', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'src-')); assert.equal(launcherKey(d), null); assert.equal(proofFor('abc', null), null);
  fs.mkdirSync(path.join(d, 'installer')); fs.writeFileSync(path.join(d, 'installer/launcher.key'), KEY + '\n'); assert.equal(launcherKey(d), KEY);
  assert.equal(proofFor('abc', KEY), crypto.createHmac('sha256', KEY).update('conventus-launcher:abc').digest('hex'));
  assert.equal(proofFor('no spaces!', KEY), null);
});
