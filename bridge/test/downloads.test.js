// SPDX-License-Identifier: MIT
// Downloads (downloads.js, downloads-agent.js): the catalog, the allowed addresses, a download that breaks and goes on,
// the checks before anything is opened, and installing themes, health bar packs and ground textures. A local web server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { checkCatalog, allowedUrl, fileUrl, download, CATALOG_URL } from '../src/downloads.js';
import { downloadMethods } from '../src/downloads-agent.js';
import { createThemeStore, writeZip } from '../src/themes.js';
import { createBarsStore, writeApplied, readApplied } from '../src/healthbars.js';
import { writeGround, blockBytes, groundPaks, groundDir } from '../src/ground.js';
import { encodePng } from '../src/gameart/png.js';
import { gameTexture } from './helpers/gameart-fixtures.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc6dl-'));
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const REL = '/Long-time-listener-first-time-modder/conventus/releases/download/';
const until = async f => { for (let i = 0; i < 400; i++) { if (f()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error('timed out'); };

/** files: { name: Buffer }; cut: names whose first answer breaks half way; ranges: what was asked for */
async function site(files, { cut = [] } = {}) {
  const asked = [], broken = new Set(cut);
  const srv = http.createServer((req, res) => {
    const name = req.url.split('/').pop(), b = files[name], from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0); asked.push([name, from, req.headers]);
    if (!b) { res.writeHead(404); return res.end(); }
    if (from && from >= b.length) { res.writeHead(416); return res.end(); }
    res.writeHead(from ? 206 : 200, { 'Content-Length': b.length - from, ...(from ? { 'Content-Range': `bytes ${from}-${b.length - 1}/${b.length}` } : {}) });
    if (broken.delete(name)) { res.write(b.subarray(from, from + ((b.length - from) >> 1))); return setTimeout(() => res.destroy(), 40); }
    res.end(b.subarray(from));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); srv.unref();
  return { base: `http://127.0.0.1:${srv.address().port}`, asked, files, close: () => { srv.closeAllConnections(); srv.close(); } };
}

test('addresses: only this project\'s release files, over https, and GitHub\'s own file servers after them', () => {
  assert.equal(CATALOG_URL, 'https://github.com' + REL + 'downloads/packs.json');
  assert.equal(fileUrl({ release: 'healthbar-packs-1', file: 'a.sc6bars' }), 'https://github.com' + REL + 'healthbar-packs-1/a.sc6bars');
  for (const ok of [CATALOG_URL, 'https://release-assets.githubusercontent.com/x?y=1', 'https://objects.githubusercontent.com/x']) assert.ok(allowedUrl(ok), ok);
  for (const no of ['http://github.com' + REL + 'downloads/a', 'https://github.com/someone/else/releases/download/a/b', 'https://github.com' + REL + '../../../../x/y', 'https://evil.com/x', 'https://github.com.evil.com' + REL + 'a/b',
    'https://raw.githubusercontent.com/x', 'https://user@github.com' + REL + 'a/b', 'https://github.com:444' + REL + 'a/b', 'file:///c:/x', 'nonsense']) assert.ok(!allowedUrl(no), no);
});

test('the catalog: usable entries only', () => {
  const e = { type: 'theme', id: 'moon', name: 'Moon', author: 'Ember_Vale', version: 2, size: 10, sha256: 'a'.repeat(64), file: 'moon.sc6theme', picture: { file: 'moon.jpg', size: 5, sha256: 'b'.repeat(64) } };
  const c = checkCatalog({ format: 1, packs: [e, { ...e, id: 'x', file: '../x' }, { ...e, id: 'y', sha256: 'zz' }, { ...e, id: 'z', type: 'exe' }, { ...e, id: 'big', size: 1e12 }, { ...e, release: 'a/b', id: 'r' }, e, null,
    { ...e, id: 'nopic', picture: { file: 'http://x' } }, { type: 'ground', id: 'desert', name: 'Desert', version: 1, size: 9, disk: 20, sha256: 'c'.repeat(64), file: 'desert.sc6ground' }] });
  assert.deepEqual(c.map(p => p.key), ['theme/moon', 'theme/nopic', 'ground/desert']);
  assert.equal(c[0].release, 'downloads'); assert.equal(c[1].picture, null);
  assert.throws(() => checkCatalog({ format: 9 }), /newer/); assert.throws(() => checkCatalog('x'));
});

test('a download that breaks goes on where it stopped; nothing personal is sent', async () => {
  const body = crypto.randomBytes(400000), s = await site({ 'a.bin': body }, { cut: ['a.bin'] }), dir = tmp(), seen = [];
  const f = await download({ release: 'downloads', file: 'a.bin', size: body.length, sha256: sha(body) }, { dir, base: s.base, retryMs: 5, onProgress: n => seen.push(n) });
  assert.ok(fs.readFileSync(f).equals(body)); assert.equal(s.asked.length, 2); assert.ok(s.asked[1][1] > 0); assert.equal(seen.at(-1), body.length);
  for (const [, , h] of s.asked) assert.deepEqual(Object.keys(h).filter(k => !['host', 'connection', 'accept', 'accept-language', 'accept-encoding', 'sec-fetch-mode', 'user-agent', 'range'].includes(k)), []);
  assert.equal(s.asked[0][2]['user-agent'], 'Conventus'); s.close();
});

test('a wrong hash, a wrong size, a missing file and a foreign redirect are refused', async () => {
  const body = crypto.randomBytes(5000), s = await site({ 'a.bin': body }), dir = tmp(), o = { dir, base: s.base, retryMs: 1, tries: 2 };
  await assert.rejects(download({ file: 'a.bin', release: 'r', size: body.length, sha256: 'a'.repeat(64) }, o), /not the file/);
  await assert.rejects(download({ file: 'a.bin', release: 'r', size: 100, sha256: 'b'.repeat(64) }, o), /not the file/);
  await assert.rejects(download({ file: 'no.bin', release: 'r', size: 100, sha256: 'c'.repeat(64) }, o), /not there/);
  assert.deepEqual(fs.readdirSync(dir), []); s.close();
  let hops = 0; const fetch = async () => { hops++; return { status: 302, headers: new Headers({ location: 'https://evil.com/a' }), body: null }; };
  await assert.rejects(download({ file: 'a.bin', release: 'r', size: 10, sha256: 'd'.repeat(64) }, { dir, fetch, retryMs: 1, tries: 2 }), /address/); assert.equal(hops, 1);
});

test('cancel stops it and keeps what is there; during a match it waits', async () => {
  const body = crypto.randomBytes(300000), s = await site({ 'a.bin': body }, { cut: ['a.bin'] }), dir = tmp(), item = { file: 'a.bin', release: 'r', size: body.length, sha256: sha(body) };
  const ac = new AbortController();
  await assert.rejects(download(item, { dir, base: s.base, retryMs: 2000, signal: ac.signal, onProgress: n => { if (n > 1000) ac.abort(); } }), e => e.name === 'AbortError');
  assert.equal(fs.readdirSync(dir).length, 1);
  let match = true, done = false; const p = download(item, { dir, base: s.base, retryMs: 1, pollMs: 5, busy: () => match }).then(f => { done = true; return f; });
  await new Promise(r => setTimeout(r, 60)); assert.equal(done, false); const n = s.asked.length;
  match = false; assert.ok(fs.readFileSync(await p).equals(body)); assert.ok(s.asked.length > n); assert.ok(s.asked.at(-1)[1] > 0); s.close();
});

// ---------- the bridge ----------

const theme = (name, v = 1) => writeZip([{ name: 'theme.json', data: Buffer.from(JSON.stringify({ format: 1, name, author: 'Ember_Vale', values: { title: v === 1 ? '#ffffff' : '#eeeeee' } })) }]);
const bars = name => writeZip([{ name: 'bars.json', data: Buffer.from(JSON.stringify({ format: 1, name, author: 'Ember_Vale', pictures: { T_Fill: 'f.png' } })) }, { name: 'f.png', data: encodePng(4, 4, Buffer.alloc(64, 200)) }]);
const TEX = 'SoulcaliburVI/Content/Stage/STG010/Textures/T_Soil_BC';
const block = Buffer.alloc(blockBytes('PF_DXT1', 512), 9);
const ground = stage => writeGround({ format: 1, stage, name: stage, textures: [{ path: TEX, size: 512, format: 'PF_DXT1', file: 't00.bin' }] }, () => block);
const entry = (type, id, file, buf, over) => ({ type, id, name: id, author: 'Ember_Vale', version: 1, size: buf.length, sha256: sha(buf), file, ...(type === 'ground' ? { disk: 1e6 } : {}), ...over });

async function setup(over = {}) {
  const files = { 'moon.sc6theme': theme('Moon'), 'gold.sc6bars': bars('Gold'), 'desert.sc6ground': ground('desert'), 'cave.sc6ground': ground('cave'), 'moon.png': encodePng(2, 2, Buffer.alloc(16, 9)) };
  const pic = { file: 'moon.png', size: files['moon.png'].length, sha256: sha(files['moon.png']) };
  const packs = [entry('theme', 'moon', 'moon.sc6theme', files['moon.sc6theme'], { picture: pic }), entry('bars', 'gold', 'gold.sc6bars', files['gold.sc6bars']), entry('ground', 'desert', 'desert.sc6ground', files['desert.sc6ground']), entry('ground', 'cave', 'cave.sc6ground', files['cave.sc6ground'])];
  const list = () => { files['packs.json'] = Buffer.from(JSON.stringify({ format: 1, packs })); }; list();
  const s = await site(files), gameDir = tmp(), barsDir = tmp(); fs.mkdirSync(groundDir(gameDir), { recursive: true });
  const game = { pad: 0, opened: 0 };
  const a = Object.assign(Object.create(downloadMethods), { gameDir, downloadsDir: tmp(), downloadsNet: { base: s.base, retryMs: 1, pollMs: 5 }, match: null, themes: createThemeStore(tmp()), barsStore: () => (a._bars ??= createBarsStore(barsDir)),
    gameState: () => 'missing', log: () => {}, groundStampFn: () => 'v' + game.pad, openGameFn: () => { game.opened++; return { package: p => (p === TEX ? gameTexture('PF_DXT1', 256, 'T_Soil_BC', game.pad) : null), close() {} }; }, ownOrigins: () => ['http://launcher'], ...over });
  return { a, s, files, packs, list, game, gameDir, run: async key => { const r = a.downloadStart(key); assert.equal(r.ok, true, r.message); await until(() => !a.downloadsIndex().job); return a.downloadsIndex(); } };
}
const item = (ix, key) => ix.items.find(i => i.key === key);

test('a theme and a health bar pack: download installs, an update goes over the old copy, deleting offers it again', async () => {
  const { a, s, files, packs, list, run } = await setup();
  await a.downloadsRefresh(); let ix = a.downloadsIndex();
  assert.equal(ix.catalog.state, 'ready'); assert.deepEqual(ix.items.map(i => [i.key, i.state]), [['theme/moon', 'get'], ['bars/gold', 'get']]); assert.ok(item(ix, 'theme/moon').picture);
  ix = await run('theme/moon'); assert.equal(ix.last.ok, true, ix.last.message); assert.equal(item(ix, 'theme/moon').state, 'have'); assert.deepEqual(a.themes.list().map(t => t.name), ['Moon']);
  ix = await run('bars/gold'); assert.equal(item(ix, 'bars/gold').state, 'have'); const id = a.barsStore().list()[0].id; assert.equal(readApplied(a.barsStore().dir), null);   // installed, not put on
  assert.equal(fs.readdirSync(a.downloadsDir).filter(n => /part|sc6/.test(n)).length, 0);                    // the downloads themselves are gone
  // a new version of both; the bars pack is in use
  writeApplied(a.barsStore().dir, { id, stamp: 'x' });
  files['moon.sc6theme'] = theme('Moon', 2); files['gold.sc6bars'] = bars('Gold'); files['gold.sc6bars'] = Buffer.concat([files['gold.sc6bars']]);
  Object.assign(packs[0], { version: 2, size: files['moon.sc6theme'].length, sha256: sha(files['moon.sc6theme']) }); packs[1].version = 2; list();
  await a.downloadsRefresh(true); assert.equal(item(a.downloadsIndex(), 'theme/moon').state, 'update');
  await run('theme/moon'); ix = await run('bars/gold');
  assert.deepEqual([a.themes.list().length, a.barsStore().list().length], [1, 1]); assert.equal(readApplied(a.barsStore().dir).stamp, ''); assert.ok(ix.items.every(i => i.state === 'have'));
  a.themes.remove(a.themes.list()[0].id); assert.equal(item(a.downloadsIndex(), 'theme/moon').state, 'get'); s.close();
});

test('a pack installed by hand counts as here', async () => {
  const { a, s, files } = await setup(); a.barsStore().install(files['gold.sc6bars']); await a.downloadsRefresh();
  assert.equal(item(a.downloadsIndex(), 'bars/gold').state, 'have'); s.close();
});

test('nothing published yet: an empty list, not an error', async () => {
  const { a, s, files } = await setup(); files['packs.json'] = undefined; await a.downloadsRefresh();
  const ix = a.downloadsIndex(); assert.equal(ix.catalog.state, 'ready'); assert.deepEqual(ix.items, []); assert.equal(ix.ground.available, false); s.close();
});

test('a list that cannot be loaded says so and stays that way: the window asking for the state does not start it again', async () => {
  const { a, s } = await setup(); s.close(); let asked = 0; a.downloadsNet = { fetch: async () => { asked++; throw new Error('offline'); } };
  const srv = http.createServer((q, r) => a.serveDownloads(q, r, new URL(q.url, 'http://x'))); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const get = async () => (await (await fetch(`http://127.0.0.1:${srv.address().port}/downloads/index.json`)).json()).catalog.state;
  await get(); await until(() => a._dlCat.state === 'failed'); const n = asked;
  for (let i = 0; i < 5; i++) assert.equal(await get(), 'failed'); assert.equal(asked, n);
  await a.downloadsRefresh(true); assert.ok(asked > n, 'Try again asks again'); srv.closeAllConnections(); srv.close();
});

test('no list: a message, and everything else still answers', async () => {
  const { a, s, files } = await setup(); files['packs.json'] = Buffer.from('<html>'); await a.downloadsRefresh();
  const ix = a.downloadsIndex(); assert.equal(ix.catalog.state, 'failed'); assert.match(ix.catalog.error, /could not be loaded/); assert.deepEqual(ix.items, []); assert.equal(a.downloadStart('theme/moon').ok, false); s.close();
});

test('ground textures: off after the download, on / off restarts the game, remove frees the space', async () => {
  const { a, s, run, gameDir, files } = await setup(); await a.downloadsRefresh();
  assert.deepEqual([a.downloadsIndex().ground.state, a.downloadsIndex().ground.on], ['get', false]);
  let ix = await run('ground'); assert.equal(ix.last.ok, true, ix.last.message); assert.deepEqual([ix.ground.state, ix.ground.on, ix.ground.have, ix.ground.stages], ['have', false, 2, 2]);
  assert.ok(groundPaks(gameDir).every(p => !p.on));
  let restarts = 0; Object.assign(a, { gameState: () => 'ready', closeGameFn: async () => {}, hdrRestart: async f => { restarts++; await f(); } });
  assert.equal((await a.groundSwitch(true)).ok, true); assert.ok(groundPaks(gameDir).every(p => p.on)); assert.equal(restarts, 1);
  a.match = {}; assert.equal((await a.groundSwitch(false)).ok, false); assert.equal((await a.groundRemove()).ok, false); assert.equal(a.downloadStart('ground').ok, false); a.match = null;
  await a.groundSwitch(false); assert.ok(groundPaks(gameDir).every(p => !p.on));
  assert.equal((await a.groundRemove()).ok, true); assert.deepEqual(fs.readdirSync(groundDir(gameDir)), []); assert.equal(a.downloadsIndex().ground.state, 'get'); s.close();
});

test('ground textures: a break leaves the finished stages, and the next download fetches only the rest', async () => {
  const { a, s, run, files } = await setup(); await a.downloadsRefresh(); const cave = files['cave.sc6ground']; files['cave.sc6ground'] = undefined;
  let ix = await run('ground'); assert.equal(ix.last.ok, false); assert.deepEqual([ix.ground.state, ix.ground.have], ['part', 1]);
  files['cave.sc6ground'] = cave; s.asked.length = 0; ix = await run('ground');
  assert.deepEqual(s.asked.map(x => x[0]), ['cave.sc6ground']); assert.equal(ix.ground.state, 'have'); s.close();
});

test('ground textures: not enough room is said before anything is fetched', async () => {
  const { a, s } = await setup({ freeSpaceFn: () => 1000 }); await a.downloadsRefresh();
  const r = a.downloadStart('ground'); assert.equal(r.ok, false); assert.match(r.message, /free/); s.close();
});

test('before a game start: after a game update the paks are built again, and one that no longer fits is taken out', async () => {
  const { a, s, run, gameDir, game } = await setup(); await a.downloadsRefresh(); await run('ground');
  await a.groundPrepare(); game.opened = 0; await a.groundSwitch(true); await a.groundPrepare(); assert.equal(game.opened, 0);                 // same game files: nothing to do
  const at = () => groundPaks(gameDir).map(p => fs.readFileSync(p.file)); const was = at();
  game.pad = 24; await a.groundPrepare(); assert.equal(game.opened, 1); assert.ok(at().every((b, i) => !b.equals(was[i]))); await a.groundPrepare(); assert.equal(game.opened, 1);
  a.openGameFn = () => ({ package: () => null, close() {} }); game.pad = 32; await a.groundPrepare();
  assert.deepEqual(groundPaks(gameDir), []); s.close();
});

// ---------- the window's texts ----------

test('the window: sizes, buttons, progress and the ground textures page', async () => {
  const { sizeText, jobText, itemButton, groundView, groundLabel } = await import('../../ui/downloads.js');
  assert.deepEqual([1617e6, 2.4e6, 162e6, 9000].map(sizeText), ['1.6 GB', '2.4 MB', '162 MB', '0.1 MB']);
  const job = { key: 'bars/a', name: 'A', state: 'loading', got: 1e6, total: 2e6, speed: 5e6 };
  assert.equal(jobText(job), 'A: 1.0 MB of 2.0 MB (5.0 MB/s)'); assert.match(jobText({ ...job, state: 'waiting' }), /match is over/);
  assert.deepEqual(['get', 'update', 'have'].map(state => itemButton({ key: 'x', state }, null).text), ['Download', 'Update', 'Installed']);
  assert.equal(itemButton({ key: 'x', state: 'get' }, job).off, true); assert.equal(itemButton({ key: 'bars/a', state: 'get' }, job).text, 'Downloading');
  const g = { state: 'get', on: false, have: 0, stages: 16, size: 1.6e9, disk: 1.9e9, available: true };
  assert.deepEqual([groundView(g, null).button.text, groundView(g, null).toggle], ['Download (1.6 GB)', false]);
  assert.equal(groundView({ ...g, state: 'part', have: 3 }, null).button.text, 'Download the rest (1.6 GB)');
  const have = groundView({ ...g, state: 'have', have: 16, size: 0, on: true }, null); assert.deepEqual([have.button, have.toggle, have.on], [null, true, true]);
  assert.equal(groundView({ ...g, available: false }, null, { state: 'failed' }).button, null);
  assert.deepEqual([groundLabel(null), groundLabel({ have: 2, on: true }), groundLabel({ have: 2, on: false })], ['Download', 'On', 'Off']);
});

test('the bridge answers the window, and only the launcher\'s own page may start something', async () => {
  const { a, s } = await setup(); const srv = http.createServer((q, r) => a.serveDownloads(q, r, new URL(q.url, 'http://x'))); await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${srv.address().port}/downloads/`, post = (p, body, origin = 'http://launcher') => fetch(at + p, { method: 'POST', headers: { origin }, body: JSON.stringify(body) });
  await (await fetch(at + 'index.json?local=1')).json(); assert.equal(s.asked.length, 0);                    // Options alone asks nobody
  assert.equal((await post('start', { key: 'theme/moon' }, 'http://evil')).status, 403);
  const ix = await (await post('refresh')).json(), pic = await fetch(at.replace('/downloads/', '') + ix.items[0].picture); assert.equal(pic.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(at + 'picture/' + 'a'.repeat(64))).status, 404);
  assert.equal((await post('start', { key: 'theme/moon' })).status, 200); await until(() => !a._dlJob); assert.equal(a.themes.list().length, 1);
  assert.equal((await post('ground', { on: true })).status, 409); srv.closeAllConnections(); srv.close(); s.close();
});

test('the uninstaller deletes the ground textures', () => {
  assert.match(fs.readFileSync(new URL('../../installer/sc6netplay.iss', import.meta.url), 'utf8'), /DelTree\([^\n]*zzz_ConventusGround_\*', False, True, False\)/);
});
