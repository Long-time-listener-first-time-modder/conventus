// The character creator's menus in the launcher's look (src/creatorui.js), with a stand-in game and builder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { creatorMethods, creatorPictures, menusOnly, CREATOR_DIR } from '../src/creatorui.js';
import { decodePng } from '../src/gameart/pngread.js';

test('every picture is a readable PNG', () => {
  const p = creatorPictures(), names = Object.keys(p);
  assert.ok(names.length > 40 && names.includes('cursor') && names.includes('com_window01'));
  for (const f of Object.values(p)) assert.ok(decodePng(fs.readFileSync(path.join(CREATOR_DIR, f))).w > 0, f);
});

test('only the menu pictures are replaced: another picture of the same name elsewhere in the game stays', () => {
  const M = 'SoulcaliburVI/Content/UI/MenuElement/Fundamentals/Common/texture/cursor.uexp', S = 'SoulcaliburVI/Content/UI/GameFlow/GameScenes/Common/Story/Widget/Skit/Texture/cursor.uexp';
  const g = menusOnly({ byName: new Map([['cursor', [{ entry: S }, { entry: M }]], ['other', [{ entry: S }]]]), close() {} });
  assert.deepEqual(g.byName.get('cursor'), [{ entry: M }]); assert.equal(g.byName.has('other'), false);
});

const rig = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6-creator-')), lines = [];
  const a = { gameDir: path.join(dir, 'game'), creatorUi: path.join(dir, 'creator.json'), log: l => lines.push(l), lines, built: 0, stamp: 'v1', creatorStampFn: () => a.stamp,
    creatorBuildFn: async () => { a.built++; return { pak: a.bad ? null : Buffer.from('pak ' + a.stamp), report: [] }; } };
  return Object.assign(a, creatorMethods);
};

test('the pak is made once, again after a game update or when it was changed', async () => {
  const a = rig(); await a.creatorPrepare(); await a.creatorPrepare(); assert.equal(a.built, 1); assert.equal(fs.readFileSync(a.creatorPakPath(), 'utf8'), 'pak v1');
  a.stamp = 'v2'; await a.creatorPrepare(); assert.equal(a.built, 2);
  fs.appendFileSync(a.creatorPakPath(), 'x'); await a.creatorPrepare(); assert.equal(a.built, 3);
});

test('a pak that cannot be made: the game keeps its own menus and still starts', async () => {
  const a = rig(); await a.creatorPrepare(); a.stamp = 'v2'; a.bad = true; await a.creatorPrepare();
  assert.equal(fs.existsSync(a.creatorPakPath()), false); assert.match(a.lines.at(-1), /creator/);
  const b = rig(); b.creatorUi = undefined; await b.creatorPrepare(); assert.equal(b.built, 0);
});
