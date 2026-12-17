// The VS screen's fire, before a match only (app.js renderVersus): a wall of flame shoots up on player 1's half and the fighter comes
// out of it, then player 2's, then the VS slams in with a burst of sparks, and the flames burn down. The panels and the VS move in
// style.css (#screen-match.vs-fiery.vs-in, same times as VS_FIRE); this draws the fire on a canvas over the screen. The spectators'
// VS screen (watch.js) keeps its own, older animation. Nothing is drawn when motion is off (embers.js motionOk).
// The flames are drawn on the graphics card (one small shader); without it only the glow and the sparks are drawn.
import { motionOk } from './embers.js';
import { rng } from './sky.js';

export const VS_FIRE = { p1: 120, p2: 420, vs: 780, flare: 1750, after: 2600, floor: 0.11 };   // ms after .vs-in; flare: how long one burns; after: how long its embers and smoke outlast it; floor: where it stands, up from the lower edge

/** How high one side's flames stand (1 = the panel's height), ms after it caught fire: up fast, held a moment, then they burn down. */
export function flameHeight(ms) {
  if (ms <= 0 || ms >= VS_FIRE.flare) return 0;
  if (ms < 170) return 1.25 * (1 - (1 - ms / 170) ** 3);
  const q = (ms - 170) / (VS_FIRE.flare - 170);
  return 1.25 * (1 - q) ** 2.5;
}

/** How thick its smoke is, 0..1: it gathers as the fire burns and thins out after it. */
export function smokeLevel(ms) {
  if (ms <= 0 || ms >= VS_FIRE.flare + VS_FIRE.after) return 0;
  return Math.min(1, ms / 700) * Math.min(1, (VS_FIRE.flare + VS_FIRE.after - ms) / (VS_FIRE.after + 500));
}

/** One flare's embers, in panel units (x 0..1 across, y 0..1 down; speeds per second): most are carried up by the heat and sway,
 *  some are thrown at the other fighter and fall, and the last ones drift slowly and go out one by one after the fire. side: 1 throws to the right, 2 to the left. */
export function flarePlan(side, seed = 3001 + side) {
  const r = rng(seed), out = side === 1 ? 1 : -1, p = [];
  for (let i = 0; i < 70; i++) p.push({ kind: 'ember', x: 0.08 + r() * 0.84, y: 0.75 + r() * 0.3, vx: (r() - 0.5) * 0.16, vy: -0.35 - r() * 0.75, g: -0.12, sway: r() * 6.3, sz: 0.0016 + r() * 0.0032, delay: r() * 540, life: 500 + r() * 700 });
  for (let i = 0; i < 34; i++) {
    const a = (r() - 0.5) * 1.9, v = 0.5 + r() * 1.1;
    p.push({ kind: 'spark', x: 0.5 - out * 0.15 + (r() - 0.5) * 0.3, y: 0.55 + r() * 0.35, vx: out * Math.cos(a) * v, vy: Math.sin(a) * v - 0.5, g: 1.5, sway: 0, sz: 0.0014 + r() * 0.0022, delay: r() * 90, life: 320 + r() * 420 });
  }
  for (let i = 0; i < 56; i++) {
    const delay = 500 + r() * 1150;
    p.push({ kind: 'linger', x: r() * 1.04 - 0.02, y: 0.25 + r() * 0.85, vx: (r() - 0.5) * 0.06, vy: -0.05 - r() * 0.13, g: -0.01, sway: r() * 6.3, sz: 0.002 + r() * 0.003, delay, life: 1300 + r() * (VS_FIRE.flare + VS_FIRE.after - delay - 1300) });
  }
  return p;
}
/** The sparks the VS throws as it lands, all round (units of the screen's height, from its middle). */
export function slamPlan(seed = 3011) {
  const r = rng(seed);
  return Array.from({ length: 60 }, () => { const a = r() * Math.PI * 2, v = 0.35 + r() * 0.95;
    return { x: Math.cos(a) * 0.05, y: Math.sin(a) * 0.04, vx: Math.cos(a) * v * 1.35, vy: Math.sin(a) * v * 0.8, g: 0.7, sz: 0.0012 + r() * 0.002, delay: r() * 40, life: 260 + r() * 420 }; });
}

const VERT = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }';
// The fire is made of thin sheets of flame: ribbons that taper to a point, clear in the middle with one bright edge and fine folds,
// shining through each other, curled by two sizes of eddies in the air. It burns on a wet floor (floorY) that mirrors it, lights the
// air and gives off smoke that outlasts it. side[i]: centre x, half width, flame height (all parts of the screen's height), seed.
const FRAG = `precision highp float;
uniform vec2 res; uniform float t, floorY; uniform vec4 side[2]; uniform vec2 smoke;
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return s; }
vec3 heat(float v) {
  vec3 c = mix(vec3(.28, .04, .01), vec3(.88, .30, .04), smoothstep(.0, .32, v));
  c = mix(c, vec3(1., .62, .12), smoothstep(.28, .6, v));
  return mix(c, vec3(1., .92, .55), smoothstep(.62, 1.15, v));
}
// p: from the middle of the fire's foot. Colour (already multiplied by its cover) and cover.
vec4 flames(vec2 p, vec4 s) {
  if (s.z < .01 || abs(p.x) > s.y * 1.6 || p.y > s.z * 1.5) return vec4(0.);
  float up = smoothstep(.0, .5, p.y);
  vec2 q = vec2(p.x * 4.6 + s.w, p.y * 3.4 - t * 1.5);
  vec2 e = vec2(noise(q), noise(q + 31.7)) - .5;
  vec2 q2 = vec2(p.x * 12. - s.w, p.y * 9. - t * 2.6) + e * 2.;
  vec2 e2 = vec2(noise(q2), noise(q2 + 17.3)) - .5;
  float calm = .12 + .88 * smoothstep(.0, .5, s.z);
  p.x += calm * (e.x * .2 * (.1 + up) + e2.x * .09 * (.3 + up));
  p.y += calm * (e.y * .16 + e2.y * .075) * smoothstep(0., .12, p.y) * (.35 + up);
  float small = smoothstep(.0, .42, s.z);                                             // a dying fire: narrow little tongues, not flat smears
  vec3 c = vec3(0.); float a = 0.;
  for (int i = 0; i < 26; i++) {
    float k = float(i), r1 = hash(k + s.w), r2 = hash(k * 1.7 + s.w + 9.), r3 = hash(k * 2.3 + s.w + 4.);
    float life = fract(t * (.5 + .35 * r3) + r2);                                    // each ribbon rises, thins and is replaced
    float x0 = ((k + .5) / 26. * 2. - 1.) * .95 + (r1 - .5) * .16;
    float peak = .5 + .5 * cos(x0 * 7.5 + s.w);                                      // the fire stands in a few peaks, low between them
    float H = s.z * (.2 + .34 * r2 * r2 + .62 * peak * (.45 + .55 * r3)) * (1. - .5 * x0 * x0);
    float foot = step(.8, r1) * life * .5 * H;                                       // some come loose and float up
    float y = (p.y - foot) / (H * (.72 + .4 * life));
    if (y < 0. || y > 1.) continue;
    float sway = sin(y * (5. + 4. * r1) - t * (3.4 + 2. * r2) + r3 * 6.3) * (.012 + .05 * y) * (.6 + r2) * calm;
    float mid = x0 * s.y * (1. - .2 * y) + sway;
    float w = s.y * (.07 + .13 * r3) * (.22 + .78 * small) * pow(1. - y, .85) * smoothstep(-.12, .2, y) * (.8 + .45 * sin(y * 8. + r1 * 9. - t * 2.2));
    float u = (p.x - mid) / max(w, .0015);
    if (abs(u) > 1.35) continue;
    float dir = r1 > .5 ? 1. : -1., v = u * dir;
    float body = smoothstep(1.02, .9, abs(u));
    float px = .0016 / max(w, .003);
    float rim = exp(-(1. - min(v, 1.)) * 2.8);                                        // the lit edge, fading into the sheet
    float line = exp(-pow((v - .97) / (px + .03), 2.)) + .4 * exp(-pow((v + .95) / (px + .02), 2.));
    float silk = pow(.5 + .5 * sin(v * 8. + y * 6. + e.x * 9. + r3 * 6.), 6.) * .4;   // fine folds along it
    float hot = 1.12 - .62 * y, out_ = smoothstep(1., .8, y) * smoothstep(0., .07, y) * smoothstep(0., .12, life) * smoothstep(1., .8, life);
    float g = (body * (.2 + silk) + rim * .72 * body + line * .42) * hot;
    vec3 col = heat(g * 1.1 + .04);
    col = mix(col, vec3(.72, .40, .34) * (.4 + g), smoothstep(.6, 1., y) * .5);       // the tips cool to smoky red
    float la = clamp(body * (.24 + g * .8) + line * .4, 0., 1.) * out_;
    c += col * la * (1. - .5 * a); a += la * (1. - a);
  }
  return vec4(min(c, 1.), min(a, 1.)) * smoothstep(.0, .07, s.z);
}
void over(inout vec4 o, vec4 l) { o = l + o * (1. - l.a); }
void main() {
  vec2 uv = gl_FragCoord.xy / res.y; float d = uv.y - floorY;
  vec4 o = vec4(0.);
  for (int i = 0; i < 2; i++) {
    vec4 s = i == 0 ? side[0] : side[1]; float sm = i == 0 ? smoke.x : smoke.y;
    vec2 p = vec2(uv.x - s.x, d);
    float hot = clamp(s.z * 1.4, 0., 1.);
    if (d > 0.) {
      if (sm > .003) {                                                                // smoke: grey-blue wisps, lit red from below
        vec2 q = vec2(p.x * 2.6 + s.w, p.y * 1.7 - t * .42); q += (fbm(q * 1.3 + 4.) - .5) * 1.5;
        float f = smoothstep(.36, .74, fbm(q)) * smoothstep(1.35, .4, abs(p.x) / s.y) * smoothstep(.02, .3, d) * smoothstep(1., .45, d);
        float sa = f * sm * .85;
        over(o, vec4(mix(vec3(.42, .41, .48), vec3(.62, .24, .10), hot * smoothstep(.7, .05, d)) * sa, sa));
      }
      float gl = exp(-pow(p.x / (s.y * 1.05), 2.)) * exp(-d * 3.2) * hot * .3;         // its light in the air
      over(o, vec4(vec3(.95, .34, .06) * gl, gl * .45));
      over(o, flames(p, s));
    } else {                                                                          // the wet floor: the fire again, drawn out and broken up
      float z = -d, wob = (noise(vec2(uv.x * 46., z * 20. + t * .7)) - .5) * .022 + (noise(vec2(uv.x * 9., z * 70. - t * .5)) - .5) * .05 * z * 8.;
      vec4 r = vec4(0.);
      float wet = smoothstep(1.5, .5, abs(p.x) / s.y) * hot * .55 * smoothstep(0., .006, z); over(o, vec4(vec3(.03, .012, .015) * wet, wet));   // dark and wet, so the mirror shows
      for (int k = 0; k < 3; k++) r += flames(vec2(p.x + wob, z * 2.3 + .012 + float(k) * .035), s) / 3.;
      float gaps = .45 + .55 * smoothstep(.3, .62, noise(vec2(uv.x * 7. + 3., z * 85.)));
      r *= gaps * exp(-z * 5.) * 1.05; r.rgb *= vec3(1., .78, .6);
      float sheen = exp(-pow(p.x / (s.y * 1.1), 2.)) * exp(-z * 22.) * hot * .3;
      over(o, vec4(vec3(.9, .34, .07) * sheen, sheen * .5)); over(o, r);
    }
  }
  gl_FragColor = o;
}`;
/** The flames' own small canvas: { cv, draw(t, sides, smoke) }, or null where the graphics card cannot draw it. */
function flameCanvas(w, h) {
  const cv = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const gl = cv.getContext('webgl', { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, w, h); gl.uniform2f(gl.getUniformLocation(prog, 'res'), w, h); gl.uniform1f(gl.getUniformLocation(prog, 'floorY'), VS_FIRE.floor);
  const ut = gl.getUniformLocation(prog, 't'), us = gl.getUniformLocation(prog, 'side'), um = gl.getUniformLocation(prog, 'smoke');
  return { cv, draw(t, sides, smoke) { gl.uniform1f(ut, t); gl.uniform2f(um, smoke[0], smoke[1]); gl.uniform4fv(us, new Float32Array(sides.flat())); gl.drawArrays(gl.TRIANGLES, 0, 3); },
    free: () => gl.getExtension('WEBGL_lose_context')?.loseContext() };
}

/** A soft round light. */
function glowSprite() {
  const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), g = c.getContext('2d');
  const l = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [o, col] of [[0, 'rgba(255,190,100,.8)'], [0.35, 'rgba(255,110,30,.38)'], [0.7, 'rgba(190,30,14,.12)'], [1, 'rgba(120,10,10,0)']]) l.addColorStop(o, col);
  g.fillStyle = l; g.fillRect(0, 0, 64, 64);
  return c;
}

/** Returns { play({ onFlare }), stop() }; onFlare(side) is called as each flare goes up (the fire sound). */
export function createVsFire(scr) {
  let stopNow = null;
  function play({ onFlare = () => {} } = {}) {
    stopNow?.();
    if (!motionOk()) return false;
    const cv = Object.assign(document.createElement('canvas'), { className: 'vs-fire' }), g = cv.getContext('2d');
    if (!g) return false;
    cv.setAttribute('aria-hidden', 'true'); scr.append(cv);
    const box = cv.getBoundingClientRect(), k = Math.min(1, 1920 / Math.max(1, box.width));
    const W = cv.width = Math.max(1, Math.round(box.width * k)), H = cv.height = Math.max(1, Math.round(box.height * k));
    // where the panels stand when they are in place: layout boxes, so the burst-in's own scaling does not shift them
    const zoom = box.width / Math.max(1, cv.offsetWidth);
    const flares = [1, 2].map(side => {
      const el = scr.querySelector(`.vs-side.p${side}`), host = el.offsetParent;
      const left = el.offsetLeft + (host === scr ? 0 : host.offsetLeft), top = el.offsetTop + (host === scr ? 0 : host.offsetTop);
      return { side, at: VS_FIRE[`p${side}`], lit: false, x: left * zoom * k, y: top * zoom * k, w: el.offsetWidth * zoom * k, h: el.offsetHeight * zoom * k, plan: flarePlan(side) };
    });
    let fire = null; try { fire = flameCanvas(Math.max(1, Math.round(W * 0.75)), Math.max(1, Math.round(H * 0.75))); } catch {}
    const glow = glowSprite(), slam = slamPlan(), end = VS_FIRE.p2 + VS_FIRE.flare + VS_FIRE.after;
    let t0 = null, raf = 0;
    const stop = () => { cancelAnimationFrame(raf); clearTimeout(guard); cv.remove(); fire?.free(); if (stopNow === stop) stopNow = null; };
    const guard = setTimeout(stop, end + 1500);                          // a hidden window gets no frames: never left behind
    stopNow = stop;
    /** An ember or spark: a short streak along its way, hot first, then red. */
    function streak(x, y, vx, vy, sz, q) {
      g.globalAlpha = Math.min(1, q * 8) * (1 - q * q); g.strokeStyle = q < 0.3 ? '#ffe9b8' : q < 0.65 ? '#ffa244' : '#e0481c'; g.lineWidth = Math.max(1, sz * H);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - vx * 0.02, y - vy * 0.02); g.stroke();
    }
    /** A lingering ember: a small glowing speck that flickers, dims to red and goes out. */
    function coal(f, p, a) {
      if (a < 0 || a > p.life) return;
      const s = a / 1000, q = a / p.life, x = f.x + (p.x + Math.sin(p.sway + s * 1.7) * 0.02) * f.w + p.vx * s * f.h, y = f.y + (p.y + p.vy * s + p.g * s * s / 2) * f.h;
      const on = Math.min(1, q * 6) * (1 - q) ** 0.7 * (0.72 + 0.28 * Math.sin(p.sway * 5 + s * 13)), d = Math.max(1, p.sz * H) * (1 - q * 0.4);
      g.globalAlpha = on * 0.8; g.drawImage(glow, x - d * 5, y - d * 5, d * 10, d * 10);
      g.globalAlpha = on; g.fillStyle = q < 0.35 ? '#ffd99a' : q < 0.7 ? '#ff9038' : '#d8401a';
      g.beginPath(); g.arc(x, y, d * 0.8, 0, 7); g.fill();
    }
    function frame(now) {
      t0 ??= now;
      const t = now - t0;
      if (t > end || scr.hidden) { stop(); return; }
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; g.clearRect(0, 0, W, H);
      for (const f of flares) if (t >= f.at && !f.lit) { f.lit = true; onFlare(f.side); }
      if (fire) {
        // from the floor up past the fighter's head
        fire.draw(t / 1000, flares.map(f => [(f.x + f.w / 2) / H, f.w * 0.56 / H, flameHeight(t - f.at) * ((H - f.y) / H - VS_FIRE.floor), f.side * 11.3]), flares.map(f => smokeLevel(t - f.at)));
        g.drawImage(fire.cv, 0, 0, W, H);
      }
      g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      for (const f of flares) {
        const ft = t - f.at; if (ft < 0) continue;
        const hot = flameHeight(ft) / 1.25;                              // the light the fire throws on the fighter
        if (hot > 0.01) { const s = f.h * (0.75 + 0.35 * hot); g.globalAlpha = hot * 0.4; g.drawImage(glow, f.x + f.w / 2 - s, f.y + f.h * 0.8 - s, s * 2, s * 2); }
        for (const p of f.plan) {
          if (p.kind === 'linger') { coal(f, p, ft - p.delay); continue; }
          const a = ft - p.delay; if (a < 0 || a > p.life) continue;
          const s = a / 1000, sway = p.sway ? Math.sin(p.sway + s * 7) * 0.02 : 0;
          streak(f.x + p.x * f.w + (p.vx * s + sway) * f.h, f.y + (p.y + p.vy * s + p.g * s * s / 2) * f.h, p.vx * f.h, (p.vy + p.g * s) * f.h, p.sz, a / p.life);
        }
      }
      const st = t - VS_FIRE.vs - 190;                                   // the VS has come down
      if (st > 0) {
        const cx = W / 2, cy = (flares[0].y + flares[0].h / 2), b = Math.max(0, 1 - st / 300);
        if (b) { const s = H * (0.25 + 0.25 * (1 - b)); g.globalAlpha = b * 0.8; g.drawImage(glow, cx - s * 1.5, cy - s * 0.8, s * 3, s * 1.6); }
        for (const p of slam) { const a = st - p.delay; if (a < 0 || a > p.life) continue; const s = a / 1000; streak(cx + (p.x + p.vx * s) * H, cy + (p.y + p.vy * s + p.g * s * s / 2) * H, p.vx * H, (p.vy + p.g * s) * H, p.sz, a / p.life); }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return true;
  }
  return { play, stop: () => stopNow?.() };
}
