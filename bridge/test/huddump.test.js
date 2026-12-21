// tools/hud_dump.js: the game's HUD files copied into a zip with a list, from synthetic (encrypted) game paks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { makePak, makeUexp } from './helpers/gameart-fixtures.js';
import { formatSize } from '../src/gameart/texencode.js';
import zlib from 'node:zlib';
import { hudDump, wanted } from '../../tools/hud_dump.js';

/** the zip's files by name (local headers; every entry deflated or stored, sizes in the header) */
function unzip(buf) {
  const out = {}; let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const method = buf.readUInt16LE(p + 8), csize = buf.readUInt32LE(p + 18), nlen = buf.readUInt16LE(p + 26), xlen = buf.readUInt16LE(p + 28);
    const name = buf.subarray(p + 30, p + 30 + nlen).toString('utf8'), data = buf.subarray(p + 30 + nlen + xlen, p + 30 + nlen + xlen + csize);
    out[name] = method ? zlib.inflateRawSync(data) : Buffer.from(data); p += 30 + nlen + xlen + csize;
  }
  return out;
}

const KEY = crypto.createHash('sha256').update('hud dump key').digest();

test('hudDump: every HUD file listed with its mip table, cockpit files copied, other folders left out', () => {
  const gameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'huddump-'));
  fs.mkdirSync(path.join(gameDir, 'Binaries', 'Win64'), { recursive: true }); fs.mkdirSync(path.join(gameDir, 'Content', 'Paks'), { recursive: true });
  fs.writeFileSync(path.join(gameDir, 'Binaries', 'Win64', 'SoulcaliburVI.exe'), Buffer.concat([Buffer.alloc(64, 0x90), Buffer.from(KEY.toString('hex'), 'latin1'), Buffer.alloc(8)]));
  const I = 'SoulcaliburVI/Content/HUD/Cockpit/Images/', W = 'SoulcaliburVI/Content/HUD/Cockpit/WBP_Cockpit';
  makePak(path.join(gameDir, 'Content', 'Paks', 'pakchunk0-WindowsNoEditor.pak'), {
    [I + 'TimeBase.uasset']: Buffer.from('tb'), [I + 'TimeBase.uexp']: makeUexp('PF_DXT5', 8, 8, Buffer.alloc(formatSize('PF_DXT5', 8, 8), 1)),
    [W + '.uasset']: Buffer.from('widget'), [W + '.uexp']: Buffer.alloc(40, 2),
    'SoulcaliburVI/Content/UI/Menu/T_Logo.uexp': makeUexp('PF_DXT1', 8, 8, Buffer.alloc(formatSize('PF_DXT1', 8, 8), 3)),
  }, KEY);
  const r = hudDump(gameDir);
  const z = unzip(r.zip);
  assert.equal(r.files, 4);
  assert.deepEqual(Object.keys(z).sort(), ['files/SoulcaliburVI/Content/HUD/Cockpit/Images/TimeBase.uasset', 'files/SoulcaliburVI/Content/HUD/Cockpit/Images/TimeBase.uexp', 'files/' + W + '.uasset', 'files/' + W + '.uexp', 'hud-list.txt'].sort());
  assert.deepEqual(z['files/' + W + '.uexp'], Buffer.alloc(40, 2));
  const list = z['hud-list.txt'].toString();
  assert.match(list, /TimeBase\.uexp\t\d+\ttexture PF_DXT5 8x8 mips 8x8:inline/);
  assert.doesNotMatch(list, /T_Logo/);
  assert.ok(wanted('SoulcaliburVI/Content/HUD/Common/M_Flash.uexp', 1000) && !wanted('SoulcaliburVI/Content/HUD/Big/T_Bg.ubulk', 1000));
});
