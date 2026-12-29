// SPDX-License-Identifier: MIT
// The crimson moon's sky: embers that each rise and fade in their own way, and shooting stars that pass behind the moon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emberPlan, meteorPath, rng, EMBER_STEPS } from '../../ui/sky.js';
import { oil } from '../../ui/paint.js';

const UI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const css = fs.readFileSync(path.join(UI, 'style.css'), 'utf8');
const html = fs.readFileSync(path.join(UI, 'index.html'), 'utf8');

test('embers: small but bright enough to see on the painted sky, each with its own speed, size, path and flicker', () => {
  const plan = emberPlan();
  assert.equal(plan.length, 85);
  for (const e of plan) {
    assert.ok(e.sz >= 1.8 && e.sz <= 6.2, `size ${e.sz}`);
    assert.ok(e.d >= 3 && e.d <= 16, `duration ${e.d}`);
    assert.ok(e.delay <= 0 && e.delay > -e.d, 'already under way at start');
    assert.equal(e.pts.length, EMBER_STEPS + 1);
    assert.ok(e.pts.at(-1).y < -20, 'ends well above where it started');
    for (const a of e.alpha) assert.ok(a.o >= 0 && a.o <= 1);
  }
  const distinct = f => new Set(plan.map(e => f(e).toFixed(3))).size;
  for (const [k, f] of Object.entries({ d: e => e.d, sz: e => e.sz, peak: e => e.peak, core: e => e.coreEnd, end: e => e.pts.at(-1).x }))
    assert.ok(distinct(f) > 50, `${k} varies per ember`);
  assert.deepEqual(emberPlan(), plan, 'the same sky every launch');
});

test('embers: blown around on smooth curves, not straight up, no sudden jerks', () => {
  const plan = emberPlan();
  let sideways = 0, segs = 0;
  for (const e of plan) {
    const p = e.pts.map(q => ({ x: q.x * 12.8, y: q.y * 9 }));       // a 1280 x 900 screen
    for (let i = 1; i < p.length; i++) {
      const dx = p[i].x - p[i - 1].x, dy = p[i].y - p[i - 1].y;
      segs++; if (Math.abs(dx) > Math.abs(dy) * 0.5) sideways++;
      if (i < 2) continue;
      const px = p[i - 1].x - p[i - 2].x, py = p[i - 1].y - p[i - 2].y;
      let turn = Math.abs(Math.atan2(dy, dx) - Math.atan2(py, px)) * 180 / Math.PI; if (turn > 180) turn = 360 - turn;
      assert.ok(turn < 60, `turns gently (${turn.toFixed(0)} deg)`);
      const v1 = Math.hypot(px, py), v2 = Math.hypot(dx, dy);
      if (v1 > 8 && v2 > 8) assert.ok(v2 / v1 < 2.5 && v1 / v2 < 2.5, `no sudden speed-up (${v1.toFixed(0)} -> ${v2.toFixed(0)} px)`);
    }
  }
  assert.ok(sideways / segs > 0.2, `often drifting across, not only up (${sideways}/${segs})`);
  assert.ok(plan.filter(e => e.pts.at(-1).x < 0).length > plan.length / 2, 'the wind carries most of them away from the fire (left)');
  assert.ok(plan.some(e => e.left >= 100), 'some blow in from the right edge');
});

test('embers: the faster an ember flies, the sooner it burns out', () => {
  const plan = emberPlan(200, 9);
  for (const e of plan) {
    assert.ok(e.burn > 0.35 && e.burn <= 0.95);
    assert.ok(e.alpha.find(a => a.t >= e.burn).o === 0, 'dark from its burn-out on');
    assert.ok(e.coreEnd <= e.burn, 'its core cools before it goes out');
  }
  const fast = plan.filter(e => e.d < 6), slow = plan.filter(e => e.d > 12);
  const avg = a => a.reduce((s, e) => s + e.burn, 0) / a.length;
  assert.ok(fast.length && slow.length && avg(fast) < avg(slow) - 0.25, `fast ${avg(fast).toFixed(2)} vs slow ${avg(slow).toFixed(2)}`);
  assert.ok(Math.max(...fast.map(e => e.burn)) < Math.min(...slow.map(e => e.burn)));
});

test('embers: keyframe offsets always rise (Web Animations rejects them otherwise)', () => {
  for (const seed of [4711, 1, 99, 12345, 777777]) {
    for (const e of emberPlan(200, seed)) {
      const core = [0, e.coreHold, Math.max(e.coreHold + 0.02, e.coreEnd), 1];
      for (const offs of [e.pts.map(p => p.t), e.alpha.map(a => a.t), core]) {
        assert.equal(offs[0], 0); assert.equal(offs.at(-1), 1);
        for (let i = 1; i < offs.length; i++) assert.ok(offs[i] > offs[i - 1], `seed ${seed}: ${offs}`);
      }
    }
  }
});

test('shooting star: from off screen to off screen, through the moon, at a gentle angle', () => {
  const r = rng(2024);
  for (const [w, h] of [[1280, 900], [1920, 1080], [800, 600], [2560, 1440]]) {
    const mx = w * 0.68, my = h * 0.3, mr = Math.min(w, h) * 0.17;
    const off = (x, y) => x < 0 || x > w || y < 0 || y > h;
    for (let i = 0; i < 200; i++) {
      const p = meteorPath(w, h, r);
      assert.ok(off(p.x0, p.y0) && off(p.x1, p.y1), 'starts and ends off screen');
      // the line's nearest point to the moon's centre is inside the moon: it passes behind it
      const dx = p.x1 - p.x0, dy = p.y1 - p.y0, t = ((mx - p.x0) * dx + (my - p.y0) * dy) / (dx * dx + dy * dy);
      assert.ok(Math.hypot(p.x0 + t * dx - mx, p.y0 + t * dy - my) < mr, 'passes behind the moon');
      const down = Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI;
      assert.ok(dy > 0 && down >= 12 && down <= 34, `falls 12-34 degrees (${down})`);
      assert.ok(p.ms >= 2600 && p.ms <= 4400);
    }
  }
});

test('shooting star layer: between the stars and the clouds, moon cut out, off for reduced motion and software drawing', () => {
  const at = s => html.indexOf(s);
  assert.ok(at('id="bg-back"') < at('id="crimson-meteor"'), 'over the painted stars');
  for (const above of ['id="bg-clouds"', 'class="crimson-glow"', 'id="crimson-embers"', 'id="bg-mid"']) assert.ok(at('id="crimson-meteor"') < at(above), `under ${above}`);
  // the mask's hole is where sky.js aims (68 % / 30 %, radius 17 % of the shorter side)
  assert.match(css, /\.crimson-meteor \{[^}]*--mr: calc\(min\(var\(--vw\), var\(--vh\)\) \* 17\)/);
  assert.match(css, /\.crimson-meteor \{[^}]*[^-]mask-image: radial-gradient\(circle at 68% 30%, transparent 0, transparent calc\(var\(--mr\)/);
  assert.match(css, /prefers-reduced-motion: reduce\)[^\n]*\.crimson-meteor \{ display: none !important/);
  assert.match(css, /body\.lowfx \.crimson-meteor \{ display: none !important/);
  assert.match(css, /\.crimson-meteor \{[^}]*pointer-events: none/);
});

test('title: SOUL CALIBUR in forged gold, a crimson VI, a moonlight glint over the gold that stays still for reduced motion and software drawing', () => {
  assert.ok(!/SOUL CALIBUR 6/.test(html), 'no "6" left in the page');
  assert.equal((html.match(/<h1 class="title">SOUL CALIBUR <span class="title-vi">VI<\/span><\/h1>/g) ?? []).length, 1, 'the title screen (the login one is two lines)');
  assert.match(css, /@keyframes moonglint \{ 0% \{ background-position: 0 0, 0 0; \} 28%, 100% \{ background-position: 100% 0, 0 0; \} \}/);
  // the VI paints its own crimson over the gold (and the glint under it); one thin dark outline, no gold edge outside it
  assert.match(css, /\.title \.title-vi \{[^}]*background: linear-gradient\(180deg, #ec9a84[^}]*background-clip: text;/);
  const title = css.match(/\n\.title \{ --tf[^}]*\}/)[0];
  assert.match(title, /drop-shadow\(1px 0 0 var\(--to\)\)/);
  assert.equal((title.match(/drop-shadow\(/g) ?? []).length, 5, 'four outline shadows and one drop');
  assert.match(css, /body:not\(\.lowfx\) \.title \{ animation: moonglint /);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ body \.title \{ animation: none; \} \}/);
  // a text stroke would cover the gradient-clipped fill: both looks draw the outline with shadows instead
  assert.match(css, /\n\.title \{[^}]*-webkit-text-stroke: 0;[^}]*background-clip: text;/);
  assert.match(css, /body\[data-look="game"\] \.title:not\(#_\) \{[^}]*-webkit-text-stroke: 0;/);
});

test('crimson glow: several hues, and it starts thinning at the bottom', () => {
  const glow = css.match(/body\[data-theme="crimson"\] \.crimson-glow \{[\s\S]*?\}\s*(?=\n)/)?.[0] ?? '';
  assert.ok((glow.match(/radial-gradient/g) ?? []).length >= 4, 'colour patches over the red band');
  assert.match(glow, /mask-image: linear-gradient\(to top, #000 0%, rgba\(0,0,0,\.6\) 22%/);
});

test('login title: SOUL CALIBUR over VI, centred, colour per line', () => {
  assert.match(html, /<h1 class="title">SOUL CALIBUR<br><span class="title-vi">VI<\/span><\/h1>/);
  assert.match(css, /\.login-hero \{[^}]*text-align: center;/);
  assert.match(css, /\.login-hero \.title \{[^}]*background-size: 260% 100%, 100% 50%; background-repeat: no-repeat, repeat-y;/);
  assert.match(css, /\.login-ring \{[^}]*left: 50%;[^}]*translate: -50% -50%;/);
});

test('moon: a full-moon photo, a 1024 px see-through WebP that scene.js draws at the radius it was cut to', () => {
  const buf = fs.readFileSync(path.join(UI, 'moon.webp'));
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF'); assert.equal(buf.toString('ascii', 8, 16), 'WEBPVP8X');
  assert.ok(buf[20] & 0x10, 'has alpha');
  assert.equal(buf.readUIntLE(24, 3) + 1, 1024); assert.equal(buf.readUIntLE(27, 3) + 1, 1024);
  assert.ok(buf.length < 400 << 10, `small (${buf.length} bytes)`);
  const scene = fs.readFileSync(path.join(UI, 'scene.js'), 'utf8');
  assert.match(scene, /MOON\.src = 'moon-painted\.webp'/, 'the oil-painted moon');
  const painted = fs.readFileSync(path.join(UI, 'moon-painted.webp'));     // tools/art/paint_moon.py, from moon.webp
  assert.equal(painted.toString('ascii', 8, 16), 'WEBPVP8X'); assert.ok(painted[20] & 0x10, 'painted moon has alpha');
  assert.equal(painted.readUIntLE(24, 3) + 1, 1024); assert.equal(painted.readUIntLE(27, 3) + 1, 1024);
  assert.ok(painted.length < 400 << 10, `painted moon small (${painted.length} bytes)`);
  assert.match(scene, /MOON_R = 504 \/ 1024/);
  assert.match(scene, /moonReady\.then\(\(\) => \{ window\.__sceneMs = paintScene\(\); \}\)/, 'the first paint waits for the picture');
});

test('clouds: a moonlit copy that drifts with them and shows only around the moon', () => {
  const at = s => html.indexOf(s);
  assert.ok(at('id="bg-clouds"') < at('id="bg-cloudlit"') && at('id="bg-cloudlit"') < at('class="crimson-glow"'), 'over the clouds, under the fire glow');
  assert.match(html, /<div class="crimson-cloudlit"><canvas id="bg-cloudlit"><\/canvas><\/div>/);
  assert.match(css, /\.crimson-cloudlit \{[^}]*[^-]mask-image: radial-gradient\(circle at 68% 30%/);
  assert.match(css, /body:not\(\.lowfx\)\[data-theme="crimson"\] \.crimson-clouds, body:not\(\.lowfx\)\[data-theme="crimson"\] \.crimson-cloudlit canvas \{ animation: clouddrift 240s/);
  assert.match(css, /prefers-reduced-motion: reduce\)[^\n]*body \.crimson-cloudlit canvas/);
  const scene = fs.readFileSync(path.join(UI, 'scene.js'), 'utf8');
  assert.match(scene, /paintCrimsonClouds\(document\.getElementById\('bg-clouds'\), document\.getElementById\('bg-cloudlit'\)\)/);
});

test('painterly finish: the stage pictures\' brushwork, worked out once when the scene is painted, never per frame', () => {
  // oil strokes: noise turns into broad paint, a big shape stays, see-through stays see-through, a tile still repeats
  const w = 160, h = 90, data = new Uint8ClampedArray(w * h * 4), r = rng(5);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, v = x >= 40 && x < 80 ? 200 : 50 + r() * 60;
    data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = y < 60 ? 255 : 0;
  }
  const rough = d => { let s = 0, c = 0; for (let y = 5; y < 45; y++) for (let x = 100; x < 150; x++) { s += Math.abs(d[(y * w + x) * 4] - d[(y * w + x + 1) * 4]); c++; } return s / c; };
  const mean = (d, x0, x1, y0, y1, c = 0) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { s += d[(y * w + x) * 4 + c]; n++; } return s / n; };
  const before = rough(data), again = data.slice(), opt = { layers: [[8, 0], [4, 0.03]], seed: 3, wrap: true };
  oil({ width: w, height: h, data }, opt); oil({ width: w, height: h, data: again }, opt);
  assert.deepEqual(data, again, 'the same picture every time');
  assert.ok(rough(data) < before / 4, 'detail turned into broad strokes');
  assert.ok(mean(data, 50, 70, 10, 45) > 170 && mean(data, 100, 150, 10, 45) < 110, 'light and dark shapes stay');
  assert.ok(mean(data, 0, w, 82, 90, 3) < 3, 'see-through stays see-through');
  let seam = 0; for (let y = 5; y < 45; y++) seam += Math.abs(data[y * w * 4] - data[(y * w + w - 1) * 4]) / 40;
  assert.ok(seam < 12, `no line where the drifting copies meet (${seam.toFixed(1)})`);
  const scene = fs.readFileSync(path.join(UI, 'scene.js'), 'utf8'), src = fs.readFileSync(path.join(UI, 'paint.js'), 'utf8');
  assert.match(scene, /finish\(ctx, W, H, W \/ 1920, \{ seed: 7, strength: PAINT \}\)/, 'on the sky and moon');
  assert.match(scene, /oil\(big, \{[^\n]*wrap: true/, 'the clouds in oils, still a repeating tile');
  assert.match(scene, /paintOver\(canvas, W, H, mx, my, mr\);/, 'the sky in oils, under the stars and the moon');
  assert.match(scene, /atop: true/, 'streaks and weave on the clouds keep their shape');
  assert.doesNotMatch(css, /crimson[^{]*\{[^}]*filter:/, 'no CSS filter on the moving crimson layers');
  assert.match(src, /let cached = null;/, 'sky and clouds share one finish layer per size');
  // the fire glow: a still brushwork mask under the drifting colours (tools/art/make_glow_paint.py)
  assert.match(css, /\.crimson-glow \{[^}]*[^-]mask-image: linear-gradient\(to top[^;]*\), url\(glow-paint\.webp\);/);
  assert.match(css, /\.crimson-glow \{[^}]*[^-]mask-size: auto, 100% 100%;[^}]*[^-]mask-composite: intersect;/);
  const glow = fs.readFileSync(path.join(UI, 'glow-paint.webp'));
  assert.equal(glow.toString('ascii', 8, 16), 'WEBPVP8X'); assert.ok(glow[20] & 0x10, 'mask has alpha');
  assert.ok(glow.length < 300 << 10, `glow mask small (${glow.length} bytes)`);
});
