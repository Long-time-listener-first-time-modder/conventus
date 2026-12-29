// SPDX-License-Identifier: MIT
// The game's sound settings (Options > Sound): levels per kind of sound, presets, the sound delay and the headphone 3D
// sound. Kept in localStorage 'sc6.sound'; the bridge (bridge/src/sound.js) checks them with the same rules and writes the
// line the DLL reads (hook/sound.inc.c).
export const LEVELS = ['music', 'effects', 'voices', 'announcer'];
export const PRESETS = {                      // music, effects, voices, announcer in percent
  game: [100, 100, 100, 100], competitive: [50, 120, 110, 80], music: [130, 85, 100, 100] };
export const DELAYS = { normal: 0, low: 33, lowest: 25 };       // ms; 0 = the game's own (67)
export const SOUND_DEFAULTS = Object.freeze({ preset: 'game', music: 100, effects: 100, voices: 100, announcer: 100,
  delay: 'normal', hrtf: false, profile: null, spread: 100, distance: 30 });

const step = (v, max, def) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v / 5) * 5)) : def;

/** Saved or sent settings made valid; anything unknown becomes the default. */
export function normalizeSound(v) {
  const o = v && typeof v === 'object' ? v : {}, s = { ...SOUND_DEFAULTS };
  for (const k of LEVELS) s[k] = step(o[k], 150, 100);
  s.spread = step(o.spread, 200, SOUND_DEFAULTS.spread); s.distance = step(o.distance, 100, SOUND_DEFAULTS.distance);
  if (Object.hasOwn(DELAYS, o.delay ?? '')) s.delay = o.delay;
  if (typeof o.profile === 'string' && /^irc_\d{4}$/.test(o.profile)) s.profile = o.profile;
  s.hrtf = o.hrtf === true && !!s.profile;
  const same = p => LEVELS.every((k, i) => s[k] === PRESETS[p][i]);
  s.preset = Object.hasOwn(PRESETS, o.preset ?? '') && same(o.preset) ? o.preset : same('game') && o.preset !== 'custom' ? 'game' : 'custom';
  return s;
}
/** The settings with a preset's four levels; 'custom' keeps the levels as they are. */
export function withPreset(s, name) {
  return normalizeSound({ ...s, preset: name, ...(PRESETS[name] ? Object.fromEntries(LEVELS.map((k, i) => [k, PRESETS[name][i]])) : {}) });
}
export const withLevel = (s, key, value) => normalizeSound({ ...s, [key]: value, preset: 'custom' });

/** One line for the DLL. */
export function soundLine(v) {
  const s = normalizeSound(v);
  return `delay=${DELAYS[s.delay]} hrtf=${s.hrtf ? 1 : 0} spread=${s.spread} distance=${s.distance} ` + LEVELS.map(k => `${k}=${s[k]}`).join(' ') + ` profile=${s.profile ? s.profile.slice(4) : 0}`;
}
