// SPDX-License-Identifier: MIT
// Options > Advanced > Lighting > Fighter lighting per stage. Every stage lights its fighters with extra lights of their own, which make them look pasted
// on in dark places. Two numbers a stage, in percent of the game's own: those fighter lights, and the stage's main light (sun, moon, window);
// tint: the fighter lights take the stage's colors (the mod has them; on Astral Chaos this is the Firelight switch).
export const OWN = Object.freeze({ fighters: 100, stage: 100 });
/** Suggested values, chosen from pictures of every stage (ui/stage-light/, 2026-12-24). */
export const SUGGESTED = {
  STG001: { fighters: 50, stage: 100, tint: true }, STG002: { fighters: 25, stage: 160, tint: true }, STG003: { fighters: 50, stage: 100, tint: true }, STG004: { fighters: 50, stage: 100, tint: true },
  STG005: { fighters: 35, stage: 100, tint: true }, STG006: { fighters: 50, stage: 100, tint: true }, STG008: { fighters: 35, stage: 100, tint: true }, STG009: { fighters: 50, stage: 100, tint: true },
  STG010: { fighters: 50, stage: 100, tint: true }, STG011: { fighters: 25, stage: 100, tint: true }, STG012: { fighters: 35, stage: 100, tint: true }, STG013: { fighters: 50, stage: 100, tint: true }, STG014: { fighters: 35, stage: 100, tint: true },
  STG015: { fighters: 50, stage: 100, tint: true }, STG016: { fighters: 50, stage: 100, tint: true }, STG017: { fighters: 50, stage: 100, tint: true }, STG018: { fighters: 35, stage: 100, tint: true },
  STG006_R: { fighters: 50, stage: 100, tint: true }, STG011_R: { fighters: 35, stage: 100, tint: true }, STG015_R: { fighters: 35, stage: 100, tint: true }, STG001_V: { fighters: 50, stage: 100, tint: true },
  STG006_V: { fighters: 50, stage: 100, tint: true }, STG011_R_V: { fighters: 50, stage: 100, tint: true }, STG017_V: { fighters: 25, stage: 100, tint: true },
};
/** Names for when the game has not sent its own list yet. */
export const STAGE_NAMES = {
  STG001: "Shrine of Eurydice: Cloud Sanctuary",
  STG002: "Ostrheinsburg Castle",
  STG003: "Windswept Plains",
  STG004: "Astral Chaos",
  STG005: "Kunpaetku Temple",
  STG006: "Master Swordsman's Cave: Azure Horizon",
  STG008: "Indian Port",
  STG009: "Snow-Capped Showdown",
  STG010: "Sunken Desert Ruins",
  STG011: "Cursed Moonlit Woods",
  STG012: "Replica Kaer Morhen",
  STG013: "Ruins of the Creators",
  STG014: "City Ruins",
  STG015: "Faraway Meadow",
  STG016: "Gairyu Isle",
  STG017: "Murakumo Shrine Grounds",
  STG018: "Motien Pass Ruins",
  STG006_R: "Master Swordsman's Cave: Wicked Depths",
  STG011_R: "Silver Wolves' Haven",
  STG015_R: "Grand Labyrinth",
  STG001_V: "Shrine of Eurydice: Cloud Sanctuary (Evening)",
  STG006_V: "Master Swordsman's Cave: Azure Horizon (Evening)",
  STG011_R_V: "Silver Wolves' Haven (Daytime)",
  STG017_V: "Murakumo Shrine Grounds (Night)",
};
export const STAGE_CODES = Object.keys(SUGGESTED);
const within = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null);

/** What is saved: { code: { fighters 0-100, stage 100-200, tint? true } }, only stages that differ from the game's own look. */
export function normalizeStageLight(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const c of STAGE_CODES) {
    const fighters = within(v[c]?.fighters, 0, 100), stage = within(v[c]?.stage, 100, 200), tint = v[c]?.tint === true;
    if (fighters !== null && stage !== null && (fighters !== 100 || stage !== 100 || tint)) out[c] = tint ? { fighters, stage, tint } : { fighters, stage };
  }
  return out;
}
export const stageLightOf = (all, code) => all[code] ?? OWN;
export const withStageLight = (all, code, v) => normalizeStageLight({ ...all, [code]: v });
/** A stage's pictures, all of one moment, from the game: its own look (own); the fighter lights off (dark); that with the
 *  stage light at 200 % (sun); the fighter lights in the stage's colors (tint). On Astral Chaos the colors change the stage
 *  light as well, so it has dark and sun a second time for them. */
export const picsOf = code => Object.fromEntries(['own', 'dark', 'sun', 'tint', ...(code === 'STG004' ? ['tint-dark', 'tint-sun'] : [])].map(k => [k, `stage-light/${code}-${k}.webp`]));
/** The three pictures a setting is mixed from: the fighter lights off, on, and off with the stage light at 200 %. */
export function mixOf(code, v) { const p = picsOf(code); return [v.tint && p['tint-dark'] || p.dark, v.tint ? p.tint : p.own, v.tint && p['tint-sun'] || p.sun]; }
const LIN = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2), OUT = Uint8ClampedArray.from({ length: 4097 }, (_, i) => Math.round(255 * (i / 4096) ** (1 / 2.2)));
/** The stage as a setting shows it. Lights add up, so the parts do too (as light, not as picture values): dark + the fighter
 *  lights' share + the stage light's extra. dark, lit, sun, out: RGBA pixels of the same size. */
export function mixLight(dark, lit, sun, v, out) {
  const f = v.fighters / 100, s = (v.stage - 100) / 100;
  for (let i = 0; i < out.length; i++) {
    if ((i & 3) === 3) { out[i] = 255; continue; }
    const d = LIN[dark[i]], x = d + f * (LIN[lit[i]] - d) + s * (LIN[sun[i]] - d);
    out[i] = OUT[x <= 0 ? 0 : x >= 1 ? 4096 : Math.round(x * 4096)];
  }
  return out;
}
