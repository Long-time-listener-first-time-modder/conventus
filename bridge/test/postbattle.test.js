import test from 'node:test';
import assert from 'node:assert/strict';
import { PostBattle, OVERLAY_MS } from '../src/postbattle.js';

const stages = [{ code: 'STG001', name: 'One' }, { code: 'STG002', name: 'Two' }, { code: 'STG003', name: 'Three' }];
const fighters = [{ id: 'sophitia', name: 'Sophitia' }, { id: 'astaroth', name: 'Astaroth' }, { id: 'kilik', name: 'Kilik' }];
// the two PCs of one match: A is side 1 (Sophitia), B side 2 (Astaroth)
function pair(now = 1000) {
  const a = new PostBattle({ side: 1, now, stage: 'STG001', chars: { me: 'sophitia', opp: 'astaroth' }, stages, fighters, won: true });
  const b = new PostBattle({ side: 2, now, stage: 'STG001', chars: { me: 'astaroth', opp: 'sophitia' }, stages, fighters, won: false });
  return { a, b };
}
// deliver every peer message of r to pb (and their answers back to src), like the UDP link does
function send(r, pb, src) { for (const m of r.toPeer) { const back = pb.peer(m); if (src) send(back, src, pb); } return pb.done; }
const press = (pb, ...btns) => { let r; for (const b of btns) r = pb.input(b); return r; };

test('both pick Rematch -> rematch on both PCs', () => {
  const { a, b } = pair();
  send(press(a, 'a'), b, a);
  assert.equal(a.done, null);
  assert.match(b.view().lines.join('|'), /Opponent wants a rematch/);
  send(press(b, 'a'), a, b);
  assert.deepEqual(a.done, { result: 'rematch' });
  assert.deepEqual(b.done, { result: 'rematch' });
});

test('OK with nothing changed counts as Rematch', () => {
  const { a, b } = pair();
  send(press(a, 'left', 'a'), b, a);         // left from Rematch wraps to OK
  send(press(b, 'a'), a, b);               // b: Rematch
  assert.deepEqual(a.done, { result: 'rematch' });
});

test('a character change clears both readies; both OK -> change with the new setup', () => {
  const { a, b } = pair();
  send(press(a, 'a'), b, a);                                  // a ready (rematch)
  send(press(b, 'right', 'right', 'a', 'down', 'a'), a, b);     // b: Character Select -> Kilik
  assert.equal(a.ready.me, null, 'a must confirm again');
  assert.equal(a.cur.opp, 'kilik');
  assert.ok(a.view().items[0].dim, 'Rematch is off while a change is pending');
  press(a, 'a');
  assert.equal(a.ready.me, null, 'Rematch does nothing while a change is pending');
  send(press(a, 'left', 'a'), b, a);                            // a: OK
  send(press(b, 'right', 'right', 'a'), a, b);                  // b: cursor 2 -> OK (index 4)
  assert.deepEqual(a.done, { result: 'change', setup: { stage: 'STG001', me: 'sophitia', opp: 'kilik' } });
  assert.deepEqual(b.done, { result: 'change', setup: { stage: 'STG001', me: 'kilik', opp: 'sophitia' } });
});

test('a ready for an older setup never counts (change crossing a ready on the wire)', () => {
  const { a, b } = pair();
  const ra = press(a, 'a');                                   // a ready on the original setup, not delivered yet
  send(press(b, 'right', 'a', 'down', 'a'), a, b);             // b changes the stage to STG002 (a gets it)
  send(ra, b);                                                // a's old ready arrives at b late
  send(press(b, 'left', 'left', 'a'), a, b);                      // b: OK on the new setup
  assert.equal(a.done, null);
  assert.equal(b.done, null);
});

test('Stage Select: the earlier opener owns it; a tie goes to side 1; the other cannot open it', () => {
  for (const [ta, tb, owner] of [[5, 9, 'a'], [9, 5, 'b'], [7, 7, 'a']]) {
    const { a, b } = pair();
    a.now = ta; b.now = tb;
    const ra = press(a, 'right', 'a'), rb = press(b, 'right', 'a');
    send(ra, b); send(rb, a);
    assert.equal(a.stageOwner, owner === 'a' ? 'me' : 'opp');
    assert.equal(b.stageOwner, owner === 'b' ? 'me' : 'opp');
    const loser = owner === 'a' ? b : a;
    assert.equal(loser.mode, 'main');
    assert.match(loser.view().lines.join('|'), /Opponent is choosing the stage/);
    press(loser, 'a');                                         // cursor on Stage Select: refused
    assert.equal(loser.mode, 'main');
  }
});

test('30 s countdown -> search (timeout) on both; hot under 10 s', () => {
  const { a, b } = pair(0);
  assert.equal(a.tick(0).view.timer, 30);
  assert.equal(a.tick(21_000).view.timerHot, true);
  const r = a.tick(OVERLAY_MS);
  assert.deepEqual(r.done, { result: 'search', reason: 'timeout' });
  send(r, b);
  assert.deepEqual(b.done, { result: 'search', reason: 'timeout' });
});

test('Return to Search on one side -> search on both (opponent reason on the other)', () => {
  const { a, b } = pair();
  send(press(a, 'right', 'right', 'right', 'a'), b);
  assert.deepEqual(a.done, { result: 'search', reason: 'self' });
  assert.deepEqual(b.done, { result: 'search', reason: 'opponent' });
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
  const rb = press(b, 'right', 'right', 'a', 'down', 'a');      // b changes its fighter - not delivered yet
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
  // a: the opponent's (stale) ready on the original setup, then Rematch -> a proposes the original setup
  a.peer({ t: 'pb', a: 'ready', v: a.key() });
  const ra = press(a, 'a');
  // b: changed its fighter, saw a (stale) ready on that setup from a, then OK -> b proposes the changed setup
  press(b, 'right', 'right', 'a', 'down', 'a');
  b.peer({ t: 'pb', a: 'ready', v: b.key() });
  const rb = press(b, 'right', 'right', 'a');
  assert.equal(a.done, null, 'not final before the other PC answers');
  assert.equal(b.done, null);
  send(ra, b, a); send(rb, a, b);                             // the two proposals cross on the wire
  assert.deepEqual(a.done, { result: 'rematch' });
  assert.deepEqual(b.done, { result: 'rematch' });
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

test('directions follow the screen: the main row moves with left/right, a list with up/down', () => {
  const { a } = pair();
  a.input('down'); a.input('up');
  assert.equal(a.view().items.findIndex(i => i.sel), 0, 'up/down do not move along the row');
  a.input('right');
  assert.equal(a.view().items.findIndex(i => i.sel), 1);
  a.input('a');                                   // Stage Select list
  const before = a.view().items.findIndex(i => i.sel);
  a.input('right');
  assert.equal(a.view().items.findIndex(i => i.sel), before, 'left/right do not move in a list');
  a.input('down');
  assert.equal(a.view().items.findIndex(i => i.sel), before + 1);
});
