// SPDX-License-Identifier: MIT
// The versions on the launcher's title screen: Conventus' own and the game's Steam build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gameBuild } from '../src/gameversion.js';
import { versionLine } from '../../ui/version-line.js';

test('gameBuild: the build number in Steam\'s own file for the game, null when it is not there', () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6-build-')), dir = path.join(lib, 'steamapps', 'common', 'SoulcaliburVI', 'SoulcaliburVI');
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(gameBuild(dir), null);
  fs.writeFileSync(path.join(lib, 'steamapps', 'appmanifest_544750.acf'), '"AppState"\n{\n\t"appid"\t\t"544750"\n\t"buildid"\t\t"7575299"\n\t"TargetBuildID"\t\t"1"\n}\n');
  assert.equal(gameBuild(dir), '7575299');
});

test('versionLine: both versions, or only what is known', () => {
  assert.equal(versionLine({ version: '0.3.18-alpha', gameBuild: '7575299' }), 'Conventus v0.3.18-alpha · SOULCALIBUR VI build 7575299');
  assert.equal(versionLine({ version: '0.3.18-alpha', gameBuild: null }), 'Conventus v0.3.18-alpha');
  assert.equal(versionLine(null), '');
});

test('an unknown message: the launcher says the server is older and what to do', async () => {
  const { oldServerText } = await import('../../ui/version-line.js');
  const s = oldServerText('0.3.19-alpha');
  assert.match(s, /mismatch/); assert.match(s, /server is older than your launcher \(v0\.3\.19-alpha\)/); assert.match(s, /host needs to update/);
  assert.doesNotMatch(oldServerText(), /undefined/);
});
