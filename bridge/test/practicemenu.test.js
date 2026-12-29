// SPDX-License-Identifier: MIT
// The Practice menu's state machine (src/practicemenu.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PracticeMenu, practiceDefaults, practiceSetup, practiceKept, practiceRestore, parsePmState } from '../src/practicemenu.js';

const make = () => new PracticeMenu({ fighters: [{ id: 'mitsurugi', name: 'Mitsurugi' }, { id: 'kilik', name: 'Kilik' }, { id: 'ivy', name: 'Ivy' }],
  stages: [{ code: 'STG001', name: 'One' }, { code: 'STG003', name: 'Three' }], cur: { left: 'mitsurugi', right: 'kilik', stage: 'STG003' } });
const press = (m, ...b) => { let r; for (const x of b) r = m.input(x); return r; };
const goto = (m, page, label) => { while (m.view().tabs[m.view().tab] !== page) m.input('rb'); while (!m.view().items.find(i => i.sel).label.startsWith(label)) m.input('down'); };

test('every page fits the DLL: at most 12 rows, 6 tabs, one selected row, a help line', () => {
  const m = make();
  for (let p = 0; p < 5; p++, m.input('rb')) for (const mode of [0, 1, 2, 3]) {
    m.values.mode = mode;
    const v = m.view();
    assert.ok(v.items.length <= 12, v.tabs[p]); assert.equal(v.items.filter(i => i.sel).length, 1); assert.ok(v.lines[0]); assert.equal(v.tab, p);
    assert.ok(Buffer.byteLength(JSON.stringify(v)) < 4000);
  }
});
test('the ranked search page is never opened', () => {
  const m = make(), seen = [];
  for (let p = 0; p < 5; p++, m.input('rb')) for (const mode of [0, 1, 2, 3]) { m.values.mode = mode; for (const id of m.entries()) if (!['mode'].includes(id)) { const r = m._act ? (() => { try { return m._act(id); } catch { return { cmds: [] }; } })() : {}; m.list = null; seen.push(...(r.cmds ?? [])); } }
  assert.ok(seen.some(c => /^open 0 commandList$/.test(c))); assert.ok(!seen.some(c => /^(open|run) 2 /.test(c)));
});
test('left and right change a value and wrap; the command goes to the right store', () => {
  const m = make();
  goto(m, 'Dummy', 'Mode');
  assert.deepEqual(m.input('right').cmds, ['set t ELuxBattleTrainingMode 1', 'apply']);
  assert.ok(m.view().items.some(i => i.label === 'Level' && i.hint === 'Normal'));
  assert.deepEqual(press(m, 'left', 'left').cmds, ['set t ELuxBattleTrainingMode 3', 'apply']);
  m.input('right');
  goto(m, 'Dummy', 'Settings slot'); m.input('right');
  goto(m, 'Dummy', 'Ukemi');
  assert.deepEqual(m.input('right').cmds, ['set 2 ukemiType 1', 'apply']);
  assert.equal(m.values.slots[0].ukemi, 0);
  goto(m, 'Display', 'Damage');
  assert.deepEqual(m.input('right').cmds, ['set t displayDamageInfo false', 'apply']);
});
test("the game's own lists, reset, exit and resume", () => {
  const m = make();
  goto(m, 'Training', 'Move list'); assert.deepEqual(m.input('a'), { cmds: ['open 0 commandList'], list: true });
  goto(m, 'Training', 'Controls'); assert.deepEqual(m.input('a').cmds, ['open 0 controllerSetting']);
  goto(m, 'Training', 'Reset positions'); assert.deepEqual(m.input('a').action, { do: 'reset' });
  goto(m, 'Training', 'Exit'); assert.deepEqual(m.input('a').action, { do: 'exit' });
  assert.deepEqual(m.input('b').action, { do: 'resume' }); assert.deepEqual(m.input('menu').action, { do: 'resume' });
  m.game.replay = 0; goto(m, 'Training', 'Instant'); assert.deepEqual(m.input('a'), { cmds: [] });
});
test('picking a fighter or a stage starts Practice again with it; the current one changes nothing', () => {
  const m = make();
  goto(m, 'Training', "Dummy's fighter"); m.input('a');
  assert.equal(m.view().items.find(i => i.mark).label, 'Kilik');
  assert.deepEqual(press(m, 'down', 'a').action, { do: 'change', right: 'ivy' });
  goto(m, 'Training', 'Stage'); m.input('a');
  assert.deepEqual(m.input('a'), { cmds: [] });
  m.input('a'); m.input('b'); assert.equal(m.view().title, 'PRACTICE'); assert.ok(m.view().items.find(i => i.sel).label === 'Stage');
});
test('settings survive a new battle: all of them are sent, and kept in the launcher\'s file except the mode', () => {
  const v = practiceDefaults(), all = practiceSetup(v);
  assert.equal(all.at(-1), 'apply');
  for (const c of ['set t position.areaSetting 0', 'set t ELuxBattleLifeType.P1 1', 'set 3 counterType 0']) assert.ok(all.includes(c), c);
  v.area = 2; v.dInput = false; v.slots[2].counter = 1;
  assert.ok(practiceSetup(v).includes('set 3 counterType 1'));
  const back = kept => practiceRestore(practiceDefaults(), JSON.parse(JSON.stringify(kept)));
  assert.deepEqual(back(practiceKept({ ...v, mode: 2 })), v);
  assert.deepEqual(back({ area: 'x', side: 9, slots: [null, 5] }), practiceDefaults());
  const m = make(); goto(m, 'Gauges', 'Your health'); m.input('right');
  goto(m, 'Training', 'Reset all'); const r = m.input('a');
  assert.ok(r.cmds.includes('set t ELuxBattleLifeType.P1 1') && r.cmds.at(-1) === 'apply');
  assert.deepEqual(m.values, practiceDefaults());
});
test('parsePmState', () => {
  assert.deepEqual(parsePmState('seq=4 state=list m1=12 m2=0 replay=1\n'), { seq: 4, state: 'list', m1: 12, m2: 0, replay: 1 });
  assert.equal(parsePmState(''), null);
});

test('record and play start the game\'s recorder and close the menu', () => {
  const v = practiceDefaults(); v.mode = 2;
  const m = new PracticeMenu({ fighters: [], stages: [], cur: {}, values: v });
  m.input('rb'); m.input('down'); m.input('down');
  assert.deepEqual(m.input('a'), { cmds: ['record'], action: { do: 'run' } });
  m.input('down');
  assert.deepEqual(m.input('a'), { cmds: ['play'], action: { do: 'run' } });
});
