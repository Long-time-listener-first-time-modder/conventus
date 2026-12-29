// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { PostBattle, OVERLAY_MS } from '../src/postbattle.js';

const stages = [{ code: 'STG001', name: 'One' }, { code: 'STG002', name: 'Two' }, { code: 'STG003', name: 'Three' }];
const fighters = [{ id: 'sophitia', name: 'Sophitia' }, { id: 'astaroth', name: 'Astaroth' }, { id: 'kilik', name: 'Kilik' }];
// the two PCs of one match: A is side 1 (Sophitia), B side 2 (Astaroth)
// (A won the fight; draw = true: nobody won, as a fight without a winner reports to both)
function pair(now = 1000, draw = false) {
  const a = new PostBattle({ side: 1, now, stage: 'STG001', chars: { me: 'sophitia', opp: 'astaroth' }, stages, fighters, won: !draw, draw, guardMs: 0 });
  const b = new PostBattle({ side: 2, now, stage: 'STG001', chars: { me: 'astaroth', opp: 'sophitia' }, stages, fighters, won: false, draw, guardMs: 0 });
  return { a, b };
}
// deliver every peer message of r to pb (and their answers back to src), like the UDP link does
function send(r, pb, src) { for (const m of r.toPeer) { const back = pb.peer(m); if (src) send(back, src, pb); } return pb.done; }
const press = (pb, ...btns) => { let r; for (const b of btns) r = pb.input(b); return r; };

// main menu (top to bottom): 0 Rematch, 1 Change character, 2 Change stage, 3 Leave
test('both pick Rematch -> rematch on both PCs', () => {
  const { a, b } = pair();
  send(press(a, 'a'), b, a);
  assert.equal(a.done, null);
  assert.match(b.view().status, /Opponent wants a rematch/);
  send(press(b, 'a'), a, b);
  assert.deepEqual(a.done, { result: 'rematch' });
  assert.deepEqual(b.done, { result: 'rematch' });
});

test('main menu is vertical: up/down move the cursor (wrapping), left/right do nothing', () => {
  const { a } = pair();
  const sel = () => a.view().items.findIndex(i => i.sel);
  a.input('right'); a.input('left');
  assert.equal(sel(), 0);
  a.input('down'); assert.equal(sel(), 1);
  a.input('down'); a.input('down'); assert.equal(sel(), 3);
  a.input('down'); assert.equal(sel(), 0, 'wraps');
  a.input('up'); assert.equal(sel(), 3);
});

test('menu entries: labels, hints, a separator before Leave, no OK; total and score', () => {
  const { a } = pair();
  const v = a.view();
  assert.deepEqual(v.items.map(i => i.label), ['Rematch', 'Change character', 'Change stage', 'Leave']);
  assert.ok(v.items.every(i => /^[A-Z]/.test(i.hint)), 'every entry has a hint, in sentence case');
  assert.deepEqual(v.items.map(i => !!i.sep), [false, false, false, true]);
  assert.equal(v.total, 30);
  assert.equal(v.score, '');
});

test('picking a fighter makes me ready on the changed setup; both ready -> change', () => {
  const { a, b } = pair();
  const r = press(b, 'down', 'a', 'down', 'a');             // b: Change character -> Kilik
  assert.equal(b.ready.me, b.key(), 'the pick itself is the ready');
  assert.ok(r.toPeer.some(m => m.a === 'char') && r.toPeer.some(m => m.a === 'ready'));
  send(r, a, b);
  assert.equal(a.cur.opp, 'kilik');
  assert.match(a.view().status, /Opponent is ready/);
  assert.equal(a.view().items[0].label, 'Ready', 'first entry confirms the changed setup');
  assert.equal(a.view().items[0].hint, 'Start vs Kilik', 'the hint says what changes');
  send(press(a, 'a'), b, a);
  assert.deepEqual(a.done, { result: 'change', setup: { stage: 'STG001', me: 'sophitia', opp: 'kilik' } });
  assert.deepEqual(b.done, { result: 'change', setup: { stage: 'STG001', me: 'kilik', opp: 'sophitia' } });
});

test('picking a stage makes me ready on the changed setup', () => {
  const { a, b } = pair();
  send(press(b, 'down', 'down', 'a', 'down', 'a'), a, b);   // b (the loser): Change stage -> STG002
  assert.equal(b.cur.stage, 'STG002');
  assert.equal(b.ready.me, b.key());
  assert.equal(a.cur.stage, 'STG002');
  send(press(a, 'a'), b, a);                                // a: Ready
  assert.deepEqual(a.done, { result: 'change', setup: { stage: 'STG002', me: 'sophitia', opp: 'astaroth' } });
});

test('B in a list goes back without a change or a ready', () => {
  const { a } = pair();
  press(a, 'down', 'a', 'down', 'b');
  assert.equal(a.mode, 'main');
  assert.equal(a.cur.me, 'sophitia');
  assert.equal(a.ready.me, null);
  assert.equal(a.view().items.findIndex(i => i.sel), 1, 'cursor back on Change character');
});

test('B takes back my ready before a proposal (unready sent to the opponent)', () => {
  const { a, b } = pair();
  send(press(a, 'a'), b, a);
  assert.equal(b.ready.opp, b.key());
  const r = press(a, 'b');
  assert.equal(a.ready.me, null);
  assert.ok(r.toPeer.some(m => m.a === 'unready'));
  send(r, b, a);
  assert.equal(b.ready.opp, null);
});

test('opponent changes fighter after I readied: my ready is cleared and the menu says so', () => {
  const { a, b } = pair();
  send(press(a, 'a'), b, a);                                // a: Rematch
  send(press(b, 'down', 'a', 'down', 'a'), a, b);           // b: Kilik (ready on the new setup)
  assert.equal(a.ready.me, null);
  assert.match(a.view().status, /Opponent changed fighter/);
  assert.equal(a.view().items[0].label, 'Ready');
});

test('a ready for an older setup never counts (change crossing a ready on the wire)', () => {
  const { a, b } = pair();
  const ra = press(a, 'a');                                   // a ready on the original setup, not delivered yet
  const rb = press(b, 'down', 'down', 'a', 'down', 'a');      // b changes the stage to STG002 (ready on it)
  send(rb, a);
  send(ra, b);                                                // a's old ready arrives at b late
  assert.equal(a.done, null);
  assert.equal(b.done, null);
});

test('losers\' choice: only the loser can change the stage; the winner sees who picks', () => {
  const { a, b } = pair();
  const v = a.view();
  assert.ok(v.items[2].dim);
  assert.match(v.items[2].hint, /Loser picks the stage/);
  const r = press(a, 'down', 'down', 'a');                    // the winner on Change stage: refused
  assert.equal(a.mode, 'main');
  assert.equal(a.stageOwner, null);
  assert.deepEqual(r.toPeer, []);
  b.peer({ t: 'pb', a: 'stage-open', ts: 1 });                // a winner's open / pick from the wire counts for nothing
  b.peer({ t: 'pb', a: 'stage', v: 'STG003', ts: 2 });
  assert.equal(b.stageOwner, null);
  assert.equal(b.cur.stage, 'STG001');
  assert.ok(!b.view().items[2].dim);
  send(press(b, 'down', 'down', 'a'), a, b);                  // the loser opens it as usual
  assert.equal(b.mode, 'stage');
  assert.equal(a.stageOwner, 'opp');
});

test('Change stage (draw): the earlier opener owns it; a tie goes to side 1; the other cannot open it', () => {
  for (const [ta, tb, owner] of [[5, 9, 'a'], [9, 5, 'b'], [7, 7, 'a']]) {
    const { a, b } = pair(1000, true);
    a.now = ta; b.now = tb;
    const ra = press(a, 'down', 'down', 'a'), rb = press(b, 'down', 'down', 'a');
    send(ra, b); send(rb, a);
    assert.equal(a.stageOwner, owner === 'a' ? 'me' : 'opp');
    assert.equal(b.stageOwner, owner === 'b' ? 'me' : 'opp');
    const loser = owner === 'a' ? b : a;
    assert.equal(loser.mode, 'main');
    assert.match(loser.view().status, /Opponent is choosing the stage/);
    assert.ok(loser.view().items[2].dim);
    press(loser, 'a');                                         // cursor on Change stage: refused
    assert.equal(loser.mode, 'main');
  }
});

test('30 s countdown -> search (timeout) on both; hot under 10 s', () => {
  const { a, b } = pair(0);
  assert.equal(a.tick(0).view.timer, 30);
  assert.deepEqual([0, 1500, 29990, 31000].map(t => pair(0).a.tick(t).view.left), [30000, 28500, 10, 0]);   // the exact time left, for a bar that moves smoothly
  assert.equal(a.tick(21_000).view.timerHot, true);
  const r = a.tick(OVERLAY_MS);
  assert.deepEqual(r.done, { result: 'search', reason: 'timeout' });
  send(r, b);
  assert.deepEqual(b.done, { result: 'search', reason: 'timeout' });
});

test('Leave on one side -> search on both (opponent reason on the other)', () => {
  const { a, b } = pair();
  send(press(a, 'up', 'a'), b);
  assert.deepEqual(a.done, { result: 'search', reason: 'self' });
  assert.deepEqual(b.done, { result: 'search', reason: 'opponent' });
});

test('input guard: presses in the first 500 ms are ignored', () => {
  const a = new PostBattle({ side: 1, now: 1000, stage: 'STG001', chars: { me: 'sophitia', opp: 'astaroth' }, stages, fighters, won: true });
  a.input('a', 1200);
  assert.equal(a.ready.me, null, 'guarded');
  a.input('a', 1600);
  assert.equal(a.ready.me, a.key());
});

test('canRematch false: only Leave (with its label and note); A leaves', () => {
  const a = new PostBattle({ side: 1, now: 0, stage: 'STG001', chars: { me: 'sophitia', opp: 'astaroth' }, stages, fighters, won: true,
    guardMs: 0, canRematch: false, leaveHint: 'Back to the lobby', note: 'Next: Kael vs you' });
  const v = a.view();
  assert.deepEqual(v.items.map(i => i.label), ['Leave']);
  assert.equal(v.items[0].hint, 'Back to the lobby');
  assert.ok(v.lines.includes('Next: Kael vs you'));
  a.input('down'); a.input('a');
  assert.deepEqual(a.done, { result: 'search', reason: 'self' });
});

test('set score and options can arrive after opening (setOptions)', () => {
  const { a } = pair();
  a.setOptions({ set: { me: 1, opp: 0, ft: 3 }, leaveHint: 'Forfeit the set' });
  const v = a.view();
  assert.equal(v.score, 'Set 1-0  (first to 3)');
  assert.equal(v.items[3].hint, 'Forfeit the set');
  a.setOptions({ canRematch: false });
  assert.deepEqual(a.view().items.map(i => i.label), ['Leave']);
});

test('the outcome is decided once: a timeout after both picked Rematch changes nothing', () => {
  const { a, b } = pair(0);
  send(press(a, 'a'), b, a); send(press(b, 'a'), a, b);
  assert.deepEqual(a.tick(OVERLAY_MS + 1).done, { result: 'rematch' });
  assert.deepEqual(a.peer({ t: 'pb', a: 'search', v: 'self' }).done, { result: 'rematch' });
});

test('review #3: the PC that completes the pair commits; the other accepts the commit even after a local change', () => {
  const { a, b } = pair();
  send(press(b, 'a'), a);                                     // b ready on the original setup (a knows)
  const rb = press(b, 'down', 'a', 'down', 'a');              // b changes its fighter - not delivered yet
  const ra = press(a, 'a');                                   // a: Rematch -> a completes the pair
  assert.ok(ra.toPeer.some(m => m.a === 'commit'), 'a proposes its decision');
  send(rb, a);                                                // b's late change reaches a while a's proposal is out
  send(ra, b, a);                                             // b gets a's ready + commit, confirms; a decides
  assert.deepEqual(b.done, { result: 'rematch' });
  assert.deepEqual(a.done, { result: 'rematch' });
});

test('review #4: two stage picks crossing on the wire end on the same stage on both PCs (later pick wins)', () => {
  const { a, b } = pair();
  a.now = 100; b.now = 200;
  a.stageOwner = 'me'; a.mode = 'stage'; a.cursor = 1;        // both believe they own the list (contested open)
  b.stageOwner = 'me'; b.mode = 'stage'; b.cursor = 2;
  const ra = press(a, 'a'), rb = press(b, 'a');               // a picks STG002 at 100, b picks STG003 at 200
  send(ra, b); send(rb, a);
  assert.equal(a.cur.stage, 'STG003');
  assert.equal(b.cur.stage, 'STG003');
});

test('tie: both PCs decide at the same instant on different setups -> both end on side 1\'s decision', () => {
  const { a, b } = pair();
  a.peer({ t: 'pb', a: 'ready', v: a.key() });               // a: a stale ready on the original setup, then Rematch
  const ra = press(a, 'a');
  b.mode = 'chars'; b.cursor = 2;                             // b: changes its fighter to Kilik...
  b.peer({ t: 'pb', a: 'ready', v: `STG001|sophitia|kilik` }); // ...having seen a (stale) ready on that setup from a
  const rb = press(b, 'a');                                   // the pick is b's ready -> b proposes the changed setup
  assert.equal(a.done, null, 'not final before the other PC answers');
  assert.equal(b.done, null);
  send(ra, b, a); send(rb, a, b);                             // the two proposals cross on the wire
  assert.deepEqual(a.done, { result: 'rematch' });
  assert.deepEqual(b.done, { result: 'rematch' });
});

test('the menu gives each kind of information its own field: fighters with their state, stage, status, notes', () => {
  const { a, b } = pair();
  let v = a.view();
  assert.deepEqual([v.me, v.meReady, v.opp, v.oppReady, v.stage], ['Sophitia', false, 'Astaroth', false, stages.find(s => s.code === 'STG001').name]);
  assert.equal(v.status, 'Both players choose Rematch to fight again');
  assert.equal(v.act, false);
  send(press(a, 'a'), b);
  v = a.view();
  assert.deepEqual([v.meReady, v.oppReady, v.act], [true, false, false]);
  assert.match(v.status, /^Waiting for opponent/);
  v = b.view();
  assert.deepEqual([v.meReady, v.oppReady, v.act], [false, true, true], 'the other player is asked to act');
  a.setRankChange({ promoted: true, demoted: false, to: { name: 'Knight I' }, unlocked: [] });
  assert.ok(a.view().lines.includes('Promoted to Knight I'));
  assert.ok(!a.view().lines.some(l => /^(Stage|You):/.test(l)), 'the notes repeat nothing');
});

test('rank change line: promotion, demotion, new title', () => {
  const { a } = pair();
  a.setRankChange({ promoted: true, demoted: false, to: { name: 'Knight I' }, unlocked: [] });
  assert.ok(a.view().lines.includes('Promoted to Knight I'));
  a.setRankChange({ promoted: false, demoted: true, to: { name: 'Knight III' }, unlocked: [] });
  assert.ok(a.view().lines.includes('Down to Knight III'));
  a.setRankChange({ promoted: true, demoted: false, to: { name: 'Champion III' }, unlocked: ['tier:Champion', 'wins100'] });
  const lines = a.view().lines;
  assert.ok(lines.includes('Promoted to Champion III'));
  assert.ok(lines.includes('New title: Champion, 100 Wins'));
  a.setRankChange(null);
  assert.ok(!a.view().lines.some(l => /Promoted|Down to|New title/.test(l)));
});

test('Agent: a result the server did not count stays on screen with the reason, then the match ends', async () => {
  const { Agent } = await import('../src/agent.js');
  const views = [], ended = [];
  const m = { id: 'M1', timers: [], pb: {} };
  const fake = Object.assign(Object.create(Agent.prototype), { match: m, log() {}, sendView: v => views.push(v), end: why => { ended.push(why); fake.match = null; } });
  fake.endShown('Results did not agree. The match was not counted.', 300);
  assert.equal(views.at(-1).title, 'NOT COUNTED');
  assert.ok(views.at(-1).lines.includes('Results did not agree. The match was not counted.'));
  assert.deepEqual(ended, [], 'not ended at once');
  await new Promise(r => setTimeout(r, 450));
  assert.deepEqual(ended, ['ended by UI (shown: not counted)']);
});
