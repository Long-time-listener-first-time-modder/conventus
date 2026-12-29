// SPDX-License-Identifier: MIT
// "A NEW CHALLENGER APPROACHES" (ui/burn.js), the VS screen's clouds (ui/vs-clouds.js + style.css) and their sound (ui/sfx.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BURN, burnField, burnAt, burnPhase, createBurn } from '../../ui/burn.js';
import { VS_CLOUDS, BANKS, parted, moonlight, bankBox, createVsClouds } from '../../ui/vs-clouds.js';
import { visibleCentre, visibleTop, cutOff, nameEms } from '../../ui/vs-art.js';
import { createSfx, SFX_NAMES } from '../../ui/sfx.js';
import { creationVs } from '../../ui/creations-ui.js';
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
    Image: class { complete = true; naturalWidth = 1400; naturalHeight = 1080; },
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

test('burn and VS clouds: not shown with reduced motion or software rendering', t => {
  for (const o of [{ lowfx: true }, { reduced: true }]) {
    const p = fakePage(t, o);
    assert.equal(createBurn().play(), false); assert.equal(createVsClouds(p.screen).play(), false);
    assert.equal(p.canvases.length, 0);
  }
});

test('burn: shown when a match is found, over character select, and the mouse goes through it', () => {
  const found = app.slice(app.indexOf("'mm.found'(m) {"), app.indexOf("'cs.state'(m) {"));
  assert.match(found, /go\('select'\);[\s\S]*burn\.play\(\{ alive: \(\) => S\.screen === 'select'/);
  assert.match(css, /\.burn \{[^}]*pointer-events: none;/);
  for (const f of ['burn.js', 'vs-clouds.js']) assert.ok(html.includes(`<script type="module" src="${f}"></script>`), f);
});

// ---------- the VS screen ----------
test('VS: P1 at 420 ms, P2 at 640 ms, VS at 1.1 s, the same in the style sheet and the canvas', () => {
  assert.deepEqual([VS_CLOUDS.p1, VS_CLOUDS.p2, VS_CLOUDS.vs], [420, 640, 1100]);
  const own = 'body:not\\(\\.lowfx\\) #screen-match\\.vs-clouded\\.vs-in ';
  for (const s of ['p1', 'p2']) assert.match(css, new RegExp(`${own}\\.vs-side\\.${s} \\{[^}]*animation-delay: ${VS_CLOUDS[s]}ms;`));
  assert.match(css, new RegExp(`${own}\\.vs-mid \\{ animation: vs-moonrise 1\\.1s 1\\.1s`));
  assert.match(css, /\.vs-clouds \{[^}]*pointer-events: none;/);
});

test('VS: the clouds are for the VS screen before a match only, not for a new stage or fighter between fights', () => {
  const part = (a, b) => { const i = app.indexOf(a); assert.ok(i >= 0, a); return app.slice(i, app.indexOf(b, i)); };
  assert.match(part("'match.start'(m) {", '\n  },'), /renderVersus\(\{ clouds: true \}\)/);
  const change = part("'match.rematched'(m) {", "'match.rematch_off'(m) {");
  assert.match(change, /renderVersus\(\);/); assert.doesNotMatch(change, /clouds: true/);
  const vs = part('function renderVersus(', '\n}');
  assert.match(vs, /classList\.toggle\('vs-clouded', clouds\)/);
  assert.match(vs, /if \(clouds\) vsClouds\.play\(/);
  // without the clouds, the plain zoom-out: every rule of theirs asks for .vs-clouded
  for (const rule of css.match(/^body:not\(\.lowfx\) #screen-match.*$/gm)) assert.ok(rule.split('{')[0].split(',').every(s => s.includes('.vs-clouded.vs-in')), rule);
});

test('VS: gold names over the portraits, and the portraits and the VS mirrored in the wet floor', () => {
  assert.match(css, /\.vs-char \{[^}]*--n1: color-mix\(in srgb, var\(--t-title[^}]*--n2: var\(--t-title[^}]*background-clip: text;/);
  assert.match(css, /:is\(\.vs-char, \.vs-player\) \{ z-index: 4; \}/);
  assert.match(css, /\.vs-frame \{ -webkit-box-reflect: below 0 url\(wet-floor\.webp\); \}/);
  assert.match(css, /\.vs-mid \{ -webkit-box-reflect: below [^;]*linear-gradient/);
});

test('VS: the spectators\' screen keeps its old animation', () => {
  assert.match(css, /\.watch-vs\.vs-in \.versus \{ animation: vs-pull \.7s/);
  assert.match(css, /\.watch-vs\.vs-in \.vs-mid \{ animation: vs-slam \.45s \.45s/);
  assert.doesNotMatch(css, /\.watch-vs[^{]*\{[^}]*vs-emerge/);
  assert.doesNotMatch(read('ui/watch.js'), /vs-clouds\.js|burn\.js/);
});

test('VS: the wind blows once as they part, then the canvas goes away', t => {
  const p = fakePage(t), c = createVsClouds(p.screen), at = [];
  assert.equal(c.play({ onPart: () => at.push(p.now) }), true); assert.equal(p.canvases.length, 1);
  p.until(VS_CLOUDS.open + 100);
  assert.deepEqual(at, [VS_CLOUDS.part]); assert.equal(p.canvases.length, 0);
});

test('VS: closed at first on every screen shape, only ever opening, and all out of the picture at the end', () => {
  for (const [W, H] of [[1920, 1030], [1280, 670], [2560, 1030], [1024, 718], [3440, 1390]]) for (const b of BANKS) {
    const box = ms => bankBox(b, ms, W, H, 1400, 1080), first = box(0), last = box(VS_CLOUDS.open);
    assert.ok(first.y <= 0 && first.y + first.h >= H, `covers the height ${W}x${H}`);
    if (b.size === 1) assert.ok(first.x + 0.9 * first.h > W / 2, `meets the other one ${W}x${H}`);   // solid for 0.9 of its height
    assert.ok(last.x + last.w <= 0, `gone ${W}x${H}`);
  }
  for (const b of BANKS) for (let t = 0; t < VS_CLOUDS.open; t += 20) assert.ok(parted(t + 20, b.late) >= parted(t, b.late));
  assert.equal(moonlight(0), 0); assert.ok(moonlight(VS_CLOUDS.open) < 1e-9); assert.ok(moonlight(1400) > 0.9);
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

test('wind sound: synthesized, not silent, not clipped, starts and ends quiet', async () => {
  const played = [], rate = 48000;
  class Ctx {
    constructor() { this.sampleRate = rate; }
    createGain() { return { gain: {}, connect() {} }; }
    createBuffer(c, n) { const d = new Float32Array(n); return { length: n, getChannelData: () => d }; }
    createBufferSource() { const s = { playbackRate: {}, connect() {}, start() { played.push(s.buffer); } }; return s; }
  }
  const s = createSfx({ on: true, volume: 60 }, { Ctx, now: () => 0 });
  await s.load(null); assert.ok(s.play('wind', { force: true }));
  const d = played[0].getChannelData(), peak = a => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(d.length > rate * 2 && d.every(Number.isFinite)); assert.ok(peak(d) > 0.1 && peak(d) < 1, String(peak(d)));
  assert.ok(peak(d.slice(0, rate * 0.02)) < 0.05 && peak(d.slice(-rate * 0.02)) < 0.05);
});

test('files with Windows line endings kept them', () => {
  for (const f of ['ui/app.js', 'ui/index.html', 'tools/make_theme_template.js']) assert.doesNotMatch(read(f), /[^\r]\n/, f);
});

// ---------- the VS screen's layout ----------
test('VS: the middle of what is drawn in a portrait, not of the picture', () => {
  assert.equal(visibleCentre([0, 0, 0, 0], 4), 0.5);                         // nothing drawn: stays in the middle
  assert.equal(visibleCentre([255, 255, 255, 255], 4), 0.5);
  assert.equal(visibleCentre([255, 0, 0, 0, 255, 0, 0, 0], 4), 0.125);       // two rows, drawn at the left edge only
  const art = [0, 255, 255, 60], mirrored = [...art].reverse();
  assert.ok(Math.abs(visibleCentre(art, 4) + visibleCentre(mirrored, 4) - 1) < 1e-9);
});

test('VS: a picture cut off at the top, empty space over a fighter, and a long name', () => {
  assert.equal(visibleTop([0, 0, 0, 0, 0, 255, 0, 0], 2), 0.5); assert.equal(visibleTop([0, 0], 2), 0);
  assert.equal(cutOff([255, 255, 0, 0]), true); assert.equal(cutOff([0, 0, 0, 20]), false);
  assert.ok(nameEms('SEONG MI-NA') > nameEms('Seong Mi-na')); assert.equal(nameEms(''), 1);
});

test('VS: a created fighter shows its own picture, else the one its player sent, else its base fighter', () => {
  const roster = [{ id: 'seongmina', name: 'Seong Mi-na', gameId: 1 }], c = { name: 'Pink', style: 1, thumb: 'iVBO' };
  const list = [{ index: 2, name: 'Pink', style: 1, thumb: true }, { index: 5, name: 'Pink', style: 1, thumb: true }, { index: 6, name: 'Other', style: 1, thumb: true }];
  assert.deepEqual(creationVs({ creation: c }, roster, true, list, 5), { art: '/art/creation/5-full.png', base: 'seongmina' });
  assert.equal(creationVs({ creation: c }, roster, true, list, 6).art, '/art/creation/2-full.png');      // the pick is another one by now
  assert.equal(creationVs({ creation: c }, roster, false, list, 5).art, 'data:image/png;base64,iVBO');   // the opponent's, never one of mine
  assert.deepEqual(creationVs({ creation: { name: 'Pink', style: 1 } }, roster, false, list), { art: null, base: 'seongmina' });
  assert.deepEqual(creationVs({}, roster, false, list), { art: null, base: null });
});

test('VS: both sides are laid out alike, and the stage is behind the VS on both VS screens', () => {
  assert.match(css, /#screen-match \.vs-side, \.watch-vs \.vs-side \{[^}]*text-align: center; \}/);
  assert.doesNotMatch(css, /\.vs-side\.p[12] \{[^}]*text-align/);
  assert.equal(html.match(/<div class=\"frame vs-frame\"><div class=\"vs-art\" id=\"w?vs-p[12]-art\">/g).length, 4);
  assert.doesNotMatch(css, /\.vs-art \{[^}]*mask-image/);                    // no fade: faces at the top stay solid
  assert.match(html, /id="screen-match" hidden>\s*<div class="wvs-stage" id="vs-stage"/);
  assert.match(app, /renderVsStage\(\$\('#vs-stage'\), st\.stage\)/); assert.match(app, /renderVsStage\(\$\('#wvs-stage'\), lobbySpec\?\.stage\)/);
});
