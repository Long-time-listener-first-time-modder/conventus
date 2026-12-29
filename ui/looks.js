// SPDX-License-Identifier: MIT
// Each fighter's colours (the game's preset costume colours, RegularProfile RP_<n><code>) and weapons
// (LuxBattlePlayerSetup.WeaponVariation), counted from the game's files (2026-12-09). Shared by the launcher's select
// screen and the bridge (which clamps what it is sent and applies the mirror rule on both PCs alike).

const DEFAULT = { colors: 4, weapons: 7 };
const OVERRIDES = {
  geralt: { colors: 2 }, '2b': { colors: 2 }, inferno: { colors: 2, weapons: 1 },
  taki: { weapons: 8 }, xianghua: { weapons: 8 }, cassandra: { weapons: 8 }, setsuka: { weapons: 8 },
};

/** { colors, weapons } of a fighter id (Random / unknown: none to choose). */
export function looksOf(id) {
  if (!id || id === 'random' || id === 'creation') return { colors: 0, weapons: 0 };   // a created fighter keeps its own
  return { ...DEFAULT, ...OVERRIDES[id] };
}

/** The pictures of a look (ui/look-pics, screenshots of the running game): the fighter in that colour, the weapon alone. */
export const colorPic = (id, color) => `look-pics/${id}-c${color + 1}.webp`;
export const weaponPic = (id, weapon) => `look-pics/${id}-w${weapon + 1}.webp`;

const pickIn = (v, n) => (Number.isInteger(v) && v >= 0 && v < n ? v : undefined);

/** The players of a start with each color / weapon checked against the fighter (dropped when out of range), and
 *  the mirror rule: the same fighter in the same colour on both sides -> side 2 takes the next colour. */
export function resolveLooks(players) {
  const out = (players ?? []).map(p => {
    const { colors, weapons } = looksOf(p.char);
    const q = { ...p, color: pickIn(p.color, colors), weapon: pickIn(p.weapon, weapons) };
    if (q.color === undefined) delete q.color;
    if (q.weapon === undefined) delete q.weapon;
    return q;
  });
  const a = out.find(p => p.side === 1), b = out.find(p => p.side === 2);
  if (a && b && a.char === b.char && (a.color !== undefined || b.color !== undefined)) {
    const n = looksOf(b.char).colors;
    if (n > 1 && (a.color ?? 0) === (b.color ?? 0)) b.color = ((b.color ?? 0) + 1) % n;
  }
  return out;
}
