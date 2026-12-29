// SPDX-License-Identifier: MIT
// Ranked search in Practice (docs/design/specs/2026-12-26-ranked-search-in-practice-design.md): the bridge's half.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Agent } from '../src/agent.js';
import { PracticeMenu } from '../src/practicemenu.js';

const SETUP = { left: 'mitsurugi', right: 'kilik', stage: 'STG003' };
/** An open Practice without a game: what goes to the UI, the flags to the DLL, the views. */
function open(search = 'purist') {
  const modDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc6rp-')), ui = [], flags = [], views = [];
  const a = Object.assign(Object.create(Agent.prototype), { modDir, match: null, offer: null, log() {}, toUi: m => ui.push(m), sendView: v => views.push(v), stagesList: () => [{ code: 'STG003', name: 'Three' }],
    setWindow() {}, coverBriefly() {}, practiceTickMs: 1e6, practiceLeaveMs: 1, dll: { port: 1, address: 'x' }, dllSock: { send: b => { if (b[3] === 19) flags.push(b.length > 4 ? b[4] : 0); } } });
  const t = a.trainingMode = { open: true, setup: { ...SETUP }, search: search ? { ladder: search, on: true, run: false } : null };
  a.practiceStart(t);
  // the mod has done everything it was told
  const idle = () => { for (let i = 0; i < 6; i++) { fs.writeFileSync(path.join(modDir, 'sc6probe_pmstate.txt'), `seq=${t.seq} state=idle m1=0 m2=0 replay=1`); a.practiceTick(t); } };
  idle();
  return { a, t, ui, flags, views, idle, runs: () => ui.filter(m => m.t === 'practice-search').map(m => m.run), done: () => { clearInterval(t.pmTimer); fs.rmSync(modDir, { recursive: true, force: true }); } };
}
const select = (s, label) => { for (let n = 0; !s.t.pm.view().items.find(i => i.sel).label.startsWith(label); n++) { assert.ok(n < 20, `no row ${label}`); s.a.practicePad('down'); } };

test('the search runs once the fight is up, pauses while the menu is open and goes on when it closes', () => {
  const s = open();
  assert.deepEqual(s.runs(), [true]);
  s.a.practicePad('menu'); assert.deepEqual(s.runs(), [true, false]);
  s.a.practicePad('b'); s.idle(); assert.deepEqual(s.runs(), [true, false, true]);
  s.done();
});
test('Stop search keeps it off after the menu closes; Start search closes the menu and searches again', () => {
  const s = open();
  s.a.practicePad('menu'); select(s, 'Stop search'); s.a.practicePad('a');
  assert.ok(s.t.menuUp, 'the menu stays'); assert.ok(s.t.pm.view().items.some(i => i.label === 'Start search' && i.sel));
  s.a.practicePad('b'); s.idle(); assert.deepEqual(s.runs(), [true, false]);
  s.a.practicePad('menu'); select(s, 'Start search'); s.a.practicePad('a'); s.idle();
  assert.equal(s.t.menuUp, false); assert.deepEqual(s.runs(), [true, false, true]);
  s.done();
});
test('the compass flag: only while the server searches, not over the menu or a match offer', () => {
  const s = open(), last = () => { s.a.practiceTick(s.t); return s.flags.at(-1) & 8; };
  assert.equal(last(), 0, 'not queued yet');
  s.a.searchState({ on: true }); assert.equal(last(), 8);
  s.a.offer = { ov: {} }; assert.equal(last(), 0); s.a.offer = null;
  s.a.practicePad('menu'); assert.equal(last(), 0);
  s.a.practicePad('b'); s.idle(); assert.equal(last(), 0, 'not in the queue again yet'); s.a.searchState({ on: true }); assert.equal(last(), 8);
  s.a.searchState({ on: false }); assert.equal(last(), 0);
  s.done();
});
test('the server ended the search: the row offers Start search and says why', () => {
  const s = open();
  s.a.searchState({ on: false, stopped: 'You did not answer the match offer' });
  s.a.practiceTick(s.t); s.a.practicePad('menu'); select(s, 'Start search');
  assert.match(s.t.pm.view().lines[0], /did not answer/);
  s.a.practicePad('a'); s.idle(); assert.deepEqual(s.runs(), [true, false, true]);
  s.done();
});
test('leaving Practice stops the search; another fighter or stage keeps it wanted', async () => {
  const s = open();
  s.a.practiceLeave(s.t); assert.deepEqual(s.runs(), [true, false]);
  const c = open(); let again = null; c.a.openTraining = async (setup, t) => { again = [setup, t.search]; };
  await c.a.practiceChange(c.t, { stage: 'STG001' });
  assert.deepEqual(c.runs(), [true, false]); assert.equal(again[0].stage, 'STG001'); assert.deepEqual(again[1], { ladder: 'purist', on: true, run: false });
  s.done(); c.done();
});
test('a search leaves out fighters the ranked mode does not allow; plain Practice has them and no search row', () => {
  const p = open('purist'), n = open('nhb'), plain = open(null), has = s => s.t.pm.fighters.some(f => f.id === 'inferno');
  assert.equal(has(p), false); assert.equal(has(n), true); assert.equal(has(plain), true);
  assert.ok(!plain.t.pm.view().items.some(i => /search/i.test(i.label))); assert.deepEqual(plain.runs(), []);
  [p, n, plain].forEach(s => s.done());
});
test('the longest page still fits the DLL (14 rows)', () => {
  const m = new PracticeMenu({ fighters: [], stages: [], cur: SETUP }); m.search = { on: true };
  assert.ok(m.view().items.length <= 14); assert.equal(m.view().items[1].label, 'Stop search');
});
