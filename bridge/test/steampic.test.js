// SPDX-License-Identifier: MIT
// steampic.test.js - finding the Steam picture and the upload request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { steamPicturePath, avatarRequest } from '../src/steampic.js';

test('account id -> cached picture path', () => {
  const p = steamPicturePath({ readActiveUser: () => 0x6BC1390, steamDir: 'C:/Steam', exists: () => true });
  assert.match(p, /avatarcache[\\/]76561198073254800\.png$/);
});
test('no Steam -> null', () => {
  assert.equal(steamPicturePath({ readActiveUser: () => 0, steamDir: 'C:/Steam', exists: () => true }), null);
  assert.equal(steamPicturePath({ readActiveUser: () => { throw new Error('x'); }, steamDir: 'C:/Steam' }), null);
  assert.equal(steamPicturePath({ readActiveUser: () => 5, steamDir: 'C:/Steam', exists: () => false }), null);
});
test('reads the signed-in user each call', () => {
  let u = 1; const o = { readActiveUser: () => u, steamDir: 'C:/S', exists: () => true };
  const a = steamPicturePath(o); u = 2; assert.notEqual(steamPicturePath(o), a);
});
test('upload posts the bytes with the token to the lobby origin', async () => {
  let seen; const fetchFn = async (url, o) => { seen = { url, o }; return { ok: true, json: async () => ({ avatar: 'h' }) }; };
  const r = await avatarRequest({ lobby: 'ws://host:7460/ws', token: 'tk', data: Buffer.from('ab').toString('base64'), fetchFn });
  assert.deepEqual(r, { ok: true, avatar: 'h' }); assert.equal(seen.url, 'http://host:7460/avatar');
  assert.equal(seen.o.method, 'POST'); assert.equal(seen.o.headers.Authorization, 'Bearer tk'); assert.equal(seen.o.body.toString(), 'ab');
  await avatarRequest({ lobby: 'wss://h/ws', token: 'tk', fetchFn }); assert.equal(seen.o.method, 'DELETE'); assert.equal(seen.url, 'https://h/avatar');
});
