// SPDX-License-Identifier: MIT
// Pure helpers for the launcher's character select (no DOM): grid rows, the steps of each select flow, art urls from
// the art cache manifest (/art/index.json), and cursor moves. Tested in bridge/test/select-layout.test.js.

/** Three balanced rows of at most maxPerRow tiles; a bigger roster widens the rows instead of adding a fourth. */
export function gridRows(n, maxPerRow = 11) {
  if (n <= 0) return [];
  const count = Math.min(3, Math.ceil(n / maxPerRow));
  const base = Math.floor(n / count), extra = n % count;
  return Array.from({ length: count }, (_, r) => base + (r < extra ? 1 : 0));
}

const STEPS = {
  online: [{ id: 'fighter', title: 'Choose your fighter' }],
  ranked: [{ id: 'fighter', title: 'Choose your fighter' }, { id: 'stage', title: 'Choose the stage' }],   // then Practice, which searches
  training: [{ id: 'fighter', title: 'Choose your fighter' }, { id: 'dummy', title: 'Choose the training dummy' }, { id: 'stage', title: 'Choose the stage' }],
};
export function selectSteps(kind) { return STEPS[kind] ?? STEPS.online; }

export function sideArt(manifest, charId) {
  if (charId === 'creation') return manifest?.creation ? '/art/' + manifest.creation : null;   // Character Creation's card
  const f = manifest?.fighters?.[charId]; return f ? '/art/' + f.full : null;
}
export function tileArt(manifest, charId) {
  // ?v= so a rebuilt cache (new tiles under the same names) isn't hidden behind the browser's cached copies
  const v = manifest?.tileVersion ? '?v=' + manifest.tileVersion : '';
  if (charId === 'random') return manifest?.randomTile ? '/art/' + manifest.randomTile + v : null;
  if (charId === 'creation') return manifest?.creationTile ? '/art/' + manifest.creationTile + v : null;   // the compass
  const f = manifest?.fighters?.[charId]; return f ? '/art/' + f.tile + v : null;
}
const OWN_STAGES = { STG013: '/stages/STG013.png', STG015: '/stages/STG015.png' };   // stages the game has no picture for (painted from a screenshot)
export function stageArt(manifest, code) { const s = manifest?.stages?.[code]; return s ? '/art/' + s : OWN_STAGES[code] ?? null; }
/** The stage's arena shape (from the game's files, a mask the launcher fills with the theme's colour); null without one. */
const OWN_SHAPES = { STG013: '/stages/STG013-shape.png', STG015: '/stages/STG015-shape.png' };   // stages the game has no shape for (our own drawings: tools/art/make_ruins.py, make_stage_shape.py)
export function stageShape(manifest, code) { const s = manifest?.shapes?.[code]; return s ? '/art/' + s : OWN_SHAPES[code] ?? null; }

/** Next cursor index for a direction; rows from gridRows; locked(i) tiles are skipped in the direction pressed. */
export function moveCursor(i, dir, rows, locked) {
  const n = rows.reduce((a, b) => a + b, 0);
  if (!n) return i;
  const starts = rows.map((_, r) => rows.slice(0, r).reduce((a, b) => a + b, 0));
  const step = cur => {
    if (dir === 'left') return (cur - 1 + n) % n;
    if (dir === 'right') return (cur + 1) % n;
    let r = starts.findLastIndex(s => s <= cur); const c = cur - starts[r];
    r = (r + (dir === 'down' ? 1 : -1) + rows.length) % rows.length;
    return starts[r] + Math.min(c, rows[r] - 1);
  };
  let c = i;
  for (let k = 0; k < n; k++) { c = step(c); if (!locked(c)) return c; }
  return i;
}

/** Select-screen panel for a player: 1 = left (you), 2 = right (the opponent). Spectators see the game's sides, and so
 *  does a second local player (Practice's training dummy), so both pictures show. */
export function panelSlot(p, meId, spectating) {
  if (spectating) return p.side;
  if (p.local && p.id != null && p.id !== meId) return p.side;
  return p.local || p.id === meId ? 1 : 2;
}

/** Online stage choice (the first to lock in picks it) from a cs.state: 'choose' (you, locked in, no stage yet),
 *  'wait' (the other player picks), 'chosen' (m.stage set) or null (no stage choice in this match). */
export function stageTurn(m, meId, locked) {
  if (!m?.stagePicker || m.spectating) return null;
  if (m.stage) return 'chosen';
  if (m.stagePicker === meId) return locked && m.phase === 'select' ? 'choose' : null;
  return 'wait';
}
