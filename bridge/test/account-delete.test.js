// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SURE_WAIT_S, sureButton, installAccountDelete } from '../../ui/account-delete.js';

test('"Are you sure?": Yes stays off for 10 seconds, counting down', () => {
  assert.equal(SURE_WAIT_S, 10);
  assert.deepEqual(sureButton(10), { text: 'Yes, delete it (10)', disabled: true });
  assert.deepEqual(sureButton(1), { text: 'Yes, delete it (1)', disabled: true });
  assert.deepEqual(sureButton(0), { text: 'Yes, delete it', disabled: false });
  assert.equal(typeof installAccountDelete, 'function');
});

test('the launcher page has the warning (with the password) and the "Are you sure?" window', () => {
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
  for (const id of ['opt-delete-account', 'acct-del-warn', 'acct-del-pw', 'acct-del-next', 'acct-del-sure', 'acct-del-no']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /id="acct-del-yes" disabled/);
  assert.match(html, /permanently erases the account/);
});
