// SPDX-License-Identifier: MIT
// The launcher's interface sounds: the game's own menu sound effects, decoded on this PC by the bridge from the player's
// game files (/music/sfx/*.wav). A sound the game files don't give is synthesized here instead (small, quiet blips).
// Names: move (focus / cursor), decide (select), cancel (back), tab (tab switch), tick / tock (match-found countdown),
// fire (the challenger banner; synthesized, unless a theme has its own), wind (the VS screen's clouds part; synthesized).
import { rng } from './sky.js';
export const SFX_NAMES = ['move', 'decide', 'cancel', 'tab', 'tick', 'fire', 'wind'];
const TRIM = { move: 0.45, decide: 0.55, cancel: 0.5, tab: 0.5, tick: 0.4, tock: 0.4, fire: 0.6, wind: 0.6, voice: 1.4 };   // subtle under the music
const DEDUPE_MS = 60;          // one input that both moves focus and clicks (or a pad press + hover) makes one sound

/** Synthesized fallback: a short sine blip with a fast decay (freq Hz -> freq2 Hz over dur s). */
const SYNTH = { move: [1800, 1500, 0.035], decide: [660, 990, 0.09], cancel: [520, 360, 0.09], tab: [1200, 900, 0.05], tick: [1250, 1250, 0.03], tock: [880, 880, 0.03] };
function synthBuffer(ctx, [f1, f2, dur]) {
  const rate = ctx.sampleRate, n = Math.max(1, Math.round(rate * dur)), buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
  let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / n; ph += 2 * Math.PI * (f1 + (f2 - f1) * t) / rate; d[i] = Math.sin(ph) * Math.min(1, i / (rate * 0.002)) * (1 - t) ** 3 * 0.5; }
  return buf;
}
/** The fire: a 0.9 s whoosh (noise through a low-pass that opens and closes again) with crackles over its tail. */
function fireBuffer(ctx) {
  const rate = ctx.sampleRate, n = Math.round(rate * 0.9), buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
  const r = rng(2711);                                     // the same flare every time
  let a = 0, b = 0, crackle = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n, swell = Math.min(1, t / 0.12) * (1 - t) ** 2;
    const k = 1 - Math.exp(-2 * Math.PI * (180 + 1700 * swell) / rate);
    a += k * (r() * 2 - 1 - a); b += k * (a - b);          // two poles: a soft roar, no hiss
    if (t > 0.1 && r() < 26 / rate) crackle = 0.35 + r() * 0.4;
    crackle *= Math.exp(-1 / (rate * 0.0025));
    d[i] = Math.max(-1, Math.min(1, b * swell * 3.2 + (r() * 2 - 1) * crackle * (1 - t)));
  }
  return buf;
}

/** The wind as the clouds part: 2.2 s of soft noise that swells, rises a little in pitch and dies away. */
function windBuffer(ctx) {
  const rate = ctx.sampleRate, n = Math.round(rate * 2.2), buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0), r = rng(6151);
  let a = 0, b = 0, low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n, swell = Math.sin(Math.PI * t ** 0.7) ** 2;
    const k = 1 - Math.exp(-2 * Math.PI * (220 + 620 * swell + 90 * Math.sin(t * 17)) / rate);
    a += k * (r() * 2 - 1 - a); b += k * (a - b); low += 0.012 * (b - low);      // two poles, less its rumble
    d[i] = Math.max(-1, Math.min(1, (b - low) * swell * 1.7));
  }
  return buf;
}

/** prefs: { on, volume: 0-100 }. Returns { load(manifest), play(name), countdown(msLeft), stopCountdown(), setPrefs(p), source(name) }. */
export function createSfx(prefs, { base = '', Ctx = globalThis.AudioContext, fetchFn = globalThis.fetch, now = () => performance.now(),
                                   setTimer = (f, ms) => setTimeout(f, ms), clearTimer = id => clearTimeout(id) } = {}) {
  let ctx = null, out = null, last = -Infinity, timers = [];
  const bufs = {}, from = {};                      // name -> AudioBuffer; name -> 'game' | 'synth'
  let said = null;                                 // the announcer: { nodes } of what is being said
  let over = {};                                   // a launcher theme's own sounds: name -> AudioBuffer
  const audio = () => {
    if (!ctx && Ctx) { ctx = new Ctx(); out = ctx.createGain(); out.connect(ctx.destination); }
    if (out) out.gain.value = prefs.on ? (prefs.volume / 100) ** 2 : 0;
    return ctx;
  };
  function synthAll() { for (const n of [...SFX_NAMES, 'tock']) if (!bufs[n]) { bufs[n] = n === 'fire' ? fireBuffer(ctx) : n === 'wind' ? windBuffer(ctx) : synthBuffer(ctx, SYNTH[n]); from[n] = 'synth'; } }
  function play(name, { force = false } = {}) {
    if (!prefs.on || !prefs.volume) return false;
    const t = now();
    if (!force && t - last < DEDUPE_MS) return false;
    if (!audio()) return false;
    synthAll();
    last = t;
    const tickBuf = over.tick ?? (from.tick === 'game' ? bufs.tick : null);
    const gameTock = name === 'tock' && !!tickBuf;                      // the game has one clock sound: tock = it, lower
    const buf = gameTock ? tickBuf : over[name] ?? bufs[name]; if (!buf) return false;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; if (gameTock) src.playbackRate.value = 0.84;
    g.gain.value = TRIM[name] ?? 0.5;
    src.connect(g); g.connect(out); src.start();
    return true;
  }
  function stopSpeaking() { for (const n of said?.nodes ?? []) try { n.stop(); } catch {} said = null; }
  function stopCountdown() { for (const id of timers) clearTimer(id); timers = []; }
  return {
    /** manifest: the bridge's /music/index.json ({ sfx: { name: path } }); null = synthesized sounds only */
    async load(manifest) {
      if (!audio()) return;
      await Promise.all(Object.entries(manifest?.sfx ?? {}).map(async ([n, file]) => {
        try { bufs[n] = await ctx.decodeAudioData(await (await fetchFn(base + '/music/' + file)).arrayBuffer()); from[n] = 'game'; } catch {}
      }));
      synthAll();
    },
    play,
    /** The announcer: these recordings (paths under /music/) one after the other, gap s apart, from delay s on. */
    async speak(files, { delay = 0, gap = 0.35 } = {}) {
      stopSpeaking();
      if (!prefs.on || !prefs.volume || !audio()) return;
      const mine = said = { nodes: [] }, from = ctx.currentTime + delay;
      const lines = await Promise.all(files.filter(Boolean).map(async f => { try { return await ctx.decodeAudioData(await (await fetchFn(base + '/music/' + f)).arrayBuffer()); } catch { return null; } }));
      if (said !== mine) return;                           // the screen was left while they loaded
      let at = Math.max(from, ctx.currentTime);
      for (const buf of lines) {
        if (!buf) continue;
        const src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = buf; g.gain.value = TRIM.voice; src.connect(g); g.connect(out); src.start(at);
        mine.nodes.push(src); at += buf.duration + gap;
      }
    },
    stopSpeaking,
    /** A launcher theme's sounds { name: url }; names it leaves out use the game's (or synthesized) sounds. */
    async setOverrides(urls) {
      const next = {};
      if (audio()) await Promise.all(Object.entries(urls ?? {}).map(async ([n, url]) => {
        try { next[n] = await ctx.decodeAudioData(await (await fetchFn(url)).arrayBuffer()); } catch {}
      }));
      over = next;
    },
    /** Tick / tock once a second over the last 5 s of a countdown that ends msLeft from now (5, 4, ... 0). */
    countdown(msLeft) {
      stopCountdown();
      for (let s = 5, k = 0; s >= 0; s--, k++) {
        const at = msLeft - s * 1000; if (at < 0) continue;
        const name = k % 2 ? 'tock' : 'tick';
        timers.push(setTimer(() => play(name, { force: true }), at));
      }
    },
    stopCountdown,
    setPrefs(p) { prefs = { ...prefs, ...p }; if (out) out.gain.value = prefs.on ? (prefs.volume / 100) ** 2 : 0; },
    source: name => (over[name] ? 'theme' : from[name] ?? null),
  };
}
