// SPDX-License-Identifier: MIT
// HDR output (design docs/design/specs/2026-12-18-hdr-output-design.md): the engine's own HDR in borderless.
// Per-screen profiles (curve + colour grade + HUD level), the three Engine.ini keys the game needs at start, and the
// live file the mod reads (sc6probe_hdr.txt). The hook DLL lists the PC's screens in sc6hook_screens.txt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SLIDERS = [
  { k: 'sat', label: 'Saturation', min: 0.5, max: 1.6, step: 0.01 },
  { k: 'con', label: 'Contrast', min: 0.5, max: 1.5, step: 0.01 },
  { k: 'gamma', label: 'Mid-tones', min: 0.6, max: 1.6, step: 0.01 },
  { k: 'gain', label: 'Brightness', min: 0.5, max: 2, step: 0.01 },
  { k: 'hi', label: 'Highlights', min: 0.5, max: 2.5, step: 0.01 },
  { k: 'sh', label: 'Shadows', min: 0.5, max: 2, step: 0.01 },
  { k: 'hud', label: 'HUD and menus', min: 0.5, max: 4, step: 0.05 },
];

/** Tuned by the owner (MODLOG): LG 27GL850 (~400 nits) on 2026-12-26 with the wide colour range; LG TV (1200 nits) on 2026-12-18, saturation
 *  not tuned again since (the narrow range, ColorGamut 0, turned orange red and blue teal). */
const LOW = { curve: 1000, sat: 1.07, con: 1.01, gamma: 1.02, gain: 1.12, hi: 0.69, sh: 1.24, hud: 1.5 };
const HIGH = { curve: 2000, sat: 1.00, con: 1.02, gamma: 1.04, gain: 1.79, hi: 1.12, sh: 0.99, hud: 2.45 };

/** Render scale per screen (r.ScreenPercentage), owner 2026-12-18: 200 % is named Overkill in the launcher. */
export const RENDER_SCALES = [100, 125, 150, 175, 200];

export function defaultProfile(peakNits) {
  return { on: false, scale: 100, bright: 100, shade: null, ...(Number(peakNits) >= 800 ? HIGH : LOW) };
}

const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** bright and shade are for the picture without HDR: brightness in percent (the game's own = 100), lighter shadows in percent (null = never
 *  set for this screen). Missing or bad fields get the default, numbers are clamped to the slider ranges. */
export function cleanProfile(p, peakNits) {
  const d = defaultProfile(peakNits), o = p && typeof p === 'object' ? p : {};
  const out = { on: o.on === true, curve: o.curve === 1000 || o.curve === 2000 ? o.curve : d.curve, scale: RENDER_SCALES.includes(o.scale) ? o.scale : 100,
    bright: whole(o.bright, 40, 130) ? o.bright : 100, shade: whole(o.shade, 0, 100) ? o.shade : null };
  for (const s of SLIDERS) {
    const v = typeof o[s.k] === 'number' && Number.isFinite(o[s.k]) ? o[s.k] : d[s.k];
    out[s.k] = Math.min(s.max, Math.max(s.min, v));
  }
  return out;
}

export const screenKey = s => `${s.edid}|${s.name}`;

// ColorGamut 2 = BT.2020: with 0 the game's wide colours do not fit and change hue (MODLOG 2026-12-26); main.lua sets it too
const ENGINE_KEYS = ['r.HDR.EnableHDROutput=1', 'r.HDR.Display.ColorGamut=2', 'r.HDR.UI.CompositeMode=1'];
const OURS = new Set(ENGINE_KEYS.map(k => k.split('=')[0]));

/** Adds (on) or removes (off) only our three keys in [SystemSettings]; a block left empty by the removal goes too. */
export function setEngineHdr(text, on) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let lines = text.split(/\r?\n/);
  const trail = lines.length && lines[lines.length - 1] === '';
  if (trail) lines.pop();
  lines = lines.filter(l => !OURS.has(l.split('=')[0].trim()));
  let h = lines.findIndex(l => l.trim().toLowerCase() === '[systemsettings]');
  if (on) {
    if (h < 0) { lines.push('[SystemSettings]'); h = lines.length - 1; }
    lines.splice(h + 1, 0, ...ENGINE_KEYS);
  } else if (h >= 0) {
    const next = lines.findIndex((l, i) => i > h && /^\s*\[/.test(l));
    const body = lines.slice(h + 1, next < 0 ? lines.length : next);
    if (body.every(l => l.trim() === '') && (next < 0 || body.length === 0)) lines.splice(h, 1 + body.length);
  }
  return lines.join(eol) + (trail || on ? eol : '');
}

const num = v => String(Number(v.toFixed(2)));

/** sc6probe_hdr.txt: "<on> <device 5|6> <sat> <con> <gamma> <gain> <hi> <sh> <hud> <w> <h>". On needs Windows HDR. */
export function hdrLine(p, s) {
  const on = p.on && s.hdr ? 1 : 0, dev = p.curve === 2000 ? 6 : 5;
  return [on, dev, ...['sat', 'con', 'gamma', 'gain', 'hi', 'sh', 'hud'].map(k => num(p[k])), s.right - s.left, s.bottom - s.top].join(' ') + '\n';
}

/** sc6hook_screens.txt (hook/screens.inc.c): device, name, edid, hdr, peak, left, top, right, bottom, primary. */
export function parseScreens(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const f = line.split('\t');
    if (f.length !== 10) continue;
    const n = f.slice(3).map(Number);
    if (n.some(x => !Number.isFinite(x))) continue;
    out.push({ device: f[0], name: f[1], edid: f[2], hdr: n[0] === 1, peak: n[1], left: n[2], top: n[3], right: n[4], bottom: n[5], primary: n[6] === 1 });
  }
  return out;
}

export const HDR_FILE = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'hdr.json');

/** The chosen screen and one profile per screen key, saved at once. */
export class HdrStore {
  constructor(file = HDR_FILE) {
    this.file = file;
    let d = {};
    try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    this.data = { screen: typeof d.screen === 'string' ? d.screen : '', at: typeof d.at === 'string' ? d.at : '', ini: d.ini === true, profiles: d.profiles && typeof d.profiles === 'object' ? d.profiles : {},
      setup: Array.isArray(d.setup) ? d.setup.filter(k => typeof k === 'string') : [], gamut: 2 };
    // saved with the old colour range: its saturation would be wrong now, the other sliders still fit
    if (d.gamut !== 2) for (const p of Object.values(this.data.profiles)) if (p?.sat !== undefined) p.sat = 1;
  }
  get screen() { return this.data.screen; }
  set screen(device) { this.data.screen = String(device ?? ''); this.save(); }
  /** the choice and where that screen stands ("left,top"): tells two identical monitors apart */
  choose(choice, at = '') { this.data.at = at; this.screen = choice; }
  get at() { return this.data.at; }
  /** our keys may be in Engine.ini: set when written; a file from before this flag counts when HDR was ever set up */
  get ini() { return this.data.ini || Object.values(this.data.profiles).some(p => p?.on !== undefined); }
  set ini(on) { if (this.data.ini !== on) { this.data.ini = on; this.save(); } }
  get(key, peak) { return cleanProfile(this.data.profiles[key], peak); }
  /** a screen with no saved values that was never set up: the launcher offers the screen setup */
  isNew(key) { return !!key && !this.data.profiles[key] && !this.data.setup.includes(key); }
  setupDone(key) { if (key && !this.data.setup.includes(key)) { this.data.setup.push(key); this.save(); } }
  set(key, p) { this.data.profiles[key] = p; this.save(); }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}

/** ReShade installs as dxgi.dll next to the game's exe. */
export function reshadePresent(win64Dir) {
  try { return fs.readFileSync(path.join(win64Dir, 'dxgi.dll')).includes('ReShade'); } catch { return false; }
}
