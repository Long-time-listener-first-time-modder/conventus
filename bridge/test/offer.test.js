// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { Offer } from '../src/offer.js';

const opponent = { username: 'Kilik_Main', rank: 'Knight II', shownBadges: ['tier:Knight', 'wins100'], reliability: 98 };
const mk = (o = {}) => new Offer({ now: 1000, deadline: 16000, opponent, ping: 48, bars: 3, ctypes: { me: 'wired', opp: 'wifi' }, ...o });

test('view at start: title, 15 s timer, cursor on Accept', () => {
  const v = mk().view();
  assert.equal(v.title, 'MATCH FOUND');
  assert.equal(v.timer, 15);
  assert.deepEqual(v.items.map(i => [i.label, i.sel]), [['Accept', true], ['Decline', false]]);
});

test('connection line: ping, bars as |, both connection types', () => {
  const v = mk().view();
  assert.equal(v.lines[0], 'Kilik_Main   Knight II   [Knight] [100 Wins]');
  assert.equal(v.lines[1], 'Reliability 98%');
  assert.equal(v.lines[2], 'Ping 48 ms   |||   You: Wired   Them: Wi-Fi');
});

test('A on Accept answers yes; down then A answers no', () => {
  assert.deepEqual(mk().input('a'), { answer: true });
  const o = mk();
  assert.deepEqual(o.input('right'), {});
  assert.deepEqual(o.input('a'), { answer: false });
});

test('after an answer input does nothing and the view says so', () => {
  const o = mk();
  o.input('a');
  assert.deepEqual(o.input('down'), {});
  assert.deepEqual(o.input('a'), {});
  assert.ok(o.view().lines.includes('Waiting for opponent...'));
  assert.equal(o.view().items.length, 0);
});

test('timer counts down with tick and stops at 0; no reliability yet -> "New player"', () => {
  const o = mk({ opponent: { ...opponent, reliability: null, shownBadges: [] } });
  o.tick(11_500);
  assert.equal(o.view().timer, 5);
  assert.equal(o.view().timerHot, true);
  o.tick(99_000);
  assert.equal(o.view().timer, 0);
  assert.equal(o.view().lines[1], 'Reliability: new player');
  assert.equal(o.view().lines[0], 'Kilik_Main   Knight II');
});

test('Agent: offer shows the overlay, A sends the answer to the UI, offer-end hides it', async () => {
  const { Agent } = await import('../src/agent.js');
  const views = [], ui = [];
  const fake = Object.assign(Object.create(Agent.prototype), { match: null, offer: null, log() {}, sendView: v => views.push(v), toUi: o => ui.push(o) });
  fake.showOffer({ offerId: 'O1', opponent, ping: 48, bars: 3, ctypes: { me: 'wired', opp: 'wifi' }, ms: 15000 });
  assert.equal(views.at(-1).title, 'MATCH FOUND');
  fake.overlayPad('a');
  assert.deepEqual(ui, [{ t: 'offer-answer', offerId: 'O1', accept: true }]);
  assert.ok(views.at(-1).lines.includes('Waiting for opponent...'));
  fake.hideOffer('O1');
  assert.equal(views.at(-1), null);
  assert.equal(fake.offer, null);
});

test('an answer given in the launcher locks the in-game overlay (no second, different answer)', async () => {
  const { Agent } = await import('../src/agent.js');
  const views = [], ui = [];
  const fake = Object.assign(Object.create(Agent.prototype), { match: null, offer: null, log() {}, sendView: v => views.push(v), toUi: o => ui.push(o) });
  fake.showOffer({ offerId: 'O2', opponent, ping: 48, bars: 3, ctypes: { me: 'wired', opp: 'wifi' }, ms: 15000 });
  await fake.onUi({ t: 'offer-answered', offerId: 'O2', accept: true });
  fake.overlayPad('down'); fake.overlayPad('a');
  assert.deepEqual(ui, [], 'no answer from the overlay after the launcher answered');
  assert.ok(views.at(-1).lines.includes('Waiting for opponent...'));
  fake.hideOffer();
});

test('Agent: an offer leaves a hidden game hidden (the launcher shows it); a game on screen gets the overlay', async () => {
  const { Agent } = await import('../src/agent.js');
  const run = windowState => {
    const views = [], windows = [];
    const fake = Object.assign(Object.create(Agent.prototype), { match: null, offer: null, windowControl: true, windowState,
      log() {}, sendView: v => views.push(v), toUi() {}, setWindow(s) { this.windowState = s; windows.push(s); } });
    fake.showOffer({ offerId: 'O3', opponent, ping: 1, bars: 4, ctypes: { me: 'wired', opp: 'wired' }, ms: 15000 });
    const shown = views.filter(Boolean).length;
    fake.hideOffer('O3');
    return { windows, shown };
  };
  assert.deepEqual(run('hide'), { windows: [], shown: 0 });      // on its main menu behind the launcher
  assert.deepEqual(run('show'), { windows: ['show'], shown: 1 }); // the player is in Practice
});

test('the offer buttons sit in a row: left/right move, up/down do nothing', () => {
  const o = mk();
  o.input('up'); o.input('down');
  assert.equal(o.view().items[0].sel, true, 'up/down leave Accept selected');
  o.input('right');
  assert.equal(o.view().items[1].sel, true);
  o.input('left');
  assert.equal(o.view().items[0].sel, true);
});
