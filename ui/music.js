// The launcher's menu music: a track of the game (a Soul Edge one, or its main menu theme), decoded on this PC by the bridge from the player's game
// files (/music). Loops seamlessly at the game's loop points, fades out while the game window is in front and back in
// when the launcher is (the hook ramps the game's own sound the other way over the same FADE).
export const FADE = 1.5;

/** prefs: { on: boolean, volume: 0-100 }. Returns { setReady(manifest), setGameShown(bool), setPrefs(prefs), unlock() }. */
export function createMusic(prefs, { base = '', Ctx = globalThis.AudioContext, fetchFn = globalThis.fetch } = {}) {
  let ctx = null, gain = null, src = null, manifest = null, override = null, playing = null, loading = null, shown = false;
  // the track to play: a launcher theme's own music (looped whole) before the game's menu track
  const track = () => override ? { url: override, loopStart: 0, loopEnd: Infinity } : manifest && { url: base + '/music/' + manifest.file + (manifest.cue ? '?' + encodeURIComponent(manifest.cue) : ''), ...manifest };
  const level = () => (prefs.on && !shown ? (prefs.volume / 100) ** 2 : 0);     // squared: an even-sounding slider
  let target = null;
  function ramp() {
    if (!gain || level() === target) return;               // a fade already on its way there is left alone
    target = level();
    const now = ctx.currentTime, g = gain.gain;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(target, now + FADE);
  }
  async function start() {
    const t = track();
    if (!t || !prefs.on || loading || !Ctx || !fetchFn) return;
    if (src && playing === t.url) return;
    loading = (async () => {
      ctx ??= new Ctx();
      if (!gain) { gain = ctx.createGain(); gain.gain.value = 0; gain.connect(ctx.destination); }
      const data = await (await fetchFn(t.url)).arrayBuffer();
      const buf = await ctx.decodeAudioData(data);
      if (src) { try { src.stop(); } catch {} src = null; }
      src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      src.loopStart = t.loopStart; src.loopEnd = Math.min(t.loopEnd, buf.duration);
      src.connect(gain); src.start(); playing = t.url;
      ramp();
    })().catch(() => {}).finally(() => { loading = null; if (track() && track().url !== playing && prefs.on) start(); });
  }
  return {
    setReady(m) { manifest = m; start(); },
    /** A launcher theme's music (a URL), or null for the game's menu track. */
    setOverride(url) { override = url || null; start(); },
    setGameShown(v) { shown = !!v; ramp(); },
    setPrefs(p) { prefs = { ...prefs, ...p }; if (prefs.on) start(); ramp(); },
    unlock() { if (ctx?.state === 'suspended') ctx.resume(); },       // autoplay without a click is allowed in the launcher; a fallback
    get level() { return level(); },
  };
}
