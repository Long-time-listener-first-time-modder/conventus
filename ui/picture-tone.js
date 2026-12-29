// SPDX-License-Identifier: MIT
// The game's own picture maths, so the screen setup (ui/screen-setup.js) can show what a setting does without the game: Unreal's
// colour grading, its film curve (without HDR) and the ACES curves for 1000 / 2000 nits (with HDR). Checked against the running
// game (MODLOG 2026-12-27). Pictures in ui/screen-pics hold the light of the scene before all that, in the engine's AP1 colours.

export const PIC = { a: 2 ** -8, b: 2 ** 6 };            // a stored value v means a * ((b / a + 1) ^ v - 1); tools: conventus-testing/tools/screen-pics
export const HUD_NITS = 160;                             // hud.webp: full white, at HUD level 1
const TABLE = 1024, FROM = -6, TO = 5;                    // the curve table: log10 of the light, ln of the nits

const quad = (c, j, t) => t * t * (0.5 * c[j] - c[j + 1] + 0.5 * c[j + 2]) + t * (c[j + 1] - c[j]) + 0.5 * (c[j] + c[j + 1]);
/** ACES' segmented spline, everything in log10. min / mid / max: [x, y] (linear). */
function segment(lx, low, high, n, min, mid, max, slopeLow, slopeHigh) {
  const L = Math.log10, a = L(min[0]), b = L(mid[0]), c = L(max[0]);
  if (lx <= a) return lx * slopeLow + L(min[1]) - slopeLow * a;
  if (lx >= c) return lx * slopeHigh + L(max[1]) - slopeHigh * c;
  const k = (n - 1) * (lx < b ? (lx - a) / (b - a) : (lx - b) / (c - b)), j = Math.min(n - 2, Math.floor(k));
  return quad(lx < b ? low : high, j, k - j);
}
const rrt = lx => segment(lx, [-4, -4, -3.1573765773, -0.4852499958, 1.8477324706, 1.8477324706], [-0.7185482425, 2.0810307172, 3.6681241237, 4, 4, 4], 4,
  [0.18 * 2 ** -15, 1e-4], [0.18, 4.8], [0.18 * 2 ** 18, 1e4], 0, 0);
const LOW = [-4.9706219331, -3.0293780669, -2.1262, -1.5105, -1.0578, -0.4668, 0.11938, 0.7088134201, 1.2911865799, 1.2911865799];
const HIGH = { 1000: [0.808913207, 1.191086793, 1.5683, 1.9483, 2.3083, 2.6384, 2.8595, 2.9872608805, 3.0127391195, 3.0127391195],
  2000: [0.8019952042, 1.1980047958, 1.5943, 1.9973, 2.3783, 2.7684, 3.0515, 3.2746293562, 3.3274306351, 3.3274306351] };
const at = x => 10 ** rrt(Math.log10(x));
/** Light in the scene (one channel) -> nits on the screen. curve: 1000 | 2000. */
export function hdrNits(x, curve) {
  const big = curve === 2000;
  return 10 ** segment(rrt(Math.log10(Math.max(x, 1e-9))), LOW, HIGH[big ? 2000 : 1000], 8, [at(0.18 * 2 ** -12), 1e-4], [at(0.18), 10], [at(0.18 * 2 ** (big ? 11 : 10)), big ? 2000 : 1000], 3, big ? 0.12 : 0.06);
}
export const curveTable = curve => Float32Array.from({ length: TABLE }, (_, i) => Math.log(Math.max(1e-9, hdrNits(10 ** (FROM + (TO - FROM) * i / (TABLE - 1)), curve))));

/** The shader's numbers. p: the screen's profile; hdr: true = the HDR picture; white: Windows' white in nits; hud: show the bars.
 *  The mod sets each HDR value on the colours and on the whole (main.lua), so in the engine it counts twice. */
export function uniforms(p, { hdr, white = 200, hud = false }) {
  const q = v => v * v;
  return Float32Array.from(hdr
    ? [q(p.gain), q(p.sat), q(p.con), q(p.gamma), q(p.hi), q(p.sh), 1, 0.09, 1, white, hud ? p.hud * HUD_NITS : 0, hud ? 1 : 0]
    : [(p.bright ?? 100) / 100, 1, 1, 1, 1, 1, 1 - 0.3 * (p.shade ?? 0) / 100, p.shade ? 0.25 : 0.09, 0, 1, 0, 0]);
}

const WGSL = `
struct U { gain:f32, sat:f32, con:f32, gam:f32, hi:f32, sh:f32, shCon:f32, shMax:f32, hdr:f32, white:f32, hud:f32, hudOn:f32 };
@group(0) @binding(0) var<uniform> u:U; @group(0) @binding(1) var<storage,read> tab:array<f32>;
@group(0) @binding(2) var pic:texture_2d<f32>; @group(0) @binding(3) var bars:texture_2d<f32>; @group(0) @binding(4) var smp:sampler;
const LUM=vec3f(.2722287168,.6740817658,.0536895174);
struct V { @builtin(position) p:vec4f, @location(0) t:vec2f };
@vertex fn vs(@builtin(vertex_index) i:u32)->V { let q=vec2f(f32((i<<1u)&2u),f32(i&2u)); return V(vec4f(q*vec2f(2,-2)+vec2f(-1,1),0,1),q); }
fn toAp0(c:vec3f)->vec3f { return vec3f(dot(c,vec3f(.6954522414,.1406786965,.1638690622)),dot(c,vec3f(.0447945634,.8596711185,.0955343182)),dot(c,vec3f(-.0055258826,.0040252103,1.0015006723))); }
fn toAp1(c:vec3f)->vec3f { return vec3f(dot(c,vec3f(1.4514393161,-.2365107469,-.2149285693)),dot(c,vec3f(-.0765537734,1.1762296998,-.0996759264)),dot(c,vec3f(.0083161484,-.0060324498,.9977163014))); }
fn toRgb(c:vec3f)->vec3f { return vec3f(dot(c,vec3f(1.7050509927,-.6217921207,-.0832588720)),dot(c,vec3f(-.1302564175,1.1408047366,-.0105483191)),dot(c,vec3f(-.0240033568,-.1289689761,1.1529723329))); }
fn sweet(c:vec3f)->vec3f {                    // the glow and the red shift both curves begin with
  var a=toAp0(c); let mx=max(a.r,max(a.g,a.b)); let mn=min(a.r,min(a.g,a.b)); let sat=(max(mx,1e-10)-max(mn,1e-10))/max(mx,1e-2);
  let ch=sqrt(max(a.b*(a.b-a.g)+a.g*(a.g-a.r)+a.r*(a.r-a.b),0.)); let yc=(a.r+a.g+a.b+1.75*ch)/3.; let x=(sat-.4)/.2; let t=max(1.-abs(x*.5),0.);
  let g=.05*(1.+sign(x)*(1.-t*t))*.5; let gl=select(select(g*(.08/max(yc,1e-9)-.5),0.,yc>=.16),g,yc<=.16/3.); a*=1.+gl;
  let hue=degrees(atan2(sqrt(3.)*(a.g-a.b),2.*a.r-a.g-a.b+1e-12)); let h=smoothstep(0.,1.,1.-abs(2.*hue/135.)); a.r+=h*h*sat*(.03-a.r)*.18;
  let w=max(toAp1(a),vec3f(0)); return mix(vec3f(dot(w,LUM)),w,.96); }
fn film(c:vec3f)->vec3f {                     // slope .88, toe .55, shoulder .26, white clip .04
  let ts=.45; let ss=.78; let bt=.18/ts-1.; let tm=log(.18)/log(10.)-.5*log((1.+bt)/(1.-bt))*(ts/.88); let st=.45/.88-tm; let sm=.26/.88-st;
  let l=log(max(c,vec3f(1e-10)))/log(10.); let line=.88*(l+st); let toe=2.*ts/(1.+exp(-2.*.88/ts*(l-tm))); let sh=1.04-2.*ss/(1.+exp(2.*.88/ss*(l-sm)));
  var t=clamp((l-tm)/(sm-tm),vec3f(0),vec3f(1)); if (sm<tm) { t=1.-t; } t=(3.-2.*t)*t*t;
  let o=mix(select(line,toe,l<vec3f(tm)),select(line,sh,l>vec3f(sm)),t); return max(mix(vec3f(dot(o,LUM)),o,.93),vec3f(0)); }
fn nit(x:f32)->f32 { let k=clamp((log(max(x*1.25,1e-6))/log(10.)+6.)/11.,0.,1.)*1023.; let i=u32(min(k,1022.)); return exp(mix(tab[i],tab[i+1u],k-f32(i))); }
fn cc(c:vec3f,l:f32,con:f32,gain:f32)->vec3f { let q=max(mix(vec3f(l),c,u.sat),vec3f(0)); return pow(pow(q/.18,vec3f(con))*.18,vec3f(1./u.gam))*gain; }
fn grade(c:vec3f)->vec3f { let l=dot(c,LUM); let ws=1.-smoothstep(0.,u.shMax,l); let wh=smoothstep(.5,1.,l);
  return cc(c,l,u.con*u.shCon,u.gain*u.sh)*ws+cc(c,l,u.con,u.gain)*(1.-ws-wh)+cc(c,l,u.con,u.gain*u.hi)*wh; }
fn enc(c:vec3f)->vec3f { let a=abs(c); return sign(c)*select(1.055*pow(a,vec3f(1./2.4))-.055,a*12.92,a<=vec3f(.0031308)); }
fn dec(c:vec3f)->vec3f { return select(pow((c+.055)/1.055,vec3f(2.4)),c/12.92,c<=vec3f(.04045)); }
@fragment fn fs(v:V)->@location(0) vec4f {
  let s=textureSampleLevel(pic,smp,v.t,0.).rgb; let x=${PIC.a}*(pow(vec3f(${PIC.b / PIC.a + 1}.),s)-1.);
  let w=sweet(grade(max(x,vec3f(0))));
  let n=fract(sin(dot(v.p.xy,vec2f(12.9898,78.233)))*43758.5453)-.5;      // hides the steps of the 8-bit picture
  if (u.hdr<.5) { return vec4f(enc(clamp(toRgb(film(w)),vec3f(0),vec3f(1)))+n/255.,1); }
  var y=toRgb(vec3f(nit(w.r),nit(w.g),nit(w.b)));
  let size=vec2f(textureDimensions(bars)); let full=vec2f(textureDimensions(pic)); let b=textureSampleLevel(bars,smp,vec2f(v.t.x,min(v.t.y*full.y/size.y,1.)),0.);
  if (u.hudOn>.5 && v.t.y*full.y<size.y-1.) { y=y*(1.-b.a)+dec(b.rgb)*u.hud; }
  return vec4f(enc(y/u.white)+n/255.,1); }`;

let device = null;
/** The graphics card through WebGPU, once; null = not on this PC (the sliders in Options stay). */
export async function gpu() {
  try { device ??= await (await navigator.gpu.requestAdapter()).requestDevice(); device.lost.then(() => { device = null; }); return device; } catch { return null; }
}

/** A picture drawn on a canvas. show(name) loads one of ui/screen-pics; draw(uniforms) paints it. */
export async function createPicture(canvas, { hdr, curve }) {
  const d = await gpu(); if (!d) return null;
  const ctx = canvas.getContext('webgpu'), format = 'rgba16float';
  ctx.configure({ device: d, format, colorSpace: 'srgb', alphaMode: 'opaque', toneMapping: { mode: hdr ? 'extended' : 'standard' } });
  const module = d.createShaderModule({ code: WGSL });
  const pipe = await d.createRenderPipelineAsync({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format }] } });
  const buf = d.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }), tab = d.createBuffer({ size: TABLE * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(tab, 0, curveTable(curve));
  const load = async name => {
    const r = await fetch(`/screen-pics/${name}.webp`); if (!r.ok) throw new Error('no picture ' + name);
    const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const t = d.createTexture({ size: [b.width, b.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
    d.queue.copyExternalImageToTexture({ source: b }, { texture: t, premultipliedAlpha: false }, [b.width, b.height]); b.close(); return t;
  };
  const pics = new Map(), get = n => { if (!pics.has(n)) pics.set(n, load(n)); return pics.get(n); };
  const smp = d.createSampler({ magFilter: 'linear', minFilter: 'linear' }), bars = await get('hud'); let bind = null, last = null;
  const draw = u => {
    last = u; if (!bind) return;
    d.queue.writeBuffer(buf, 0, u);
    const e = d.createCommandEncoder(), p = e.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] });
    p.setPipeline(pipe); p.setBindGroup(0, bind); p.draw(3); p.end(); d.queue.submit([e.finish()]);
  };
  return {
    draw,
    async show(name) {
      const t = await get(name);
      bind = d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }, { binding: 1, resource: { buffer: tab } }, { binding: 2, resource: t.createView() }, { binding: 3, resource: bars.createView() }, { binding: 4, resource: smp }] });
      if (last) draw(last);
    },
    close() { for (const t of pics.values()) t.then(x => x.destroy(), () => {}); ctx.unconfigure(); },
  };
}
