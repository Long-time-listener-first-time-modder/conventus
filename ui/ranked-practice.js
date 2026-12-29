// SPDX-License-Identifier: MIT
// Ranked search in Practice, the pure parts (no DOM): what was prepared before the search (fighter, stage), what the
// match gets of it, and what the announcer says over the VS screen. Tested in bridge/test/ranked-flow.test.js.

/** The fighter and stage chosen before the search. left / right / stage are real ones (Practice loads them); wish is the
 *  stage for the match, which may stay 'random'. dummy: the one last used in Practice, null = any. */
export function prepared(ladder, { picks, looks = {}, creations = {} }, { dummy, anyone, stages, random = Math.random }) {
  const left = picks.fighter === 'random' ? anyone() : picks.fighter, look = looks.fighter ?? {};
  return { ladder, left, leftColor: look.color, leftWeapon: look.weapon, leftCreation: creations.fighter, right: dummy ?? anyone(),
    stage: picks.stage === 'random' && stages.length ? stages[Math.floor(random() * stages.length)].code : picks.stage, wish: picks.stage };
}

/** Another fighter or stage from the Practice menu (the bridge's {t:'training', state:'loading'}): the match gets it too. */
export function afterChange(p, m) {
  const n = { ...p, right: m.right ?? p.right };
  if (m.left && m.left !== p.left) Object.assign(n, { left: m.left, leftColor: undefined, leftWeapon: undefined, leftCreation: undefined });
  if (m.stage && m.stage !== p.stage) n.stage = n.wish = m.stage;
  return n;
}

/** The pick for a found match. stage: the server draws between both players' stages; one that does not know it lets the
 *  first player choose (stages: true), and the launcher answers that with the same stage. */
export function lockMessage(matchId, p, owned, ruins = false) {
  return { t: 'cs.lock', matchId, charId: p.left, owned, stages: true, ruins, stage: p.wish, ...(p.leftColor != null ? { color: p.leftColor } : {}), ...(p.leftWeapon != null ? { weapon: p.leftWeapon } : {}) };
}

/** The announcer's recordings for a match.start: the fighters left to right, then the stage (_V: the same stage at
 *  another time of day). Created fighters and stages without a recording are left out. */
export function announcerLines(start, voice) {
  if (!voice) return [];
  const names = [...start.players].sort((a, b) => a.side - b.side).map(p => voice.names?.[p.char]);
  return [...names, voice.stages?.[String(start.stage ?? '').replace(/_V$/, '')]].filter(Boolean);
}

/** Why the server refused a search, in words for the Practice menu; null: too many requests, simply asked again. */
export function stoppedReason(e) {
  if (e.code === 'slow_down') return null;
  if (e.code === 'cooldown') return `Ranked search is locked until ${new Date(e.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} after repeated disconnects.`;
  return e.message || 'The lobby server ended the search.';
}
