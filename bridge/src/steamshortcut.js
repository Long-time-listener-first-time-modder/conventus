// SPDX-License-Identifier: MIT
// steamshortcut.js - adds Conventus to the Steam library as a non-Steam game (installer task "Add to Steam library").
// Steam keeps its non-Steam games in userdata\<account>\config\shortcuts.vdf (binary VDF) and rewrites that file from
// memory when it exits, so the file is only changed while Steam is closed.
//   node steamshortcut.js --exe <path to Conventus.exe> [--icon <.ico>] [--art <folder>] [--close-steam]
// --art: cover.jpg, wide.jpg, hero.jpg and logo.png, copied in as the entry's Steam artwork (an entry that is there already gets them
// even while Steam is open; Steam shows them after its next start)
// Exit codes: 0 added/updated, 3 Steam is running (and --close-steam not given), 4 no Steam or no Steam account, 1 error.
// --close-steam: shuts Steam down (which also closes a running game), writes the entry, then starts Steam again.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { regValue } from './steampic.js';

// "SOULCALIBUR VI: Conventus Mod" sorts right under Steam's own "SOULCALIBUR VI" ("Soul Calibur" would sort above it)
export const SHORTCUT_NAME = 'SOULCALIBUR VI: Conventus Mod';
const MAP = 0, STR = 1, INT = 2, END = 8;

/** Binary VDF -> nested object (strings, int32 numbers, maps). Throws on a malformed file. */
export function parseVdf(buf) {
  let i = 0;
  const cstr = () => { const j = buf.indexOf(0, i); if (j < 0) throw new Error('bad vdf: unterminated string'); const s = buf.toString('utf8', i, j); i = j + 1; return s; };
  const map = () => {
    const o = {};
    for (;;) {
      if (i >= buf.length) throw new Error('bad vdf: unexpected end');
      const t = buf[i++];
      if (t === END) return o;
      const k = cstr();
      if (t === MAP) o[k] = map();
      else if (t === STR) o[k] = cstr();
      else if (t === INT) { if (i + 4 > buf.length) throw new Error('bad vdf: short int'); o[k] = buf.readInt32LE(i); i += 4; }
      else throw new Error('bad vdf: type ' + t);
    }
  };
  const root = map();
  return root;
}

/** Nested object -> binary VDF (the root map's closing byte included). */
export function writeVdf(obj) {
  const parts = [];
  const cstr = s => parts.push(Buffer.from(String(s) + '\0', 'utf8'));
  const map = o => {
    for (const [k, v] of Object.entries(o)) {
      if (v !== null && typeof v === 'object') { parts.push(Buffer.from([MAP])); cstr(k); map(v); }
      else if (typeof v === 'number') { parts.push(Buffer.from([INT])); cstr(k); const b = Buffer.alloc(4); b.writeInt32LE(v | 0); parts.push(b); }
      else { parts.push(Buffer.from([STR])); cstr(k); cstr(v); }
    }
    parts.push(Buffer.from([END]));
  };
  map(obj);
  return Buffer.concat(parts);
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(s) { let c = 0xFFFFFFFF; for (const b of Buffer.from(s, 'utf8')) c = CRC[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
/** Steam's id for a non-Steam game: crc32 of the quoted exe + name with the top bit set, stored as a signed int32. */
export function shortcutAppId(exe, name) { return (crc32(`"${exe}"` + name) | 0x80000000) | 0; }

/** Steam's custom artwork for a non-Steam game: config\grid\<unsigned id><suffix>. Keys are the files in --art. */
export function gridFiles(appid) {
  const id = appid >>> 0;
  return { 'cover.jpg': `${id}p.jpg`, 'wide.jpg': `${id}.jpg`, 'hero.jpg': `${id}_hero.jpg`, 'logo.png': `${id}_logo.png` };
}

const unq = s => String(s ?? '').replace(/^"|"$/g, '').toLowerCase();

/** Adds (or updates) the Conventus entry in a shortcuts.vdf buffer (null = no file yet); returns the new bytes. */
export function addShortcut(buf, { exe, name = SHORTCUT_NAME, icon = exe }) {
  const root = buf && buf.length ? parseVdf(buf) : { shortcuts: {} };
  root.shortcuts ??= {};
  const list = root.shortcuts;
  const entry = {
    appid: shortcutAppId(exe, name), AppName: name, Exe: `"${exe}"`, StartDir: `"${path.win32.dirname(exe)}\\"`, icon,
    ShortcutPath: '', LaunchOptions: '', IsHidden: 0, AllowDesktopConfig: 1, AllowOverlay: 1, OpenVR: 0, Devkit: 0,
    DevkitGameID: '', DevkitOverrideAppID: 0, LastPlayTime: 0, FlatpakAppID: '', tags: {},
  };
  const key = Object.keys(list).find(k => unq(list[k]?.Exe ?? list[k]?.exe) === unq(exe));
  if (key !== undefined) list[key] = { ...list[key], ...entry, LastPlayTime: list[key].LastPlayTime ?? 0, tags: list[key].tags ?? {} };
  else list[String(Object.keys(list).length)] = entry;
  return writeVdf(root);
}

/** Is Conventus in this shortcuts.vdf? A missing or broken file counts as no. */
export function hasShortcut(buf, exe) {
  try { return Object.values(parseVdf(buf).shortcuts ?? {}).some(e => unq(e?.Exe ?? e?.exe) === unq(exe)); } catch { return false; }
}

/** Copies the artwork over whatever is in Steam's grid folder for our entry. */
export function copyArt(art, config, exe) {
  const grid = path.join(config, 'grid'); fs.mkdirSync(grid, { recursive: true });
  for (const [from, to] of Object.entries(gridFiles(shortcutAppId(exe, SHORTCUT_NAME)))) {
    try { fs.copyFileSync(path.join(art, from), path.join(grid, to)); } catch (e) { console.error('artwork ' + from + ': ' + e.message); }
  }
}

const steamRunning = () => {
  try { return /steam\.exe/i.test(execFileSync('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/NH'], { encoding: 'utf8', windowsHide: true })); }
  catch { return false; }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function main(argv = process.argv.slice(2)) {
  const opt = k => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const exe = opt('--exe'); if (!exe) { console.error('usage: steamshortcut.js --exe <Conventus.exe> [--close-steam]'); return 1; }
  const steam = (regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath') ?? '').replace(/\//g, '\\');
  const userdata = path.join(steam, 'userdata');
  const users = steam && fs.existsSync(userdata)
    ? fs.readdirSync(userdata).filter(d => /^\d+$/.test(d) && d !== '0' && fs.existsSync(path.join(userdata, d, 'config'))) : [];
  if (!users.length) { console.error('no Steam account found'); return 4; }
  const art = opt('--art'), icon = opt('--icon') ?? exe;
  const vdf = u => path.join(userdata, u, 'config', 'shortcuts.vdf'), read = f => fs.existsSync(f) ? fs.readFileSync(f) : null;
  if (art) for (const u of users) if (hasShortcut(read(vdf(u)), exe)) copyArt(art, path.join(userdata, u, 'config'), exe);
  let restart = false;
  if (steamRunning()) {
    if (!argv.includes('--close-steam')) return 3;
    try { spawn(path.join(steam, 'steam.exe'), ['-shutdown'], { detached: true, stdio: 'ignore' }).unref(); } catch {}
    for (let t = 0; t < 60 && steamRunning(); t++) await sleep(500);
    if (steamRunning()) { console.error('Steam did not close'); return 3; }
    restart = true;
  }
  for (const u of users) {
    const f = vdf(u), old = read(f);
    if (old && !fs.existsSync(f + '.conventus-bak')) fs.writeFileSync(f + '.conventus-bak', old);
    fs.writeFileSync(f, addShortcut(old, { exe, icon }));
    if (art) copyArt(art, path.join(userdata, u, 'config'), exe);
    console.log('added to Steam account', u);
  }
  if (restart) spawn(path.join(steam, 'steam.exe'), [], { detached: true, stdio: 'ignore' }).unref();
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().then(c => process.exit(c), e => { console.error(e.message); process.exit(1); });
