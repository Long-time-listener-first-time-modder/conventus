// The game's graphics settings for the launcher's Options (GameUserSettings.ini of SOULCALIBUR VI, UE4). The game reads
// the file when it starts, so the launcher writes it and restarts the parked game. Sound volumes live in the game's save
// data, not here: they stay in the game's own options menu.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const GAME_SETTINGS_FILE = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
  'SoulcaliburVI', 'Saved', 'Config', 'WindowsNoEditor', 'GameUserSettings.ini');
const MODES = ['fullscreen', 'borderless', 'windowed'];            // UE4 FullscreenMode 0 / 1 / 2
const QUALITY = ['sg.ViewDistanceQuality', 'sg.AntiAliasingQuality', 'sg.ShadowQuality', 'sg.PostProcessQuality',
  'sg.TextureQuality', 'sg.EffectsQuality', 'sg.FoliageQuality'];   // one level 0 (low) - 3 (epic) for all

const get = (text, key) => new RegExp(`^${key.replace('.', '\\.')}=(.*)$`, 'm').exec(text)?.[1]?.trim();

/** @returns {{width:number, height:number, mode:string, vsync:boolean, fps:number, quality:number}} */
export function readGameSettings(file = GAME_SETTINGS_FILE) {
  const t = fs.readFileSync(file, 'utf8');
  return {
    width: Number(get(t, 'ResolutionSizeX')) || 1920, height: Number(get(t, 'ResolutionSizeY')) || 1080,
    mode: MODES[Number(get(t, 'FullscreenMode'))] ?? 'fullscreen',
    vsync: /^true$/i.test(get(t, 'bUseVSync') ?? ''),
    fps: Math.round(Number(get(t, 'FrameRateLimit')) || 0),
    quality: Number(get(t, 'sg.ShadowQuality') ?? 3),
  };
}

/** Writes only the given settings (validated first: nothing is written if one is bad). */
export function writeGameSettings(file, s) {
  const sets = [];
  if (s.width !== undefined || s.height !== undefined) {
    const w = Number(s.width), h = Number(s.height);
    if (!(w >= 640 && w <= 7680 && h >= 480 && h <= 4320)) throw new Error('bad resolution');
    sets.push(['ResolutionSizeX', w], ['ResolutionSizeY', h]);
  }
  if (s.mode !== undefined) { if (!MODES.includes(s.mode)) throw new Error('bad display mode'); sets.push(['FullscreenMode', MODES.indexOf(s.mode)]); }
  if (s.vsync !== undefined) sets.push(['bUseVSync', s.vsync ? 'True' : 'False']);
  if (s.fps !== undefined) { const f = Number(s.fps); if (!(f >= 0 && f <= 360)) throw new Error('bad frame limit'); sets.push(['FrameRateLimit', f.toFixed(6)]); }
  if (s.quality !== undefined) { const q = Number(s.quality); if (![0, 1, 2, 3].includes(q)) throw new Error('bad quality'); for (const k of QUALITY) sets.push([k, q]); }
  let t = fs.readFileSync(file, 'utf8');
  for (const [k, v] of sets) {
    const re = new RegExp(`^${k.replace('.', '\\.')}=.*$`, 'm');
    t = re.test(t) ? t.replace(re, `${k}=${v}`) : t.replace(/\[ScalabilityGroups\]\r?\n/, m => k.startsWith('sg.') ? `${m}${k}=${v}\r\n` : m);
  }
  fs.writeFileSync(file, t);
}
