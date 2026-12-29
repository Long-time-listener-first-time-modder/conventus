// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { AccountStore } from '../src/accounts.js';
import { handleReport } from '../src/reports.js';

async function setup() {
  const accounts = new AccountStore(null);
  const { token, player } = accounts.register('reporter', 'hunter22');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6reports-'));
  let now = Date.UTC(2026, 10, 26, 12);
  const srv = http.createServer((req, res) => handleReport(req, res, { accounts, dir, now: () => now }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/report`;
  const post = (body, tok = token) => fetch(url, { method: 'POST', headers: tok ? { Authorization: `Bearer ${tok}` } : {}, body });
  const gz = obj => zlib.gzipSync(Buffer.from(JSON.stringify(obj)));
  const report = { meta: { note: 'hi', playerId: player.id }, files: [{ name: 'sc6hook.log', text: 'ok' }] };
  return { accounts, player, dir, post, gz, report, close: () => srv.close(), advance: ms => { now += ms; } };
}

test('stores a valid report', async () => {
  const s = await setup();
  const r = await s.post(s.gz(s.report));
  assert.equal(r.status, 201);
  const { id } = await r.json();
  const files = fs.readdirSync(s.dir);
  assert.equal(files.length, 1);
  assert.match(files[0], new RegExp(`^20261126-${s.player.id}-[0-9a-f]{6}\\.json\\.gz$`));
  assert.ok(files[0].includes(id));
  assert.deepEqual(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(s.dir, files[0])))).files, s.report.files);
  s.close();
});

test('401 without or with a bad token', async () => {
  const s = await setup();
  assert.equal((await s.post(s.gz(s.report), null)).status, 401);
  assert.equal((await s.post(s.gz(s.report), 'nope')).status, 401);
  assert.equal(fs.readdirSync(s.dir).length, 0);
  s.close();
});

test('413 over 2 MB, nothing written', async () => {
  const s = await setup();
  const big = Buffer.alloc(2 * 1024 * 1024 + 1, 1);
  assert.equal((await s.post(big)).status, 413);
  assert.equal(fs.readdirSync(s.dir).length, 0);
  s.close();
});

test('429 on the 11th report of the day, next day OK', async () => {
  const s = await setup();
  for (let i = 0; i < 10; i++) assert.equal((await s.post(s.gz(s.report))).status, 201);
  assert.equal((await s.post(s.gz(s.report))).status, 429);
  s.advance(24 * 3600 * 1000);
  assert.equal((await s.post(s.gz(s.report))).status, 201);
  s.close();
});

test('400 on garbage', async () => {
  const s = await setup();
  assert.equal((await s.post(Buffer.from('not gzip'))).status, 400);
  assert.equal((await s.post(zlib.gzipSync(Buffer.from('{not json')))).status, 400);
  assert.equal((await s.post(s.gz({ meta: {} }))).status, 400, 'files missing');
  s.close();
});

test('a disk error answers 500 and does not crash the server', async () => {
  const s = await setup();
  const blocked = path.join(s.dir, 'not-a-dir');
  fs.writeFileSync(blocked, 'x');
  const srv = http.createServer((req, res) => handleReport(req, res, { accounts: s.accounts, dir: path.join(blocked, 'sub') }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const tok = s.accounts.register('disky', 'hunter22').token;
  const r = await fetch(`http://127.0.0.1:${srv.address().port}/report`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: s.gz(s.report) });
  assert.equal(r.status, 500);
  srv.close(); s.close();
});

test('a global daily byte cap stops report floods from many accounts', async () => {
  const s = await setup();
  const srv = http.createServer((req, res) => handleReport(req, res, { accounts: s.accounts, dir: s.dir, maxDayBytes: 1 }));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const post = tok => fetch(`http://127.0.0.1:${srv.address().port}/report`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` }, body: s.gz(s.report) });
  assert.equal((await post(s.accounts.register('flood1', 'hunter22').token)).status, 201);
  assert.equal((await post(s.accounts.register('flood2', 'hunter22').token)).status, 429);
  srv.close(); s.close();
});
