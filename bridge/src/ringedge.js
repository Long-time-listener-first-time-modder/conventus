// SPDX-License-Identifier: MIT
// Ring outs on Ruins of the Creators (STG013). The game closes every side of this stage with walls nobody can pass (its
// creator only tests fighters there). This opens the two sides beside the starting spots, as the game's own ring-out
// stages do it: a fighter who walks or lands there stops at the edge, one launched over it falls and the round is a ring
// out. The front (the stairs into the water) and the back (the rocks) stay closed.
//
// The stage's edge file is read from the player's own game and written, changed, beside it under another name, in one small
// pak in Content\Paks\~mods before a game start; the game's own file stays as it is. The mod (main.lua, "ring-out sides")
// points the stage to the new one everywhere but in Character Creation, and says so in sc6probe_edge.txt.
// The fight reads this file, so both players of an online match need the same one: the result must
// match RESULT exactly, and an online match only gets this stage when both launchers say it is in place (`ringEdge` in the
// game message, `ruins` in cs.lock; the server draws another stage otherwise).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildPak } from './gameart/pakwrite.js';
import { artStamp } from './gameart/extract.js';
import { openGame, MODS_DIR } from './healthbars.js';

export const EDGE_STAGE = 'STG013';
export const EDGE_PAK = 'zzz_ConventusRingEdge_P.pak';
const OWN_FILE = 'SoulcaliburVI/Content/Battle/stage/STG013_Hit.hit';
export const EDGE_FILE = 'SoulcaliburVI/Content/Battle/stage/STG013_Open.hit';
/** sha256 of the changed file */
export const RESULT = 'b8794c2ffaeff4189318d28d138ffbbe426fe02007a2581e9e8633fa243c4edb';
const CLOSED = 0x300003c1, OPEN = 0x300003a1, LOW = 0x300003c0, GROUND = 0x300003a0;   // the first word of a triangle's first corner
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

/** The edge file with the two sides open. Triangles sit at the file's end: three corners (x, y, z in metres, a word),
 *  then the normal and the distance; their number is at 0x2c. */
export function openSides(file) {
  const d = Buffer.from(file), n = d.length > 0x30 ? d.readUInt32LE(0x2c) : 0, at = d.length - n * 64;
  if (d.toString('hex', 0, 4) !== '05014e4d' || at < 0x30) throw new Error('not a stage edge file');
  for (let o = at; o < d.length; o += 64) {
    const kind = d.readUInt32LE(o), corners = [0, 16, 32].map(k => o + k);
    if (d.readUInt32LE(o + 12) === CLOSED && corners.every(c => Math.abs(d.readFloatLE(c)) > 8 && Math.abs(d.readFloatLE(c)) < 12 && Math.abs(d.readFloatLE(c + 8)) < 7)) d.writeUInt32LE(OPEN, o + 12);
    else if (d.readUInt32LE(o + 12) === LOW) {              // the plane a falling fighter must cross: just under the floor, as on every ring-out stage
      d.writeUInt32LE(GROUND, o + 12); for (const c of corners) d.writeFloatLE(-0.5, c + 4); d.writeFloatLE(0.5, o + 60);
    }
  }
  return d;
}

export const ringEdgeMethods = {
  edgePakPath() { return path.join(this.gameDir, MODS_DIR, EDGE_PAK); },

  /** before a game start: the pak fits the game files; never stops the start. this.ringEdges: where its stamp is kept (launcher.js) */
  edgePrepare() {
    if (!this.ringEdges) return;
    const pak = this.edgePakPath();
    try {
      const stamp = (this.edgeStampFn ?? artStamp)(this.gameDir) + '|1';
      if (this.edgeOnDisk(stamp)) return this.edgeTell(true);
      const game = (this.openGameFn ?? openGame)(this.gameDir); let own;
      try { own = game.file(OWN_FILE); } finally { game.close(); }
      if (!own) throw new Error('the game has no edge file for this stage');
      const data = openSides(own);
      if (sha(data) !== (this.edgeResult ?? RESULT)) throw new Error('the game\'s edge file is not the one this was made for');
      const bytes = buildPak([{ name: EDGE_FILE, data }]);
      fs.mkdirSync(path.dirname(pak), { recursive: true });
      fs.writeFileSync(pak + '.new', bytes); fs.renameSync(pak + '.new', pak);
      fs.mkdirSync(path.dirname(this.ringEdges), { recursive: true });
      fs.writeFileSync(this.ringEdges, JSON.stringify({ stamp, sha256: sha(bytes) }));
      this.edgeTell(true);
      this.log?.('bridge: Ruins of the Creators: ring outs on two sides are in place');
    } catch (e) {
      this.edgeTell(false); try { fs.rmSync(pak, { force: true }); } catch {}       // the stage stays as the game has it
      this.log?.('bridge: Ruins of the Creators keeps its closed edges - ' + e.message);
    }
  },
  /** for the mod: the file is there to point to */
  edgeTell(on) { const f = path.join(this.modDir, 'sc6probe_edge_on.txt'); try { if (on) fs.writeFileSync(f, '1'); else fs.rmSync(f, { force: true }); } catch {} },
  /** the pak is there, unchanged (stamp given: and made from these game files) */
  edgeOnDisk(stamp = null) {
    try {
      const j = JSON.parse(fs.readFileSync(this.ringEdges, 'utf8'));
      return (stamp === null || j.stamp === stamp) && sha(fs.readFileSync(this.edgePakPath())) === j.sha256;
    } catch { return false; }
  },
  /** does the running game use the open sides? The mod writes its file once the stage points to them, in this game's run. */
  edgeLoaded(proc) {
    const was = this.edgeOk === true;
    try { this.edgeOk = !!this.ringEdges && !!proc && fs.statSync(path.join(this.modDir, 'sc6probe_edge.txt')).mtimeMs >= proc.startMs - 1000; } catch { this.edgeOk = false; }
    return this.edgeOk !== was;                               // changed: the launcher page hears it
  },
  /** the stages an online match may use here */
  onlineStages() { return this.stagesList().filter(s => s.code !== EDGE_STAGE || !this.ringEdges || this.edgeOk); },
};
