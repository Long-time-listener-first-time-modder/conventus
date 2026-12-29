// SPDX-License-Identifier: MIT
// First-run check: SOULCALIBUR VI writes %LOCALAPPDATA%\SoulcaliburVI\Saved\SaveGames\<id>\GAME.sav once it has
// reached its main menu. Before that the game shows its own first-start screens (agreements, settings), which the
// player must go through themselves: the launcher never clicks through or accepts them. Until a GAME.sav exists the
// launcher does not start the game hidden; it shows a guide instead (ui: #screen-firstrun).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_SAVEGAMES_DIR = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'SoulcaliburVI', 'Saved', 'SaveGames');

/** Has the game reached its main menu on this PC at least once (a GAME.sav in any SaveGames subfolder)? */
export function gameSaveFound(dir = DEFAULT_SAVEGAMES_DIR) {
  let subs; try { subs = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  return subs.some(d => d.isDirectory() && fs.existsSync(path.join(dir, d.name, 'GAME.sav')));
}
