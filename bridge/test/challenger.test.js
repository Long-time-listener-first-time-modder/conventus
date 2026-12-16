// "A NEW CHALLENGER APPROACHES" (ui/burn.js), the VS screen's fire (ui/vs-fire.js + style.css) and their sound (ui/sfx.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BURN, burnField, burnAt, burnPhase, createBurn } from '../../ui/burn.js';
import { VS_FIRE, flarePlan, createVsFire } from '../../ui/vs-fire.js';
import { createSfx, SFX_NAMES } from '../../ui/sfx.js';
import { TOKENS } from '../../ui/themes.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const css = read('ui/style.css'), app = read('ui/app.js'), html = read('ui/index.html');

// ---------- a stand-in page: just enough DOM for the two canvases, with a hand-cranked clock ----------
function fakePage(t, { lowfx = false, reduced = false } = {}) {
  const page = { now: 0, raf: null, canvases: [], listeners: {}, pads: [] };
  const g = new Proxy({}, { get: (o, k) => o[k] ?? (k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })
    : k === 'measureText' ? () => ({ width: 100 }) : /Gradient$/.test(String(k)) ? () => ({ addColorStop() {} }) : () => {}), set: (o, k, v) => (o[k] = v, true) });
  const canvas = () => ({ getContext: () => g, setAttribute() {}, remove() { page.canvases.splice(page.canvases.indexOf(this), 1); },
    getBoundingClientRect: () => ({ width: 1600, height: 900 }), offsetWidth: 1600 });
  const put = c => page.canvases.push(c);
  const globals = {
    document: { createElement: canvas, querySelector: () => null, body: { classList: { contains: c => c === 'lowfx' && lowfx }, append: put } },
    matchMedia: () => ({ matches: reduced }), getComputedStyle: () => ({ fontFamily: 'serif' }), innerWidth: 1600, innerHeight: 900,
    requestAnimationFrame: f => { page.raf = f; return 1; }, cancelAnimationFrame: () => { page.raf = null; },
    addEventListener: (ev, f, o) => { page.listeners[ev] = { f, o }; }, removeEventListener: ev => { delete page.listeners[ev]; },
    navigator: { getGamepads: () => page.pads },
  };
  const was = Object.fromEntries(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  t.mock.method(performance, 'now', () => page.now);
  t.after(() => { for (const k in was) was[k] ? Object.defineProperty(globalThis, k, was[k]) : delete globalThis[k]; });
  page.screen = { hidden: false, append: put, querySelector: s => ({ offsetParent: page.screen, offsetLeft: s.endsWith('p1') ? 0 : 900, offsetTop: 0, offsetWidth: 700, offsetHeight: 800 }) };
  /** runs frames every 20 ms until `ms` */
  page.until = ms => { for (; page.now <= ms && page.raf; page.now += 20) { const f = page.raf; page.raf = null; f(page.now); } };
  return page;
}

// ---------- the burn ----------
test('burn: the bottom catches fire first, the top last, on a ragged line, the same every time', () => {
  const w = 80, h = 60, f = burnField(w, h), row = y => [...f.slice(y * w, (y + 1) * w)];
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(f.every(v => v >= 0 && v <= 1));
  assert.ok(mean(row(h - 1)) < mean(row(h / 2)) && mean(row(h / 2)) < mean(row(0)));
  assert.ok(Math.max(...row(h / 2)) - Math.min(...row(h / 2)) > 0.05, 'ragged, not a straight line');
  assert.deepEqual(burnField(w, h), f);
});

test('burn: whole banner, then a charred rim, then the glowing edge, then nothing', () => {
  const at = d => burnAt(0.5 + d, 0.5);
  assert.deepEqual(at(0.4), { keep: 1, char: 0, glow: 0 });
  const rim = at(0.06); assert.equal(rim.keep, 1); assert.ok(rim.char > 0.3); assert.equal(rim.glow, 0);
  assert.equal(at(0).glow, 1);
  assert.equal(at(-0.1).keep, 0); assert.equal(at(-0.1).glow, 0);
});

test('burn: slams in, holds, burns, gone at 2.4 s; a press burns it sooner', () => {
  assert.equal(BURN.total, 2400);
  assert.equal(burnPhase(0).slam, 0); assert.equal(burnPhase(BURN.slam).slam, 1);
  assert.equal(burnPhase(BURN.hold).burning, false); assert.equal(burnPhase(BURN.hold + 50).burning, true);
  assert.equal(burnPhase(2390).done, false); assert.equal(burnPhase(2400).done, true);
  assert.ok(burnAt(0, burnPhase(BURN.hold).front).keep === 1, 'nothing missing before the fire');
  assert.ok(burnAt(1, burnPhase(2400).front).keep === 0 && burnAt(1, burnPhase(2400).front).glow === 0, 'nothing left after it');
  for (const early of [100, 1500]) {
    assert.equal(burnPhase(early + BURN.early, early).done, true);
    let last = -1; for (let t = 0; t < 2400; t += 10) { const f = burnPhase(t, t < early ? null : early).front; assert.ok(f >= last, `never goes back (${t})`); last = f; }
  }
});

test('burn: runs once over the page, says when the fire starts, and cleans up after itself', t => {
  const p = fakePage(t), b = createBurn(); let fires = 0;
  assert.equal(b.play({ onFire: () => fires++ }), true);
  assert.equal(p.canvases.length, 1);
  p.until(800); assert.equal(fires, 0);
  p.until(2300); assert.equal(fires, 1); assert.equal(p.canvases.length, 1);
  p.until(2500); assert.equal(p.canvases.length, 0); assert.deepEqual(p.listeners, {}); assert.equal(fires, 1);
});

test('burn: a key or a pad press hurries it and is only listened to, never taken', t => {
  for (const how of ['key', 'pad']) {
    const p = fakePage(t), b = createBurn();
    b.play(); p.until(300);
    if (how === 'key') {
      assert.equal(p.listeners.keydown.o.passive, true);
      p.listeners.keydown.f({ preventDefault: () => assert.fail('taken'), stopPropagation: () => assert.fail('taken'), stopImmediatePropagation: () => assert.fail('taken') });
    } else p.pads = [null, { buttons: [{ pressed: true }] }];
    p.until(1100); assert.equal(p.canvases.length, 0, how);
  }
});

test('burn: a button already held when it starts does not count as a press', t => {
  const p = fakePage(t), b = createBurn(); p.pads = [{ buttons: [{ pressed: true }] }];
  b.play(); p.until(2000); assert.equal(p.canvases.length, 1);
  b.stop(); assert.equal(p.canvases.length, 0);
});

test('burn: gone as soon as character select is left; a second match starts it over', t => {
  const p = fakePage(t), b = createBurn(); let on = true;
  b.play({ alive: () => on }); b.play({ alive: () => on }); assert.equal(p.canvases.length, 1);
  p.until(400); on = false; p.until(440); assert.equal(p.canvases.length, 0);
});

test('burn and VS fire: not shown with reduced motion or software rendering', t => {
  for (const o of [{ lowfx: true }, { reduced: true }]) {
    const p = fakePage(t, o);
    assert.equal(createBurn().play(), false); assert.equal(createVsFire(p.screen).play(), false);
    assert.equal(p.canvases.length, 0);
  }
});

test('burn: shown when a match is found, over character select, and the mouse goes through it', () => {
  const found = app.slice(app.indexOf("'mm.found'(m) {"), app.indexOf("'cs.state'(m) {"));
  assert.match(found, /go\('select'\);[\s\S]*burn\.play\(\{ alive: \(\) => S\.screen === 'select'/);
  assert.match(css, /\.burn \{[^}]*pointer-events: none;/);
  for (const f of ['burn.js', 'vs-fire.js']) assert.ok(html.includes(`<script type="module" src="${f}"></script>`), f);
});

// ---------- the VS screen ----------
test('VS: P1 at 120 ms, P2 at 420 ms, VS at 0.78 s, the same in the style sheet and the canvas', () => {
  assert.deepEqual([VS_FIRE.p1, VS_FIRE.p2, VS_FIRE.vs], [120, 420, 780]);
  const own = 'body:not\\(\\.lowfx\\) #screen-match\\.vs-fiery\\.vs-in ';
  for (const s of ['p1', 'p2']) assert.match(css, new RegExp(`${own}\\.vs-side\\.${s} \\{[^}]*animation-delay: ${VS_FIRE[s]}ms;`));
  assert.match(css, new RegExp(`${own}\\.vs-mid \\{ animation: vs-slam \\.45s \\.78s`));
  assert.match(css, /\.vs-fire \{[^}]*pointer-events: none;/);
});

test('VS: the fire is for the VS screen before a match only, not for a new stage or fighter between fights', () => {
  const part = (a, b) => { const i = app.indexOf(a); assert.ok(i >= 0, a); return app.slice(i, app.indexOf(b, i)); };
  assert.match(part("'match.start'(m) {", '\n'), /renderVersus\(\{ fire: true \}\)/);
  const change = part("'match.rematched'(m) {", "'match.rematch_off'(m) {");
  assert.match(change, /renderVersus\(\);/); assert.doesNotMatch(change, /fire: true/);
  const vs = part('function renderVersus(', '\n}');
  assert.match(vs, /classList\.toggle\('vs-fiery', fire\)/);
  assert.match(vs, /if \(fire\) vsFire\.play\(/);
  // without the fire, the plain zoom-out: every burst-in rule asks for .vs-fiery
  for (const rule of css.match(/^body:not\(\.lowfx\) #screen-match.*$/gm)) assert.ok(rule.split('{')[0].split(',').every(s => s.includes('.vs-fiery.vs-in')), rule);
});

test('VS: the spectators\' screen keeps its old animation', () => {
  assert.match(css, /\.watch-vs\.vs-in \.versus \{ animation: vs-pull \.7s/);
  assert.match(css, /\.watch-vs\.vs-in \.vs-mid \{ animation: vs-slam \.45s \.45s/);
  assert.doesNotMatch(css, /\.watch-vs[^{]*\{[^}]*vs-burst/);
  assert.doesNotMatch(read('ui/watch.js'), /vs-fire\.js|burn\.js/);
});

test('VS: one flare per panel, at its time, then the canvas goes away', t => {
  const p = fakePage(t), f = createVsFire(p.screen), at = [];
  assert.equal(f.play({ onFlare: side => at.push([side, p.now]) }), true);
  p.until(3000);
  assert.deepEqual(at, [[1, 120], [2, 420]]); assert.equal(p.canvases.length, 0);
});

test('VS: flames rise, sparks fly towards the other fighter, all over within the flare', () => {
  for (const side of [1, 2]) {
    const plan = flarePlan(side), sparks = plan.filter(p => p.kind === 'spark'), flames = plan.filter(p => p.kind === 'flame');
    assert.ok(sparks.length > 30 && flames.length > 30);
    assert.ok(flames.every(p => p.vy < 0));
    const vx = sparks.reduce((a, p) => a + p.vx, 0); assert.ok(side === 1 ? vx > 0 : vx < 0);
    assert.ok(plan.every(p => p.delay + p.life <= VS_FIRE.flare));
  }
});

// ---------- the sound ----------
test('fire sound: synthesized (no audio file), not silent, not clipped, ends quiet; a theme can replace it', async () => {
  const played = [], rate = 8000;
  class Ctx {
    constructor() { this.sampleRate = rate; }
    createGain() { return { gain: {}, connect() {} }; }
    createBuffer(c, n) { const d = new Float32Array(n); return { length: n, getChannelData: () => d }; }
    createBufferSource() { const s = { playbackRate: {}, connect() {}, start() { played.push(s.buffer); } }; return s; }
    async decodeAudioData() { return { theme: true }; }
  }
  const s = createSfx({ on: true, volume: 60 }, { Ctx, fetchFn: async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }), now: () => 0 });
  assert.ok(SFX_NAMES.includes('fire'));
  await s.load(null); assert.equal(s.source('fire'), 'synth');
  assert.ok(s.play('fire', { force: true })); assert.ok(s.play('fire', { force: true }), 'the second panel\'s fire is not swallowed');
  const d = played[0].getChannelData(), peak = a => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(d.length > rate * 0.5); assert.ok(d.every(Number.isFinite));
  assert.ok(peak(d) > 0.1 && peak(d) <= 1); assert.ok(peak(d.slice(-rate * 0.02)) < 0.1);
  const tok = TOKENS.find(t => t.key === 'soundFire'); assert.deepEqual([tok.kind, tok.ext, tok.sfx], ['file', 'sound', 'fire']);
  await s.setOverrides({ fire: '/themes/x/fire.ogg' }); assert.equal(s.source('fire'), 'theme');
});

test('files with Windows line endings kept them', () => {
  for (const f of ['ui/app.js', 'ui/index.html', 'tools/make_theme_template.js']) assert.doesNotMatch(read(f), /[^\r]\n/, f);
});
