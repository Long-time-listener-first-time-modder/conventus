// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

function client() {
  const hub = new Hub(new AccountStore(null), { now: () => 1_000_000, random: () => 0.9 });
  const inbox = [];
  hub.connect(1, m => inbox.push(m));
  return { send: m => hub.handle(1, m), last: t => [...inbox].reverse().find(m => m.t === t) };
}

test('register refuses slur names with bad_name (leetspeak and spacing included)', () => {
  for (const name of ['n1gger', 'xX_f4ggot_Xx', 'k-i-k-e']) {
    const c = client();
    c.send({ t: 'register', username: name, password: 'hunter22' });
    assert.equal(c.last('error').code, 'bad_name', name);
    assert.equal(c.last('welcome'), undefined, name);
  }
});

test('ordinary names still register', () => {
  for (const name of ['Scunthorpe', 'Raccoon', 'Spicy_Mike']) {
    const c = client();
    c.send({ t: 'register', username: name, password: 'hunter22' });
    assert.ok(c.last('welcome'), name);
  }
});
