// SPDX-License-Identifier: MIT
// The starter (Conventus.exe) must be the same file, byte for byte, in every release: Windows Defender and SmartScreen
// judge the exact file, and a rebuild that differed only in its time stamps was quarantined (2026-12-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VERSION } from '../src/config.js';

const read = f => fs.readFileSync(new URL('../../installer/' + f, import.meta.url), 'utf8');

test('starter: built without time stamps, by compiler and linker', () => {
  const line = read('build.ps1').split('\n').find(l => l.includes('starter.c') && l.includes('cl '));
  const [cl, link] = line.split('/link');
  assert.match(cl, /\/Brepro/); assert.match(link, /\/Brepro/);
});
test('starter: says what it is, and carries no release number that would change the file', () => {
  const rc = read('conventus.rc');
  for (const k of ['FileDescription', 'ProductName', 'OriginalFilename']) assert.match(rc, new RegExp(`VALUE "${k}", "Conventus`));
  assert.ok(!rc.includes(VERSION.replace(/-.*/, '')) && !rc.includes(VERSION.replace(/-.*/, '').replaceAll('.', ',')));
});
test('starter: the build checks the file is the known one and that Defender passes the package', () => {
  assert.match(read('starter.sha256'), /^[0-9A-F]{64}\r?\n?$/);
  const b = read('build.ps1');
  assert.match(b, /starter\.sha256/); assert.match(b, /check-defender\.ps1/);
  const c = read('check-defender.ps1');
  assert.match(c, /-DisableRemediation/); assert.match(c, /out\\stage/);   // the installed files, not only the setup program
});
