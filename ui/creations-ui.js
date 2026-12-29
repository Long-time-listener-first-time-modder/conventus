// SPDX-License-Identifier: MIT
// Created fighters (Character Creation) on the launcher's select screens: pure helpers, no DOM (tested with node:
// bridge/test/creations-ui.test.js). Spec: docs/design/specs/2026-12-09-created-characters-online-design.md.

/** May created fighters be picked in this match? Casual, No Holds Barred, Practice / Training, and tournaments whose
 *  host allowed them; never Purist Ranked. The lobby server checks the same rules. */
export function creationsAllowed(m) {
  if (!m) return false;
  if (m.mode === 'ranked' || m.ladder) return m.ladder === 'nhb';   // ladder: also the select before a ranked search in Practice
  if (m.mode === 'tournament') return m.allowCreations === true;
  return ['casual', 'lobby', 'training'].includes(m.mode);   // lobby = a lobby challenge (unrated); (mode 'practice' is the scripted test battle: preset fighters only)
}

/** The window's tiles: the creation's name, the fighter it is built on, its picture; an unowned DLC base is locked. */
export function creationTiles(list, roster, owned) {
  return (list ?? []).map(c => {
    const f = roster.find(r => r.id === c.charId);
    const lock = f?.dlc && owned?.known && !owned.ids.includes(f.id) ? "You don't own this fighter's DLC." : null;
    return { index: c.index, name: c.name, sub: f?.name ?? '', charId: c.charId, art: c.thumb ? `/art/creation/${c.index}.png` : null, lock };
  });
}

/** cs.lock for a created fighter: {name, data} only (no colour or weapon: a creation keeps its own) */
export function creationLock(matchId, c, owned) {
  return { t: 'cs.lock', matchId, charId: 'creation', creation: { name: c.name, data: c.data }, owned };
}

/** What a side's panel shows for a created fighter (p.creation from the server): name, base fighter, picture.
 *  own: {index} for this PC's own pick (its picture from the art cache), else the relayed thumbnail. */
export function creationPanel(p, roster, own) {
  const c = p?.creation;
  if (!c) return null;
  const f = roster.find(r => r.gameId === c.style);
  const art = own && Number.isInteger(own.index) ? `/art/creation/${own.index}.png`
    : typeof c.thumb === 'string' && /^[A-Za-z0-9+/]+=*$/.test(c.thumb) ? `data:image/png;base64,${c.thumb}` : null;
  return { name: c.name, sub: f?.name ?? '', art };
}

/** The VS screen's picture of a created fighter: { art } this PC's own in full (found in its list), else the relayed thumbnail;
 *  { base } the roster id of the fighter it is built on, shown while there is no picture. mine: this player's own side. */
export function creationVs(p, roster, mine, list, pickedIndex) {
  const c = p?.creation;
  if (!c) return { art: null, base: null };
  const same = mine ? (list ?? []).filter(x => x.name === c.name && x.style === c.style && x.thumb) : [];
  const own = same.find(x => x.index === pickedIndex) ?? same[0];
  return { art: own ? `/art/creation/${own.index}-full.png` : creationPanel(p, roster).art, base: roster.find(r => r.gameId === c.style)?.id ?? null };
}
