// Fighter portraits from the player's OWN game, only if they agreed: the game's own screenshot of its character select
// (taken in-game, so it holds only the game's frame) is cut into round icons by crop-portraits.ps1 and deleted at once.
// The icons stay on this PC (portraitsDir); nothing is uploaded or shipped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The game's character select grid (5-7-7-7-5 hexagons; centre = Creation, last = Random), tile centres in a 1280x720
// frame, mapped by moving the cursor over every tile and reading the game's own name banner (tools/grid_map.py,
// 2026-11-25). Raksha has no tile on that install.
const ROWS = [[92, [487, 565, 640, 715, 792]], [185, [410, 487, 562, 640, 715, 792, 867]], [280, [410, 487, 562, 640, 715, 792, 867]],
  [378, [410, 487, 562, 640, 715, 792, 867]], [470, [487, 565, 640, 715, 792]]];
const ORDER = ['cassandra', 'siegfried', 'zasalamel', 'nightmare', 'amy', '2b', 'xianghua', 'maxi', 'sophitia', 'astaroth', 'ivy',
  'tira', 'hilde', 'yoshimitsu', 'kilik', null /* Creation */, 'groh', 'cervantes', 'setsuka', 'haohmaru', 'talim', 'mitsurugi',
  'geralt', 'taki', 'azwel', 'hwangseo', 'inferno', 'seongmina', 'raphael', 'voldo', null /* Random */];
export const GRID = ROWS.flatMap(([y, xs]) => xs.map(x => ({ x, y }))).map((t, i) => ({ ...t, id: ORDER[i] })).filter(t => t.id);

export const DEFAULT_PORTRAITS_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'portraits');
export const DEFAULT_SCREENSHOT_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SoulcaliburVI', 'Saved', 'Screenshots', 'WindowsNoEditor');

/** Crop the portraits out of `src` into `outDir`; `src` is deleted whatever happens. -> { saved: [id], rejected: [id] } */
export async function cropPortraits(src, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const tiles = path.join(os.tmpdir(), `sc6-tiles-${process.pid}.json`);
  fs.writeFileSync(tiles, JSON.stringify(GRID));
  try {
    const out = await new Promise((res, rej) => execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(HERE, 'crop-portraits.ps1'), src, outDir, tiles], { windowsHide: true, timeout: 60000 },
      (err, stdout, stderr) => err ? rej(new Error(stderr || err.message)) : res(stdout)));
    const r = JSON.parse(out.trim().split(/\r?\n/).at(-1));
    return { saved: [].concat(r.saved ?? []), rejected: [].concat(r.rejected ?? []) };
  } finally {
    try { fs.rmSync(src, { force: true }); } catch {}
    try { fs.rmSync(tiles, { force: true }); } catch {}
  }
}
