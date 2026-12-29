// SPDX-License-Identifier: MIT
// The closing screen (ui/goodbye.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FEET, FIGHTERS, createGoodbye, nextFighter } from '../../ui/goodbye.js';
import { ROSTER } from '../../server/src/roster.js';

test('goodbye: every fighter of the roster has a clip with a see-through background', () => {
  assert.deepEqual([...FIGHTERS].sort(), ROSTER.map(r => r.id).sort());
  for (const id of FIGHTERS) {
    const b = fs.readFileSync(new URL(`../../ui/goodbye/${id}.webm`, import.meta.url));
    assert.equal(b.readUInt32BE(0), 0x1A45DFA3, id + ': WebM'); assert.ok(b.subarray(0, 4096).includes(Buffer.from([0x53, 0xC0, 0x81, 0x01])), id + ': alpha');
    assert.ok(b.length < 6 << 20, id + ' is small');
    assert.ok(FEET[id] >= 0 && FEET[id] <= 54, id + ': stands on their feet, and the clip stays on the screen');
  }
});

test('goodbye: 2B drops in from above the screen, so she comes on without a fade', () => {
  const b = fs.readFileSync(new URL('../../ui/goodbye/2b.webm', import.meta.url)), at = b.indexOf(Buffer.from([0xBA, 0x82])), h = b.readUInt16BE(at + 2);
  assert.ok(h - FEET['2b'] >= 1080 * .95, 'the clip reaches the top of the screen: ' + h);
  assert.match(fs.readFileSync(new URL('../../ui/style.css', import.meta.url), 'utf8'), /\.goodbye video\.on\[data-fighter="2b"\] \{ transition: none; \}/);
});

test('goodbye: random fighters, each one once before any comes again, from one exit to the next', () => {
  const m = new Map(), store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  let last = null;
  for (let round = 0; round < 3; round++) {
    const seen = [];
    for (let i = 0; i < FIGHTERS.length; i++) { const f = nextFighter(store); assert.notEqual(f, last, 'not the same twice in a row'); seen.push(last = f); }
    assert.deepEqual(seen.sort(), [...FIGHTERS].sort());
  }
  const p = nextFighter(store, true); assert.equal(nextFighter(store, true), p, 'looking takes no one off the list'); assert.equal(nextFighter(store), p);
  m.set('sc6.goodbyeNext', '{broken'); assert.ok(FIGHTERS.includes(nextFighter(store)));
  m.set('sc6.goodbyeNext', '["gone"]'); assert.ok(FIGHTERS.includes(nextFighter(store)));
});

test('goodbye: a pose plays once, then the next fighter fades in while it fades out', async () => {
  const made = [], el = tag => { const l = {}, c = new Set(), e = { tag, dataset: {}, style: { setProperty() {} }, kids: [], classList: { add: x => c.add(x), remove: x => c.delete(x), has: x => c.has(x) }, setAttribute() {}, addEventListener: (t, f) => (l[t] ??= []).push(f), fire: t => (l[t] ?? []).forEach(f => f()),
    append(...k) { this.kids.push(...k); }, prepend(...k) { this.kids.unshift(...k); }, remove() { e.gone = true; }, play() { e.played = true; return Promise.resolve(); }, currentTime: 0, duration: 3 }; made.push(e); return e; };
  const doc = { createElement: el, body: el('body') }, m = new Map(), store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  const oldFetch = globalThis.fetch; globalThis.fetch = async () => ({ ok: true, blob: async () => new Blob(['x']) });
  try {
    let said = 0; const g = createGoodbye({ music: { farewell() {}, fadeOut() {} }, say: () => said++, store, doc }), clips = () => made.filter(e => e.tag === 'video'), tick = () => new Promise(r => setTimeout(r, 20));
    g.prepare(); await tick(); assert.equal(clips().length, 1); g.show(); await tick();
    const [a, b] = clips(); assert.ok(a.played && a.classList.has('on') && !a.loop); assert.ok(b && !b.played, 'the next one is loaded and waits');
    a.currentTime = 1; a.fire('timeupdate'); assert.ok(!b.played); a.currentTime = 2.6; a.fire('timeupdate'); await tick();
    assert.ok(b.played && b.classList.has('on') && !a.classList.has('on')); assert.notEqual(a.dataset.fighter, b.dataset.fighter);
    a.fire('ended'); await tick(); assert.equal(clips().length, 3, 'one more waits, and the end of the old one changes nothing'); assert.equal(said, 1);
    assert.equal(nextFighter(store), clips()[2].dataset.fighter, 'who was loaded but not shown comes first at the next exit');
  } finally { globalThis.fetch = oldFetch; }
});
