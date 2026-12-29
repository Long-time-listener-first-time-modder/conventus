// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dir = new URL('../../installer/', import.meta.url);
const iss = fs.readFileSync(new URL('sc6netplay.iss', dir), 'utf8');
const bmpSize = f => { const b = fs.readFileSync(new URL(f, dir)); return [b.readInt32LE(18), Math.abs(b.readInt32LE(22))]; };

test('the installer names its own wizard artwork, every file exists with the size Inno Setup expects', () => {
  const list = k => iss.match(new RegExp(`^${k}=(.+)$`, 'm'))[1].trim().split(',');
  const side = list('WizardImageFile'), small = list('WizardSmallImageFile');
  assert.deepEqual(side.map(bmpSize), [[164, 314], [192, 386], [246, 459], [328, 604]]);
  assert.deepEqual(small.map(bmpSize), [[55, 55], [64, 68], [83, 80], [110, 106]]);
});

test('the wizard is themed in code (launcher colours) and no game-derived art is referenced', () => {
  assert.match(iss, /procedure ThemeWizard/);
  assert.match(iss, /ThemeWizard\(\);/);
  // the four paks the uninstaller names are the launcher's own, which it deletes: health bars (healthbars.js), ring outs (ringedge.js), Nightmare's claw (clawfix.js), the creator's look (creatorui.js); nothing is shipped
  const own = /^\s*DeleteFile\(dir \+ '\\\.\.\\\.\.\\Content\\Paks\\~mods\\zzz_Conventus(?:HealthBars|RingEdge|Claw|Creator)_P\.pak'\);.*$/gm;
  assert.equal(iss.match(own)?.length, 4);
  assert.ok(!/branding|\.uasset|\.pak/i.test(iss.replace(own, '')));
});
