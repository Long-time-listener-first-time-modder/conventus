// SPDX-License-Identifier: MIT
// Ranked search in Practice (docs/design/specs/2026-12-26-ranked-search-in-practice-design.md): the launcher's half.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { announcerLines, prepared, afterChange, lockMessage, stoppedReason } from '../../ui/ranked-practice.js';
import { selectSteps } from '../../ui/select-layout.js';
import { creationsAllowed } from '../../ui/creations-ui.js';

const anyone = () => 'kilik', stages = [{ code: 'STG003' }, { code: 'STG011_R' }];
const PICKS = { picks: { fighter: 'mitsurugi', stage: 'STG003' }, looks: { fighter: { color: 2, weapon: 1 } }, creations: {} };

test('ranked asks for the fighter and the stage; the dummy is the last one used', () => {
  assert.deepEqual(selectSteps('ranked').map(s => s.id), ['fighter', 'stage']);
  const p = prepared('purist', PICKS, { dummy: 'taki', anyone, stages });
  assert.deepEqual(p, { ladder: 'purist', left: 'mitsurugi', leftColor: 2, leftWeapon: 1, leftCreation: undefined, right: 'taki', stage: 'STG003', wish: 'STG003' });
  assert.equal(prepared('purist', PICKS, { dummy: null, anyone, stages }).right, 'kilik');
});
test('Random: a real fighter and stage for Practice, the match keeps the fighter and draws the stage', () => {
  const p = prepared('nhb', { picks: { fighter: 'random', stage: 'random' } }, { dummy: 'taki', anyone, stages, random: () => 0.9 });
  assert.equal(p.left, 'kilik'); assert.equal(p.stage, 'STG011_R'); assert.equal(p.wish, 'random');
});
test('what the Practice menu changed is what the match gets; the rest stays', () => {
  const p = prepared('purist', PICKS, { dummy: 'taki', anyone, stages });
  const f = afterChange(p, { left: 'ivy', right: 'taki', stage: 'STG003' });
  assert.equal(f.left, 'ivy'); assert.equal(f.leftColor, undefined); assert.equal(f.wish, 'STG003');
  const r = prepared('nhb', { picks: { fighter: 'random', stage: 'random' } }, { dummy: 'taki', anyone, stages, random: () => 0 });
  assert.equal(afterChange(r, { left: 'kilik', right: 'ivy', stage: 'STG003' }).wish, 'random', 'only the dummy changed');
  assert.equal(afterChange(r, { left: 'kilik', right: 'ivy', stage: 'STG011_R' }).wish, 'STG011_R');
  assert.equal(afterChange(p, { left: 'mitsurugi', right: 'ivy', stage: 'STG003' }).leftColor, 2);
});
test('the pick for the match carries the stage, and still offers to choose it for older servers', () => {
  const p = prepared('purist', PICKS, { dummy: 'taki', anyone, stages });
  assert.deepEqual(lockMessage('m1', p, ['amy'], true), { t: 'cs.lock', matchId: 'm1', charId: 'mitsurugi', owned: ['amy'], stages: true, ruins: true, stage: 'STG003', color: 2, weapon: 1 });
});
test('created fighters: No Holds Barred only, in the select before Practice too', () => {
  assert.equal(creationsAllowed({ mode: 'training', ladder: 'purist' }), false);
  assert.equal(creationsAllowed({ mode: 'training', ladder: 'nhb' }), true);
  assert.equal(creationsAllowed({ mode: 'training' }), true);
});
test('the announcer: left name, right name, stage; what has no recording is left out', () => {
  const voice = { names: { mitsurugi: 'a', ivy: 'b' }, stages: { STG011_R: 's' } };
  const st = { stage: 'STG011_R_V', players: [{ side: 2, char: 'ivy' }, { side: 1, char: 'mitsurugi' }] };
  assert.deepEqual(announcerLines(st, voice), ['a', 'b', 's']);
  assert.deepEqual(announcerLines({ stage: 'STG015', players: [{ side: 1, char: 'creation' }, { side: 2, char: 'ivy' }] }, voice), ['b']);
  assert.deepEqual(announcerLines(st, undefined), []);
});
test('why the server ended the search, for the Practice menu', () => {
  assert.match(stoppedReason({ code: 'cooldown', until: Date.UTC(2026, 0, 1, 12) }), /^Ranked search is locked until /);
  assert.equal(stoppedReason({ code: 'busy', message: 'Finish your match first.' }), 'Finish your match first.');
  assert.equal(stoppedReason({ code: 'slow_down', message: 'x' }), null, 'asked again a moment later');
});
test('the filters are in their own window, not on the Ranked page', () => {
  const html = fs.readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
  const page = html.slice(html.indexOf('id="screen-ranked"'), html.indexOf('<!-- OPTIONS -->'));
  assert.doesNotMatch(page, /data-filter=/);
  const dlg = html.slice(html.indexOf('id="filters-dialog"')); const d = dlg.slice(0, dlg.indexOf('</dialog>'));
  assert.equal(d.match(/data-filter=/g).length, 4); assert.match(d, /id="rf-ok"/); assert.match(d, /id="rf-cancel"/);
});
