// SPDX-License-Identifier: MIT
// avatarui.test.js - ui/avatar.js: the framed picture / crest markup, the hash, and when the own picture is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avatarHtml, picHash, pictureAction, setAvatarLobby, noteAvatars } from '../../ui/avatar.js';

test('crest without a picture, framed img with one, names escaped', () => {
  setAvatarLobby('ws://lobby:7460/ws');
  const c = avatarHtml({ id: 'a', username: 'bob', avatar: null });
  assert.match(c, /<b>B<\/b>/); assert.doesNotMatch(c, /<img/);
  assert.match(avatarHtml({ id: 'a', username: 'bob', avatar: 'h1' }), /src="http:\/\/lobby:7460\/avatar\/a\?v=h1"/);
  assert.match(avatarHtml({ id: 'x', username: '<i>' }), /&lt;/);
  noteAvatars([{ id: 'z', avatar: 'hz' }]); assert.match(avatarHtml({ id: 'z', name: 'zed' }), /v=hz/);
});
test('hash matches the lobby (FNV-1a 64)', () => { assert.equal(picHash(new Uint8Array()), 'cbf29ce484222325'); });
test('own picture: same hash -> nothing, new -> upload, off -> delete', () => {
  const b = new Uint8Array([1, 2, 3]);
  assert.equal(pictureAction({ on: true, mine: picHash(b), bytes: b }), null);
  assert.equal(pictureAction({ on: true, mine: 'old', bytes: b }).t, 'avatar-upload');
  assert.equal(pictureAction({ on: false, mine: 'old', bytes: null }).t, 'avatar-delete');
  assert.equal(pictureAction({ on: false, mine: null, bytes: null }), null);
});
