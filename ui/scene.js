// Launcher background, painted once into three canvases (back / mid / front) at the screen's real resolution, so the
// CSS fog layers can drift between them (the only moving part). Depth of field: far ridges softly blurred, the
// campfire clearing in focus, big out-of-focus trees framing the edges. Seeded RNG: the same scene every time.
import { emberPlan, meteorPath } from './sky.js';
const DESIGN_W = 1920, DESIGN_H = 1080;

function rng(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }

function setup(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.min(3840, Math.round(window.innerWidth * dpr)), H = Math.min(2160, Math.round(window.innerHeight * dpr));
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  // "cover" the design space, anchored to the bottom centre (the ground and fire stay in view on 16:9 and 21:9)
  const s = Math.max(W / DESIGN_W, H / DESIGN_H);
  const ox = (W - DESIGN_W * s) / 2, oy = H - DESIGN_H * s;
  return { ctx, W, H, s, ox, oy, map: (x, y) => [ox + x * s, oy + y * s] };
}

function ridgePoints(r, baseY, amp, rough, count) {
  // midpoint displacement: natural, ragged mountain lines
  let pts = [[-60, baseY + (r() - .5) * amp], [DESIGN_W + 60, baseY + (r() - .5) * amp]];
  let disp = amp;
  for (let k = 0; k < count; k++) {
    const next = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
      next.push(pts[i], [(x1 + x2) / 2, (y1 + y2) / 2 + (r() - .5) * disp]);
    }
    next.push(pts[pts.length - 1]); pts = next; disp *= rough;
  }
  return pts;
}

function fillRidge(g, pts, top, bottom, rim) {
  const { ctx, map } = g;
  const path = new Path2D();
  const [sx, sy] = map(pts[0][0], 1100); path.moveTo(sx, sy);
  for (const [x, y] of pts) { const [px, py] = map(x, y); path.lineTo(px, py); }
  const [ex, ey] = map(pts[pts.length - 1][0], 1100); path.lineTo(ex, ey); path.closePath();
  const minY = Math.min(...pts.map(p => p[1]));
  const [, gy0] = map(0, minY), [, gy1] = map(0, 1080);
  if (rim) {   // moonlit edge: the ridge drawn light, then dark shifted down-left, leaving a thin bright rim (moon is right)
    ctx.save(); ctx.fillStyle = rim; ctx.fill(path); ctx.restore();
    ctx.save(); ctx.translate(-1.2 * g.s, 1.6 * g.s);
  }
  const grad = ctx.createLinearGradient(0, gy0, 0, gy1);
  grad.addColorStop(0, top); grad.addColorStop(1, bottom);
  ctx.fillStyle = grad; ctx.fill(path);
  if (rim) ctx.restore();
}

function pinePath(r, x, y, h, w) {
  // a conifer with ragged branch tiers (many points), short trunk
  const p = new Path2D();
  const tiers = 6 + Math.floor(r() * 4);
  const left = [], right = [];
  for (let i = 1; i <= tiers; i++) {
    const t = i / tiers, yy = y - h + h * 0.92 * t;
    const ww = (w / 2) * (0.18 + 0.82 * Math.pow(t, 0.9)) * (0.85 + r() * 0.3);
    const spikes = 3;
    for (let k = 0; k < spikes; k++) {
      const f = (k + 1) / spikes, jag = (r() - .5) * ww * 0.25;
      right.push([x + ww * (0.45 + 0.55 * f) + jag, yy - h * 0.05 * (1 - f) + r() * h * 0.01]);
    }
    right.push([x + ww * 0.32, yy - h * 0.035]);
    for (let k = 0; k < spikes; k++) {
      const f = (k + 1) / spikes, jag = (r() - .5) * ww * 0.25;
      left.push([x - ww * (0.45 + 0.55 * f) + jag, yy - h * 0.05 * (1 - f) + r() * h * 0.01]);
    }
    left.push([x - ww * 0.32, yy - h * 0.035]);
  }
  p.moveTo(x, y - h);
  for (const [px, py] of right) p.lineTo(px, py);
  const tw = Math.max(1.5, w * 0.05);
  p.lineTo(x + tw, y - h * 0.08); p.lineTo(x + tw, y); p.lineTo(x - tw, y); p.lineTo(x - tw, y - h * 0.08);
  for (let i = left.length - 1; i >= 0; i--) p.lineTo(left[i][0], left[i][1]);
  p.closePath();
  return p;
}

function forest(g, r, { y, yJitter, hMin, hMax, gap, color, rim, blur, skip }) {
  const { ctx } = g;
  ctx.save();
  ctx.translate(g.ox, g.oy); ctx.scale(g.s, g.s);
  if (blur) ctx.filter = `blur(${blur * g.s}px)`;
  for (let x = -60; x < DESIGN_W + 60; x += gap * (0.55 + r() * 0.9)) {
    if (skip && skip(x)) continue;
    const h = hMin + r() * (hMax - hMin), w = h * (0.32 + r() * 0.12), yy = y + (r() - .5) * yJitter;
    const p = pinePath(r, x, yy, h, w);
    if (rim) { ctx.fillStyle = rim; ctx.fill(p); ctx.save(); ctx.translate(-1.4, 1.1); ctx.fillStyle = color; ctx.fill(p); ctx.restore(); }
    else { ctx.fillStyle = color; ctx.fill(p); }
  }
  ctx.restore();
}

function noiseOverlay(g, alpha) {     // fine grain: hides gradient banding and the "flat vector" feel
  const t = document.createElement('canvas'); t.width = t.height = 160;
  const c = t.getContext('2d'), img = c.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random() * 255; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = alpha; }
  c.putImageData(img, 0, 0);
  g.ctx.save(); g.ctx.globalCompositeOperation = 'overlay'; g.ctx.fillStyle = g.ctx.createPattern(t, 'repeat'); g.ctx.fillRect(0, 0, g.W, g.H); g.ctx.restore();
}

function paintBack(canvas) {
  const g = setup(canvas), { ctx, W, H } = g, r = rng(4242);
  // sky with colour variation
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#04050d'); sky.addColorStop(0.35, '#0a1030'); sky.addColorStop(0.62, '#18234d'); sky.addColorStop(0.8, '#2a3460'); sky.addColorStop(1, '#2c2f4f');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  const blob = (x, y, rad, col) => { const gr = ctx.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H); };
  blob(W * 0.18, H * 0.18, W * 0.45, 'rgba(96,58,150,0.22)');      // violet
  blob(W * 0.42, H * 0.42, W * 0.35, 'rgba(30,110,140,0.13)');      // teal
  blob(W * 0.72, H * 0.62, W * 0.45, 'rgba(190,120,110,0.10)');     // warm low glow
  const mx = W * 0.86, my = H * 0.17, mr = Math.min(W, H) * 0.075;
  blob(mx, my, mr * 9, 'rgba(200,210,255,0.13)');                    // moonlight
  // stars (fewer near the moon and the horizon)
  for (let i = 0; i < 700; i++) {
    const x = r() * W, y = Math.pow(r(), 1.6) * H * 0.75, d = Math.hypot(x - mx, y - my);
    if (d < mr * 3.2 && r() < 0.85) continue;
    const a = (0.25 + r() * 0.75) * Math.min(1, d / (mr * 6)) * (1 - y / (H * 0.8));
    const sz = (r() < 0.06 ? 1.7 : 0.9) * (W / 1920);
    ctx.fillStyle = `rgba(${220 + r() * 35},${225 + r() * 30},255,${a.toFixed(2)})`;
    ctx.beginPath(); ctx.arc(x, y, sz, 0, Math.PI * 2); ctx.fill();
  }
  // moon: disc, maria, limb darkening, halo
  ctx.save();
  ctx.shadowColor = 'rgba(255,246,220,0.6)'; ctx.shadowBlur = mr * 0.9;
  const disc = ctx.createRadialGradient(mx - mr * .25, my - mr * .25, mr * .1, mx, my, mr);
  disc.addColorStop(0, '#fffdf4'); disc.addColorStop(0.6, '#efe7cf'); disc.addColorStop(1, '#cfc4a3');
  ctx.fillStyle = disc; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.clip(); ctx.filter = `blur(${mr * 0.06}px)`;
  for (let i = 0; i < 14; i++) {
    const a = r() * Math.PI * 2, d = r() * mr * 0.7, cr = mr * (0.08 + r() * 0.22);
    ctx.fillStyle = `rgba(120,112,92,${(0.10 + r() * 0.18).toFixed(2)})`;
    ctx.beginPath(); ctx.ellipse(mx + Math.cos(a) * d, my + Math.sin(a) * d, cr, cr * (0.7 + r() * 0.3), r() * 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // thin moonlit clouds
  ctx.save(); ctx.filter = `blur(${W * 0.008}px)`;
  for (let i = 0; i < 9; i++) {
    const cx = W * (0.45 + r() * 0.55), cy = H * (0.1 + r() * 0.25);
    ctx.fillStyle = `rgba(190,200,235,${(0.05 + r() * 0.07).toFixed(2)})`;
    ctx.beginPath(); ctx.ellipse(cx, cy, W * (0.08 + r() * 0.12), H * (0.006 + r() * 0.012), (r() - .5) * 0.1, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // mountains: far to near, bluer and softer with distance (atmospheric perspective + depth of field)
  ctx.save(); ctx.filter = `blur(${2.2 * g.s}px)`;
  fillRidge(g, ridgePoints(r, 430, 340, 0.54, 8), '#56628f', '#2a3359', 'rgba(185,198,240,0.6)');
  ctx.restore();
  ctx.save(); ctx.filter = `blur(${1.4 * g.s}px)`;
  fillRidge(g, ridgePoints(r, 560, 280, 0.52, 8), '#38446f', '#1c2445', 'rgba(160,175,225,0.55)');
  ctx.restore();
  // haze in the valley
  const haze = ctx.createLinearGradient(0, H * 0.55, 0, H * 0.85);
  haze.addColorStop(0, 'rgba(120,135,185,0)'); haze.addColorStop(0.6, 'rgba(120,135,185,0.18)'); haze.addColorStop(1, 'rgba(120,135,185,0)');
  ctx.fillStyle = haze; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.filter = `blur(${1 * g.s}px)`;
  fillRidge(g, ridgePoints(r, 690, 190, 0.55, 8), '#252e53', '#121831', 'rgba(140,155,205,0.5)');
  ctx.restore();
  // far forest, softly out of focus
  forest(g, r, { y: 820, yJitter: 30, hMin: 50, hMax: 110, gap: 13, color: '#141b36', rim: 'rgba(120,135,190,0.6)', blur: 1.3 });
  noiseOverlay(g, 22);
}

function seated(ctx, x, y, h, facing, lit) {
  // a seated figure (cloak, hood) facing the fire; rim light on the fire side
  const body = new Path2D();
  const f = facing;                       // +1 faces right, -1 faces left
  body.moveTo(x - f * h * 0.32, y);                                        // back of the seat
  body.bezierCurveTo(x - f * h * 0.36, y - h * 0.5, x - f * h * 0.2, y - h * 0.78, x, y - h * 0.8);   // back / shoulders
  body.bezierCurveTo(x + f * h * 0.14, y - h * 0.8, x + f * h * 0.2, y - h * 0.6, x + f * h * 0.24, y - h * 0.42);   // chest
  body.lineTo(x + f * h * 0.5, y - h * 0.34);                              // knees forward
  body.lineTo(x + f * h * 0.52, y - h * 0.24); body.lineTo(x + f * h * 0.42, y); body.closePath();
  body.moveTo(x + f * h * 0.03 + h * 0.13, y - h * 0.9);
  body.arc(x + f * h * 0.03, y - h * 0.9, h * 0.13, 0, Math.PI * 2);     // head / hood
  // arms reaching toward the fire, hands warmed over the knees
  const arm = new Path2D();
  arm.moveTo(x + f * h * 0.08, y - h * 0.66);
  arm.quadraticCurveTo(x + f * h * 0.3, y - h * 0.6, x + f * h * 0.62, y - h * 0.5);
  ctx.lineCap = 'round';
  ctx.strokeStyle = lit; ctx.lineWidth = h * 0.1; ctx.stroke(arm);
  ctx.fillStyle = lit; ctx.fill(body);
  ctx.save(); ctx.translate(-f * h * 0.035, h * 0.01); ctx.fillStyle = '#05060b'; ctx.fill(body);
  ctx.strokeStyle = '#05060b'; ctx.lineWidth = h * 0.085; ctx.stroke(arm); ctx.restore();
  // a fold of the cloak catching the light
  ctx.strokeStyle = 'rgba(255,140,60,0.25)'; ctx.lineWidth = h * 0.015;
  ctx.beginPath(); ctx.moveTo(x + f * h * 0.1, y - h * 0.5); ctx.quadraticCurveTo(x + f * h * 0.05, y - h * 0.25, x + f * h * 0.15, y - h * 0.02); ctx.stroke();
}

function standing(ctx, x, y, h, lit) {
  // a cloaked swordsman standing beside the fire, sword planted point-down
  const p = new Path2D();
  p.moveTo(x - h * 0.13, y); p.lineTo(x - h * 0.17, y - h * 0.55); p.quadraticCurveTo(x - h * 0.16, y - h * 0.78, x - h * 0.05, y - h * 0.84);
  p.lineTo(x + h * 0.07, y - h * 0.84); p.quadraticCurveTo(x + h * 0.17, y - h * 0.76, x + h * 0.15, y - h * 0.5);
  p.lineTo(x + h * 0.2, y); p.closePath();
  p.moveTo(x + h * 0.085, y - h * 0.93); p.arc(x + h * 0.01, y - h * 0.93, h * 0.075, 0, Math.PI * 2);
  ctx.fillStyle = lit; ctx.fill(p);
  ctx.save(); ctx.translate(h * 0.02, h * 0.005); ctx.fillStyle = '#05060b'; ctx.fill(p); ctx.restore();
  // sword: blade catching the firelight, crossguard, grip under the hand
  const sx = x - h * 0.3;
  const blade = ctx.createLinearGradient(sx, y - h * 0.7, sx, y);
  blade.addColorStop(0, '#d9c9a8'); blade.addColorStop(1, '#6b5a48');
  ctx.fillStyle = blade; ctx.fillRect(sx - h * 0.012, y - h * 0.62, h * 0.024, h * 0.62);
  ctx.fillStyle = '#2a2018'; ctx.fillRect(sx - h * 0.07, y - h * 0.64, h * 0.14, h * 0.02); ctx.fillRect(sx - h * 0.012, y - h * 0.76, h * 0.024, h * 0.12);
  ctx.fillStyle = '#05060b'; ctx.beginPath(); ctx.ellipse(sx + h * 0.02, y - h * 0.74, h * 0.05, h * 0.035, 0, 0, Math.PI * 2); ctx.fill();
}

function paintMid(canvas) {
  const g = setup(canvas), { ctx, map } = g, r = rng(777);
  ctx.clearRect(0, 0, g.W, g.H);
  // near forest rows with a clearing in the middle for the camp
  forest(g, r, { y: 900, yJitter: 26, hMin: 120, hMax: 220, gap: 24, color: '#0b1022', rim: 'rgba(110,125,180,0.65)', blur: 0.5,
    skip: x => x > 760 && x < 1160 && r() < 0.8 });
  // the clearing: moonlit ground
  ctx.save(); ctx.translate(g.ox, g.oy); ctx.scale(g.s, g.s);
  const ground = new Path2D(); ground.moveTo(-60, 1100); ground.lineTo(-60, 945);
  ground.bezierCurveTo(400, 900, 700, 905, 960, 910); ground.bezierCurveTo(1250, 905, 1550, 905, 1980, 945); ground.lineTo(1980, 1100); ground.closePath();
  const gg = ctx.createLinearGradient(0, 900, 0, 1080); gg.addColorStop(0, '#1a2140'); gg.addColorStop(1, '#070912');
  ctx.fillStyle = gg; ctx.fill(ground);
  // grass tufts along the ground line
  ctx.strokeStyle = 'rgba(70,82,120,0.55)'; ctx.lineWidth = 1.2;
  for (let i = 0; i < 520; i++) {
    const x = r() * 1920, y = 912 + r() * 60 + Math.abs(x - 960) * 0.03;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (r() - .5) * 6, y - 4 - r() * 10); ctx.stroke();
  }
  // campfire light on the ground and on everything around it
  const fx = 960, fy = 985;
  ctx.globalCompositeOperation = 'lighter';
  let gl = ctx.createRadialGradient(fx, fy, 0, fx, fy, 420);
  gl.addColorStop(0, 'rgba(255,150,60,0.55)'); gl.addColorStop(0.35, 'rgba(230,100,40,0.22)'); gl.addColorStop(1, 'rgba(120,40,10,0)');
  ctx.fillStyle = gl; ctx.beginPath(); ctx.ellipse(fx, fy, 420, 150, 0, 0, Math.PI * 2); ctx.fill();
  gl = ctx.createRadialGradient(fx, fy - 60, 0, fx, fy - 60, 360);
  gl.addColorStop(0, 'rgba(255,170,90,0.28)'); gl.addColorStop(1, 'rgba(255,120,40,0)');
  ctx.fillStyle = gl; ctx.fillRect(fx - 400, fy - 420, 800, 520);
  ctx.globalCompositeOperation = 'source-over';
  // stones ring and logs
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2, sx = fx + Math.cos(a) * 46, sy = fy + Math.sin(a) * 15;
    ctx.fillStyle = Math.sin(a) < 0 ? '#2b2420' : '#4a3a2e'; ctx.beginPath(); ctx.ellipse(sx, sy, 10, 6, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.save(); ctx.translate(fx, fy - 6);
  for (const a of [-0.45, 0.4, 0.05]) { ctx.save(); ctx.rotate(a); ctx.fillStyle = '#2e1d12'; ctx.fillRect(-40, -5, 80, 10); ctx.fillStyle = 'rgba(255,120,40,0.55)'; ctx.fillRect(-12, -5, 24, 3); ctx.restore(); }
  ctx.restore();
  // flames: layered tongues, white-hot core
  const tongue = (dx, h, w, col0, col1) => {
    const fl = ctx.createLinearGradient(0, fy - h, 0, fy);
    fl.addColorStop(0, col0); fl.addColorStop(1, col1);
    ctx.fillStyle = fl; ctx.beginPath(); ctx.moveTo(fx + dx - w, fy - 6);
    ctx.bezierCurveTo(fx + dx - w, fy - h * 0.5, fx + dx - w * 0.2, fy - h * 0.7, fx + dx + w * 0.1, fy - h);
    ctx.bezierCurveTo(fx + dx + w * 0.4, fy - h * 0.65, fx + dx + w, fy - h * 0.45, fx + dx + w, fy - 6); ctx.closePath(); ctx.fill();
  };
  ctx.globalCompositeOperation = 'lighter';
  tongue(-14, 70, 22, 'rgba(255,90,20,0)', 'rgba(255,90,20,0.8)');
  tongue(16, 82, 24, 'rgba(255,110,30,0)', 'rgba(255,110,30,0.85)');
  tongue(0, 110, 30, 'rgba(255,150,40,0)', 'rgba(255,150,40,0.9)');
  tongue(2, 74, 16, 'rgba(255,220,120,0)', 'rgba(255,230,150,0.95)');
  tongue(0, 40, 9, 'rgba(255,255,230,0.2)', 'rgba(255,255,235,1)');
  ctx.globalCompositeOperation = 'source-over';
  // people around the fire, rim-lit by it
  const lit = 'rgba(255,140,60,0.85)';
  seated(ctx, fx - 150, 1000, 105, +1, lit);
  seated(ctx, fx + 150, 1004, 100, -1, lit);
  seated(ctx, fx - 60, 950, 78, +1, 'rgba(255,150,70,0.6)');   // across the fire
  standing(ctx, fx + 265, 1012, 170, lit);
  ctx.restore();
}

function paintFront(canvas) {
  const g = setup(canvas), { ctx, W, H } = g, r = rng(99);
  ctx.clearRect(0, 0, W, H);
  // big out-of-focus trees framing the edges (shallow depth of field)
  ctx.save(); ctx.translate(g.ox, g.oy); ctx.scale(g.s, g.s); ctx.filter = `blur(${7 * g.s}px)`;
  ctx.fillStyle = '#020309';
  for (const [x, h, w] of [[40, 1150, 420], [210, 900, 300], [1780, 1200, 440], [1620, 860, 280]]) ctx.fill(pinePath(r, x, 1110, h, w));
  ctx.restore();
  // vignette
  const v = ctx.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35, W / 2, H * 0.55, Math.max(W, H) * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
}

// live embers rising from the fire (CSS, on the GPU): placed on the painted fire, sized to the scene scale
function placeEmbers() {
  const box = document.getElementById('fire-embers');
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(window.innerWidth * dpr), H = Math.round(window.innerHeight * dpr);
  const s = Math.max(W / DESIGN_W, H / DESIGN_H), ox = (W - DESIGN_W * s) / 2, oy = H - DESIGN_H * s;
  const zoom = parseFloat(document.documentElement.style.zoom) || 1;
  const k = s / dpr / zoom;                                  // design px -> CSS px of the (zoomed) page
  box.style.left = `${((ox + 960 * s) / W * 100).toFixed(3)}%`;
  box.style.top = `${((oy + 940 * s) / H * 100).toFixed(3)}%`;
  if (!box.childElementCount) {
    const r = rng(31337); let html = '';
    for (let i = 0; i < 24; i++) {
      const d = 2.4 + r() * 2.8;
      html += `<i style="left:${((r() - .5) * 40).toFixed(1)}px;--d:${d.toFixed(2)}s;--delay:${(-r() * d).toFixed(2)}s;` +
        `--x1:${((r() - .5) * 60).toFixed(1)}px;--x2:${((r() - .5) * 140).toFixed(1)}px;--h:${(170 + r() * 230).toFixed(0)}px"></i>`;
    }
    box.innerHTML = html;
  }
  box.style.transform = `scale(${k.toFixed(4)})`;
  box.style.transformOrigin = '0 0';
}

// ---------- crimson moon: starry sky, a large moon, drifting clouds; the red glow and embers are CSS (GPU) ----------
function paintCrimsonSky(canvas) {
  const g = setup(canvas), { ctx, W, H } = g, r = rng(777);
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#020208'); sky.addColorStop(0.45, '#0a0816'); sky.addColorStop(0.75, '#1a0710'); sky.addColorStop(1, '#2a0508');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  const mx = W * 0.68, my = H * 0.3, mr = Math.min(W, H) * 0.17;
  const blob = (x, y, rad, col) => { const gr = ctx.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H); };
  blob(mx, my, mr * 5, 'rgba(255,230,210,0.12)');
  for (let i = 0; i < 1400; i++) {                     // starry sky, thinning toward the red horizon and the moon
    const x = r() * W, y = Math.pow(r(), 1.3) * H * 0.85, d = Math.hypot(x - mx, y - my);
    if (d < mr * 1.6) continue;
    const a = (0.2 + r() * 0.8) * Math.min(1, d / (mr * 3)) * (1 - y / H);
    ctx.fillStyle = `rgba(255,${230 + r() * 25},${220 + r() * 35},${a.toFixed(2)})`;
    ctx.beginPath(); ctx.arc(x, y, (r() < 0.05 ? 1.8 : 0.9) * (W / 1920), 0, Math.PI * 2); ctx.fill();
  }
  ctx.save(); ctx.shadowColor = 'rgba(255,240,225,0.65)'; ctx.shadowBlur = mr * 0.6;
  const disc = ctx.createRadialGradient(mx - mr * .3, my - mr * .3, mr * .1, mx, my, mr);
  disc.addColorStop(0, '#fffaf2'); disc.addColorStop(0.65, '#efe2d0'); disc.addColorStop(1, '#c9b49e');
  ctx.fillStyle = disc; ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  // the moon's face, lit from the upper left. The dark seas are huge old basins (craters too, worn smooth), so every
  // soft shadow belongs to a crater shape; the craters are shaded inside themselves only (a soft shadow on the near
  // wall, a soft lit far wall, a faint rim), with many sizes and ages (sharp young ones, worn old ones), flattened
  // toward the edge, fewer on the seas; then fine grain and a slightly darker limb.
  ctx.save(); ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.clip();
  const LX = -0.7, LY = -0.7;                                      // toward the light
  const shape = (cx, cy, fn) => {                                  // draw in the crater's frame, squashed toward the limb
    const dx = cx - mx, dy = cy - my, dd = Math.hypot(dx, dy) / mr, squash = Math.sqrt(Math.max(0.06, 1 - dd * dd)), rot = Math.atan2(dy, dx);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot); ctx.scale(squash, 1); ctx.rotate(-rot); fn(); ctx.restore();
  };
  const softDisc = (x, y, rad, inner, outer, soft = 1) => {             // a radial fill from inner colour to transparent
    const gr = ctx.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, inner); gr.addColorStop(Math.max(0, 1 - soft), inner); gr.addColorStop(1, outer);
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
  };
  // seas: a few great basins, mostly on the upper left and middle, each a cluster of overlapping soft discs
  const seas = [];
  for (let i = 0; i < 6; i++) {
    const a = -2.4 + (r() - 0.5) * 2.6, d = (0.15 + r() * 0.5) * mr, R = mr * (0.13 + r() * 0.2);
    const sx = mx + Math.cos(a) * d, sy = my + Math.sin(a) * d, tone = 0.16 + r() * 0.14;
    seas.push({ x: sx, y: sy, R });
    shape(sx, sy, () => { for (let k = 0; k < 4; k++) {
      const ox = (r() - 0.5) * R * 0.6, oy = (r() - 0.5) * R * 0.6, rr = R * (0.6 + r() * 0.4);
      softDisc(ox, oy, rr, `rgba(${104 + r() * 16 | 0},${92 + r() * 12 | 0},${88 + r() * 12 | 0},${tone.toFixed(2)})`, 'rgba(104,92,88,0)', 0.55);
    } });
  }
  const onSea = (x, y) => seas.some(sm => Math.hypot(x - sm.x, y - sm.y) < sm.R * 0.85);
  const crater = (cx, cy, cr, fresh) => shape(cx, cy, () => {
    ctx.save(); ctx.beginPath(); ctx.arc(0, 0, cr, 0, Math.PI * 2); ctx.clip();
    const k = 0.35 + fresh * 0.65;
    // near wall in shadow: dark toward the light side, fading across the floor
    softDisc(-LX * cr * 0.42, -LY * cr * 0.42, cr * 1.5, 'rgba(0,0,0,0)', `rgba(58,46,44,${(0.55 * k).toFixed(2)})`, 0.22);
    softDisc(0, 0, cr, `rgba(120,104,96,${(0.12 * k).toFixed(2)})`, `rgba(120,104,96,${(0.04 * k).toFixed(2)})`, 1);   // a darker floor
    // far wall catching the light
    const gr = ctx.createRadialGradient(LX * cr * 0.35, LY * cr * 0.35, cr * 1.05, LX * cr * 0.35, LY * cr * 0.35, cr * 1.4);
    gr.addColorStop(0, 'rgba(255,250,240,0)'); gr.addColorStop(0.4, `rgba(255,250,240,${(0.5 * k).toFixed(2)})`); gr.addColorStop(1, 'rgba(255,250,240,0)');
    ctx.fillStyle = gr; ctx.fillRect(-cr, -cr, cr * 2, cr * 2);
    ctx.restore();
    // a faint raised rim, brighter on the lit far side; young craters throw a pale blanket around them
    if (fresh > 0.75 && cr > mr * 0.02) softDisc(0, 0, cr * 2.1, `rgba(255,250,242,${(0.1 * fresh).toFixed(2)})`, 'rgba(255,250,242,0)', 0.6);
    ctx.strokeStyle = `rgba(255,250,240,${(0.3 * k).toFixed(2)})`; ctx.lineWidth = Math.max(0.5, cr * 0.07);
    ctx.beginPath(); ctx.arc(0, 0, cr * 1.04, Math.PI * 1.75, Math.PI * 2.75); ctx.stroke();
  });
  for (let i = 0; i < 140; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * mr * 0.97, cr = mr * (0.006 + r() ** 4 * 0.11);
    const cx = mx + Math.cos(a) * d, cy = my + Math.sin(a) * d;
    if (onSea(cx, cy) && r() < 0.7) continue;                     // the seas are smoother
    crater(cx, cy, cr, r() ** 1.5);
  }
  const tx = mx + mr * 0.34, ty = my - mr * 0.3;                   // a young bright crater with faint rays
  ctx.strokeStyle = 'rgba(255,252,246,0.1)'; ctx.lineWidth = Math.max(0.6, mr * 0.007);
  for (let i = 0; i < 16; i++) { const a = r() * Math.PI * 2, L = mr * (0.2 + r() * 0.55); ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx + Math.cos(a) * L, ty + Math.sin(a) * L); ctx.stroke(); }
  crater(tx, ty, mr * 0.028, 1);
  for (let i = 0; i < 2200; i++) {                                // grain
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * mr;
    ctx.fillStyle = r() < 0.5 ? `rgba(90,76,70,${(r() * 0.1).toFixed(3)})` : `rgba(255,252,245,${(r() * 0.1).toFixed(3)})`;
    ctx.fillRect(mx + Math.cos(a) * d, my + Math.sin(a) * d, 1.1, 1.1);
  }
  { // a gentle blur over the whole face, so seas, craters and grain read as one surface seen through the air
    const pad = Math.ceil(mr * 1.05), sx = Math.round(mx - pad), sy = Math.round(my - pad), sz = pad * 2;
    const tmp = document.createElement('canvas'); tmp.width = tmp.height = sz;
    tmp.getContext('2d').drawImage(canvas, sx, sy, sz, sz, 0, 0, sz, sz);
    ctx.filter = `blur(${(mr * 0.011).toFixed(1)}px)`; ctx.drawImage(tmp, sx, sy); ctx.filter = 'none';
  }
  const limb = ctx.createRadialGradient(mx, my, mr * 0.7, mx, my, mr);    // the edge darkens a little: a sphere
  limb.addColorStop(0, 'rgba(0,0,0,0)'); limb.addColorStop(1, 'rgba(90,70,60,0.22)');
  ctx.fillStyle = limb; ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
  ctx.restore();
  noiseOverlay(g, 18);
}
// clouds: wispy, smoke-like fog in separate banks with dark sky between them (not a band across the screen). A
// domain-warped fractal noise, tileable across x, is painted once at low resolution and drawn twice side by side on a
// canvas twice the screen width, so the CSS drift loops without a seam.
const SHADOW_GREYS = [[62, 76, 112], [98, 68, 100], [100, 84, 72]];   // cloud shadow hues: slate, plum, ash
function paintCrimsonClouds(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(window.innerWidth * dpr), H = Math.round(window.innerHeight * dpr);
  canvas.width = W * 2; canvas.height = H;
  const ctx = canvas.getContext('2d'), r = rng(2024);
  const S = 4, w = Math.ceil(W / S), h = Math.ceil(H / S);          // noise resolution: a quarter, smoothed when scaled up
  const P = 256, lat = new Float32Array(P * P);                      // value-noise lattice, periodic in x and y
  for (let i = 0; i < lat.length; i++) lat[i] = r();
  const fade = t => t * t * (3 - 2 * t);
  const vnoise = (x, y, period) => {                                 // period: lattice cells across the tile (x wraps)
    const xi = Math.floor(x), yi = Math.floor(y), fx = fade(x - xi), fy = fade(y - yi);
    const X0 = ((xi % period) + period) % period, X1 = (X0 + 1) % period, Y0 = ((yi % P) + P) % P, Y1 = (Y0 + 1) % P;
    const a = lat[Y0 * P + X0], b = lat[Y0 * P + X1], c = lat[Y1 * P + X0], d = lat[Y1 * P + X1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (u, v, base) => { let s = 0, amp = 0.5, f = 1; for (let o = 0; o < 5; o++) { s += amp * vnoise(u * base * f, v * base * f, base * f); amp *= 0.5; f *= 2; } return s; };
  // cloud banks: a few soft masses at different heights; gaps of open sky between them
  const banks = [];
  for (let i = 0; i < 4; i++) banks.push({ x: (i + r() * 0.6) / 4, y: 0.3 + r() * 0.45, rx: 0.2 + r() * 0.14, ry: 0.12 + r() * 0.1, k: 0.85 + r() * 0.3 });
  const dens = (u, v) => {                                           // cloud thickness at (u, v), 0..1
    let mask = 0;
    for (const bk of banks) {
      let dx = Math.abs(u - bk.x); dx = Math.min(dx, 1 - dx);         // banks wrap across the tile's edges
      const e = (dx / bk.rx) ** 2 + ((v - bk.y) / bk.ry) ** 2;
      mask = Math.max(mask, bk.k * Math.exp(-e * 1.6));
    }
    if (mask < 0.02) return 0;
    const wu = u + 0.08 * (fbm(u, v * 2, 4) - 0.5), wv = v + 0.12 * (fbm(u + 0.37, v * 2 + 0.5, 4) - 0.5);   // swirl
    return Math.max(0, Math.min(1, (fbm(wu, wv * 2.2, 8) * mask - 0.12) * 3.2));
  };
  // depth: the moon lights the clouds from above (bright tops where there is less cloud just above), their undersides
  // and thick cores are in shadow, the fire's red glow reaches the low ones; thin parts are mostly see-through
  const img = ctx.createImageData(w, h), px = img.data, up = 0.03;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const u = i / w, v = j / h, d = dens(u, v);
    if (d <= 0) continue;
    const above = dens(u, v - up);
    const lit = Math.max(0, Math.min(1, (d - above) * 2.5)), shade = Math.max(0, Math.min(1, (above - d) * 2.5 + d * 0.45));
    const red = Math.max(0, Math.min(1, (v - 0.4) * 1.6)) * (1 - lit);
    // the shadows' grey wanders between cool slate, plum and warm ash across the banks (a slow wave across the tile, broken up by noise)
    const hv = 0.5 + 0.5 * Math.sin(6.283 * (3 * u + 0.9 * v) + 6 * (fbm(u + 0.61, v * 1.5 + 0.2, 4) - 0.5)), k1 = Math.max(0, 1 - hv * 2), k3 = Math.max(0, hv * 2 - 1), k2 = 1 - k1 - k3;
    const tint = [0, 1, 2].map(c => SHADOW_GREYS[0][c] * k1 + SHADOW_GREYS[1][c] * k2 + SHADOW_GREYS[2][c] * k3);
    const base = [186 + 66 * lit + 40 * red, 180 + 60 * lit - 12 * red, 196 + 50 * lit - 6 * red];
    const o = (j * w + i) * 4;
    for (let c = 0; c < 3; c++) px[o + c] = base[c] + (tint[c] - base[c]) * Math.min(1, shade * 1.1);
    px[o + 3] = Math.round(Math.min(1, d ** 1.6 * (0.8 + 0.25 * lit)) * 140);
  }
  const tile = document.createElement('canvas'); tile.width = w; tile.height = h; tile.getContext('2d').putImageData(img, 0, 0);
  ctx.clearRect(0, 0, W * 2, H); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tile, 0, 0, W, H); ctx.drawImage(tile, W, 0, W, H);
}
// embers: blown up from a fire off screen on gusty air (ui/sky.js plans each one's winding path, speed, flicker and
// cooling core), each a round spark. Web Animations on transform / opacity only: the graphics card moves them, nothing is repainted. None when the launcher draws in software or motion
// is reduced.
const motionOk = () => !document.body.classList.contains('lowfx') && !matchMedia('(prefers-reduced-motion: reduce)').matches;
function placeCrimsonEmbers() {
  const box = document.getElementById('crimson-embers');
  const size = `${box.clientWidth}x${box.clientHeight}`;
  if (box.childElementCount && box.dataset.size === size) return;   // repainted for a new size: new paths
  box.dataset.size = size;
  const plan = emberPlan();
  box.innerHTML = plan.map(e => `<i style="left:${e.left.toFixed(2)}%;bottom:calc(${e.bottom.toFixed(2)}% - 10px);--sz:${e.sz.toFixed(2)}px"></i>`).join('');
  if (!motionOk() || !box.firstElementChild?.animate) return;
  const vw = box.clientWidth / 100, vh = box.clientHeight / 100;   // the box is the screen (in the launcher's zoomed pixels)
  [...box.children].forEach((el, i) => {
    const e = plan[i];
    const px = e.pts.map(p => ({ x: p.x * vw, y: p.y * vh }));
    const opts = { duration: e.d * 1000, delay: e.delay * 1000, iterations: Infinity, easing: 'linear' };
    el.animate(px.map((p, k) => ({ offset: e.pts[k].t,
      transform: `translate(${p.x.toFixed(0)}px, ${p.y.toFixed(0)}px)` })), opts);
    el.animate(e.alpha.map(a => ({ offset: a.t, opacity: +a.o.toFixed(2) })), opts);
    el.animate([{ offset: 0, opacity: 1 }, { offset: e.coreHold, opacity: 1 }, { offset: Math.max(e.coreHold + 0.02, e.coreEnd), opacity: 0 }, { offset: 1, opacity: 0 }],
      { ...opts, pseudoElement: '::before' });
  });
}

// shooting stars: now and then (every 20-60 s) one crosses the sky from off screen and passes behind the moon. Its
// layer sits between the painted stars and the clouds, and a mask cuts out the moon and its glow, so it never shows
// over the moon, the clouds, the embers or the launcher. Past the moon it is lower, where the clouds begin: it fades
// out there, as if into them. One small element, moved by the graphics card.
let meteorTimer = null;
function scheduleMeteor(first = false) {
  clearTimeout(meteorTimer);
  meteorTimer = setTimeout(shootMeteor, (first ? 8 + Math.random() * 20 : 20 + Math.random() * 40) * 1000);
}
export function shootMeteor() {
  scheduleMeteor();
  const box = document.getElementById('crimson-meteor');
  if (!box || document.hidden || document.body.dataset.theme !== 'crimson' || !motionOk() || !box.animate) return;
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;
  const p = meteorPath(w, h);
  const el = document.createElement('i');
  box.append(el);
  const at = (x, y) => `translate(${x.toFixed(0)}px, ${y.toFixed(0)}px) rotate(${p.deg.toFixed(1)}deg)`;
  const a = el.animate([{ transform: at(p.x0, p.y0), opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.64 }, { transform: at(p.x1, p.y1), opacity: 0 }],
    { duration: p.ms, easing: 'linear' });
  a.onfinish = a.oncancel = () => el.remove();
}
window.SC6_METEOR = shootMeteor;              // for a preview: shoot one now
scheduleMeteor(true);

function clearCanvas(id) { const c = document.getElementById(id); c.getContext('2d').clearRect(0, 0, c.width, c.height); }

// ---------- background scenes (a launcher theme's "scene" value, ui/themes.js; app.js sets body[data-scene]) ----------
// Each theme paints the three layers (back / mid / front) and says whether the fire embers belong to it.
export const THEMES = {
  crimson: { name: 'Crimson moon', paint() { paintCrimsonSky(document.getElementById('bg-back')); paintCrimsonClouds(document.getElementById('bg-clouds'));
    clearCanvas('bg-mid'); clearCanvas('bg-front'); placeCrimsonEmbers(); }, embers: false },
  campfire: { name: 'Moonlit campfire', paint() { paintBack(document.getElementById('bg-back')); paintMid(document.getElementById('bg-mid'));
    paintFront(document.getElementById('bg-front')); placeEmbers(); }, embers: true },
};
window.SC6_THEMES = THEMES;
export function currentTheme() { const id = document.body.dataset.scene; return THEMES[id] ? id : 'crimson'; }

export function paintScene() {
  const t0 = performance.now();
  if (['image', 'none'].includes(document.body.dataset.scene)) {        // the theme's own picture, or no scene: CSS only
    for (const c of ['bg-back', 'bg-clouds', 'bg-mid', 'bg-front']) clearCanvas(c);
    document.body.dataset.theme = ''; document.getElementById('fire-embers').hidden = true;
    return Math.round(performance.now() - t0);
  }
  const id = currentTheme();
  document.body.dataset.theme = id;
  document.getElementById('fire-embers').hidden = !THEMES[id].embers;
  THEMES[id].paint();
  return Math.round(performance.now() - t0);
}
addEventListener('sc6-theme', () => { window.__sceneMs = paintScene(); });
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(paintScene, 250); });
// paint after the first frame so the title shows at once
requestAnimationFrame(() => setTimeout(() => { window.__sceneMs = paintScene(); }, 0));
