// SPDX-License-Identifier: MIT
// Created fighters, bridge side (spec docs/design/specs/2026-12-09-created-characters-online-design.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readCreations, validateSyncText, packText, unpackText, thumbTile, thumbFull, thumbSmall, writeMatchCreations, creationOf, readCreationStatus } from '../src/creations.js';
import { Agent, overrideText } from '../src/agent.js';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6cr-'));
const TEXT = (style = 'EFS_MINA') => `(DataFormatVersion=10,characterName="Queen Pink",styleData=(STYLE=${style},WEAPON=EWV_04),partsData=(partHead=(part=/Game/Creation/Parts/Imported/Head/head_013_m.head_013_m)),modified=True)`;
const PNG_SIG = '89504e470d0a1a0a';

function modWith(list, files = {}) {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'creations'));
  fs.writeFileSync(path.join(dir, 'sc6probe_creations.txt'), list.map(l => l.join('\t')).join('\n') + '\n');
  for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'creations', f), body);
  return dir;
}
function thumbBuf(w = 256, h = 384) {
  const px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { px[i * 4] = i % 251; px[i * 4 + 1] = (i * 7) % 253; px[i * 4 + 2] = (i * 13) % 255; px[i * 4 + 3] = 255; }
  return Buffer.concat([Buffer.from(`${w} ${h}\n`), px]);
}

test('creations list: index, name, base fighter, DLC flag; only exported ones; stale files ignored (list refresh)', () => {
  const dir = modWith([[0, 1, 'Queen Pink'], [1, 28, 'Android'], [2, 22, 'Lizard'], [3, 5, 'No file']],
    { '0.txt': TEXT(), '1.txt': TEXT('EFS_2B'), '2.txt': TEXT('EFS_LESSER_LIZARDMAN'), '7.txt': TEXT(), '0.thumb': thumbBuf() });
  const list = readCreations(dir);
  assert.deepEqual(list.map(c => [c.index, c.name, c.style, c.charId, c.dlc, c.thumb]),
    [[0, 'Queen Pink', 1, 'seongmina', false, true], [1, 'Android', 28, '2b', true, false]]);
  assert.deepEqual(readCreations(tmp()), []);
});

test('validateSyncText: the style comes from the text; private fields, foreign paths, bad shape and size are refused', () => {
  assert.deepEqual(validateSyncText(TEXT()), { ok: true, style: 1 });
  assert.equal(validateSyncText('(styleData=(WEAPON=EWV_01),x=1)').style, 0);
  for (const bad of [TEXT().replace('modified=True', 'authorId="7656",modified=True'),
    TEXT().replace('modified=True', 'thumbnailTextureParam=(SizeX=1),modified=True'),
    TEXT().replace('/Game/Creation', '/Script/Engine'), TEXT().replace('partHead=(', 'partHead=(('),
    TEXT().replace('Queen', 'Quéen'), TEXT('EFS_STONE'), `(x="${'y'.repeat(98304)}")`, ''])
    assert.equal(validateSyncText(bad).ok, false, bad.slice(0, 60));
});

test('packText / unpackText round trip; an inflate bomb or junk throws', () => {
  const big = TEXT().replace('modified=True', `pad="${'ab'.repeat(20000)}",modified=True`);
  const b64 = packText(big);
  assert.ok(b64.length < 8192);
  assert.equal(unpackText(b64), big);
  assert.throws(() => unpackText(zlib.deflateRawSync(Buffer.alloc(200000, 65)).toString('base64')));
  assert.throws(() => unpackText('%%%'));
});

test('thumbnails: a 160x160 tile PNG and a small PNG under 12000 base64 chars for the opponent', () => {
  const tile = thumbTile(thumbBuf());
  assert.equal(tile.subarray(0, 8).toString('hex'), PNG_SIG);
  assert.equal(tile.readUInt32BE(16), 160); assert.equal(tile.readUInt32BE(20), 160);
  const full = thumbFull(thumbBuf());
  assert.deepEqual([full.readUInt32BE(16), full.readUInt32BE(20)], [256, 384]); assert.equal(thumbFull(Buffer.from('2 2\nxx')), null);
  const small = thumbSmall(thumbBuf());
  assert.ok(small.length <= 12000);
  const png = Buffer.from(small, 'base64');
  assert.equal(png.subarray(0, 8).toString('hex'), PNG_SIG);
  assert.ok(png.readUInt32BE(16) >= 96, 'sharp enough for the VS screen');
  assert.equal(png.readUInt32BE(16) * 3, png.readUInt32BE(20) * 2);   // 2:3 like the game's picture
  assert.equal(thumbTile(Buffer.from('2 2\nxx')), null);
});

test('creationOf: one creation for the lock (name, packed data), or null', () => {
  const dir = modWith([[0, 1, 'Queen Pink']], { '0.txt': TEXT(), '0.thumb': thumbBuf() });
  const c = creationOf(dir, 0);
  assert.equal(c.name, 'Queen Pink'); assert.equal(c.style, 1);
  assert.equal(unpackText(c.data), TEXT());
  assert.ok(c.thumb.length > 0);
  assert.equal(creationOf(dir, 5), null);
});

const P = (side, char, extra = {}) => ({ id: 'P' + side, side, char, ...extra });
const cr = (style = 'EFS_MINA') => ({ name: 'Queen Pink', style: style === 'EFS_2B' ? 28 : 1, data: packText(TEXT(style)) });

test('overrideText: a created fighter side uses its style, gets no colour or weapon, and names its build file', () => {
  const t = overrideText({ seed: 5, players: [P(1, 'creation', { creation: cr(), color: 2, weapon: 3 }), P(2, 'taki', { color: 1 })] },
    { left: true, token: 77 });
  assert.match(t, /^left=1\nright=2\nseed=5\n/);
  assert.doesNotMatch(t, /leftColor|leftWeapon/);
  assert.match(t, /rightColor=1/);
  assert.match(t, /cleft=1\n/); assert.doesNotMatch(t, /cright/);
  assert.match(t, /ctoken=77\n/);
});

test('writeMatchCreations: per-side build files ("style <n>" + text), stale ones removed, bad data falls back', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'creation_right.txt'), 'stale');
  const r = writeMatchCreations(dir, [P(1, 'creation', { creation: cr() }), P(2, 'taki')]);
  assert.deepEqual(r, { left: true, right: false, fallback: [], token: r.token });
  assert.equal(fs.readFileSync(path.join(dir, 'creation_left.txt'), 'utf8'), 'style 1\n' + TEXT());
  assert.equal(fs.existsSync(path.join(dir, 'creation_right.txt')), false);
  const bad = writeMatchCreations(dir, [P(1, 'taki'), P(2, 'creation', { creation: { name: 'X', style: 1, data: packText(TEXT().replace('/Game/', '/Script/')) } })]);
  assert.deepEqual(bad.fallback, [2]);
  assert.equal(bad.right, false);
  assert.equal(fs.existsSync(path.join(dir, 'creation_left.txt')), false);
  const lie = writeMatchCreations(dir, [P(1, 'creation', { creation: { ...cr(), style: 5 } }), P(2, 'taki')]);   // text says Mina
  assert.deepEqual(lie.fallback, [1]);
  assert.notEqual(writeMatchCreations(dir, [P(1, 'taki'), P(2, 'taki')]).token, r.token);
});

async function agentRig(opts = {}) {
  const modDir = tmp();
  fs.writeFileSync(path.join(modDir, 'direct_versus.json'), '{}');
  const agent = await new Agent({ modDir, wsPort: 0, dllPort: 0, pollMs: 50, log: () => {}, ...opts }).listen();
  const ui = [];
  agent.toUi = m => ui.push(m);
  return { modDir, agent, ui, done: async () => { await agent.close(); fs.rmSync(modDir, { recursive: true, force: true }); } };
}
const startMsg = players => ({ t: 'start', matchId: 'm1', key: 'k1', me: 'P1', seed: 7, side: 1, mode: 'casual',
  rendezvous: { host: '127.0.0.1', port: 9 }, players });

test('match start writes the creation build files and an override with its token; bad data tells the player', { timeout: 10000 }, async () => {
  const r = await agentRig();
  try {
    await r.agent.start(startMsg([P(1, 'taki'), P(2, 'creation', { creation: cr() })]));
    assert.equal(fs.readFileSync(path.join(r.modDir, 'creation_right.txt'), 'utf8'), 'style 1\n' + TEXT());
    const o = fs.readFileSync(path.join(r.modDir, 'override.txt'), 'utf8');
    assert.match(o, /right=1\n/); assert.match(o, /cright=1\n/); assert.match(o, /ctoken=\d+\n/);
    await r.agent.start(startMsg([P(1, 'taki'), P(2, 'creation', { creation: { name: 'Bad', style: 1, data: 'junk' } })]));
    assert.equal(fs.existsSync(path.join(r.modDir, 'creation_right.txt')), false);
  } finally { await r.done(); }
});

test('spectate writes creation files', { timeout: 10000 }, async () => {
  const r = await agentRig();
  try {
    await r.agent.spectate({ ...startMsg([P(1, 'creation', { creation: cr() }), P(2, 'taki')]), mode: 'tournament', round: 0 });
    assert.equal(fs.readFileSync(path.join(r.modDir, 'creation_left.txt'), 'utf8'), 'style 1\n' + TEXT());
    assert.match(fs.readFileSync(path.join(r.modDir, 'override.txt'), 'utf8'), /cleft=1\n/);
  } finally { await r.done(); }
});

test('HTTP: the creation list, one creation and its tile picture', { timeout: 10000 }, async () => {
  const r = await agentRig({ uiDir: UI, lobbyUrl: 'ws://x:1/ws' });
  try {
    fs.mkdirSync(path.join(r.modDir, 'creations'));
    fs.writeFileSync(path.join(r.modDir, 'sc6probe_creations.txt'), '0\t1\tQueen Pink\n');
    fs.writeFileSync(path.join(r.modDir, 'creations', '0.txt'), TEXT());
    fs.writeFileSync(path.join(r.modDir, 'creations', '0.thumb'), thumbBuf());
    const base = `http://127.0.0.1:${r.agent.wsPort}`;
    const list = await (await fetch(base + '/creations.json')).json();
    assert.deepEqual(list.map(c => [c.index, c.name, c.charId]), [[0, 'Queen Pink', 'seongmina']]);
    const one = await (await fetch(base + '/creations/0.json')).json();
    assert.equal(unpackText(one.data), TEXT());
    const png = Buffer.from(await (await fetch(base + '/art/creation/0.png')).arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), PNG_SIG);
    assert.equal((await fetch(base + '/creations/9.json')).status, 404);
    assert.equal((await fetch(base + '/art/creation/..%2f0.png')).status, 404);
  } finally { await r.done(); }
});

test('readCreationStatus: this match\'s token only; every side the mod was asked to build must say ok', () => {
  const dir = tmp();
  const f = path.join(dir, 'sc6probe_creation_status.txt');
  assert.equal(readCreationStatus(dir, 42, { left: true }), null);                 // not written yet
  fs.writeFileSync(f, 'token 41\nL ok\n');
  assert.equal(readCreationStatus(dir, 42, { left: true }), null);                 // a stale file from the last match
  fs.writeFileSync(f, 'token 42\r\nL ok\r\n');
  assert.deepEqual(readCreationStatus(dir, 42, { left: true }), { ok: true, sides: { L: 'ok' } });
  fs.writeFileSync(f, 'token 42\nL ok\nR refused\n');
  assert.deepEqual(readCreationStatus(dir, 42, { left: true, right: true }), { ok: false, sides: { L: 'ok', R: 'refused' } });
  fs.writeFileSync(f, 'token 42\n\n');                                             // the build itself failed: no lines
  assert.deepEqual(readCreationStatus(dir, 42, { right: true }), { ok: false, sides: { R: 'missing' } });
});

test('match start: the mod\'s build status goes to the UI once (stale token ignored); a bridge fallback fails at once', { timeout: 10000 }, async () => {
  const r = await agentRig();
  try {
    const status = path.join(r.modDir, 'sc6probe_creation_status.txt');
    fs.writeFileSync(status, 'token 1\nR ok\n');
    await r.agent.start(startMsg([P(1, 'taki'), P(2, 'creation', { creation: cr() })]));
    const tok = Number(/ctoken=(\d+)/.exec(fs.readFileSync(path.join(r.modDir, 'override.txt'), 'utf8'))[1]);
    await new Promise(res => setTimeout(res, 200));
    assert.equal(r.ui.filter(m => m.t === 'match.creations').length, 0);
    fs.writeFileSync(status, `token ${tok}\nR differs\n`);
    await new Promise(res => setTimeout(res, 300));
    assert.deepEqual(r.ui.filter(m => m.t === 'match.creations'), [{ t: 'match.creations', matchId: 'm1', ok: false, sides: { R: 'differs' } }]);
    r.ui.length = 0;
    await r.agent.start(startMsg([P(1, 'taki'), P(2, 'creation', { creation: { name: 'Bad', style: 1, data: 'junk' } })]));
    assert.deepEqual(r.ui.filter(m => m.t === 'match.creations'), [{ t: 'match.creations', matchId: 'm1', ok: false, sides: { R: 'refused' } }]);
    r.ui.length = 0;
    await r.agent.start(startMsg([P(1, 'taki'), P(2, 'ivy')]));
    await new Promise(res => setTimeout(res, 200));
    assert.equal(r.ui.filter(m => m.t === 'match.creations').length, 0);              // no creation: nothing to report
  } finally { await r.done(); }
});

test('the game\'s pictures are linear light: the launcher shows them as bright as the game does', () => {
  const zlib = createRequire(import.meta.url)('node:zlib');
  const px = Buffer.alloc(160 * 160 * 4); for (let i = 0; i < px.length; i += 4) px.set([13, 55, 255, 128], i);   // BGRA
  const png = thumbFull(Buffer.concat([Buffer.from('160 160\n'), px])), at = png.indexOf('IDAT');
  const raw = zlib.inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
  assert.equal(raw[0], 0);                                              // no filter: the bytes as they are
  assert.deepEqual([...raw.subarray(1, 5)], [255, 128, 64, 128]);       // RGBA; see-through stays as it was
});
