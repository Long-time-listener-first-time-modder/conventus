// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../src/accounts.js';
import { Hub } from '../src/hub.js';

function setup(accounts = new AccountStore(null)) {
  let t = 1_000_000;
  const clock = { now: () => t, advance: ms => { t += ms; } };
  const hub = new Hub(accounts, { now: clock.now, random: () => 0.9 });
  let n = 0;
  const client = (address = '203.0.113.7') => {
    const id = ++n, inbox = [];
    hub.connect(id, m => inbox.push(m), { address, port: 5000 + id });
    return { id, inbox, send: m => hub.handle(id, m), last: k => [...inbox].reverse().find(m => m.t === k) };
  };
  const register = (name, address) => { const c = client(address); c.send({ t: 'register', username: name, password: 'hunter22' }); c.player = c.last('welcome')?.player; return c; };
  return { hub, clock, client, register, accounts };
}

test('at most 5 accounts from one address exist at once, also after the hourly limit has passed', () => {
  const { register, clock } = setup();
  for (let i = 0; i < 5; i++) assert.ok(register(`Home${i}`).player, `account ${i + 1}`);
  clock.advance(2 * 3600_000);                             // the 5-an-hour limit is over: the cap still holds
  const sixth = register('Home5');
  assert.equal(sixth.player, undefined);
  assert.equal(sixth.last('error')?.code, 'too_many_accounts');
  assert.ok(register('Elsewhere', '198.51.100.20').player, 'another address is not affected');
  for (let i = 0; i < 7; i++) assert.ok(register(`Dev${i}`, '127.0.0.1').player, 'the server\'s own PC (test bots) has no cap');
});

test('deleting frees a place, but the 5-an-hour limit on new accounts still holds', () => {
  const { register, clock } = setup();
  const cs = []; for (let i = 0; i < 5; i++) cs.push(register(`Hour${i}`, '192.0.2.1'));
  cs[0].send({ t: 'account.delete', password: 'hunter22' });
  assert.ok(cs[0].last('account.deleted'));
  assert.equal(register('Hour5', '192.0.2.1').last('error')?.code, 'slow_down', 'within the hour: the hourly limit');
  clock.advance(3600_000 + 1);
  assert.ok(register('Hour6', '192.0.2.1').player, 'an hour later the freed place can be used');
  assert.equal(register('Hour7', '192.0.2.1').last('error')?.code, 'too_many_accounts', 'and the cap is full again');
});

test('deleting an account needs its password, frees the name and the address\'s place, and clears it from friends', () => {
  const { register, clock, accounts } = setup();
  const keep = register('Keeper', '198.51.100.9');
  const cs = []; for (let i = 0; i < 5; i++) cs.push(register(`Mine${i}`));
  const gone = cs[0];
  keep.send({ t: 'friend.request', name: 'Mine0' }); gone.send({ t: 'friend.accept', id: keep.player.id });
  keep.send({ t: 'friend.list' }); assert.equal(keep.last('friend.list').friends.length, 1);

  gone.send({ t: 'account.delete', password: 'wrong-one' });
  assert.equal(gone.last('error')?.code, 'bad_password');
  assert.ok(accounts.players.has(gone.player.id), 'a wrong password deletes nothing');

  clock.advance(2 * 3600_000);
  gone.send({ t: 'account.delete', password: 'hunter22' });
  assert.ok(gone.last('account.deleted'));
  assert.equal(accounts.players.has(gone.player.id), false);
  assert.equal(keep.last('friend.list').friends.length, 0, 'their friend gets a fresh list without them');
  gone.send({ t: 'profile' });
  assert.notEqual(gone.last('profile')?.player?.id, gone.player.id, 'the connection is logged out');

  const again = register('Mine0');                          // the name is free and the address has a place again
  assert.ok(again.player, again.last('error')?.message);
  assert.notEqual(again.player.id, gone.player.id);
});

test('an old session token of a deleted account no longer works', () => {
  const { register, client } = setup();
  const a = register('Tokened');
  const token = a.last('welcome').token;
  a.send({ t: 'account.delete', password: 'hunter22' });
  const b = client(); b.send({ t: 'resume', token });
  assert.equal(b.last('error')?.code, 'bad_session');
});

test('the address is kept only as a hash: never on a public profile, and the file holds no address', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6acc-'));
  const file = path.join(dir, 'accounts.json');
  const accounts = new AccountStore(file);
  const { register } = setup(accounts);
  const a = register('Hashed', '203.0.113.77');
  assert.equal('regAddr' in a.player, false);
  accounts.save();
  const text = fs.readFileSync(file, 'utf8');
  assert.equal(text.includes('203.0.113.77'), false);
  assert.match(text, /"regAddr"/);
  // the key survives a restart: the same address still counts
  const again = setup(new AccountStore(file));
  for (let i = 0; i < 4; i++) assert.ok(again.register(`More${i}`, '203.0.113.77').player);
  assert.equal(again.register('More4', '203.0.113.77').last('error')?.code, 'too_many_accounts');
  fs.rmSync(dir, { recursive: true, force: true });
});
