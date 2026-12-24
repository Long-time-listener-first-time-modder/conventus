// Options > Lighting > Fighter lighting per stage. Every stage lights its fighters with extra lights of their own, which make them look pasted
// on in dark places. Two numbers a stage, in percent of the game's own: those fighter lights, and the stage's main light (sun, moon, window).
export const OWN = Object.freeze({ fighters: 100, stage: 100 });
/** Suggested values, chosen from pictures of every stage (ui/stage-light/, 2026-12-24). */
export const SUGGESTED = {
  STG001: { fighters: 50, stage: 100 }, STG002: { fighters: 25, stage: 160 }, STG003: { fighters: 50, stage: 100 }, STG004: { fighters: 50, stage: 100 },
  STG005: { fighters: 35, stage: 100 }, STG006: { fighters: 50, stage: 100 }, STG008: { fighters: 35, stage: 100 }, STG009: { fighters: 50, stage: 100 },
  STG010: { fighters: 50, stage: 100 }, STG011: { fighters: 25, stage: 100 }, STG012: { fighters: 35, stage: 100 }, STG014: { fighters: 35, stage: 100 },
  STG015: { fighters: 50, stage: 100 }, STG016: { fighters: 50, stage: 100 }, STG017: { fighters: 50, stage: 100 }, STG018: { fighters: 35, stage: 100 },
  STG006_R: { fighters: 50, stage: 100 }, STG011_R: { fighters: 35, stage: 100 }, STG015_R: { fighters: 35, stage: 100 }, STG001_V: { fighters: 50, stage: 100 },
  STG006_V: { fighters: 50, stage: 100 }, STG011_R_V: { fighters: 50, stage: 100 }, STG017_V: { fighters: 25, stage: 100 },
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

/** What is saved: { code: { fighters 0-100, stage 100-200 } }, only stages that differ from the game's own look. */
export function normalizeStageLight(v) {
  const out = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const c of STAGE_CODES) {
    const fighters = within(v[c]?.fighters, 0, 100), stage = within(v[c]?.stage, 100, 200);
    if (fighters !== null && stage !== null && (fighters !== 100 || stage !== 100)) out[c] = { fighters, stage };
  }
  return out;
}
export const stageLightOf = (all, code) => all[code] ?? OWN;
export const withStageLight = (all, code, v) => normalizeStageLight({ ...all, [code]: v });
/** The two pictures of a stage: the game's own look, the suggested values. */
export const picsOf = code => [`stage-light/${code}-own.webp`, `stage-light/${code}-suggested.webp`];
