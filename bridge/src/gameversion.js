// SPDX-License-Identifier: MIT
// The game's Steam build number, for the launcher's title screen: the game's exe has no version of its own.
import fs from 'node:fs';
import path from 'node:path';

/** gameDir: <library>/steamapps/common/SoulcaliburVI/SoulcaliburVI (agent.js). Its build number as text, or null. */
export function gameBuild(gameDir) {
  try { return fs.readFileSync(path.resolve(gameDir, '..', '..', '..', 'appmanifest_544750.acf'), 'utf8').match(/"buildid"\s+"(\d+)"/)?.[1] ?? null; } catch { return null; }
}
