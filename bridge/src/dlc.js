// SPDX-License-Identifier: MIT
// Owned DLC fighters. sc6hook.dll asks the game's Steam API (hook/dlc.inc.c) and writes sc6hook_dlc.txt in the mod
// folder: one line per DLC, "<appid>\t<1 owned|0>\t<name>". The launcher sends the owned roster ids with ranked
// searches and picks (random only lands on fighters you own; Purist / No Holds Barred design 2026-12-03).
import fs from 'node:fs';
import path from 'node:path';

/** The DLC fighters a Steam DLC name is for: the fighter's name appears in it, or its tail after ':' starts the name. */
function fightersOf(name, roster) {
  const n = name.toLowerCase();
  const tail = n.includes(':') ? n.slice(n.lastIndexOf(':') + 1).trim() : '';   // "SOULCALIBUR VI - DLC13: Hwang" -> "hwang"
  return roster.filter(c => {
    const cn = c.name.toLowerCase();
    return c.dlc && (new RegExp(`(^|[^a-z0-9])${cn}([^a-z0-9]|$)`).test(n) || (tail.length >= 3 && cn.startsWith(tail)));
  });
}

/** Roster ids of the owned DLC fighters: a DLC counts when the fighter's name appears in its Steam name. */
export function parseDlc(text, roster) {
  const ids = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const [, owned, name] = line.split('\t');
    if (owned !== '1' || !name) continue;
    for (const c of fightersOf(name, roster)) ids.add(c.id);
  }
  return roster.filter(c => ids.has(c.id)).map(c => c.id);
}

/** The launcher's menu tracks, best first, and the DLC each came with (DLC5: Character Creation Set B, with the SoulCalibur 2
 *  music; DLC3: Set A, with the Soul Edge music). */
const MUSIC_TRACKS = [['soulCalibur2', '874343'], ['soulEdge', '874341']];
/** The DLC the closing screen's spoken line came with (DLC4: Amy, a line of her story). */
export const BYE_LINE_DLC = '874340';
/** The menu track for this player: the first one whose DLC they own, else 'main' (the game's main menu theme). */
export const musicTrack = modDir => MUSIC_TRACKS.find(([, appid]) => ownsDlc(modDir, appid))?.[0] ?? 'main';
/** Does this player own the DLC with this Steam app id? Unknown (the game has not run with the mod yet) = no. */
export function ownsDlc(modDir, appid) {
  try { return fs.readFileSync(path.join(modDir, 'sc6hook_dlc.txt'), 'utf8').split(/\r?\n/).some(l => l.startsWith(appid + '\t1\t')); } catch { return false; }
}

/** { fighterId: Steam app id } of every DLC fighter in the list, owned or not: the launcher's Buy pop-up opens that
 *  store page (steam://store/<appid>). */
export function storeIds(text, roster) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const [appid, , name] = line.split('\t');
    if (!/^\d+$/.test(appid ?? '') || !name) continue;
    for (const c of fightersOf(name, roster)) out[c.id] ??= appid;
  }
  return out;
}

/** { ids, known }: known = the DLL wrote a non-empty list (else ownership is unknown and the server checks nothing). */
export function readOwned(modDir, roster) {
  let text = '';
  try { text = fs.readFileSync(path.join(modDir, 'sc6hook_dlc.txt'), 'utf8'); } catch {}
  if (!text.trim()) return { ids: [], known: false, store: {} };
  return { ids: parseDlc(text, roster), known: true, store: storeIds(text, roster) };
}

/** Fighters this player may pick in the in-game overlay (same rules as the server's pick check, server/roster.rs
 *  pick_refusal): loadable by the mod, not Inferno in Purist ranked, and DLC only if owned (when ownership is known). */
export function pickable(roster, { mode, ladder, owned }) {
  return roster.filter(c => c.gameId !== null && c.gameId !== undefined
    && !(mode === 'ranked' && (ladder ?? 'purist') === 'purist' && c.id === 'inferno')
    && !(c.dlc && owned?.known && !owned.ids.includes(c.id)));
}

/** The {t:'owned'} message when sc6hook_dlc.txt changed since the last call (the DLL writes it a little after the game
 *  starts, and again for another Steam account), else null. `w` keeps the last text seen. */
export function ownedChange(modDir, roster, w) {
  let text = '';
  try { text = fs.readFileSync(path.join(modDir, 'sc6hook_dlc.txt'), 'utf8'); } catch {}
  if (text === (w.text ?? '')) return null;
  w.text = text;
  return { t: 'owned', ...readOwned(modDir, roster) };
}
