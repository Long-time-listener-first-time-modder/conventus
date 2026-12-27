// The crimson moon's sky as a painting that keeps being painted (WebGL2). Three steps per picture:
//   1. a small, soft picture of the scene: night sky, moon and its glow, billowing clouds lit by the moon that roll and
//      change shape as they drift, the red glow at the horizon (alpha = how much cloud there is)
//   2. thousands of brush strokes laid over it, broad to fine: each takes the colour under it, follows the shapes, is
//      brushed on, carried along by the wind, and painted over by the next one. The fine ones only go where there is
//      something to paint, so quiet sky stays quiet
//   3. the paint's ridges lit from the upper left, the stars and the shooting stars behind the clouds
// 30 pictures a second at up to 1920 wide; nothing at all while the page is hidden or paused.
import { rng } from './sky.js';

export const MOON_AT = { x: 0.68, y: 0.30, r: 0.17 };     // of the width, the height, the shorter side
const FPS = 30, REF_H = 360, MAX_W = 1920;
// broad to fine: how many strokes (at 16:9), half length and half width (of the height), how long one stays (s), and how
// much there must be to paint (0 = strokes everywhere)
export const LAYERS = [
  { n: 1500, len: 0.105, wid: 0.024, life: 18, need: 0, lod: 3.4 },
  { n: 5200, len: 0.052, wid: 0.0115, life: 13, need: 0.010, lod: 2 },
  { n: 13000, len: 0.027, wid: 0.0056, life: 10, need: 0.028, lod: 0.8 },
  { n: 12000, len: 0.0155, wid: 0.0029, life: 8, need: 0.060, lod: 0 },
];

const QUAD = `#version 300 es
out vec2 uv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); uv = p; gl_Position = vec4(p*2.-1., 0., 1.); }`;

const SCENE = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform float T, asp; uniform vec3 moon; uniform sampler2D moonTex; uniform float hasMoon;
float h3(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*n3(p); p=p*2.03+vec3(17.1,9.2,3.7); a*=.5; } return s; }
// round heads: domes standing on wandering points, the tallest one wins; small ones turn over faster than large ones
vec2 h2(vec2 p){ vec3 q = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q += dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float domes(vec2 p, float t){
  vec2 i = floor(p), f = p-i; float m = 0.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 g = vec2(x,y), o = h2(i+g);
    vec2 c = g+.5+.36*vec2(sin(t*(.6+o.x)+o.y*6.28), cos(t*(.6+o.y)+o.x*6.28))-f;
    float R = .62+.28*o.x*(1.+.35*sin(t*.8+o.y*9.)), z = 1.-dot(c,c)/(R*R); m = max(m, z > 0. ? sqrt(z)*(.75+.25*o.y) : 0.); }
  return m;
}
// how high the cloud stands towards us at p; below 0 = open sky
float cloud(vec2 p){
  vec2 d = p-moon.xy; float r = length(d), sw = .80*exp(-r*1.8);                          // the sky turns round the moon
  vec2 q = moon.xy + mat2(cos(sw),-sin(sw),sin(sw),cos(sw))*d;
  q.x += T*.0085;
  vec2 cu = vec2(fbm(vec3(q*1.7, T*.020)), fbm(vec3(q*1.7+7.3, T*.020+4.)))-.47;            // slow curls
  q += .15*cu;
  float bank = fbm(vec3(q*vec2(1.15,2.3)+2.4, T*.013)), y = p.y;
  float where_ = .20*smoothstep(.0,.55,y) - .30*smoothstep(.80,1.,y) - .26*exp(-pow(r/.26,4.));
  vec2 v = q*vec2(1.,1.35)+.05*cu.yx;
  float b = domes(v*3.5, T*.10)*.64 + domes(v*7.6+3.7, T*.15)*.27 + domes(v*16.+8.1, T*.22)*.075;
  return (bank-.575+where_)*2.2 + b*.62 - .25;
}
void main(){
  vec2 p = vec2(uv.x*asp, 1.-uv.y); vec2 d = p-moon.xy; float r = length(d), a = atan(d.y,d.x);
  // night: near black above, ultramarine and teal round the moon, wine red to ember orange at the horizon
  float wob = fbm(vec3(p*2.3, T*.015)), ring = fbm(vec3(r*7.-T*.01, a*1.1, 3.));
  vec3 c = mix(vec3(.010,.014,.046), vec3(.026,.050,.150), smoothstep(-.1,.75,p.y+.35*(wob-.5)));
  c += vec3(.030,.150,.300)*exp(-r*2.5)*(.62+.85*ring) + vec3(.26,.40,.56)*exp(-max(0.,r-moon.z)*13.)*.72;
  c = mix(c, c.zyx*vec3(.75,.55,1.05)+vec3(.02,0.,.03), .38*smoothstep(.45,.72,fbm(vec3(p*1.7+4.,T*.01))));
  float hz = p.y + .16*(fbm(vec3(p.x*1.5-T*.012, p.y*3.2, T*.03))-.5);
  c = mix(c, vec3(.150,.016,.044), smoothstep(.60,.92,hz)*.92);
  c = mix(c, vec3(.66,.190,.055), smoothstep(.86,1.10,hz)*(.12+1.0*smoothstep(.38,.62,fbm(vec3(p.x*1.9+T*.014, 2., T*.02)))));
  if (r < moon.z*1.02){
    vec2 m = d/moon.z; vec3 disc = vec3(.62,.66,.70);
    if (hasMoon > .5) { vec4 t = texture(moonTex, m*MOONR+.5); disc = mix(disc, pow(t.rgb,vec3(1.12))*vec3(1.16,1.18,1.20), t.a); }
    c = mix(c, disc, smoothstep(1.02,.975,length(m)));
  }
  float z = cloud(p), k = smoothstep(.0,.17,z);
  if (k > .003){
    const float e = .0065; vec2 L = normalize(moon.xy-p+1e-4);
    vec2 g = vec2(cloud(p+vec2(e,0.))-z, cloud(p+vec2(0.,e))-z)/e;
    vec3 N = normalize(vec3(-g*.115, 1.)); float nearM = .16+1.05*exp(-r*1.55), low = smoothstep(.48,.90,p.y);
    float dif = dot(N, normalize(vec3(L*.90,.30))), thick = smoothstep(.15,1.05,z), shut = smoothstep(.0,.75,cloud(p+L*.075)-z*.55);
    float lit = smoothstep(.12,.98,dif)*(1.-.62*shut);
    float rim = (1.-smoothstep(.0,.30,z))*smoothstep(.0,.7,dot(normalize(-g+1e-4),L));                         // light through the thin edge facing the moon
    vec3 deep = mix(vec3(.020,.032,.085), vec3(.085,.020,.050), low), body = mix(vec3(.070,.125,.262), vec3(.165,.050,.088), low);
    vec3 hi = mix(vec3(.80,.88,.97), vec3(.80,.56,.58), low);
    vec3 col = mix(deep, body, smoothstep(-.25,.45,dif)*(1.-.35*thick)+.12);
    col = mix(col, body*1.9, smoothstep(.05,.45,lit)*.75*nearM); col = mix(col, hi, clamp(lit*lit*1.25+rim*.60,0.,1.)*nearM);
    col += vec3(.60,.15,.045)*smoothstep(.15,.9,dot(N, normalize(vec3(0.,.9,.3))))*smoothstep(.45,.95,p.y)*.46;      // the horizon's fire on their undersides
    c = mix(c, col, k*mix(.97,.80,exp(-pow(r/moon.z,4.))));
  }
  o = vec4(c, k);
}`;

const STROKE_V = `#version 300 es
precision highp float;
layout(location=0) in vec4 seed; layout(location=1) in vec4 kind; layout(location=2) in vec2 more;   // seed: 4 random; kind: half length, half width, life, need; more: lod, layer
uniform sampler2D scene; uniform float T, asp; uniform vec3 moon;
out vec2 st; flat out vec4 paint; flat out vec4 look; out float wet;
float h(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec3 at(vec2 p, float l){ return textureLod(scene, vec2(p.x/asp, 1.-p.y), l).rgb; }
float lum(vec2 p, float l){ return dot(at(p,l), vec3(.35,.5,.15)); }
void main(){
  float life = kind.z*(.75+.5*seed.z), age = T/life+seed.w*37., turn = floor(age), t = fract(age);
  vec2 rnd = vec2(h(seed.xy*91.7+turn), h(seed.yx*57.3+turn*1.31)), rn2 = vec2(h(seed.zw*77.1+turn*.77), h(seed.wz*33.9+turn*2.13));
  vec2 p = (rnd*1.12-.06)*vec2(asp,1.);
  p.x -= (t-.5)*life*.0085;                                                                 // carried by the same wind as the clouds
  float e = kind.y*.9, l = more.x;
  vec2 g = vec2(lum(p+vec2(e,0.),l)-lum(p-vec2(e,0.),l), lum(p+vec2(0.,e),l)-lum(p-vec2(0.,e),l));
  float gs = length(g), need = kind.w;
  vec3 c = at(p,l); float nearMoon = smoothstep(1.35,.9,length(p-moon.xy)/moon.z);
  if (need > 0.) { vec3 b = at(p, l+2.6); gs += length(c-b)*.45; }
  float show = need > 0. ? smoothstep(need*.55, need*1.5, gs+nearMoon*.05) : 1.;
  // along the shapes; where there are none, round the moon, and level towards the horizon
  vec2 d = p-moon.xy; float around = atan(d.x,-d.y), level = .22*sin(p.x*5.+p.y*9.), lowr = smoothstep(.55,.9,p.y);
  vec2 ev = mix(vec2(cos(2.*around),sin(2.*around)), vec2(cos(2.*level),sin(2.*level)), lowr);
  float along = atan(g.x,-g.y), w = length(g)/(length(g)+.006);
  vec2 dv = mix(ev, vec2(cos(2.*along),sin(2.*along)), w);
  float th = .5*atan(dv.y,dv.x) + (rn2.x-.5)*(more.y < .5 ? .5 : .24);
  if (rn2.y > .5) th += 3.14159;
  int seg = gl_VertexID/2; float u = float(seg)/7.*2.-1., v = float(gl_VertexID%2)*2.-1.;
  float len = kind.x*(.65+.8*seed.x), wid = kind.y*(.7+.65*seed.y);
  float bend = (rn2.x+rn2.y-1.)*(more.y < 1.5 ? .55 : .35);
  vec2 q = vec2(u*len, bend*len*(u*u-.33)); vec2 nrm = normalize(vec2(-2.*bend*u, 1.)); q += nrm*v*wid;
  vec2 w2 = p + mat2(cos(th),sin(th),-sin(th),cos(th))*q;
  gl_Position = show < .02 ? vec4(2.) : vec4(w2.x/asp*2.-1., 1.-w2.y*2., 0., 1.);
  st = vec2(u,v)*.5+.5; wet = smoothstep(0.,.13,t)*1.35;                                     // laid down from one end to the other
  // no two strokes of quite the same mix
  float val = 1.+(seed.x-.5)*(more.y < 1.5 ? .24 : .15), warm = (rn2.y-.5)*(more.y < 1.5 ? 1. : .5);
  c = c*val + (seed.z-.5)*.010; c *= vec3(1.+warm*.15, 1.+(seed.w-.5)*.07, 1.-warm*.15);
  paint = vec4(max(c,0.), show*smoothstep(1.,.80,t));
  look = vec4(floor(rnd.x*8.), .55+.45*seed.y, more.y, 0.);
}`;
const STROKE_F = `#version 300 es
precision highp float; in vec2 st; flat in vec4 paint; flat in vec4 look; in float wet;
layout(location=0) out vec4 col; layout(location=1) out vec4 hgt; uniform sampler2D brush;
void main(){
  vec4 b = texture(brush, vec2(st.x, (look.x+.02+st.y*.96)/8.));
  float a = b.r*paint.a*smoothstep(0.,.18, wet-st.x); if (a < .01) discard;
  col = vec4(paint.rgb*(.86+.28*b.g), a); hgt = vec4(b.g*look.y, 0., 0., a*.9);
}`;

const GROUND = `#version 300 es
precision highp float; in vec2 uv; layout(location=0) out vec4 col; layout(location=1) out vec4 hgt; uniform sampler2D scene;
void main(){ col = vec4(textureLod(scene, uv, 3.).rgb*.92, 1.); hgt = vec4(.35,0.,0.,1.); }`;

const FINISH = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D paint, hgt, scene, stars; uniform vec2 px; uniform float T, asp; uniform vec3 moon; uniform vec4 met; uniform float metA; uniform sampler2D moonTex; uniform float hasMoon;
void main(){
  vec3 c = texture(paint, uv).rgb;
  vec2 md = (vec2(uv.x*asp, 1.-uv.y)-moon.xy)/moon.z; float mr = length(md);
  if (hasMoon > .5 && mr < 1.03) { vec4 mt = texture(moonTex, md*MOONR+.5); float ck = textureLod(scene, uv, 1.).a;
    c = mix(c, mt.rgb*vec3(1.10,1.13,1.17), mt.a*(1.-smoothstep(.10,.75,ck))*.74*smoothstep(1.03,.97,mr)); }
  float x1 = texture(hgt, uv+vec2(px.x,0.)).r-texture(hgt, uv-vec2(px.x,0.)).r, y1 = texture(hgt, uv+vec2(0.,px.y)).r-texture(hgt, uv-vec2(0.,px.y)).r;
  float l = clamp(-x1*.62+y1*.80, -.5, .5), lumi = dot(c, vec3(.3,.55,.15));
  c *= 1.+l*.62; c += max(l,0.)*l*.35*(.05+lumi);                                            // ridges catch the light, hollows lose it
  vec2 p = vec2(uv.x*asp, 1.-uv.y); float r = length(p-moon.xy), k = textureLod(scene, uv, 1.).a;
  float open_ = (1.-smoothstep(.03,.35,k))*smoothstep(moon.z*1.03,moon.z*1.5,r);
  vec4 s = texture(stars, uv); float tw = .78+.22*sin(T*(.6+s.a*2.6)+s.a*60.);
  c += s.rgb*open_*tw*(1.-smoothstep(.55,.85,p.y));
  if (metA > 0.) { vec2 a = met.xy, b = met.zw, ab = b-a; float h = clamp(dot(p-a,ab)/dot(ab,ab),0.,1.); float q = length(p-a-ab*h);
    c += vec3(1.,.93,.84)*metA*open_*h*h*smoothstep(.0016*(.35+h),0.,q); }
  o = vec4(c, 1.);
}`;

/** Eight brush marks under one another (r: where paint is, g: how high it stands): bristles of their own width and load,
 *  ragged ends, and the paint running out along the stroke. */
function brushes(W = 256, H = 64, N = 8) {
  const out = new Uint8Array(W * H * N * 4), r = rng(90210);
  const smooth = (n, cells) => { const g = Array.from({ length: cells + 1 }, r); return i => { const f = i / n * cells, k = Math.floor(f), t = f - k, e = t * t * (3 - 2 * t); return g[k] + (g[Math.min(cells, k + 1)] - g[k]) * e; }; };
  for (let b = 0; b < N; b++) {
    const load = smooth(H, 9), fine = smooth(H, 26), start = smooth(H, 13), stop = smooth(H, 15), dry = 0.25 + r() * 0.6, edgeT = smooth(W, 7), edgeB = smooth(W, 7);
    const grain = Array.from({ length: 24 }, () => smooth(W, 14));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const u = x / (W - 1), v = y / (H - 1) * 2 - 1, br = load(y) * 0.55 + fine(y) * 0.45;
      const round = 0.10 * v * v, s0 = 0.02 + round + start(y) * 0.09, s1 = 0.98 - round - stop(y) * (0.10 + 0.22 * dry);
      const clampS = q => Math.max(0, Math.min(1, q));
      const ends = clampS((u - s0) / 0.03) * clampS((s1 - u) / 0.05);
      const lim = 0.93 - 0.16 * (v < 0 ? edgeT(x) : edgeB(x)), side = clampS((lim - Math.abs(v)) / 0.10);
      const gr = grain[Math.floor(y / H * 24)](x), out_ = clampS((u - 0.45) / 0.5) * dry;       // the paint runs out: gaps between the bristles
      const gap = clampS(1 - Math.max(0, out_ * 1.25 - br * 0.75 - gr * 0.35) * 4);
      const o = ((b * H + y) * W + x) * 4;
      out[o] = 255 * ends * side * gap * 0.97;
      out[o + 1] = 255 * clampS(0.18 + br * 0.55 + (gr - 0.5) * 0.18 + 0.30 * Math.max(0, Math.abs(v) - 0.55) + 0.25 * clampS((u - s1 + 0.12) / 0.12));
      out[o + 3] = 255;
    }
  }
  return { W, H: H * N, data: out };
}

/** The stars, each a dab of the brush: white, a few blue or ember orange, the big ones with two crossing strokes. a: its own twinkle. */
function paintStars(W, H) {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), r = rng(1337), s = H / 1080;
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 430; i++) {
    const px = r() * W, py = r() ** 1.35 * H * 0.8, big = r() ** 7, q = r(), al = 0.28 + r() * 0.6, sz = (0.55 + big * 2.3 + r() * 0.5) * s;
    const col = q < 0.72 ? '240,240,235' : q < 0.86 ? '175,205,255' : '255,160,80';
    x.save(); x.translate(px, py); x.rotate(r() * 6.28); x.fillStyle = `rgba(${col},${al.toFixed(2)})`;
    x.beginPath(); x.ellipse(0, 0, sz * 1.25, sz * 0.85, 0, 0, 7); x.fill();
    if (big > 0.42) for (const [ln, a0] of [[4.6, 0], [3.0, 1.45]]) { x.save(); x.rotate(a0); x.beginPath(); x.ellipse(0, 0, sz * ln * 0.62, sz * 0.22, 0, 0, 7); x.fill(); x.restore(); }
    x.restore();
  }
  return c;
}

/** Starts the painting on canvas; null when this browser has no WebGL2. The first time ever the graphics driver needs a
 *  few seconds to prepare the programs: that runs beside the page, `ready` says when the first picture stands (it fails
 *  when the programs do not work here). */
export function createLivingSky(canvas, { moonImage = null, moonR = 0.5, still = false } = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
  if (!gl) return null;
  const progs = [], prog = (v, f) => {
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
    gl.linkProgram(p); const o = { p, u: {} }; progs.push(o); return o;
  };
  const beside = gl.getExtension('KHR_parallel_shader_compile');
  const built = async () => {                              // asked too early, the page would wait for the driver
    while (beside && !gl.isContextLost() && !progs.every(o => gl.getProgramParameter(o.p, beside.COMPLETION_STATUS_KHR))) await new Promise(r => setTimeout(r, 30));
    for (const { p, u } of progs) {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('living sky: ' + (gl.getProgramInfoLog(p) || gl.getAttachedShaders(p)?.map(s => gl.getShaderInfoLog(s)).join(' ') || 'no graphics card'));
      for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    }
  };
  const scene = prog(QUAD, SCENE.replaceAll('MOONR', moonR.toFixed(5))), stroke = prog(STROKE_V, STROKE_F), fin = prog(QUAD, FINISH.replaceAll('MOONR', moonR.toFixed(5))), ground = prog(QUAD, GROUND);
  const tex = (w, h, data = null, { mip = false, repeat = false } = {}) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (data instanceof HTMLElement) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const a of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, a, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  };
  const B = brushes(), brushTex = tex(B.W, B.H, B.data, { mip: true });
  const moonTex = moonImage?.naturalWidth ? tex(0, 0, moonImage, { mip: true }) : tex(1, 1, new Uint8Array(4));
  const empty = gl.createVertexArray(), vao = gl.createVertexArray();
  let size = null, count = 0, timer = 0, paused = false, met = null, buf = null;

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2), w0 = Math.max(1, Math.round(innerWidth * dpr)), h0 = Math.max(1, Math.round(innerHeight * dpr)), k = Math.min(1, MAX_W / w0);
    const W = Math.round(w0 * k), H = Math.round(h0 * k), asp = W / H;
    if (size && size.W === W && size.H === H) return;
    if (size) { for (const t of size.tex) gl.deleteTexture(t); for (const f of size.fbo) gl.deleteFramebuffer(f); }
    canvas.width = W; canvas.height = H;
    const rw = Math.round(REF_H * asp), ref = tex(rw, REF_H, null, { mip: true }), col = tex(W, H), hgt = tex(W, H);
    const fbo = ts => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); ts.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0)); gl.drawBuffers(ts.map((_, i) => gl.COLOR_ATTACHMENT0 + i)); return f; };
    const fRef = fbo([ref]), fPaint = fbo([col, hgt]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); const stars = tex(0, 0, paintStars(W, H)); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    size = { W, H, asp, rw, ref, col, hgt, stars, fRef, fPaint, tex: [ref, col, hgt, stars], fbo: [fRef, fPaint] };
    const r = rng(77), rows = [];
    LAYERS.forEach((L, i) => { for (let n = Math.round(L.n * asp / (16 / 9)); n > 0; n--) rows.push(r(), r(), r(), r(), L.len, L.wid, L.life, L.need, L.lod, i); });
    count = rows.length / 10;
    if (buf) gl.deleteBuffer(buf);
    gl.bindVertexArray(vao); buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(rows), gl.STATIC_DRAW);
    [[4, 0], [4, 16], [2, 32]].forEach(([n, o], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 40, o); gl.vertexAttribDivisor(i, 1); });
    gl.bindVertexArray(null);
  }
  const bind = (unit, t, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, unit); };
  function draw(T) {
    if (gl.isContextLost()) return;
    const { W, H, asp } = size, m = [MOON_AT.x * asp, MOON_AT.y, MOON_AT.r * Math.min(1, asp)];
    gl.disable(gl.BLEND); gl.bindVertexArray(empty);
    gl.bindFramebuffer(gl.FRAMEBUFFER, size.fRef); gl.viewport(0, 0, size.rw, REF_H); gl.useProgram(scene.p);
    gl.uniform1f(scene.u.T, T); gl.uniform1f(scene.u.asp, asp); gl.uniform3f(scene.u.moon, ...m); gl.uniform1f(scene.u.hasMoon, moonImage?.naturalWidth ? 1 : 0); bind(0, moonTex, scene.u.moonTex);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, size.ref); gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindFramebuffer(gl.FRAMEBUFFER, size.fPaint); gl.viewport(0, 0, W, H); 
    gl.useProgram(ground.p); bind(0, size.ref, ground.u.scene); gl.drawArrays(gl.TRIANGLES, 0, 3);      // the ground tone: no bare canvas between the strokes
    gl.useProgram(stroke.p); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(stroke.u.T, T); gl.uniform1f(stroke.u.asp, asp); gl.uniform3f(stroke.u.moon, ...m);
    bind(0, size.ref, stroke.u.scene); bind(1, brushTex, stroke.u.brush);
    gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 16, count); gl.bindVertexArray(empty); gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.useProgram(fin.p);
    bind(0, size.col, fin.u.paint); bind(1, size.hgt, fin.u.hgt); bind(2, size.ref, fin.u.scene); bind(3, size.stars, fin.u.stars); bind(4, moonTex, fin.u.moonTex); gl.uniform1f(fin.u.hasMoon, moonImage?.naturalWidth ? 1 : 0);
    gl.uniform2f(fin.u.px, 1 / W, 1 / H); gl.uniform1f(fin.u.T, T); gl.uniform1f(fin.u.asp, asp); gl.uniform3f(fin.u.moon, ...m);
    const now = performance.now(); let A = 0;
    if (met) { const t = (now - met.t0) / met.ms; if (t >= 1) met = null; else { const at = q => [(met.x0 + (met.x1 - met.x0) * q), (met.y0 + (met.y1 - met.y0) * q)], a = at(t - 0.035), b = at(t); gl.uniform4f(fin.u.met, ...a, ...b); A = Math.min(1, t * 4, (0.8 - t) * 5); } }
    gl.uniform1f(fin.u.metA, Math.max(0, A));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const clock = () => 400 + performance.now() / 1000;
  let last = 0;
  function tick(now) {
    timer = requestAnimationFrame(tick);
    if (paused || document.hidden || now - last < 1000 / FPS - 2) return;
    last = now; draw(clock());
  }
  let live = false, api = null;
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); api.stop(); api.lost?.(); });
  api = {
    count: () => count, draw, resize() { if (live) { resize(); draw(clock()); } },
    pause(on) { paused = !!on; }, stop() { live = false; cancelAnimationFrame(timer); },
    /** a shooting star along p (sky.js meteorPath for a w x h box), behind the clouds and the moon */
    meteor(p, w, h) { met = { x0: p.x0 / h, y0: p.y0 / h, x1: p.x1 / h, y1: p.y1 / h, ms: p.ms, t0: performance.now() }; },
    lost: null,
    ready: null,
  };
  api.ready = built().then(() => { live = true; resize(); draw(clock()); if (!still) timer = requestAnimationFrame(tick); });
  return api;
}
