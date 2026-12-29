// SPDX-License-Identifier: MIT
// Test bots: on a lobby server on this PC (tools/bots.js of conventus-testing), an opponent whose name is a bot name is
// fought by the game's own CPU in the player's game. The name carries the level and the style: bot_<Level>_<n>. Every other
// part of the match (lobby, link, result, rating, rematch) is the normal one. On any other lobby this does nothing.
const LEVELS = ['easy', 'normal', 'hard', 'veryhard', 'legendary'];   // ELuxBattleAIDifficulty 1-5
const TENDENCIES = 5;                                                  // ELuxBattleAITendency 0-4 (practicemenu.js names them)

/** { level 1-5, tendency 0-4 } from a bot's name, or null. */
export function botCpu(name) {
  const m = /^bot_([a-z]+)_([1-9]\d?)$/i.exec(String(name ?? ''));
  const level = m ? LEVELS.indexOf(m[1].toLowerCase()) + 1 : 0;
  return level ? { level, tendency: (Number(m[2]) - 1) % TENDENCIES } : null;
}

/** { side, level, tendency } when the opponent of this match is a test bot on a lobby on this PC, else null. */
export function cpuOpponent(start, lobbyUrl) {
  let host; try { host = new URL(lobbyUrl).hostname; } catch { return null; }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return null;
  const opp = (start.players ?? []).find(p => p.side !== start.side);
  const cpu = botCpu(opp?.username);
  return cpu && (opp.side === 1 || opp.side === 2) ? { side: opp.side, ...cpu } : null;
}

/** sc6probe_cpu.txt: the mod sets the CPU's level and style from it once the battle exists. */
export const cpuFile = c => `side=${c.side} level=${c.level} tendency=${c.tendency}\n`;
