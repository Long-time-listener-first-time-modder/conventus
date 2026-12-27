// "A NEW CHALLENGER APPROACHES" (ui/burn.js), the VS screen's fire (ui/vs-fire.js + style.css) and their sound (ui/sfx.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BURN, burnField, burnAt, burnPhase, createBurn } from '../../ui/burn.js';
import { CHAR, charAt, letterBurn } from '../../ui/vs-char.js';
import { VS_FIRE, flameHeight, smokeLevel, flarePlan, createVsFire } from '../../ui/vs-fire.js';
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
  assert.match(part("'match.start'(m) {", '\n  },'), /renderVersus\(\{ fire: true \}\)/);
  const change = part("'match.rematched'(m) {", "'match.rematch_off'(m) {");
  assert.match(change, /renderVersus\(\);/); assert.doesNotMatch(change, /fire: true/);
  const vs = part('function renderVersus(', '\n}');
  assert.match(vs, /classList\.toggle\('vs-fiery', fire\)/);
  assert.match(vs, /if \(fire\) vsFire\.play\(/);
  // without the fire, the plain zoom-out: every burst-in rule asks for .vs-fiery
  for (const rule of css.match(/^body:not\(\.lowfx\) #screen-match.*$/gm)) assert.ok(rule.split('{')[0].split(',').every(s => s.includes('.vs-fiery.vs-in')), rule);
});

test('VS: the burnt foot of a name: a thin dark edge, at the lower end of each letter', () => {
  for (let x = 0; x < CHAR.w; x += 0.013) {
    assert.equal(charAt(x, CHAR.line - 0.11)[3], 0);                          // white right above it
    for (let y = CHAR.line + 0.05; y < CHAR.h; y += 0.06) { const c = charAt(x, y); assert.equal(c[3], 1); assert.ok(Math.max(...c.slice(0, 3)) < 165, 'charcoal, not glowing'); }
  }
  const m = low => ({ fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20, actualBoundingBoxDescent: low });
  assert.ok(Math.abs(letterBurn(m(0), 100, 0.7) + CHAR.line - (0.8 - 0.035)) < 1e-9);   // 5 % of the height above the baseline
  assert.ok(Math.abs(letterBurn(m(20), 100, 0.7) - letterBurn(m(0), 100, 0.7) - 0.2) < 1e-9);   // a g burns at its tail
});

test('VS: the names come out of the fire red hot and cool to gold with a charred lower edge', () => {
  assert.match(css, /\.vs-char \{[^}]*--n1: color-mix\(in srgb, var\(--t-title[^}]*--n2: var\(--t-title/);
  assert.match(css, /\.vs-char i \{[^}]*background-clip: text;/);
  assert.match(css, /@keyframes vs-forge \{\s*0%, 40% \{ --n1: #ff8a34;[\s\S]*?100% \{ --n1: color-mix\(in srgb, var\(--t-title/);
  for (const s of ['p1', 'p2']) assert.match(css, new RegExp(`\\.vs-side\\.${s} \\.vs-char \\{ animation-delay: ${VS_FIRE[s]}ms;`));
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
  p.until(VS_FIRE.p2 + VS_FIRE.flare + VS_FIRE.after + 100);
  assert.deepEqual(at, [[1, 120], [2, 420]]); assert.equal(p.canvases.length, 0);
});

test('VS: the flames shoot up, then burn down to nothing', () => {
  assert.equal(flameHeight(0), 0); assert.equal(flameHeight(VS_FIRE.flare), 0);
  assert.ok(flameHeight(170) > 1, 'over the fighter\'s head');
  assert.ok(smokeLevel(VS_FIRE.flare) > 0.5, 'smoke outlasts the fire'); assert.equal(smokeLevel(VS_FIRE.flare + VS_FIRE.after), 0);
  for (let t = 180; t < VS_FIRE.flare; t += 50) assert.ok(flameHeight(t + 50) < flameHeight(t));
});

test('VS: embers rise, sparks fly towards the other fighter, then the last embers drift and go out after the flames', () => {
  for (const side of [1, 2]) {
    const plan = flarePlan(side), sparks = plan.filter(p => p.kind === 'spark'), embers = plan.filter(p => p.kind === 'ember');
    assert.ok(sparks.length > 30 && embers.length > 30);
    assert.ok(embers.every(p => p.vy < 0));
    const vx = sparks.reduce((a, p) => a + p.vx, 0); assert.ok(side === 1 ? vx > 0 : vx < 0);
    const last = plan.filter(p => p.kind === 'linger'), over = p => p.delay + p.life;
    assert.ok([...sparks, ...embers].every(p => over(p) <= VS_FIRE.flare));
    assert.ok(last.filter(p => over(p) > VS_FIRE.flare + 300).length > 20 && last.every(p => over(p) <= VS_FIRE.flare + VS_FIRE.after));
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
