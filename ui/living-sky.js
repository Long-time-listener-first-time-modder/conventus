// SPDX-License-Identifier: MIT
// The crimson moon's sky as a painting that keeps being painted (WebGL2). Three steps per picture:
//   1. a small, soft picture of the scene: night sky, moon and its glow, billowing clouds lit by the moon that roll and
//      change shape as they drift, the red glow at the horizon (alpha = how much cloud there is)
//   2. thousands of brush strokes laid over it, broad to fine: each takes the colour under it, lies along the shapes and
//      the strokes round it, is brushed on, rides on its cloud, and is painted over by the next one. The fine ones only go where there is
//      something to paint, so quiet sky stays quiet
//   3. the paint's ridges lit from the upper left, the stars and the shooting stars behind the clouds
// 30 pictures a second at up to 1920 wide; nothing at all while the page is hidden or paused.
import { rng } from './sky.js';

export const MOON_AT = { x: 0.68, y: 0.30, r: 0.17 };     // of the width, the height, the shorter side
const FPS = 30, REF_H = 360, MAX_W = 1920;
/** Seconds of the sky per real second: a calm night. */
export const PACE = 0.45;
// broad to fine: how many strokes (at 16:9), half length and half width (of the height), how long one stays (s of the sky), and how
// much there must be to paint (0 = strokes everywhere)
export const LAYERS = [
  { n: 1500, len: 0.105, wid: 0.024, life: 46, need: 0 },
  { n: 5200, len: 0.052, wid: 0.0115, life: 42, need: 0.010 },
  { n: 13000, len: 0.027, wid: 0.0056, life: 38, need: 0.028 },
  { n: 12000, len: 0.0155, wid: 0.0029, life: 34, need: 0.060 },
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
    vec2 c = g+.16+.68*o+.13*vec2(sin(t*(.35+.4*o.y)+o.x*40.), sin(t*(.25+.3*o.x)+o.y*40.))-f;
    float R = .62+.28*o.x*(1.+.45*sin(t*(.6+.5*o.x)+o.y*50.)), z = 1.-dot(c,c)/(R*R); m = max(m, z > 0. ? sqrt(z)*(.75+.25*o.y) : 0.); }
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
  float b = domes(v*3.5, T*.10)*.64 + domes(v*7.6+3.7, T*.12)*.27 + domes(v*16.+8.1, T*.14)*.075;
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

// What each stroke remembers from picture to picture, one texel each: where it is, its direction and curve, its paint.
// It is laid down along the shapes and the strokes round it and keeps that: it rides on its cloud, may lean over a
// little (never spin) and its paint blends slowly. The clouds change because new strokes go over the old ones.
const MEMORY = `#version 300 es
precision highp float; precision highp int;
layout(location=0) out vec4 place; layout(location=1) out vec4 paint; layout(location=2) out vec4 born;      // x, y, direction, curve; colour, how much it shows; which turn
uniform sampler2D scene, seeds, kinds, place0, paint0, born0; uniform float T, dt, asp; uniform vec3 moon;
float h(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec4 at(vec2 p, float l){ return textureLod(scene, vec2(p.x/asp, 1.-p.y), l); }
float lum(vec2 p, float l){ return dot(at(p,l).rgb, vec3(.35,.5,.15)); }
vec2 slope(vec2 p, float e, float l){ return vec2(lum(p+vec2(e,0.),l)-lum(p-vec2(e,0.),l), lum(p+vec2(0.,e),l)-lum(p-vec2(0.,e),l)); }
// the way the brush goes at p: along the shapes; where there are none round the moon, level towards the horizon
float way(vec2 p, float e, float l){
  vec2 d = p-moon.xy, g = slope(p,e,l); float around = atan(d.x,-d.y), level = .22*sin(p.x*5.+p.y*9.), along = atan(g.x,-g.y), w = length(g)/(length(g)+.010);
  vec2 ev = mix(vec2(cos(2.*around),sin(2.*around)), vec2(cos(2.*level),sin(2.*level)), smoothstep(.55,.9,p.y));
  vec2 v = mix(ev, vec2(cos(2.*along),sin(2.*along)), w); return .5*atan(v.y,v.x);
}
float turnTo(float a){ return a-3.14159265*floor(a/3.14159265+.5); }                       // the short way round: a stroke has no front or back
void main(){
  ivec2 id = ivec2(gl_FragCoord.xy); vec4 seed = texelFetch(seeds,id,0), kind = texelFetch(kinds,id,0), P = texelFetch(place0,id,0), C = texelFetch(paint0,id,0);
  float layer = floor(seed.w*8.), s3 = fract(seed.w*8.), life = kind.z*(.75+.5*seed.z), turn = floor(T/life+s3*37.);
  vec2 rnd = vec2(h(seed.xy*91.7+turn), h(seed.yx*57.3+turn*1.31)), rn2 = vec2(h(seed.zy*77.1+turn*.77+s3), h(seed.yz*33.9+turn*2.13+s3));
  bool fresh = dt <= 0. || abs(texelFetch(born0,id,0).x-turn) > .5;
  float l = layer < .5 ? 3.4 : layer < 1.5 ? 2. : layer < 2.5 ? .8 : 0., e = kind.y*1.6, need = kind.w;
  vec2 p = fresh ? (rnd*1.12-.06)*vec2(asp,1.) : P.xy;
  if (!fresh) {                                                                            // on a cloud: along with it, round the moon as it goes
    vec2 d = p-moon.xy; float sw = .80*exp(-length(d)*1.8);
    p += mat2(cos(sw),sin(sw),-sin(sw),cos(sw))*vec2(-.0085,0.)*dt*smoothstep(.15,.7,at(p,1.5).a)*(layer < .5 ? 0. : layer < 1.5 ? .5 : 1.);      // the broad ones stay: no bare patch where a cloud leaves
  }
  float lay = min(l+1.4, 4.), dir = way(p,e,lay), want = dir+(rn2.x-.5)*(layer < .5 ? .42 : .22);
  float len = kind.x*(.65+.8*seed.x); vec2 u = vec2(cos(dir),sin(dir))*len*.75;
  float curve = clamp(turnTo(way(p+u,e,lay)-way(p-u,e,lay))*.30,-.42,.42)+(rn2.y-.5)*.14;     // bent as the strokes at its two ends lie
  vec4 here = at(p,l); vec3 c = here.rgb; float gs = length(slope(p,kind.y*.9,l));
  if (need > 0.) gs += length(c-at(p,l+2.6).rgb)*.45;
  float show = need > 0. ? smoothstep(need*.55, need*1.5, gs+smoothstep(1.35,.9,length(p-moon.xy)/moon.z)*.05) : 1.;
  if (fresh) { place = vec4(p, rn2.y > .5 ? want+3.14159265 : want, curve); paint = vec4(c, show); }
  else {
    float lean = clamp(turnTo(want-P.z)*.10, -.035, .035)*dt;                                // at most 2 degrees a second
    place = vec4(p, P.z+lean, mix(P.w, curve, 1.-exp(-dt*.18)));
    paint = vec4(mix(C.rgb, c, 1.-exp(-dt*.40)), mix(C.a, show, 1.-exp(-dt*.35)));
  }
  born = vec4(turn,0.,0.,1.);
}`;

const STROKE_V = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D seeds, kinds, place0, paint0; uniform float T, asp; uniform int across;
out vec2 st; flat out vec4 paint; flat out vec4 look;
float h(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
  ivec2 id = ivec2(gl_InstanceID%across, gl_InstanceID/across); vec4 seed = texelFetch(seeds,id,0), kind = texelFetch(kinds,id,0), P = texelFetch(place0,id,0), C = texelFetch(paint0,id,0);
  float layer = floor(seed.w*8.), s3 = fract(seed.w*8.), life = kind.z*(.75+.5*seed.z), age = T/life+s3*37., turn = floor(age), t = fract(age);
  float r1 = h(seed.xy*91.7+turn), r2 = h(seed.yz*33.9+turn*2.13+s3);
  int seg = gl_VertexID/2; float u = float(seg)/7.*2.-1., v = float(gl_VertexID%2)*2.-1.;
  float len = kind.x*(.65+.8*seed.x), wid = kind.y*(.7+.65*seed.y);
  vec2 q = vec2(u*len, P.w*len*(u*u-.33)) + normalize(vec2(-2.*P.w*u, 1.))*v*wid;
  vec2 w2 = P.xy + mat2(cos(P.z),sin(P.z),-sin(P.z),cos(P.z))*q;
  gl_Position = C.a < .02 ? vec4(2.) : vec4(w2.x/asp*2.-1., 1.-w2.y*2., 0., 1.);
  st = vec2(u,v)*.5+.5; 
  // no two strokes of quite the same mix
  float val = 1.+(seed.x-.5)*(layer < 1.5 ? .24 : .15), warm = (r2-.5)*(layer < 1.5 ? 1. : .5);
  vec3 c = C.rgb*val + (seed.z-.5)*.010; c *= vec3(1.+warm*.15, 1.+(s3-.5)*.07, 1.-warm*.15);
  paint = vec4(max(c,0.), C.a*smoothstep(0.,.22,t)*smoothstep(1.,.78,t));               // melts in and out among the others, never pops
  look = vec4(floor(r1*8.), .55+.45*seed.y, layer, 0.);
}`;
const STROKE_F = `#version 300 es
precision highp float; in vec2 st; flat in vec4 paint; flat in vec4 look;
layout(location=0) out vec4 col; layout(location=1) out vec4 hgt; uniform sampler2D brush;
void main(){
  vec4 b = texture(brush, vec2(st.x, (look.x+.02+st.y*.96)/8.));
  float a = b.r*paint.a; if (a < .01) discard;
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
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null;      // the strokes' memory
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
  const scene = prog(QUAD, SCENE.replaceAll('MOONR', moonR.toFixed(5))), stroke = prog(STROKE_V, STROKE_F), fin = prog(QUAD, FINISH.replaceAll('MOONR', moonR.toFixed(5))), ground = prog(QUAD, GROUND), memory = prog(QUAD, MEMORY);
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
  const empty = gl.createVertexArray();
  let size = null, count = 0, timer = 0, paused = false, met = null, lastT = null;

  // numbers per stroke, ACROSS strokes to a row; the memory is there twice: one is read while the other is written
  const ACROSS = 256, cells = data => { const t = gl.createTexture(), H = Math.ceil(count / ACROSS); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, ACROSS, H, 0, gl.RGBA, gl.FLOAT, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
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
    const r = rng(77), seed = [], kind = [];
    LAYERS.forEach((L, i) => { for (let n = Math.round(L.n * asp / (16 / 9)); n > 0; n--) { seed.push(r(), r(), r(), (i + r() * 0.999) / 8); kind.push(L.len, L.wid, L.life, L.need); } });
    count = seed.length / 4;
    const all = a => { const f = new Float32Array(Math.ceil(count / ACROSS) * ACROSS * 4); f.set(a); return cells(f); };
    const seeds = all(seed), kinds = all(kind), mem = [0, 1].map(() => { const t = [cells(null), cells(null), cells(null)]; return { t, f: fbo(t) }; });
    Object.assign(size, { seeds, kinds, mem }); size.tex.push(seeds, kinds, ...mem.flatMap(m => m.t)); size.fbo.push(...mem.map(m => m.f)); lastT = null;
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
    const dt = lastT === null || T < lastT || T - lastT > 3 ? 0 : T - lastT; lastT = T;             // 0: every stroke anew
    const [was, now_] = size.mem; size.mem.reverse();
    gl.bindFramebuffer(gl.FRAMEBUFFER, now_.f); gl.viewport(0, 0, ACROSS, Math.ceil(count / ACROSS)); gl.useProgram(memory.p);
    gl.uniform1f(memory.u.T, T); gl.uniform1f(memory.u.dt, dt); gl.uniform1f(memory.u.asp, asp); gl.uniform3f(memory.u.moon, ...m);
    bind(0, size.ref, memory.u.scene); bind(1, size.seeds, memory.u.seeds); bind(2, size.kinds, memory.u.kinds); bind(3, was.t[0], memory.u.place0); bind(4, was.t[1], memory.u.paint0); bind(5, was.t[2], memory.u.born0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, size.fPaint); gl.viewport(0, 0, W, H); 
    gl.useProgram(ground.p); bind(0, size.ref, ground.u.scene); gl.drawArrays(gl.TRIANGLES, 0, 3);      // the ground tone: no bare canvas between the strokes
    gl.useProgram(stroke.p); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(stroke.u.T, T); gl.uniform1f(stroke.u.asp, asp); gl.uniform1i(stroke.u.across, ACROSS);
    bind(0, now_.t[0], stroke.u.place0); bind(1, brushTex, stroke.u.brush); bind(2, now_.t[1], stroke.u.paint0); bind(3, size.seeds, stroke.u.seeds); bind(4, size.kinds, stroke.u.kinds);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 16, count); gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.useProgram(fin.p);
    bind(0, size.col, fin.u.paint); bind(1, size.hgt, fin.u.hgt); bind(2, size.ref, fin.u.scene); bind(3, size.stars, fin.u.stars); bind(4, moonTex, fin.u.moonTex); gl.uniform1f(fin.u.hasMoon, moonImage?.naturalWidth ? 1 : 0);
    gl.uniform2f(fin.u.px, 1 / W, 1 / H); gl.uniform1f(fin.u.T, T); gl.uniform1f(fin.u.asp, asp); gl.uniform3f(fin.u.moon, ...m);
    const now = performance.now(); let A = 0;
    if (met) { const t = (now - met.t0) / met.ms; if (t >= 1) met = null; else { const at = q => [(met.x0 + (met.x1 - met.x0) * q), (met.y0 + (met.y1 - met.y0) * q)], a = at(t - 0.035), b = at(t); gl.uniform4f(fin.u.met, ...a, ...b); A = Math.min(1, t * 4, (0.8 - t) * 5); } }
    gl.uniform1f(fin.u.metA, Math.max(0, A));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  let last = 0, T = 400;                                     // the sky's own time: it stands still while nothing is painted, so it never jumps
  const clock = () => T;
  function tick(now) {
    timer = requestAnimationFrame(tick);
    if (paused || document.hidden || now - last < 1000 / FPS - 2) return;
    T += Math.min(0.1, (now - last) / 1000) * PACE; last = now; draw(clock());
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
