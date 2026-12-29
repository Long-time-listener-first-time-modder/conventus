// SPDX-License-Identifier: MIT
// The character creator's menus in the launcher's look: the game keeps running them (its lists, part pictures, saving and locks), their
// frames, panels, lines and lit rows are ours (creator-ui/*.png, painted by tools/art/make_creator_ui.py). Made on the player's PC
// as one pak in Content\Paks\~mods before a game start, like the health bars.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { artStamp } from './gameart/extract.js';
import { openGame, buildBarsPakAsync, MODS_DIR } from './healthbars.js';

export const CREATOR_PAK = 'zzz_ConventusCreator_P.pak';
export const CREATOR_DIR = fileURLToPath(new URL('./creator-ui/', import.meta.url));
const MENUS = /\/UI\/(?:MenuElement\/(?:Panels|Fundamentals|MenuWindow)|GameFlow\/GameScenes\/Creation|Notification|Resource\/UIImageTag\/Win64|Resource\/CreationUIIcon\/CreationUnknown)\/|\/DLC\/13\/UI\/texture\/UI_CL_Icon\/|\/GameFlow\/GameScenes\/Common\/Loading\/texture\//i;
const OLD = /\/CommandListWindow\/Texture\/CL_(?:List|Controller)_Frame\./i;              // the move list's frames of the first game version, of another size: not shown any more
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

/** picture name -> its PNG in CREATOR_DIR */
export const creatorPictures = (dir = CREATOR_DIR) => Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort().map(f => [f.slice(0, -4), f]));

/** an open game that knows its menu pictures only (the story has a "cursor" of its own) */
export function menusOnly(game) {
  const byName = new Map();
  for (const [n, list] of game.byName) { const l = list.filter(e => MENUS.test(e.entry) && !OLD.test(e.entry)); if (l.length) byName.set(n, l); }
  return { ...game, byName };
}

// the launcher's own lettering (Cinzel Decorative), in the place of an engine font this game never shows; the mod's script gives it to the menus
const FONT = fileURLToPath(new URL('../../ui/fonts/CinzelDecorative.ttf', import.meta.url)), FONT_SLOT = 'Engine/Content/EngineFonts/Faces/RobotoTiny.ufont';

const build = gameDir => buildBarsPakAsync({ gameDir, packDir: CREATOR_DIR, pack: { pictures: creatorPictures() }, extra: [{ name: FONT_SLOT, data: fs.readFileSync(FONT) }], openGameFn: d => menusOnly(openGame(d)) });

export const creatorMethods = {
  creatorPakPath() { return path.join(this.gameDir, MODS_DIR, CREATOR_PAK); },
  /** before a game start: the pak fits the game files and our pictures; never stops the start. this.creatorUi: its stamp's file (launcher.js) */
  async creatorPrepare() {
    if (!this.creatorUi) return;
    const pak = this.creatorPakPath();
    try {
      const own = sha(Buffer.concat([...Object.values(creatorPictures()).map(f => path.join(CREATOR_DIR, f)), FONT].map(f => fs.readFileSync(f))));
      const stamp = `${(this.creatorStampFn ?? artStamp)(this.gameDir)}|1|${own}`;
      try { const j = JSON.parse(fs.readFileSync(this.creatorUi, 'utf8')); if (j.stamp === stamp && sha(fs.readFileSync(pak)) === j.sha256) return; } catch {}
      const { pak: bytes, report } = await (this.creatorBuildFn ?? build)(this.gameDir);
      if (!bytes) throw new Error('no picture could be made');
      for (const r of report) if (!r.ok) this.log?.(`bridge: creator menus: ${r.name} stays the game's - ${r.error}`);
      fs.mkdirSync(path.dirname(pak), { recursive: true });
      fs.writeFileSync(pak + '.new', bytes); fs.renameSync(pak + '.new', pak);
      fs.mkdirSync(path.dirname(this.creatorUi), { recursive: true });
      fs.writeFileSync(this.creatorUi, JSON.stringify({ stamp, sha256: sha(bytes) }));
      this.log?.('bridge: the character creator has the launcher\'s look');
    } catch (e) {
      try { fs.rmSync(pak, { force: true }); } catch {}
      this.log?.('bridge: the character creator keeps the game\'s look - ' + e.message);
    }
  },
};
