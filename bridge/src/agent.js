// SPDX-License-Identifier: MIT
// SC6 Netplay bridge agent: runs next to the game on each player's PC.
//
//   lobby UI  <-- ws://127.0.0.1:7462 -->  agent  <-- override.txt / result.txt -->  UE4SS mod (in game)
//                                            |
//                                            +-- UDP: rendezvous via lobby server, hole punch + ping to the peer
//
// UI -> agent:  start {matchId, side, seed, key, me, players:[{id, side, char}], rendezvous:{host, port}}
//               peer  {peer:{address, port, local?}, peerId}      (server's match.peer, forwarded by the UI)
//               end
// agent -> UI:  status {text}, linked {ping}, result {winnerSide}, error {text}
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import dgram from 'node:dgram';
import { cpuFile, cpuOpponent } from './cpubot.js';
import { createNetSim } from './netsim.js';
import { runProbe } from './probe.js';
import { Offer } from './offer.js';
import { readGameSettings, writeGameSettings, forceBorderless, GAME_SETTINGS_FILE } from './gamesettings.js';
import { VERSION, NETCODE } from './config.js';
import { gameBuild } from './gameversion.js';
import { launcherKey, proofFor } from './launcherproof.js';
import { checkModFiles } from './versionguard.js';
import { RELEASES_PAGE } from './updatecheck.js';
import http from 'node:http';
import os from 'node:os';
import { execFile, execFileSync, spawn as spawnChild } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createThemeStore, readSave } from './themes.js';
import { serveFonts } from './fonts.js';
import { gameSaveFound, DEFAULT_SAVEGAMES_DIR } from './firstrun.js';
import { extractArt as realExtractArt, artStamp as realArtStamp, extractFont as realExtractFont, ART_VERSION } from './gameart/extract.js';
import { extractMusicAsync as realExtractMusic, musicStamp as realMusicStamp } from './gameaudio/extract.js';
import { ROSTER } from '../../server/src/roster.js';
import { resolveLooks } from '../../ui/looks.js';
import { BYE_LINE_DLC, musicTrack, ownsDlc, readOwned, pickable, ownedChange } from './dlc.js';
import { readCreations, creationOf, thumbTile, thumbFull, writeMatchCreations, STYLES, fighterForStyle, readCreationStatus } from './creations.js';
import { PostBattle, GUARD_MS } from './postbattle.js';
import { hdrMethods } from './hdr-agent.js';
import { barsMethods, DEFAULT_BARS_DIR } from './healthbars-agent.js';
import { ringEdgeMethods } from './ringedge.js';
import { clawMethods } from './clawfix.js';
import { creatorMethods } from './creatorui.js';
import { downloadMethods } from './downloads-agent.js';
import { practiceMethods } from './practice-agent.js';
import { commentaryMethods } from './commentary-agent.js';
import { writeBindsFile, writePadsFile } from './binds.js';
import { writeSoundFile, readSoundState } from './sound.js';
/** The lighting switches of Options > Advanced > Lighting, as the mod reads them in sc6probe_gfx.txt. */
export const LIGHT_KEYS = ['soft', 'contact', 'distant', 'ambient', 'bounce', 'glow', 'fire'];
// after a result the game's win animation plays before the after-battle menu opens (the pads are held meanwhile)
export const WIN_ANIM_MS = 6000;
import { collectReport, systemInfo, gameCrashes } from './report.js';
import { steamPicturePath, avatarRequest } from './steampic.js';
import zlib from 'node:zlib';
import dns from 'node:dns';

// the overlay's stage list: the 24 regular stages the game reports (ULuxUIGameContent.GetStageCodes, 2026-11-25)
export const OVERLAY_STAGES = ['STG001', 'STG002', 'STG003', 'STG004', 'STG005', 'STG006', 'STG008', 'STG009', 'STG010',
  'STG011', 'STG012', 'STG013', 'STG014', 'STG011_R', 'STG006_R', 'STG015', 'STG015_R', 'STG016', 'STG017', 'STG018',
  'STG001_V', 'STG011_R_V', 'STG006_V', 'STG017_V'].map(code => ({ code, name: code }));
const PAD_BTNS = { 1: 'up', 2: 'down', 3: 'left', 4: 'right', 5: 'a', 6: 'b', 9: 'menu', 10: 'reset', 11: 'lb', 12: 'rb' };   // 9-12: the Practice menu (hook/practice.inc.c)
const MENU_ONLY = ['menu', 'reset', 'lb', 'rb'];

/** The local network type for the HUD: 'Wired' | 'Wi-Fi' | '?' (the first physical adapter that is up). */
export function connectionType() {
  return new Promise(res => execFile('powershell', ['-NoProfile', '-Command',
    "(Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | Select-Object -First 1).PhysicalMediaType"],
    { windowsHide: true, timeout: 8000 }, (err, out) => {
      const t = String(out ?? '').trim();
      res(err || !t ? '?' : /802\.11|wireless|wi-?fi/i.test(t) ? 'Wi-Fi' : 'Wired');
    }));
}

const STYLE_BY_CHAR = new Map(ROSTER.filter(c => Number.isInteger(c.gameId)).map(c => [c.id, c.gameId]));

export const DEFAULT_ART_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'art');
export const DEFAULT_MUSIC_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'music');
export const DEFAULT_THEMES_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'themes');
export const DEFAULT_STREAM_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'stream');   // the Stream Tech's assets
const LEGACY_PORTRAITS_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'portraits');
export const DEFAULT_MOD_DIR = 'E:\\Game Libraries\\SteamLibrary\\steamapps\\common\\SoulcaliburVI\\SoulcaliburVI\\Binaries\\Win64\\ue4ss\\Mods\\SC6NetplayProbe';

/** Server seeds are uint32; the game's RandomSeed is int32. */
/** The HUD packet's JSON: connection types, and the lobby account names of the left (side 1) / right (side 2) player. */
export function hudBody(m, ctype) {
  const body = { me: ctype ?? '?', opp: m.peerCtype ?? '?' };
  for (const side of [1, 2]) {
    const n = String(m.players?.find(p => p.side === side)?.username ?? '').trim().slice(0, 16);
    if (n) body['p' + side] = n;
  }
  return body;
}
export function toInt32(n) { return (Number(n) | 0); }
const SPEC_NODATA_MS = 15000;     // no frame of a watched fight in this long: nothing to show (e.g. bot vs bot, no game)
const SPEC_BUFFER_FRAMES = 120;   // a spectator's game starts about 2 s behind the players
const clampInt = (v, lo, hi, d) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
/** The watch view's names/score bar as the DLL takes it (names 20 characters, scores 0-99, first-to 1-99). */
export const watchBar = b => ({ left: String(b?.left ?? '').slice(0, 20), right: String(b?.right ?? '').slice(0, 20),
  sl: clampInt(b?.sl, 0, 99, 0), sr: clampInt(b?.sr, 0, 99, 0), ft: clampInt(b?.ft, 1, 99, 1) });
/** S6 type 10: the in-game chat (JSON body; empty body = hidden). */
export const chatPacket = obj => Buffer.concat([Buffer.from([0x53, 0x36, 1, 10]), obj ? Buffer.from(JSON.stringify(obj)) : Buffer.alloc(0)]);
const SPEC_TAIL_MS = 3000;         // a replay that played out stays this long (the win pose) before the next fight
const SPEC_LEFTOVER = 60;         // frames that may stay unplayed at the end of a fight
const GGPO_ADAPT = 'gadapt=50,95,140';   // per-round frame delay from GGPO's ping (hook/ggposess.inc.c)
const AGREE_PINGS = 6;           // ranked: pings measured after linking, before the two PCs agree on one input delay
const pingOf = ts => { const p = Date.now() - ts; return Number.isFinite(p) && p >= 0 && p < 10000 ? [p] : []; };   // the opponent echoes the time stamp: a broken one is no reading
const AGREE_MS = 1500;           // ... and how long to wait for their answers
const SUM_FRESH_MS = 20000;      // desync check: a checksum waits this long for the opponent's of the same frame
const SUM_KEEP = 64;             // ... and at most this many wait per side
const SPEC_FROZEN_MS = 45000;     // a started replay that stands still this long is frozen (round breaks are shorter)
const SPEC_INTRO_MS = 60000;      // on screen but frame 0 never started
const SPEC_WINDOW = 600;          // frames sent to the spectator's DLL ahead of the frame it needs
const SPEC_RECENT = 4;            // a player's last inputs batches (~4 s), resent every second
const PB_HOLD_AHEAD = 64;         // overlay messages held while an earlier one is missing (the opponent's overlay is never further ahead)

// Tournament spectating: a batch of confirmed frames, S6 type 7 (DLL -> bridge, a player's game) or type 8
// (bridge -> DLL, a spectator's replay): 'S','6',1,type | u32 first frame | u8 count | count x (u16 in1, u16 in2) |
// u64 state checksum of the last frame (0 = none). Little-endian.
export function inputsPacket(type, from, inputs, sum = 0n) {
  const b = Buffer.alloc(9 + inputs.length * 4 + 8);
  b.set([0x53, 0x36, 1, type]); b.writeUInt32LE(from >>> 0, 4); b.writeUInt8(inputs.length, 8);
  inputs.forEach(([a, c], i) => { b.writeUInt16LE(a & 0xffff, 9 + i * 4); b.writeUInt16LE(c & 0xffff, 11 + i * 4); });
  b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(sum)), 9 + inputs.length * 4);
  return b;
}
export function parseInputsPacket(b) {
  if (b.length < 17) return null;
  const n = b.readUInt8(8);
  if (b.length < 17 + n * 4) return null;
  const inputs = Array.from({ length: n }, (_, i) => [b.readUInt16LE(9 + i * 4), b.readUInt16LE(11 + i * 4)]);
  const s = b.readBigUInt64LE(9 + n * 4);
  return { from: b.readUInt32LE(4), inputs, sum: s ? s.toString(16).padStart(16, '0') : null };
}

export function styleFor(charId) {
  const s = STYLE_BY_CHAR.get(charId);
  if (s === undefined) throw new Error(`no fight style for character "${charId}"`);
  return s;
}

/** a player's fight style: a created fighter's is the one the server read from its data */
function styleOfPlayer(p) {
  if (p.char !== 'creation') return styleFor(p.char);
  if (!fighterForStyle(p.creation?.style)) throw new Error('a created fighter without a known style');
  return p.creation.style;
}

/** cr: writeMatchCreations' result (which sides the mod builds from creation_<side>.txt, and its token) */
export function overrideText(start, cr = {}) {
  const left = start.players.find(p => p.side === 1);
  const right = start.players.find(p => p.side === 2);
  if (!left || !right) throw new Error('start needs players on side 1 and 2');
  const crLines = (cr.left ? 'cleft=1\n' : '') + (cr.right ? 'cright=1\n' : '') + (cr.left || cr.right ? `ctoken=${cr.token}\n` : '');
  // color (0-3, the preset costume colour) and weapon (0-6, the weapon variation) of each side, when chosen
  const extra = (k, p) => p.char === 'creation' ? '' : ['color', 'weapon'].map(f => Number.isInteger(p[f]) && p[f] >= 0 && p[f] <= 9 ? `${k}${f[0].toUpperCase()}${f.slice(1)}=${p[f]}\n` : '').join('');
  return `left=${styleOfPlayer(left)}\nright=${styleOfPlayer(right)}\nseed=${toInt32(start.seed)}\n${extra('left', left)}${extra('right', right)}${crLines}`;
}

/** In-game rematch N of a series: the same seed on both PCs, derived from the first match's id (int32). */
export function rematchSeed(seriesId, round) {
  return crypto.createHash('sha256').update(`${seriesId}:${round}`).digest().readInt32LE(0);
}

/** rematch.txt for the mod: the agreed seed of the next rematch. */
export function rematchText({ round, seed }) {
  return `round=${round}\nseed=${seed}\n`;
}

export function parseResult(text) {
  const o = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*(\w+)\s*=\s*(-?\d+)/);
    if (m) o[m[1]] = Number(m[2]);
  }
  return o;
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address;
  }
  return '127.0.0.1';
}

const G6 = Buffer.from('G6', 'latin1');   // tag of relayed GGPO datagrams on the peer link

// Direct match: the mod skips the menus and starts an offline Versus battle from the title / main menu when
// sc6probe_direct.txt appears, using direct_versus.json as the launcher's battle setting (recorded from the Versus
// menus). The fighters themselves come from override.txt, which the mod applies to the loading battle setups.
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIRECT_TEMPLATE = path.join(HERE, '..', '..', 'game', 'ue4ss', 'SC6NetplayProbe', 'direct_versus.json');
export const SC6_STEAM_URL = 'steam://rungameid/544750';

/** Each side's weapon style in a battle setting: the HUD draws its weapon icon from it (the templates are Kilik vs Groh). */
function setWeaponStyles(setting, players) {
  for (const p of players) {
    const w = (p.side === 1 ? setting.PlayerLeft : p.side === 2 ? setting.PlayerRight : null)?.[0]?.WeaponSetting;
    const name = STYLES[p.char === 'creation' ? p.creation?.style : STYLE_BY_CHAR.get(p.char)];
    if (w && name) w.style = name;
  }
}

/** Each side's costume colour and weapon variation in a battle setting (CharaColor, WeaponSetting.variation EWV_0n). */
function setLooks(o, players) {
  for (const p of players) {
    const slot = (p.side === 1 ? o.PlayerLeft : p.side === 2 ? o.PlayerRight : null)?.[0];
    if (!slot) continue;
    if (Number.isInteger(p.color) && p.color >= 0 && p.color <= 9) slot.CharaColor = p.color;
    if (Number.isInteger(p.weapon) && p.weapon >= 0 && p.weapon <= 9 && slot.WeaponSetting) slot.WeaponSetting.variation = `EWV_0${p.weapon}`;
  }
}

/** Battle setting for the direct start: the recorded template with the match's stage (StageCode like "STG018"). */
export function directSetting(start, template = fs.readFileSync(DIRECT_TEMPLATE, 'utf8'), cpu = null) {
  const o = JSON.parse(template);
  if (cpu) o.BattleRule.VersusType = cpu.side === 2 ? 'PvC' : 'CvP';   // a test bot (cpubot.js): the game's CPU plays that side
  if (typeof start.stage === 'string' && /^STG\d{3}(_[A-Z])*$/.test(start.stage)) o.StageSetting.StageCode = start.stage;
  setLooks(o, start.players ?? []);
  setWeaponStyles(o, start.players ?? []);
  return JSON.stringify(o, null, 1);
}

/** The running game's process: { pid, startMs } or null (Windows: tasklist, start time via PowerShell once per pid). */
let procCache = null;
export async function gameProcess() {
  const out = await new Promise(res => execFile('tasklist', ['/FI', 'IMAGENAME eq SoulcaliburVI.exe', '/FO', 'CSV', '/NH'],
    { windowsHide: true }, (err, o) => res(err ? '' : o)));
  const m = out.match(/"SoulcaliburVI\.exe","(\d+)"/i);
  if (!m) { procCache = null; return null; }
  const pid = Number(m[1]);
  if (procCache?.pid !== pid) {
    const ft = await new Promise(res => execFile('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`],
      { windowsHide: true }, (err, o) => res(err ? '' : o.trim())));
    procCache = { pid, startMs: Date.parse(ft) || Date.now() };
  }
  return procCache;
}

/** Starts SOULCALIBUR VI through Steam unless it is already running (Windows). */
export async function launchGame(log = console.log, { isRunning = async () => !!(await gameProcess()), spawn = spawnChild, settingsFile = GAME_SETTINGS_FILE } = {}) {
  if (await isRunning()) { log('bridge: game already running - it will start the match from its title / main menu'); return false; }
  try { if (forceBorderless(settingsFile)) log('bridge: the game was set to exclusive fullscreen - switched to borderless (the mod needs a normal window)'); }
  catch (e) { log('bridge: could not switch the game to borderless: ' + e.message); }
  spawn('cmd', ['/c', 'start', '', SC6_STEAM_URL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  log('bridge: starting SOULCALIBUR VI through Steam');
  return true;
}

/** UI scene name -> launcher game state (see the launcher spec). */
export function stateForScene(scene) {
  if (!scene || scene === 'none' || /^(Init|Advertise|Title)Scene_C/.test(scene)) return 'starting';
  if (/^MainMenuScene_C/.test(scene)) return 'ready';
  if (/^VersusBattleSetupScene_C/.test(scene)) return 'loading';
  if (/^VersusBattleScene_C/.test(scene)) return 'battle';
  if (/^TrainingBattle(Setup)?Scene_C/.test(scene)) return 'training';   // the game's Training mode (launcher Practice)
  if (/^Creation\w*Scene_C/.test(scene)) return 'creation';             // the game's Character Creation (and its test battle)
  return 'busy';                       // another game mode: the player must return to the menu
}

/** The mod folder inside an installed SOULCALIBUR VI, found through Steam's library list; null if not installed. */
export const MOD_SUBDIR = path.join('steamapps', 'common', 'SoulcaliburVI', 'SoulcaliburVI', 'Binaries', 'Win64', 'ue4ss', 'Mods', 'SC6NetplayProbe');
export function findModDir({ vdfFiles = steamLibraryFiles() } = {}) {
  for (const vdf of vdfFiles) {
    let text; try { text = fs.readFileSync(vdf, 'utf8'); } catch { continue; }
    for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) {
      const dir = path.join(m[1].replace(/\\\\/g, '\\'), MOD_SUBDIR);
      if (fs.existsSync(dir)) return dir;
    }
  }
  return null;
}
function steamLibraryFiles() {
  const roots = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true });
    const m = out.match(/SteamPath\s+REG_SZ\s+(.+)/); if (m) roots.unshift(m[1].trim().replace(/\//g, '\\'));
  } catch {}
  return roots.map(r => path.join(r, 'steamapps', 'libraryfolders.vdf'));
}

const MIME = { '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.webm': 'video/webm', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const THEME_MIME = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const THEME_POST_MAX = 250 << 20;          // a whole theme, videos included
const RANGE_MAX = 4 << 20;                // a video goes out in pieces, each read and closed at once: an open file would block saving the theme

function writeAtomic(file, text) {
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}

export class Agent {
  constructor({ modDir = DEFAULT_MOD_DIR, wsPort = 7462, wsHost = '127.0.0.1', pollMs = 250, linkTimeoutMs = 20000,
                dllPort = 7471, fixedDelay = null, netcode = 'lockstep', ggpoPort = 7472, log = console.log,
                direct = false, launch = null, uiDir = null, lobbyUrl = 'ws://localhost:7460/ws', gameProcess: gp = null,
                gamePollMs = 1000, windowControl = false, spawnPractice = null, relaunchDebounceMs = 60000,
                startTimeoutMs = 120000, onQuit = null, onBootCover = null, linkLostMs = 6000, restartGame = null, ctype = undefined, pbConfirmMs = 30000, leaveWaitMs = 10000, winAnimMs = WIN_ANIM_MS, pbGuardMs = GUARD_MS,
                artDir = DEFAULT_ART_DIR, legacyPortraitsDir = LEGACY_PORTRAITS_DIR, gameDir = null, extractArt = realExtractArt,
                artStamp = realArtStamp, artTableWaitMs = 20000, firstRunCheck = false, saveGamesDir = DEFAULT_SAVEGAMES_DIR, music = false, musicDir = DEFAULT_MUSIC_DIR, themesDir = DEFAULT_THEMES_DIR, barsDir = DEFAULT_BARS_DIR, streamDir = DEFAULT_STREAM_DIR, openFolder, obsPort = null,
                extractMusic = realExtractMusic, musicStamp = realMusicStamp, font = false, extractFont = realExtractFont, openUrl = null, updateCheck = null, netsim = null, versionGuard = null } = {}) {
    // netsim: harness-only fake network conditions {delayMs, jitterMs, lossPct} on what we send to the peer (netsim.js)
    this.netsim = netsim ? createNetSim(netsim) : null;
    // version guard: {bundleDir} = where the launcher's own copy of the mod files is (the repo / the installed app);
    // null = no mod-file check (tests, the simulated opponent PC)
    this.versionGuard = versionGuard;
    this.guard = { state: 'ok', message: null };
    this.guardAt = 0;
    // launcher: uiDir = serve the launcher UI (+ /config.json) on the WebSocket port; gameProcess = poll the game and the
    // mod's scene file for the game state; windowControl = keep the game window hidden except during a battle;
    // spawnPractice = start the scripted test opponent for practice matches
    // relaunchDebounceMs: a game that disappears is restarted (parked) at most this often; startTimeoutMs: a match whose
    // game never reaches the Versus setup scene is ended with an error
    // openUrl: opens a steam:// link in the Steam client (a DLC store page, from the launcher's Buy pop-up)
    this.openUrl = openUrl ?? (url => spawnChild('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref());
    Object.assign(this, { uiDir, lobbyUrl, gameProcessFn: gp, gamePollMs, windowControl, spawnPractice, relaunchDebounceMs, startTimeoutMs, onQuit, onBootCover, linkLostMs, restartGame, ctype, pbConfirmMs, leaveWaitMs, winAnimMs, pbGuardMs });
    this.game = { state: null, scene: null };
    this.windowState = null; this.lastRelaunch = 0;
    // fighter and stage art from the player's own game files (gameart/extract.js); gameDir: the game's install folder
    // (default: five levels above the mod folder)
    Object.assign(this, { artDir, legacyPortraitsDir, extractArtFn: extractArt, artStampFn: artStamp, artTableWaitMs,
      gameDir: gameDir ?? path.resolve(modDir, '..', '..', '..', '..', '..'), art: { state: 'preparing' } });
    // the launcher's menu music, decoded from the same game files (gameaudio/extract.js); music: build it (launcher)
    Object.assign(this, { musicOn: music, musicDir, extractMusicFn: extractMusic, musicStampFn: musicStamp, music: { state: music ? 'preparing' : 'off' } });
    // the in-game overlay's font, copied from the game files into the art folder when the launcher starts (font: launcher)
    Object.assign(this, { fontOn: font, extractFontFn: extractFont });
    this.themes = createThemeStore(themesDir);
    this.barsDir = barsDir;                           // health bar packs (healthbars-agent.js)
    // updateCheck: {check(), dismiss(version)} (updatecheck.js), launcher only; this.update is the release on offer
    Object.assign(this, { updateChecker: updateCheck, update: null });
    this.streamDir = streamDir;
    this.obsPort = obsPort;                           // the Conventus OBS plugin's link (commentary-agent.js); null = none
    this.obs = null;                                  // the OBS overlay page's data (the Stream Tech's launcher sends it)
    this.openFolder = openFolder ?? (p => spawnChild('explorer.exe', [p], { detached: true, stdio: 'ignore' }).unref());
    // first run (firstrun.js): the game has never reached its main menu here; until it has, the launcher does not
    // start, hide or cover it (its first-start screens are the player's to go through) and no match starts
    this.saveGamesDir = saveGamesDir;
    this.firstRunPending = !!firstRunCheck && !gameSaveFound(saveGamesDir);
    // direct: write the direct-match files so the game goes straight into the battle; launch: function that starts
    // the game if needed (launchGame in the CLI with SC6_AUTOLAUNCH=1)
    // netcode 'ggpo': the DLL runs a GGPO rollback session on UDP ggpoPort (127.0.0.1) whose remote is our DLL socket;
    // its datagrams cross the punched link tagged 'G6' and are delivered back from the DLL socket on the other PC.
    Object.assign(this, { modDir, wsPort, wsHost, pollMs, linkTimeoutMs, dllPort, fixedDelay, netcode, ggpoPort, log, direct, launch });
    this.ui = null;
    this.match = null;
    this.dll = null;          // address of the in-game sc6hook.dll (learned from its HELLO packets)
    this.relayed = { toPeer: 0, toDll: 0 };
  }

  get overridePath() { return path.join(this.modDir, 'override.txt'); }
  get cpuPath() { return path.join(this.modDir, 'sc6probe_cpu.txt'); }
  get resultPath() { return path.join(this.modDir, 'result.txt'); }
  get rematchPath() { return path.join(this.modDir, 'rematch.txt'); }
  get restartPath() { return path.join(this.modDir, 'sc6probe_restart.txt'); }
  get restartFailedPath() { return path.join(this.modDir, 'sc6probe_restart_failed.txt'); }
  get dirtyPath() { return path.join(this.modDir, 'sc6probe_stage_dirty.txt'); }
  get ctlPath() { return path.join(this.modDir, 'sc6hook_ctl.txt'); }
  get directPath() { return path.join(this.modDir, 'sc6probe_direct.txt'); }
  get directSettingPath() { return path.join(this.modDir, 'direct_versus.json'); }
  get scenePath() { return path.join(this.modDir, 'sc6probe_scene.txt'); }
  get windowPath() { return path.join(this.modDir, 'sc6hook_window.txt'); }

  /** Game window (sc6hook.dll applies it): 'hide' | 'show' | 'side' | 'full' (the watch view). Only in launcher mode (windowControl). */
  // The DLL treats a 'hide' file older than a few seconds as stale and shows the window again, so the bridge rewrites
  // it on every game poll (heartbeat) and removes it on close: a game started later without the launcher is never hidden.
  setWindow(state) {
    if (!this.windowControl) return;
    if (state !== this.windowState) this.toUi({ t: 'window', state });   // the launcher fades its music against the game's
    this.windowState = state;
    try { writeAtomic(this.windowPath, state); } catch (e) { this.log('bridge: could not write the window file: ' + e.message); }
  }

  /** The launcher window covers the game while it starts. It comes
   *  off only coverOffMs after that: the game's window is hidden through a file the DLL polls, so dropping the cover at
   *  once let the game's own menu flash up before the launcher menu. */
  updateBootCover(state) {
    const want = state === 'starting' || (state === 'missing' && Date.now() - this.lastRelaunch < 90000);
    clearTimeout(this.coverOffTimer);
    if (want) { if (!this.coverOn) { this.coverOn = true; try { this.onBootCover?.(true); } catch {} } else try { this.onBootCover?.(true); } catch {} return; }
    if (!this.coverOn) return;
    this.coverOffTimer = setTimeout(() => { this.coverOn = false; try { this.onBootCover?.(false); } catch {} }, this.coverOffMs ?? 2000);
    this.coverOffTimer.unref?.();
  }

  /** The launcher window was closed some other way than Exit (taskbar, Alt+F4, a crash) and has not come back: without it
   *  the background part must not keep the game running (it would reopen the game unseen whenever it closes). */
  orphaned(now = Date.now(), graceMs = 15000) {
    if (!this.uiSeen || this.ui || this.uiLostAt == null) return false;
    // the page said it is closing (Alt+F4, the taskbar's Close: ui/app.js pagehide beacon): exit almost at once, even
    // mid-match, so the game closes with the window (0.2.0-alpha test: Alt+F4 left the game running)
    if (this.uiClosingAt != null && this.uiClosingAt >= this.uiLostAt - 5000) return now - this.uiLostAt >= (this.closingGraceMs ?? 1500);
    return !this.match && now - this.uiLostAt >= graceMs;
  }

  /** Start the game (parked on its main menu) through `launch`; at most once per relaunchDebounceMs. */
  async relaunchGame() {
    if (this.quitting) return false;                       // launcher Exit: the game was just closed on purpose
    if (this.firstRunPending) return false;                // first run: the player starts the game (firstRunStartGame)
    if (!this.launch || Date.now() - this.lastRelaunch < this.relaunchDebounceMs) return false;
    this.lastRelaunch = Date.now();
    this.startedGame = true;                               // launcher Exit / Alt+F4 close a game the launcher started
    // hidden from its first frame: without a fresh 'hide' file the mod sees a stale one, shows the game and lets it read
    // the pad, so the launcher's presses also drove the game's menus (2026-12-11: A on Watch opened the story; crash)
    if (this.windowControl && this.windowState !== 'hide') this.setWindow('hide');
    if (!fs.existsSync(this.modDir)) return false;
    await this.checkVersionGuard(null);                   // game closed: old mod files are replaced before it loads them
    try { writeAtomic(path.join(this.modDir, 'sc6probe_park.txt'), 'park\n'); } catch {}
    this.hdrPrepare();                                     // HDR output: Engine.ini read at the start (hdr-agent.js)
    await this.barsFirstUse();                             // the launcher's own health bars until the player chooses
    this.barsPrepare();                                    // health bar pak in line with the game files (healthbars-agent.js)
    this.edgePrepare();                                    // Ruins of the Creators' ring-out sides (ringedge.js)
    this.clawPrepare();                                    // customized Nightmare's claw (clawfix.js)
    await this.creatorPrepare();                           // the character creator's menus in the launcher's look (creatorui.js)
    await this.groundPrepare();                            // the ground texture paks too, when they are on (downloads-agent.js)
    await this.launch(this.log);
    return true;
  }

  gameState() { return this.game.state ?? 'missing'; }

  /**
   * Version guard: check (and repair while the game is closed) the mod files against this launcher's build, and what
   * the running game loaded. A change of state goes to the UI ({t:'version-guard', state, message}); anything but 'ok'
   * blocks match starts. proc = the game process ({startMs}) or null; undefined = look it up.
   */
  async checkVersionGuard(proc) {
    if (!this.versionGuard) return this.guard;
    if (proc === undefined) { proc = null; try { proc = await this.gameProcessFn?.(); } catch {} }
    this.guardAt = Date.now();
    const r = checkModFiles({ modDir: this.modDir, bundleDir: this.versionGuard.bundleDir, netcode: NETCODE, game: proc ?? null });
    if (r.repaired.length) this.log(`version guard: replaced old mod files (${r.repaired.join(', ')}) with this launcher's build (netcode ${NETCODE})`);
    if (r.state !== this.guard.state) {
      this.log(`version guard: ${r.state}${r.message ? ' - ' + r.message : ''} (game folder ${JSON.stringify(r.disk)}, launcher ${NETCODE})`);
      this.guard = { state: r.state, message: r.message };
      this.toUi({ t: 'version-guard', ...this.guard });
    }
    return r;
  }

  /** Poll: game process + the mod's scene file (ignored if older than the game process) -> game state, battle start. */
  async pollGame() {
    let proc = null; try { proc = await this.gameProcessFn(); } catch {}
    if (this.versionGuard && Date.now() - this.guardAt > 15000) await this.checkVersionGuard(proc);
    let scene = null;
    if (proc) {
      try {
        const st = fs.statSync(this.scenePath);
        if (st.mtimeMs >= proc.startMs - 1000) scene = fs.readFileSync(this.scenePath, 'utf8').trim();
      } catch {}
    }
    const state = proc ? stateForScene(scene) : 'missing';
    if (this.edgeLoaded(proc)) this.toUi(this.gameMessage(state, scene));
    if (this.firstRunPending) {                          // first run: report the state only; no hiding, cover or relaunch
      if (state !== this.game.state || scene !== this.game.lastScene) this.toUi(this.gameMessage(state, scene));
      this.game.state = state; this.game.scene = scene; this.game.lastScene = scene;
      return;
    }
    this.game.scene = scene;
    this.pollSoundState();
    const m = this.match;
    const stateChanged = state !== this.game.state, sceneChanged = scene !== this.game.lastScene;
    this.game.lastScene = scene;
    // the launcher's boot progress follows the scenes (launching -> engine -> logos -> title -> main menu)
    if (stateChanged || sceneChanged) this.toUi(this.gameMessage(state, scene));
    const owned = ownedChange(this.modDir, ROSTER, this.ownedSeen ??= { text: null });   // the DLL writes it once Steam is up
    if (owned) { this.toUi(owned); this.ensureMusic(); }      // the menu track depends on the DLC
    if (stateChanged) {
      this.game.state = state;
      // while the game starts, the launcher window covers it (the game shows its window a moment before its mod loads)
      this.updateBootCover(state);
      // (not while Character Creation is closing: its way out to the main menu stays hidden, see creationLeaving)
      if (this.windowControl && !m && ((state === 'busy' && !this.creationMode?.leaving) || (state === 'creation' && !this.creationMode))) this.setWindow(state === 'busy' ? this.watchWindow() : 'show');     // let the player get back to the menu
      if (this.windowControl && !m && !this.trainingMode && !this.creationMode && state === 'ready' && ['show', 'side', 'full'].includes(this.windowState)) this.setWindow('hide');
    }
    // the art: once the game is past its boot (also when the launcher starts beside a game already in a fight, which
    // never passes the main menu: the watch VS screen had no portraits or stage, 2026-12-11)
    if (['ready', 'loading', 'battle', 'busy', 'training', 'creation'].includes(state)) this.ensureArt();
    // watching: the game is on screen only in the fight. Anywhere else (the replay stopped and the game left for its
    // menu) it goes back behind the launcher, which shows its VS screen again
    const spv = this.spec;
    if (spv?.shown && state !== 'battle' && this.windowControl && !m) {
      spv.shown = false; spv.firstNeed = undefined;
      this.setWindow('hide');
      this.log(`bridge: spectating ${spv.id}: the game left the fight (${state}) - hidden`);
    }
    const t = this.trainingMode;
    if (t?.again && !/^TrainingBattleScene_C/.test(scene ?? '')) t.again = false;   // the fight it starts again from is gone
    // Practice starts Training directly: the game comes forward only in the battle (its training setup scene, the
    // game's own character select, stays hidden)
    if (t && state === 'training' && !t.open && !t.again && /^TrainingBattleScene_C/.test(this.game.lastScene ?? '')) {
      t.open = true; clearTimeout(t.timer);
      // the fighters are loaded: the game's own pause-menu Character Select must not be overridden from here on
      try { fs.rmSync(this.overridePath, { force: true }); } catch {}
      if (!t.hidden) this.setWindow('show');   // hidden: a match was found while Training loaded (the select is in front)
      this.toUi({ t: 'training', state: 'open' });
      this.watchTraining(t);
      this.practiceStart(t);
    } else if (t?.open && state === 'ready') {
      this.trainingLeaving(t);                   // (already done if the fast watch saw the main menu first)
      clearInterval(t.watch);
      this.trainingMode = null;
      this.setWindow('hide');
      this.toUi({ t: 'training', state: 'ended' });
      this.log('bridge: Training mode closed - back to the launcher');
    } else if (t?.open && state === 'missing') { clearInterval(t.watch); this.practiceStop(t); this.trainingMode = null; this.toUi({ t: 'training', state: 'ended' }); }
    const c = this.creationMode;
    if (c && state === 'creation' && !c.open) {
      c.open = true; clearTimeout(c.timer);
      this.setWindow('show');
      this.toUi({ t: 'creation', state: 'open' });
      this.watchCreation(c);
    } else if (c?.open && state === 'ready') {
      this.creationLeaving(c);
      clearInterval(c.watch);
      this.creationMode = null;
      this.setWindow('hide');
      this.toUi({ t: 'creation', state: 'ended' });
      this.log('bridge: Character Creation closed - back to the launcher');
    } else if (c?.open && state === 'missing') { clearInterval(c.watch); this.creationMode = null; this.toUi({ t: 'creation', state: 'ended' }); }
    else if (c?.open && state !== 'creation') {
      this.creationLeaving(c);                  // a scene on the way out (the poll saw it before the watch did)
      if (state === 'busy' && Date.now() - c.leaving > 7000) {
        // not back on the main menu: another game mode; show the game as for any other mode
        this.creationMode = null; this.setWindow('show'); this.toUi({ t: 'creation', state: 'ended' });
      }
    }
    if (this.windowControl && this.windowState) this.setWindow(this.windowState);     // heartbeat
    if (state === 'missing' && this.windowControl) await this.relaunchGame();
    // leaving from the game's own menu (Main Menu / Character Selection / Select Stage): the battle scene is gone
    // our game left the battle for its main menu: from the after-battle menu that ends the series; mid-fight (pause menu ->
    // Main Menu) it is a disconnect, which the lobby server decides (ranked: a forfeit for the one who left)
    // (a flag older than this game process was cleared by its restart)
    let dirty = false; try { dirty = !!proc && fs.statSync(this.dirtyPath).mtimeMs >= proc.startMs - 1000; } catch {}
    if (!m && !this.trainingMode && !this.creationMode && state === 'ready' && this.restartGame && !this.restarting && dirty) {
      try { fs.rmSync(this.dirtyPath, { force: true }); } catch {}
      this.restarting = true;
      this.log('bridge: the game ran its own setup scene (stage state) - restarting it before the next match');
      Promise.resolve(this.restartGame()).catch(e => this.log('bridge: game restart failed: ' + e.message)).finally(() => { this.restarting = false; });
    }
    if (m && m.series && m.battle && state === 'ready') return (m.phase === 'menu' || m.phase === 'picked') ? this.seriesEnd(m, 'self') : this.linkLost(m, 'self', 'left');
    if (m && scene) {
      if (/^VersusBattleSetupScene_C/.test(scene)) m.sawSetup = true;
      if (m.sawSetup && !m.battle && /^VersusBattleScene_C/.test(scene)) {
        m.battle = true;
        this.setWindow('show');
        this.log(`bridge: match ${m.id}: battle started - game window shown`);
        this.toUi({ t: 'battle' });
      }
    }
  }

  /** creation build files for a match / spectated match; a spectator is told about a side that falls back (a player's
   *  match is cancelled instead: see watchCreations) */
  matchCreations(msg, spectating = false) {
    const cr = writeMatchCreations(this.modDir, msg.players);
    for (const side of spectating ? cr.fallback : []) {
      const base = fighterForStyle(msg.players.find(p => p.side === side)?.creation?.style)?.name ?? 'their base fighter';
      this.toUi({ t: 'error', text: side === msg.side ? `Your created fighter could not be loaded; you fight as ${base} instead.`
        : `The opponent's created fighter could not be loaded; they fight as ${base} instead.` });
    }
    return cr;
  }

  serveUi(req, res) {
    // a DNS-rebound page names its own host: answer only ours (findings PA-8)
    if (!this.ownOrigins().includes('http://' + req.headers.host)) { res.writeHead(403); return res.end(); }
    // Security review 2026-12-21: a website could open the launcher page in a popup or frame; that copy took the bridge
    // from the real launcher window (newest window wins), sent its own default settings and, once closed, made the
    // launcher quit and close the game. Its pictures and GET side effects (installing dropped packs) were reachable too.
    // Only the launcher window itself (Sec-Fetch-Site none / same-origin) or a non-browser client (no header) is served,
    // nothing may frame it, and no other site may embed what it serves.
    const site = req.headers['sec-fetch-site'];
    if (site === 'cross-site' || site === 'same-site') { res.writeHead(403); return res.end(); }
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/stages.json') {               // the game's stages (mod list) for the launcher's stage select
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(this.stagesList()));
    }
    if (url.pathname === '/art/index.json') {            // the art cache's manifest, or its state while there is none
      const body = this.art.state === 'ready' && this.art.manifest ? this.art.manifest : { state: this.art.state, text: this.art.text };
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(body));
    }
    const am = url.pathname.match(/^\/art\/((?:fighters|tiles|stages|shapes)\/[A-Za-z0-9_]+\.png|random\.png|creation\.png)$/);
    if (am) {
      return fs.readFile(path.join(this.artDir, am[1]), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=3600' }); res.end(data);
      });
    }
    if (url.pathname === '/steam-picture') {             // the signed-in Steam user's cached picture (steampic.js)
      const p = steamPicturePath();
      if (!p) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); return fs.createReadStream(p).pipe(res);
    }
    if (url.pathname === '/art/overlay-font.otf') {      // the game's title serif (extractFont), the default theme's font
      return fs.readFile(path.join(this.artDir, 'overlay-font.otf'), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'font/otf', 'Cache-Control': 'no-store' }); res.end(data);
      });
    }
    if (url.pathname === '/creations.json') {             // the player's created fighters (mod list + DLL export)
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(readCreations(this.modDir)));
    }
    const cm = url.pathname.match(/^\/creations\/(\d{1,2})\.json$/);
    if (cm) {                                              // one created fighter for a lock: {name, style, data, thumb}
      const c = creationOf(this.modDir, Number(cm[1]));
      if (!c) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(c));
    }
    const ct = url.pathname.match(/^\/art\/creation\/(\d{1,2})(-full)?\.png$/);
    if (ct) {                                              // its picture's upper square (select tile), from the DLL's export
      let png = null;
      try { png = (ct[2] ? thumbFull : thumbTile)(fs.readFileSync(path.join(this.modDir, 'creations', `${ct[1]}.thumb`))); } catch {}
      if (!png) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); return res.end(png);
    }
    if (url.pathname.startsWith('/art/')) { res.writeHead(404); return res.end(); }
    if (url.pathname.startsWith('/themes/')) return this.serveThemes(req, res, url);
    if (url.pathname.startsWith('/healthbars/')) return this.serveBars(req, res, url);
    if (url.pathname.startsWith('/downloads/')) return this.serveDownloads(req, res, url);
    if (url.pathname === '/fonts.json' || url.pathname === '/fonts/file') return void serveFonts(res, url);   // this PC's fonts, for the theme editor
    if (url.pathname === '/obs/state.json') {            // the OBS overlay page (obs.html) polls this
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(this.obs ?? { live: false }));
    }
    const om = url.pathname.match(/^\/obs\/assets\/([A-Za-z0-9 _-]{1,64}\.(png|jpg|webp))$/);
    if (om) {                                            // player cards / flags from the stream assets folder (name only: no paths)
      return fs.readFile(path.join(this.streamDir, 'assets', om[1]), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': om[2] === 'jpg' ? 'image/jpeg' : 'image/' + om[2], 'Cache-Control': 'no-store' }); res.end(data);
      });
    }
    if (url.pathname.startsWith('/obs/')) { res.writeHead(404); return res.end(); }
    if (url.pathname === '/music/index.json') {          // the menu music's manifest, or its state while there is none
      const body = this.music.state === 'ready' && this.music.manifest ? { ...this.music.manifest, ...(this.music.manifest.voice && !ownsDlc(this.modDir, BYE_LINE_DLC) ? { voice: { ...this.music.manifest.voice, bye: null } } : {}) } : { state: this.music.state, text: this.music.text };
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(body));
    }
    const mm = url.pathname.match(/^\/music\/((?:menu|exit)\.wav)$/);
    if (mm && this.music.state === 'ready') {                // the menu track, and the closing screen's
      return fs.readFile(path.join(this.musicDir, mm[1]), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }); res.end(data);
      });
    }
    const sm = url.pathname.match(/^\/music\/sfx\/([a-z]+)\.wav$/);
    if (sm && this.music.state === 'ready') {                // interface sounds from the same cache
      return fs.readFile(path.join(this.musicDir, 'sfx', sm[1] + '.wav'), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }); res.end(data);
      });
    }
    const vm = url.pathname.match(/^\/music\/(voice\/(?:(?:name|stage)_[0-9A-F]{3}|title[01]|bye)\.wav)$/);
    if (vm && this.music.state === 'ready') {                // the announcer (VS screen, title), same cache
      return fs.readFile(path.join(this.musicDir, vm[1]), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }); res.end(data);
      });
    }
    if (url.pathname.startsWith('/music/')) { res.writeHead(404); return res.end(); }
    if (url.pathname === '/focus') {                     // a second launcher start: bring this launcher's window forward
      if (req.method !== 'POST' || req.headers.origin) { res.writeHead(403); return res.end(); }
      const open = !!(this.ui && this.ui.readyState === this.ui.OPEN);
      if (open) { this.log('launcher: started again - bringing its window forward'); try { this.focusWindowFn?.(); } catch {} }
      req.resume(); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ open }));
    }
    if (url.pathname === '/closing') {                   // the launcher page is closing (navigator.sendBeacon on pagehide)
      if (req.method !== 'POST' || (req.headers.origin && !this.ownOrigins().includes(req.headers.origin))) { res.writeHead(403); return res.end(); }
      this.uiClosingAt = Date.now();
      req.resume(); res.writeHead(204); return res.end();
    }
    if (url.pathname === '/launcher-proof') {            // the lobby server asks which launcher this is (launcherproof.js)
      this.launcherKey ??= launcherKey(fileURLToPath(new URL('../..', import.meta.url)));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ proof: proofFor(url.searchParams.get('nonce'), this.launcherKey) }));
    }
    if (url.pathname === '/config.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ lobby: this.lobbyUrl, version: VERSION, netcode: NETCODE, roster: ROSTER, launcher: true, gameBuild: gameBuild(this.gameDir), modDir: this.modDir, modDirOk: fs.existsSync(this.modDir) }));
    }
    const root = path.resolve(this.uiDir);
    let rel; try { rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); } catch { res.writeHead(400); return res.end(); }
    const file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep)) { res.writeHead(404); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }

  /** Launcher themes (themes.js): list, files, export (GET); install, save, delete (POST, only from the launcher's own page). */
  serveThemes(req, res, url) {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    const p = url.pathname;
    if (req.method === 'GET') {
      if (p === '/themes/index.json') return json(200, { themes: this.themes.list(), dir: this.themes.dir });
      let m = p.match(/^\/themes\/([a-z0-9-]+)\.sc6theme$/);
      if (m) {
        try { const zip = this.themes.exportZip(m[1]); res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${m[1]}.sc6theme"` }); return res.end(zip); }
        catch { return json(404, { error: 'no such theme' }); }
      }
      m = p.match(/^\/themes\/([a-z0-9-]+)\/([^/]+)$/);
      if (m) {
        let name; try { name = decodeURIComponent(m[2]); } catch { return json(400, { error: 'bad name' }); }
        if (name === 'theme.json') { const t = this.themes.get(m[1]); return t ? json(200, t) : json(404, { error: 'no such theme' }); }
        const file = this.themes.file(m[1], name);
        if (!file) { res.writeHead(404); return res.end(); }
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers?.range ?? '');
        if (range) {
          try {
            const total = fs.statSync(file).size, from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : total - 1, from + RANGE_MAX - 1, total - 1);
            if (from >= total || to < from) { res.writeHead(416, { 'Content-Range': `bytes */${total}` }); return res.end(); }
            const part = Buffer.alloc(to - from + 1), fd = fs.openSync(file, 'r');
            try { fs.readSync(fd, part, 0, part.length, from); } finally { fs.closeSync(fd); }
            res.writeHead(206, { 'Content-Type': THEME_MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Content-Range': `bytes ${from}-${to}/${total}`,
              'Content-Length': part.length, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
            return res.end(part);
          } catch { res.writeHead(404); return res.end(); }
        }
        return fs.readFile(file, (err, data) => {
          if (err) { res.writeHead(404); return res.end(); }
          res.writeHead(200, { 'Content-Type': THEME_MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data);
        });
      }
      res.writeHead(404); return res.end();
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    if (!this.ownOrigins().includes(req.headers.origin)) return json(403, { error: 'only the launcher may change themes' });
    const chunks = []; let size = 0;
    req.on('data', d => { size += d.length; if (size > THEME_POST_MAX) { req.destroy(); return; } chunks.push(d); });
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      try {
        if (p === '/themes/install') {               // ?name= another name; ?how=replace overwrites; else a name already here is only reported
          const name = url.searchParams.get('name'), replace = url.searchParams.get('how') === 'replace', clash = replace ? null : this.themes.clash(body, name);
          return json(200, clash ? { clash } : this.themes.install(body, { name, replace }));
        }
        if (p === '/themes/save') {
          if (req.headers['content-type'] === 'application/octet-stream') return json(200, this.themes.save(readSave(body)));
          const { id = null, replace = null, theme, assets = {} } = JSON.parse(body.toString('utf8'));
          const bufs = Object.fromEntries(Object.entries(assets).map(([n, b64]) => [n, Buffer.from(String(b64), 'base64')]));
          return json(200, this.themes.save({ id, replace, theme, assets: bufs }));
        }
        const m = p.match(/^\/themes\/([a-z0-9-]+)\/delete$/);
        if (m) { this.themes.remove(m[1]); return json(200, { ok: true }); }
        json(404, { error: 'unknown theme request' });
      } catch (e) { json(400, { error: e.message }); }
    });
  }

  /** Frames of input delay for a measured round-trip time: one-way latency + 10 ms margin, at 60 fps, 2..8. */
  static delayFor(pingMs) {
    const d = Math.ceil((pingMs / 2 + 10) / (1000 / 60));
    return Math.min(8, Math.max(2, d));
  }

  /** GGPO local frame delay for the first round: rollback hides the rest of the latency, and these steps keep the
   *  deepest rollback near 3 frames (hook/run_ggpo_test.py sweep, 2026-12-17: at 60 ms delay 1 rolled back up to 5
   *  frames, delay 2 up to 3; at 100 ms delay 2 up to 5, delay 3 up to 3). Later rounds follow the ping GGPO measures
   *  in the fight (GGPO_ADAPT, the same steps in GGPO's ping, which reads ~15 ms higher). */
  static ggpoDelayFor(pingMs) {
    return pingMs <= 35 ? 1 : pingMs <= 80 ? 2 : pingMs <= 125 ? 3 : 4;
  }

  writeCtl(text) {
    try {
      fs.writeFileSync(this.ctlPath + '.tmp', text);
      fs.renameSync(this.ctlPath + '.tmp', this.ctlPath);
    } catch (e) { this.log('bridge: could not write the DLL control file: ' + e.message); }
  }

  /** Localhost socket for sc6hook.dll: HELLO registers the DLL, INPUT packets are relayed to the linked peer. */
  async openDllSocket() {
    const s = dgram.createSocket('udp4');
    this.dllSock = s;
    s.on('message', (buf, rinfo) => {
      if (this.netcode === 'ggpo' && rinfo.port === this.ggpoPort) {                      // GGPO session -> peer
        const m = this.match;
        if (m?.linked && m.peerAddr && m.udp) {
          this.peerUdp(m, Buffer.concat([G6, buf]));
          this.relayed.toPeer++;
        }
        return;
      }
      if (buf.length < 4 || buf[0] !== 0x53 || buf[1] !== 0x36 || buf[2] !== 1) return;   // 'S6' v1
      if (!this.dll || this.dll.port !== rinfo.port) {
        this.log(`bridge: game DLL connected (127.0.0.1:${rinfo.port})`);
        // a (re)started game takes the foreground as its window opens, even hidden: pad and keys then stop reaching the
        // launcher until the player clicks it (2026-12-20). Give the launcher window the foreground back.
        if (this.windowControl && !this.match && !this.trainingMode && !this.creationMode) {
          for (const ms of [500, 3000]) setTimeout(() => { if (this.windowState === 'hide' && !this.match && !this.trainingMode && !this.creationMode) { try { this.focusWindowFn?.(); } catch {} } }, ms).unref?.();
        }
      }
      this.dll = { address: rinfo.address, port: rinfo.port };
      if (buf[3] === 3 && buf.length >= 5) return this.overlayPad(PAD_BTNS[buf[4]]);   // PAD (overlay controller)
      if (buf[3] === 6) return this.log('bridge: game DLL: ' + buf.subarray(4).toString('utf8'));   // WARN
      if (buf[3] === 7) return this.specInputs(buf);                                    // INPUTS (spectators)
      if (buf[3] === 13 && buf.length >= 16) return this.dllSum(buf.readUInt32LE(4), buf.readBigUInt64LE(8));   // SUM (desync check)
      if (buf[3] === 9 && buf.length >= 8) return this.specNeed(buf.readUInt32LE(4), buf.length >= 12 ? buf.readInt32LE(8) : undefined);    // NEED (spectator replay)
      if (buf[3] === 11) return this.toggleView();                                       // TOGGLE (watch view: Tab / widget / Back)
      if (buf[3] === 12) return this.toggleScore();                                      // SCORE (watch view: pad Y / H hides the names/score bar)
      if (buf[3] !== 2) return;                                                         // HELLO
      const m = this.match;
      if (m?.linked && m.peerAddr && m.udp) {
        this.peerUdp(m, buf);
        this.relayed.toPeer++;
      }
    });
    s.on('error', e => this.log('bridge: DLL socket error ' + e.message));
    await new Promise((res, rej) => { s.once('error', rej); s.bind(this.dllPort, '127.0.0.1', () => { s.off('error', rej); res(); }); });
    this.dllPort = s.address().port;
  }

  async listen() {
    // the HUD's connection type (Wired / Wi-Fi), looked up once in the background; launcher only (tests set it)
    if (this.gameProcessFn && this.ctype === undefined) connectionType().then(t => { this.ctype = t; this.log(`bridge: connection ${t}`); this.toUi(this.gameMessage()); });   // the UI sends ctype with a ranked search
    if (this.uiDir) {
      // launcher: the UI and the WebSocket share one port
      this.http = http.createServer((req, res) => this.serveUi(req, res));
      await new Promise((res, rej) => { this.http.once('error', rej); this.http.listen(this.wsPort, this.wsHost, () => { this.http.off('error', rej); res(); }); });
      // only the launcher page itself may drive the bridge (any open website could reach ws://127.0.0.1 otherwise)
      this.wss = new WebSocketServer({ server: this.http, verifyClient: ({ origin }) => !origin || this.ownOrigins().includes(origin) });
      this.wsPort = this.http.address().port;
    } else {
      // CLI / dev: the UI comes from the lobby server or a local dev server; other web pages may not drive the bridge
      this.wss = new WebSocketServer({ host: this.wsHost, port: this.wsPort, verifyClient: ({ origin }) => !origin || this.cliOriginOk(origin) });
      await new Promise((res, rej) => { this.wss.once('listening', res); this.wss.once('error', rej); });
      this.wsPort = this.wss.address().port;
    }
    if (this.gameProcessFn) {
      let busy = false;
      this.gameTimer = setInterval(() => { if (busy) return; busy = true; this.pollGame().finally(() => { busy = false; }); }, this.gamePollMs);
    }
    this.wss.on('connection', (ws, req) => {
      // an OBS Browser Source page for one commentator's voice (obs-voice.html): not the launcher window
      let at = null; try { at = new URL(req?.url ?? '/', 'http://x'); } catch {}
      if (at?.pathname === '/obs/voice') return this.acceptVoicePage(ws, at);
      // one launcher window: the newest one (its page load time, ?w=) wins. A window left over from a closed launcher
      // reconnects every 2 s; it is turned away (4001) instead of taking the bridge from the new window and back.
      let born = null;                                   // no ?w= (a browser page, a test): the newest, as before
      try { const w = Number(new URL(req?.url ?? '/', 'http://x').searchParams.get('w')); if (Number.isFinite(w) && w > 0) born = w; } catch {}
      if (this.ui && this.ui.readyState === this.ui.OPEN && born != null && this.uiBorn != null && born < this.uiBorn) { ws.close(4001, 'an older launcher window'); return; }
      if (this.ui && this.ui.readyState === this.ui.OPEN) this.ui.close(4000, 'replaced by a newer UI connection');
      this.ui = ws; this.uiBorn = born;
      this.hdrPlaceLauncher?.(); this.hdrWatch?.();                         // on the chosen screen (Options > Game)
      if (this.game.state) ws.send(JSON.stringify(this.gameMessage()));
      ws.send(JSON.stringify(this.ownedMessage()));
      ws.send(JSON.stringify(this.artMessage()));
      ws.send(JSON.stringify(this.musicMessage()));
      this.soundStateSeen = null; this.pollSoundState();
      ws.send(JSON.stringify({ t: 'firstrun', needed: this.firstRunPending }));
      if (this.guard.state !== 'ok') ws.send(JSON.stringify({ t: 'version-guard', ...this.guard }));
      if (this.windowState) ws.send(JSON.stringify({ t: 'window', state: this.windowState }));
      ws.on('message', (data, isBinary) => {
        if (isBinary) return this.onUiBinary(data);      // a commentator's voice (commentary-agent.js)
        let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
        this.onUi(msg).catch(e => this.toUi({ t: 'error', text: e.message }));
      });
      this.uiSeen = true; this.uiLostAt = null; this.uiClosingAt = null;
      ws.on('close', () => { if (this.ui === ws) { this.ui = null; this.uiLostAt = Date.now(); } });
    });
    await this.commentaryListen();
    await this.openDllSocket();
    this.writeCtl('mode=off\n');
    this.ensureMusic();
    this.ensureFont();
    this.log(`bridge: UI socket ws://${this.wsHost}:${this.wsPort}, game DLL socket udp 127.0.0.1:${this.dllPort}, mod folder ${this.modDir}`);
    return this;
  }

  /** CLI mode: pages on this PC (any port) or on the lobby server may connect. */
  cliOriginOk(origin) {
    let u; try { u = new URL(origin); } catch { return false; }
    if (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return true;
    try { return u.host === new URL(this.lobbyUrl.replace(/^ws/, 'http')).host; } catch { return false; }
  }

  /** The launcher page's own origins (the UI and the WebSocket share wsPort). */
  ownOrigins() { return [`http://127.0.0.1:${this.wsPort}`, `http://localhost:${this.wsPort}`]; }

  /** {t:'owned', ids, known}: the DLC fighters this PC's game owns (hook/dlc.inc.c -> sc6hook_dlc.txt). */
  ownedMessage() { return { t: 'owned', ...readOwned(this.modDir, ROSTER) }; }
  toUi(obj) { if (this.ui && this.ui.readyState === this.ui.OPEN) this.ui.send(JSON.stringify(obj)); }
  status(text) { this.log('bridge: ' + text); this.toUi({ t: 'status', text }); }

  async onUi(msg) {
    if (this.onCommentaryUi(msg)) return;
    if (msg.t === 'firstrun-check') return this.firstRunCheckAgain();
    if (msg.t === 'firstrun-start-game') return this.firstRunStartGame();
    if (this.firstRunPending && ['start', 'practice', 'training', 'creation', 'probe'].includes(msg.t))
      throw new Error('Start SOULCALIBUR VI once by itself first: go through its first-start screens to its main menu, then quit it.');
    if (msg.t === 'start') return this.start(msg);
    if (msg.t === 'spectate') return this.spectate(msg);
    if (msg.t === 'spectate-end') return this.endSpectate('ended by UI');
    if (msg.t === 'spec-view') return this.specView(msg);
    if (msg.t === 'spec-score') return this.toggleScore();
    if (msg.t === 'spec-final') { this.specFinal = msg.matchId; return; }   // the watched fight is over for its players (specCheck)
    if (msg.t === 'obs') { const j = JSON.stringify(msg.state ?? null); this.obs = msg.state && j.length < 4096 ? JSON.parse(j) : null; return; }
    if (msg.t === 'obs-folder') { const d = path.join(this.streamDir, 'assets'); fs.mkdirSync(d, { recursive: true }); return this.openFolder(d); }
    if (msg.t === 'peer') return this.setPeer(msg.peer, msg.peerId);
    if (msg.t === 'end') return msg.shown ? this.endShown(msg.shown) : this.end('ended by UI');
    if (msg.t === 'ui-log') return this.log(`launcher: ${String(msg.text ?? '').slice(0, 200)}`);
    if (msg.t === 'pb-opts') {               // lobby / set options from the server's result (canRematch, set, note, leaveHint)
      const m = this.match;
      if (!m || (msg.matchId && msg.matchId !== m.id && msg.matchId !== m.specId)) return;
      const o = {}; for (const k of ['canRematch', 'set', 'leaveHint', 'note']) if (msg[k] !== undefined) o[k] = msg[k];
      m.pbOpts = { ...(m.pbOpts ?? {}), ...o };
      if (m.pb) { m.pb.setOptions(o); if (m.phase === 'menu') this.sendView(m.pb.view()); }
      return;
    }
    if (msg.t === 'leave-series') {
      const m = this.match; if (!m) return;
      const reason = msg.reason === 'rankup' ? 'rankup' : 'left';
      // afterWin (a rank-up): during the game's win animation the series ends when the animation is over, instead
      // of the after-battle menu opening (toMenu)
      if (msg.afterWin && m.phase === 'menu' && !m.pb) { m.leaveAfterWin = reason; this.log(`bridge: match ${m.id}: series ends after the win animation (${reason})`); return; }
      return m.phase === 'menu' || m.phase === 'picked' ? this.seriesEnd(m, 'self', reason) : undefined;
    }
    if (msg.t === 'rematch-go') {                                   // the server confirmed the rematch (match.rematched)
      const m = this.match;
      if (m?.phase === 'picked') this.rematchGo(m, msg.matchId);
      return;
    }
    if (msg.t === 'rank-change') {                                // ranked result: promotion banner on the overlay
      const m = this.match; if (!m) return;
      m.rankChange = msg.rankChange ?? null;
      if (m.pb) { m.pb.setRankChange(m.rankChange); if (m.phase === 'menu' || m.phase === 'picked') this.sendView(m.pb.view()); }
      return;
    }
    if (msg.t === 'game-volume') return this.setGameVolume(msg.value);
    if (msg.t === 'game-blur') return this.setGameBlur(msg.on);
    if (msg.t === 'game-smooth') return this.setGameSmooth(msg.on);
    if (msg.t === 'game-perf') return this.setGamePerf(msg.show);
    if (msg.t === 'game-aa') return this.setGameAa(msg.mode);
    if (msg.t === 'game-filter') return this.setGameFilter(msg.value);
    if (msg.t === 'stage-light') return this.setStageLight(msg.stages);
    if (msg.t === 'game-light') return this.setGameLight(msg.key, msg.on);
    if (msg.t === 'game-shade') return this.setGameShade(msg.value);
    if (msg.t === 'binds') return this.setBinds(msg.binds);
    if (msg.t === 'sound') return this.setSound(msg.sound);
    if (msg.t === 'pads') return this.setPads(msg.maps, msg.icons, msg.seen);
    if (msg.t === 'game-settings-get') return this.sendGameSettings();
    if (msg.t === 'game-settings-set') return this.applyGameSettings(msg.settings ?? {});
    if (msg.t === 'hdr-get' || msg.t === 'hdr-set' || msg.t === 'hdr-screen' || msg.t === 'screen-setup') return this.handleHdr(msg);
    if (msg.t === 'offer') return this.showOffer(msg);
    if (msg.t === 'offer-end') return this.hideOffer(msg.offerId);
    if (msg.t === 'offer-answered') { const o = this.offer; if (o?.id === msg.offerId) { o.ov.setAnswer(msg.accept); if (!this.windowControl || this.windowState !== 'hide') this.sendView(o.ov.view()); } return; }
    if (msg.t === 'report-preview') return this.reportPreview();
    if (msg.t === 'report') return this.sendReport(msg);
    if (msg.t === 'avatar-upload' || msg.t === 'avatar-delete') {   // the player's Steam picture to / off the lobby
      return avatarRequest({ lobby: msg.lobby || this.lobbyUrl, token: msg.token, data: msg.t === 'avatar-upload' ? msg.data : null })
        .then(r => this.toUi({ t: 'avatar-result', ...r }));
    }
    if (msg.t === 'probe') return this.probe(msg);                   // ranked test link (hub mm.probe, relayed by the UI)
    if (msg.t === 'probe-peer') return this.probeCtl?.peer?.(msg.peer);
    if (msg.t === 'probe-end') return this.probeCtl?.cancel?.();
    if (msg.t === 'practice') return this.practice(msg);
    if (msg.t === 'training') return this.openTraining(msg);
    if (msg.t === 'search-state') return this.searchState(msg);
    if (msg.t === 'creation') return this.openCreation();
    if (msg.t === 'store') return this.openStore(msg.id);
    if (msg.t === 'update-check') return this.checkUpdate();
    if (msg.t === 'update-open') return this.update && this.openUrl(this.update.url);     // the URL is the stored release page, never the page's
    if (msg.t === 'releases-open') return this.openUrl?.(this.update?.url ?? RELEASES_PAGE);   // version guard banner: the GitHub releases page
    if (msg.t === 'update-dismiss') { if (this.update) { this.updateChecker?.dismiss(this.update.version); this.update = null; } return; }
    if (msg.t === 'quit' && this.uiDir && this.onQuit) { this.quitHold = msg.hold; this.end('launcher exit'); return this.onQuit(); }   // launcher menu: Exit
    if (msg.t === 'window' && (msg.state === 'show' || msg.state === 'hide')) {
      if (this.trainingMode) this.trainingMode.hidden = msg.state === 'hide';   // mm.found during Practice; shown again when that match does not start
      return this.setWindow(msg.state);
    }
  }

  /** Launcher Practice: Training mode with the fighters and stage picked in the launcher. The mod goes main menu ->
   *  training setup -> battle by itself (direct start, sc6probe_practice.txt + direct_training.json); the game window
   *  comes forward in the battle and the launcher comes back when the game returns to its main menu. */
  async openTraining({ left, right, stage, leftColor, leftWeapon, rightColor, rightWeapon, leftCreation, rightCreation, search = null } = {}, again = null) {
    const st = this.gameState();
    if (st !== 'ready' && !(again && st === 'training')) throw new Error(st === 'missing' ? 'SOULCALIBUR VI is not running yet. The launcher is starting it; try again in a minute.'
      : 'SOULCALIBUR VI must be on its main menu first.');
    if (!left || !right) throw new Error('Choose a fighter and a training dummy first.');
    let code = stage;
    if (!code || code === 'random') { const list = this.stagesList(); code = list[Math.floor(Math.random() * list.length)].code; }
    if (!/^STG\d{3}(_[A-Z])*$/.test(code)) throw new Error('Unknown stage ' + code);
    // a created fighter (either side): this PC's own creation by its index in the list
    const own = (char, index) => {
      if (char !== 'creation') return undefined;
      const c = Number.isInteger(index) ? creationOf(this.modDir, index) : null;
      if (!c) throw new Error('That created fighter is not available. Return to the main menu once so the game lists your creations again.');
      return c;
    };
    const players = resolveLooks([{ side: 1, char: left, color: leftColor, weapon: leftWeapon, creation: own(left, leftCreation) },
      { side: 2, char: right, color: rightColor, weapon: rightWeapon, creation: own(right, rightCreation) }]);
    const text = overrideText({ seed: Math.floor(Math.random() * 2 ** 31), players }, writeMatchCreations(this.modDir, players));
    const jsonPath = path.join(this.modDir, 'direct_training.json');
    const setting = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    setting.StageSetting = { ...setting.StageSetting, StageCode: code };
    setLooks(setting, players.map(p => ({ ...p, color: p.color ?? 0, weapon: p.weapon ?? 0 })));   // the file keeps the last Practice's
    setWeaponStyles(setting, players);
    this.end('training');
    writeAtomic(jsonPath, JSON.stringify(setting, null, 1));
    writeAtomic(this.overridePath, text);
    const file = path.join(this.modDir, 'sc6probe_practice.txt');
    writeAtomic(file, 'practice\n');
    // again: the Practice menu's new fighter or stage, from the running Practice fight (the mod goes over its main menu)
    // search: a ranked search runs in it (practice-agent.js); started again from its menu it stays as the player left it
    const ladder = again ? again.search?.ladder : ['purist', 'nhb'].includes(search) ? search : null;
    this.trainingMode = { since: Date.now(), open: false, again: !!again, search: ladder ? { ladder, on: again?.search?.on ?? true, run: false } : null,
      setup: { left, right, stage: code, leftColor, leftWeapon, rightColor, rightWeapon, leftCreation, rightCreation } };
    const t = this.trainingMode;
    t.timer = setTimeout(() => {
      if (this.trainingMode !== t || t.open) return;
      this.trainingMode = null;
      for (const f of [file, this.overridePath]) { try { fs.rmSync(f, { force: true }); } catch {} }
      if (this.gameState() === 'training') {
        // stuck on the hidden training setup scene: show the game so the player can back out with the controller
        this.setWindow('show');
        this.toUi({ t: 'error', text: 'Training did not start. The game is shown: press B to go back to its main menu, then try again.' });
      } else this.toUi({ t: 'error', text: 'The game did not open Training mode. Check that SOULCALIBUR VI is on its main menu, then try again.' });
    }, this.startTimeoutMs);
    this.log(`bridge: starting Training (${left} vs ${right} on ${code})`);
  }

  /** First run, "Check again": a GAME.sav now? Then the launcher works as usual (starts the game hidden if needed). */
  async firstRunCheckAgain() {
    const was = this.firstRunPending;
    this.firstRunPending = was && !gameSaveFound(this.saveGamesDir);
    this.toUi({ t: 'firstrun', needed: this.firstRunPending, checked: true });
    if (was && !this.firstRunPending) {
      this.log('bridge: first run done (the game has saved its data) - the launcher takes over the game');
      this.game.state = null;                                // the next poll takes the game state afresh
      if (this.windowControl && this.gameProcessFn && !(await this.gameProcessFn())) { this.setWindow('hide'); this.onBootCover?.(true); await this.relaunchGame(); }
    }
  }
  /** First run, "Start the game": through Steam, shown and not parked (the player goes through its first screens). */
  async firstRunStartGame() {
    if (!this.firstRunPending) return;
    for (const f of [this.windowPath, path.join(this.modDir, 'sc6probe_park.txt')]) { try { fs.rmSync(f, { force: true }); } catch {} }
    this.log('bridge: first run - starting the game for the player');
    await (this.firstRunLaunch ?? this.launch)?.(this.log);
  }

  /** Character Creation is closing (its scene is gone): hide the game and put the launcher on top at once, before the
   *  game's main menu can show (0.2.0-alpha test: the main menu flashed up before the launcher came back). */
  creationLeaving(c = this.creationMode) {
    if (!c?.open || c.leaving) return;
    c.leaving = Date.now();
    clearInterval(c.watch);
    this.setWindow('hide');
    this.coverBriefly();
    this.log('bridge: leaving Character Creation - game hidden, launcher in front');
  }
  /** The launcher window on top for a moment (the game's window hides through a file its DLL polls: a short lag). */
  coverBriefly(ms = this.coverOffMs ?? 2000) {
    if (!this.onBootCover) return;
    try { this.onBootCover(true); } catch {}
    clearTimeout(this.briefCoverTimer);
    this.briefCoverTimer = setTimeout(() => { if (!this.coverOn) try { this.onBootCover(false); } catch {} }, ms);
    this.briefCoverTimer.unref?.();
  }
  /** While Character Creation is open, read the scene file often (the game poll is once a second): leaving it is
   *  caught within ~0.1 s. The DLL's note comes first: written as the game starts to fade out for its main menu, about
   *  1.5 s before the scene changes, so its loading screen is not seen. */
  watchCreation(c) {
    clearInterval(c.watch);
    const note = path.join(this.modDir, 'sc6hook_creator_left.txt');
    try { fs.rmSync(note, { force: true }); } catch {}
    c.watch = setInterval(() => {
      if (this.creationMode !== c || c.leaving) return clearInterval(c.watch);
      if (fs.existsSync(note)) return this.creationLeaving(c);
      let scene = ''; try { scene = fs.readFileSync(this.scenePath, 'utf8').trim(); } catch { return; }
      if (scene && !/^Creation\w*Scene_C/.test(scene)) this.creationLeaving(c);
    }, this.creationWatchMs ?? 100);
    c.watch.unref?.();
  }

  /** Launcher start: is a newer release out? Silent when not (or offline); the UI shows a banner when {t:'update'} arrives. */
  async checkUpdate() {
    if (!this.updateChecker) return;
    let u = null; try { u = await this.updateChecker.check(); } catch {}
    this.update = u;
    if (u) this.toUi({ t: 'update', version: u.version, url: u.url });
  }

  /** Buy pop-up: the DLC fighter's store page in the Steam client. The app id comes from the game's own DLC list
   *  (sc6hook_dlc.txt), never from the page. */
  openStore(id) {
    const appid = readOwned(this.modDir, ROSTER).store?.[id];
    if (!/^\d+$/.test(appid ?? '')) return this.toUi({ t: 'error', text: "Couldn't find this fighter's DLC in Steam's list. Look for it on the SOULCALIBUR VI store page in Steam." });
    this.openUrl(`steam://store/${appid}`);
    this.log(`bridge: opening the Steam store page for ${id} (app ${appid})`);
  }

  /** Practice (Training) is closing: the game is back on its main menu. Hide the game and put the launcher on top at
   *  once, before the game's main menu can show (2026-12-15: the main menu showed for a moment on the way back, as it
   *  did for Character Creation in 0.2.0-alpha). Any scene but the fight counts: the player cannot get to any other scene: the
   *  launcher's menu (practice-agent.js) stands in for the game's pause menu. */
  trainingLeaving(t = this.trainingMode) {
    if (!t?.open || t.leaving) return;
    t.leaving = Date.now();
    clearInterval(t.watch);
    this.practiceStop(t);
    this.setWindow('hide');
    this.coverBriefly();
    this.log('bridge: leaving Training - game hidden, launcher in front');
  }
  /** While Training is open, read the scene file often (the game poll is once a second): the main menu is caught
   *  within ~0.1 s. A match found while waiting in Training ends trainingMode first, which stops this watch. */
  watchTraining(t) {
    clearInterval(t.watch);
    t.watch = setInterval(() => {
      if (this.trainingMode !== t || t.leaving) return clearInterval(t.watch);
      let scene = ''; try { scene = fs.readFileSync(this.scenePath, 'utf8').trim(); } catch { return; }
      if (!scene || /^TrainingBattleScene_C/.test(scene)) return;
      this.trainingLeaving(t);
      if (!/^MainMenuScene_C/.test(scene)) {                  // the game's own character select: no way back for the launcher
        this.log(`bridge: Practice left for ${scene} - restarting the game`);
        Promise.resolve(this.restartGame?.()).catch(e => this.log('bridge: game restart failed: ' + e.message));
      }
    }, this.trainingWatchMs ?? 100);
    t.watch.unref?.();
  }

  /** Launcher Character creator: the game's own Character Creation (mainmenu --"creation"--> creation). The game window
   *  comes forward there and the launcher comes back when the game returns to its main menu. */
  async openCreation() {
    const st = this.gameState();
    if (st !== 'ready') throw new Error(st === 'missing' ? 'SOULCALIBUR VI is not running yet. The launcher is starting it; try again in a minute.'
      : 'SOULCALIBUR VI must be on its main menu first.');
    this.end('creation');
    const file = path.join(this.modDir, 'sc6probe_creation.txt');
    writeAtomic(file, 'creation\n');
    const c = this.creationMode = { since: Date.now(), open: false };
    c.timer = setTimeout(() => {
      if (this.creationMode !== c || c.open) return;
      this.creationMode = null;
      try { fs.rmSync(file, { force: true }); } catch {}
      this.toUi({ t: 'error', text: 'The game did not open Character Creation. Check that SOULCALIBUR VI is on its main menu, then try again.' });
    }, this.startTimeoutMs);
    this.log("bridge: opening the game's Character Creation");
  }

  gameMessage(state = this.gameState(), scene = this.game.lastScene ?? null) {
    return { t: 'game', state, scene, launching: state === 'missing' && Date.now() - this.lastRelaunch < 90000,
             ringEdge: !this.ringEdges || this.edgeOk === true,   // Ruins of the Creators may be drawn online (ringedge.js)
             ctype: this.ctype ?? null };   // ctype: ranked search
  }

  // ---------- fighter and stage art from the player's own game files ----------
  artMessage() { return { t: 'art', state: this.art.state, ...(this.art.text ? { text: this.art.text } : {}) }; }

  setArt(state, extra = {}) { this.art = { ...this.art, state, text: undefined, ...extra }; this.toUi(this.artMessage()); }

  /** Once the game is on its main menu (the mod has written the fighter code table): use the art cache if it matches
   *  the game's files, else rebuild it in the background. One attempt per launcher run, so a failure is not retried in a loop. */
  ensureArt() {
    if (this.art.tried || this.art.job) return;
    // the mod writes its fighter code table a moment after the main menu appears (or never, with an old mod):
    // checked on every poll on the menu, given up after artTableWaitMs
    const usable = () => {
      let table; try { table = fs.readFileSync(path.join(this.modDir, 'sc6probe_charcodes.txt'), 'utf8'); } catch { return null; }
      const byStyle = new Map(table.split(/\r?\n/).map(l => l.split('\t')).filter(([st, c]) => /^\d+$/.test(st ?? '') && /^[0-9A-Fa-f]{3}$/.test(c ?? '')).map(([st, c]) => [Number(st), c]));
      const codes = {};
      for (const [id, style] of STYLE_BY_CHAR) if (byStyle.has(style)) codes[id] = byStyle.get(style);
      return Object.keys(codes).length >= 10 ? codes : null;   // a nearly empty table (game content not ready) is not used
    };
    const codes = usable();
    if (!codes) {
      this.art.waitSince ??= Date.now();
      if (Date.now() - this.art.waitSince < this.artTableWaitMs) return;
      this.art.tried = true;
      return this.artFailed(new Error('the mod did not write the fighter code table'));
    }
    this.art.tried = true;
    const stages = this.stagesList().map(st => st.code);
    let stamp;
    try { stamp = this.artStampFn(this.gameDir); } catch (e) { return this.artFailed(e); }
    // the cache is valid for these game files AND this code table and stage list
    const key = crypto.createHash('sha1').update(JSON.stringify([stamp, codes, stages, ART_VERSION])).digest('hex');
    try {
      const have = JSON.parse(fs.readFileSync(path.join(this.artDir, 'index.json'), 'utf8'));
      if (have.stamp === stamp && have.key === key) return this.setArt('ready', { manifest: have });
    } catch {}
    this.log('bridge: building the fighter and stage art from the game files');
    this.art.job = true;
    Promise.resolve().then(() => this.extractArtFn({ gameDir: this.gameDir, outDir: this.artDir, codes, stages })).then(manifest => {
      manifest.key = key;
      try { fs.writeFileSync(path.join(this.artDir, 'index.json'), JSON.stringify(manifest, null, 1)); } catch {}
      this.log(`bridge: art ready (${Object.keys(manifest.fighters).length} fighters, ${Object.keys(manifest.stages).length} stages${manifest.missing.length ? '; no art for ' + manifest.missing.join(', ') : ''})`);
      try { fs.rmSync(this.legacyPortraitsDir, { recursive: true, force: true }); } catch {}
      this.art.job = false;
      this.setArt('ready', { manifest });
    }, e => { this.art.job = false; this.artFailed(e); });
  }

  // ---------- the launcher's menu music from the player's own game files ----------
  musicMessage() { return { t: 'music', state: this.music.state, ...(this.music.text ? { text: this.music.text } : {}) }; }

  setMusic(state, extra = {}) { this.music = { ...this.music, state, text: undefined, ...extra }; this.toUi(this.musicMessage()); }

  /** At launcher start, and when the owned DLC are read: the SoulCalibur 2 or Soul Edge track for owners of the DLC it came with, else
   *  the main menu theme (dlc.js musicTrack). Uses the cache if it matches the game's files, else decodes it on a worker thread. Once per run and track. */
  ensureMusic() {
    const track = musicTrack(this.modDir);
    if (!this.musicOn || this.music.job || this.music.track === track) return;
    this.music.track = track;
    let stamp;
    try { stamp = this.musicStampFn(this.gameDir, track); } catch (e) { return this.musicFailed(e); }
    try {
      const have = JSON.parse(fs.readFileSync(path.join(this.musicDir, 'index.json'), 'utf8'));
      if (have.stamp === stamp && fs.existsSync(path.join(this.musicDir, 'menu.wav'))) return this.setMusic('ready', { manifest: have });
    } catch {}
    this.log('bridge: decoding the menu music from the game files');
    this.music.job = true;
    Promise.resolve().then(() => this.extractMusicFn({ gameDir: this.gameDir, outDir: this.musicDir, track })).then(manifest => {
      this.music.job = false;
      this.log(`bridge: menu music ready (${manifest.cue}, loop ${manifest.loopStart.toFixed(2)}-${manifest.loopEnd.toFixed(2)} s)`);
      this.setMusic('ready', { manifest });
      this.ensureMusic();                                      // the DLC list may have come meanwhile
    }, e => { this.music.job = false; this.musicFailed(e); });
  }

  /** The game's title font for the in-game overlay (gameart/extract.js extractFont), before the game starts: the DLL
   *  loads it once, at game start. In the background; on failure the overlay keeps Segoe UI. */
  ensureFont() {
    if (!this.fontOn || this.fontJob) return;
    this.fontJob = true;
    setImmediate(() => {
      try { this.extractFontFn({ gameDir: this.gameDir, outDir: this.artDir }); this.log('bridge: overlay font ready'); }
      catch (e) { this.log('bridge: no overlay font from the game files (the overlay uses Segoe UI): ' + e.message); }
      this.fontJob = false;
    });
  }

  musicFailed(e) {
    this.log('bridge: could not make the menu music from the game files: ' + e.message);
    this.setMusic('failed', { text: e.message });
  }

  artFailed(e) {
    this.log('bridge: could not build the art from the game files: ' + e.message);
    this.setArt('failed', { text: e.message });
  }

  /** Practice vs the scripted test opponent (no lobby server): side 1 = you, side 2 = test_ggpo peer via netrelay. */
  async practice({ char, opp, stage, color, weapon, oppColor, oppWeapon } = {}) {
    if (!this.spawnPractice) throw new Error('practice is not available (no test opponent configured)');
    const missing = this.spawnPractice.missing?.() ?? [];
    if (missing.length) throw new Error(`The test opponent is not installed (missing ${missing.join(', ')}). Reinstall Conventus.`);
    const seed = Math.floor(Math.random() * 0x7fffffff);
    await this.start({ t: 'start', matchId: 'practice', key: 'practice', me: 'you', side: 1, seed, stage,
      players: [{ id: 'you', side: 1, char, color, weapon }, { id: 'test', side: 2, char: opp, color: oppColor, weapon: oppWeapon }] });
    const m = this.match;
    m.practice = this.spawnPractice({ log: this.log });
    m.netplay = { delay: 1, netcode: 'ggpo' };
    this.writeCtl('mode=ggpo side=1 gport=7591 gremote=7581 gdelay=1 gpdelay=1 timeout=8000\n');
    this.status('Practice vs the test opponent: the game goes straight into the battle.');
  }

  // ---------- match lifecycle ----------
  async start(msg) {
    if (!msg.matchId || !msg.key || !msg.me || !Array.isArray(msg.players)) throw new Error('bad start message');
    // version guard backstop: nothing reaches the game when the builds differ (the lobby server should have refused)
    if (msg.netcode != null && msg.netcode !== NETCODE) {
      this.log(`version guard: match ${msg.matchId} is for netcode ${msg.netcode}, this build is ${NETCODE} - not started`);
      throw new Error('This match is for another Conventus version. Update required: download the newest Conventus from GitHub to play online matches.');
    }
    if (this.versionGuard && this.guard.state !== 'ok') throw new Error(this.guard.message);
    msg = { ...msg, players: resolveLooks(msg.players) };   // colours / weapons checked, mirror rule (the same on both PCs)
    this.end('new match');
    this.endSpectate('new match');
    this.hideOffer();
    // a match wins over a Practice / Training / Character Creation request the mod has not picked up yet
    for (const f of ['sc6probe_practice.txt', 'sc6probe_training.txt', 'sc6probe_creation.txt']) { try { fs.rmSync(path.join(this.modDir, f), { force: true }); } catch {} }
    // a ranked match accepted while waiting in Training: the mod leaves Training into the match (Task 0 spike); the
    // Training bookkeeping must not read the brief main-menu stop on the way as "Training closed"
    if (this.trainingMode) { clearTimeout(this.trainingMode.timer); clearInterval(this.trainingMode.watch); this.trainingMode = null; }
    if (this.creationMode) { clearTimeout(this.creationMode.timer); clearInterval(this.creationMode.watch); this.creationMode = null; }   // a match takes over from Character Creation
    if (!fs.existsSync(this.modDir)) throw new Error(`Conventus mod folder not found: ${this.modDir}`);
    const cr = this.matchCreations(msg);
    const text = overrideText(msg, cr);
    writeAtomic(this.overridePath, text);
    this.match = {
      id: msg.matchId, key: msg.key, me: msg.me, side: msg.side, startedSec: Math.floor(Date.now() / 1000),
      rendezvous: msg.rendezvous, peer: null, linked: false, reported: false, timers: [],
      spec: msg.mode === 'tournament' || msg.mode === 'lobby',   // send the DLL's confirmed inputs to the lobby server for spectators
      // in-game rematch (the game's after-battle menu) for matchmade casual / ranked matches
      mode: msg.mode, ladder: msg.ladder, series: ['casual', 'ranked', 'tournament', 'lobby'].includes(msg.mode) && !!this.direct, seriesId: msg.seriesId ?? msg.matchId,
      round: msg.round ?? 0, phase: 'battle', rated: msg.rated !== false,
      // what the overlay starts from: the stage the game loads (the template's when the server left it random)
      stage: /^STG\d{3}(_[A-Z])*$/.test(msg.stage ?? '') ? msg.stage : JSON.parse(fs.readFileSync(DIRECT_TEMPLATE, 'utf8')).StageSetting.StageCode,
      players: msg.players.map(p => ({ side: p.side, username: p.username })),   // the HUD's name tags
      chars: { me: msg.players.find(p => p.side === msg.side)?.char, opp: msg.players.find(p => p.side !== msg.side)?.char },
    };
    try { for (const f of [this.rematchPath, this.restartPath, this.restartFailedPath, path.join(this.modDir, 'sc6probe_menu.txt')]) fs.rmSync(f, { force: true }); } catch {}
    const cpu = cpuOpponent(msg, this.lobbyUrl);
    if (cpu) { writeAtomic(this.cpuPath, cpuFile(cpu)); this.log(`bridge: the opponent is a test bot: the game's CPU plays side ${cpu.side}, level ${cpu.level}, style ${cpu.tendency}`); }
    else fs.rmSync(this.cpuPath, { force: true });
    if (this.match.series) this.toUi({ t: 'series' });
    const lr = text.trim().replace(/\n/g, ' ');
    this.match.startedMs = Date.now();
    this.match.sawGame = !!this.game.state && this.game.state !== 'missing';
    this.watchResult();
    this.watchLink();
    this.watchCreations(cr);
    this.setWindow('hide');
    if (this.gameProcessFn && this.direct) {
      // launcher: the game must reach the Versus setup scene in time, or the player is stuck on the VS screen
      const m = this.match;
      const t = setTimeout(() => {
        if (this.match !== m || m.sawSetup) return;
        this.toUi({ t: 'error', text: 'The game did not start the battle. Check that SOULCALIBUR VI is on its main menu, then try again.' });
        this.end('start timeout');
      }, this.startTimeoutMs);
      m.timers.push(t);
    }
    if (this.direct) {
      // the setting first: the mod reads it once the trigger file appears
      writeAtomic(this.directSettingPath, directSetting(msg, undefined, cpu));
      writeAtomic(this.directPath, `match=${msg.matchId}\n`);
      this.status(`Characters and seed set (${lr}); the game goes straight into the battle.`);
      if (this.launch) await this.launch(this.log);
    } else {
      this.status(`Characters and seed set in the game (${lr}). Start Versus with BOTH players set to human.`);
    }
    if (msg.rendezvous?.host && msg.rendezvous?.port) await this.openUdp();
  }

  /** A result the server did not count (disputed / no contest / forfeit): never a hard cut to the launcher. The game
   *  stays up (win pose behind our overlay) with the reason and a countdown, then the match ends as usual. */
  endShown(text, ms = 8000) {
    const m = this.match;
    if (!m || m.endingShown) return;
    m.endingShown = true;
    const until = Date.now() + ms;
    const show = () => this.sendView({ title: 'NOT COUNTED', timer: Math.max(0, Math.ceil((until - Date.now()) / 1000)), timerHot: false,
      list: false, items: [], lines: [String(text), 'Back to the launcher in a moment...'] });
    show();
    const tick = setInterval(() => { if (this.match === m) show(); }, 250);
    m.timers.push(tick, setTimeout(() => { clearInterval(tick); if (this.match === m) this.end('ended by UI (shown: not counted)'); }, ms));
    this.log(`bridge: match ${m.id}: not counted - ${text}`);
  }

  // ---- live desync check: the DLL sends the checksum of a confirmed frame once a second (S6 type 13); the two
  // bridges swap them and compare. A difference is logged (reports carry it); the match goes on. ----
  dllSum(f, sum) {
    const m = this.match;
    if (!m?.linked || !m.udp) return;
    const c = sum.toString(16);
    if (!m.sums) this.log(`bridge: match ${m.id}: desync check on (first checksum, frame ${f})`);
    this.noteSum(m, 'ours', f, c);
    this.sendPeer(m, { t: 'sum', f, c });
  }
  peerSum(m, pkt) {
    if (!Number.isInteger(pkt.f) || pkt.f < 0 || typeof pkt.c !== 'string' || !/^[0-9a-f]{1,16}$/.test(pkt.c)) return;
    this.noteSum(m, 'theirs', pkt.f, pkt.c);
  }
  noteSum(m, who, f, c, now = Date.now()) {
    const s = (m.sums ??= { ours: new Map(), theirs: new Map(), ok: 0, bad: 0, first: null });
    const other = s[who === 'ours' ? 'theirs' : 'ours'], hit = other.get(f);
    if (hit && now - hit.at < SUM_FRESH_MS) {             // a frame number repeats in the next fight: only fresh ones pair
      other.delete(f);
      if (hit.c === c) { s.ok++; return; }
      s.bad++;
      const [ours, theirs] = who === 'ours' ? [c, hit.c] : [hit.c, c];
      if (s.first === null) s.first = f;
      if (s.bad <= 3) this.log(`bridge: match ${m.id}: DESYNC at frame ${f} (checksum ours ${ours}, theirs ${theirs})`);
      return;
    }
    const mine = s[who];
    mine.set(f, { c, at: now });
    for (const [k, v] of mine) if (mine.size > SUM_KEEP || now - v.at >= SUM_FRESH_MS) mine.delete(k); else break;
  }

  end(reason) {
    const m = this.match;
    if (!m) return;
    if (m.sums) this.log(`bridge: match ${m.id}: desync check: ${m.sums.ok} equal, ${m.sums.bad} different${m.sums.bad ? ` (first at frame ${m.sums.first})` : ''}`);
    for (const t of m.timers) { clearInterval(t); clearTimeout(t); }
    try { m.udp?.close(); } catch {}
    try { fs.rmSync(this.overridePath, { force: true }); fs.rmSync(this.cpuPath, { force: true }); } catch {}
    try { fs.rmSync(this.directPath, { force: true }); } catch {}     // a match the game never picked up
    try { for (const f of [this.rematchPath, this.restartPath]) fs.rmSync(f, { force: true }); } catch {}
    if (m.netplay) this.writeCtl('mode=off\n');
    if (m.pb) this.sendView(null);
    try { m.practice?.kill(); } catch {}
    this.setWindow('hide');
    this.match = null;
    this.log(`bridge: match ${m.id} closed (${reason}); override removed${m.netplay ? ', netplay off' : ''}`);
  }

  /** How long the page's closing screen (ui/goodbye.js) wants to stand; 0 without one. */
  holdMs() { const h = Number(this.quitHold); return h > 0 ? Math.min(h, 8000) : 0; }

  /** Exit: waits for work (the game closing) and the closing screen's time, then lets the page fade out. */
  async goodbye(work) {
    const hold = this.holdMs(), wait = ms => new Promise(r => setTimeout(r, ms));
    await Promise.all([work, hold && wait(hold)]);
    if (!hold || !this.ui) return;
    const ms = this.byeMs ?? 1000;
    this.toUi({ t: 'bye', ms }); await wait(ms);
  }

  async close() {
    // a battle on screen that we drive (a match or a replay being watched): back to the main menu, so the game is not
    // left in a fight with the pad in it (2026-12-11: the launcher closed while watching a lobby fight)
    if (this.direct && (this.spec || this.match) && /^VersusBattle/.test(this.game?.lastScene ?? '')) {
      try { writeAtomic(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n'); } catch {}
    }
    this.end('agent closing');
    this.endSpectate('agent closing');
    try { this.dllSock?.close(); } catch {}
    clearInterval(this.gameTimer);
    clearInterval(this.creationMode?.watch); clearInterval(this.trainingMode?.watch); clearTimeout(this.briefCoverTimer);
    if (this.windowControl) { try { fs.rmSync(this.windowPath, { force: true }); } catch {} }
    await this.commentaryClose();
    for (const c of this.wss?.clients ?? []) c.terminate();          // an open UI would keep the server from closing
    await new Promise(r => this.wss ? this.wss.close(r) : r());
    if (this.http) { this.http.closeAllConnections?.(); await new Promise(r => this.http.close(r)); }
  }

  // ---------- disconnects mid-match ----------
  // Three signs, checked every 0.5 s: the opponent's bridge went silent while linked (keep-alive every second), the DLL's
  // GGPO session died (sc6hook_net.txt), or our own game disappeared. The UI tells the lobby server, which decides.
  watchLink() {
    const m = this.match;
    const t = setInterval(() => {
      if (this.match !== m || m.lost) return;
      if (m.linked && m.lastPeerSeen && Date.now() - m.lastPeerSeen > this.linkLostMs) return this.linkLost(m, 'opponent', 'link');
      if (this.gameProcessFn && m.phase === 'menu') {
        if (this.game.state && this.game.state !== 'missing') m.sawGame = true;
        else if (m.sawGame && this.game.state === 'missing') return this.seriesEnd(m, 'self', 'game');
      }
      if (m.phase === 'battle' && m.round > 0 && fs.existsSync(this.restartFailedPath)) {
        // the mod could not restart the battle in place: nobody would come to the new fight (the DLL waits 150 s)
        try { fs.rmSync(this.restartFailedPath, { force: true }); } catch {}
        return this.seriesEnd(m, 'self', 'restart');
      }
      if (m.phase === 'menu') return;                // after a result only the peer link counts
      try {
        const st = fs.statSync(path.join(this.modDir, 'sc6hook_net.txt'));
        if (st.mtimeMs >= m.startedMs) {
          const net = fs.readFileSync(path.join(this.modDir, 'sc6hook_net.txt'), 'utf8').match(/^lost (\S+)/);
          if (net) return this.linkLost(m, 'opponent', net[1]);
        }
      } catch {}
      if (this.gameProcessFn) {
        if (this.game.state && this.game.state !== 'missing') m.sawGame = true;
        else if (m.sawGame && this.game.state === 'missing') return this.linkLost(m, 'self', 'game');
      }
    }, 500);
    m.timers.push(t);
  }

  // ---------- created fighters: both PCs must build them ----------
  // A side the mod could not build (sc6probe_creation_status.txt, written per ctoken) or that the bridge refused fights
  // as its base fighter on this PC only: the two games would desync. The UI tells the lobby server, which cancels the
  // match (no contest) before the battle. Sent once per match, also when every side built (ok).
  watchCreations(cr) {
    const m = this.match;
    if (!m || !(cr.left || cr.right || cr.fallback.length)) return;
    const send = st => { m.creationsSent = true; this.log(`bridge: match ${m.id}: created fighters ${JSON.stringify(st.sides)}`); this.toUi({ t: 'match.creations', matchId: m.id, ...st }); };
    if (cr.fallback.length) {
      const sides = {};
      for (const s of cr.fallback) sides[s === 1 ? 'L' : 'R'] = 'refused';
      return send({ ok: false, sides });
    }
    const t = setInterval(() => {
      if (this.match !== m || m.creationsSent) return clearInterval(t);
      const st = readCreationStatus(this.modDir, cr.token, cr);
      if (st) { clearInterval(t); send(st); }
    }, Math.min(this.pollMs, 100));
    m.timers.push(t);
  }

  linkLost(m, who, reason) {
    if ((m.phase === 'menu' || m.phase === 'picked')) return this.seriesEnd(m, who, who === 'self' ? 'game' : 'link');
    m.lost = true;
    this.log(`bridge: match ${m.id}: ${who === 'self' ? 'our game was lost' : 'lost the opponent'} (${reason})`);
    this.toUi({ t: 'link-lost', who, reason, matchId: m.id });
    this.end(`link lost (${who}: ${reason})`);
  }

  // ---------- result from the mod ----------
  watchResult() {
    const m = this.match;
    const t = setInterval(() => {
      if (this.match !== m || m.reported) return;
      let txt; try { txt = fs.readFileSync(this.resultPath, 'utf8'); } catch { return; }
      const r = parseResult(txt);
      // only results written after this match started; WinnerIndex 0 = left = side 1
      if (!(r.time >= m.startedSec) || !(r.winnerIndex >= 0)) return;
      m.reported = true;
      if (m.phase === 'picked') return this.seriesEnd(m, 'self', 'unconfirmed');     // a fight the server never recorded
      const winnerSide = r.winnerIndex + 1;
      this.log(`bridge: result for match ${m.id}${m.round ? ` (rematch ${m.round})` : ''}: side ${winnerSide} won`);
      this.toUi({ t: 'result', winnerSide });
      if (m.series && m.linked && m.netplay?.netcode === 'ggpo') return this.toMenu(m, winnerSide === (m.side === 2 ? 2 : 1));
      this.end('result reported');
    }, this.pollMs);
    m.timers.push(t);
  }

  // ---------- after-battle overlay (replaces the game's own result menu) ----------
  // After a result both bridges open a PostBattle (postbattle.js) and the DLL draws its view over the game while it
  // keeps the controller from the game, so the game's own menu never opens. Outcomes:
  //   rematch - the UI asks the server (match.rematch same); on its confirmation (rematch-go) netplay is armed for the
  //             new battle and the mod restarts the battle in place (sc6probe_restart.txt, about 3 s) with the agreed seed
  //   change  - the UI asks the server (match.rematch change); on match.rematched it starts us like a new match (reload)
  //   search  - the series ends for both players (Return to Search, opponent left, or the 30 s countdown)
  toMenu(m, won) {
    m.phase = 'menu';
    this.writeCtl('mode=off\n');
    if (this.winAnimMs > 0) {
      // the game's win animation first: the pads are ours (hold view, nothing drawn) so the game's result menu never reacts
      this.log(`bridge: match ${m.id}: win animation (${this.winAnimMs} ms) before the after-battle overlay`);
      const until = Date.now() + this.winAnimMs;
      this.sendView({ hold: true });
      const hold = setInterval(() => {
        if (this.match !== m || m.phase !== 'menu') return clearInterval(hold);
        if (Date.now() < until) return this.sendView({ hold: true });
        clearInterval(hold);
        if (m.leaveAfterWin) return this.seriesEnd(m, 'self', m.leaveAfterWin);   // a rank-up: no menu, out of the series
        this.openMenu(m, won);
      }, 250);
      m.timers.push(hold);
      return;
    }
    this.openMenu(m, won);
  }

  openMenu(m, won) {
    const fighters = pickable(ROSTER, { mode: m.mode, ladder: m.ladder, owned: readOwned(this.modDir, ROSTER) })
      .filter(r => !m.peerFighters || m.peerFighters.includes(r.id)).map(r => ({ id: r.id, name: r.name }));
    const stages = this.onlineStages().filter(st => !m.peerStages || m.peerStages.includes(st.code));
    m.pb = new PostBattle({ side: m.side === 2 ? 2 : 1, now: Date.now(), stage: m.stage, chars: m.chars, stages,
      fighters, won, rated: m.rated, guardMs: this.pbGuardMs, leaveHint: m.mode === 'lobby' ? 'Back to the lobby' : 'Back to search',
      ...(m.pbOpts ?? {}) });
    if (m.rankChange) m.pb.setRankChange(m.rankChange);
    this.log(`bridge: match ${m.id}: after-battle overlay open (rematch ${m.round + 1} possible), netplay paused`);
    this.toUi({ t: 'pb-open', round: m.round });
    this.pbOut(m, { toPeer: [], view: m.pb.view(), done: null });
    for (const pkt of m.pbEarly ?? []) this.pbOut(m, m.pb.peer(pkt));     // the opponent was quicker than our result
    m.pbEarly = null;
    clearInterval(m.pbTimer);
    m.pbTimer = setInterval(() => {
      if (this.match !== m) return clearInterval(m.pbTimer);
      if (m.pb) this.pbOut(m, m.pb.tick(Date.now()));
      for (const q of m.pbQ ?? []) if (q.seq > (m.pbAcked ?? 0)) this.sendPeer(m, q);   // UDP: until acknowledged
    }, 250);
    m.timers.push(m.pbTimer);
  }

  /** An overlay message to the opponent: numbered per overlay round, re-sent every 250 ms until acknowledged. */
  sendPb(m, msg) {
    m.pbQ ??= [];
    const pkt = { ...msg, r: m.round, seq: (m.pbSeq = (m.pbSeq ?? 0) + 1) };
    m.pbQ.push(pkt);
    this.sendPeer(m, pkt);
  }

  /** The opponent's overlay messages: acknowledged, applied once and in order (held back while one is missing). */
  recvPb(m, pkt) {
    if (pkt.r !== m.round || !Number.isInteger(pkt.seq)) return;
    m.pbIn ??= 0; m.pbHold ??= new Map();
    if (pkt.seq > m.pbIn && pkt.seq <= m.pbIn + PB_HOLD_AHEAD) m.pbHold.set(pkt.seq, pkt);
    while (m.pbHold.has(m.pbIn + 1)) {
      const next = m.pbHold.get(m.pbIn + 1); m.pbHold.delete(++m.pbIn);
      if (m.pb) this.pbOut(m, m.pb.peer(next));
      else if (m.phase === 'battle' || m.phase === 'menu') (m.pbEarly ??= []).push(next);   // our menu is not open yet
    }
    this.sendPeer(m, { t: 'pb-ack', r: m.round, seq: m.pbIn });
  }

  /** The overlay's stage list: the game's own names (sc6probe_stages.txt, written by the mod at the main menu), else codes. */
  stagesList() {
    try {
      const list = fs.readFileSync(path.join(this.modDir, 'sc6probe_stages.txt'), 'utf8').split(/\r?\n/)
        .map(l => l.split('\t')).filter(([c, n]) => /^STG\d{3}(_[A-Z])*$/.test(c ?? '') && n).map(([code, name]) => ({ code, name: name.slice(0, 60) }));
      if (list.length) return list;
    } catch {}
    return OVERLAY_STAGES;
  }

  overlayPad(btn) {
    if (this.offer && !this.match) {           // ranked match offer over Training
      if (MENU_ONLY.includes(btn)) return;
      const o = this.offer;
      const r = o.ov.input(btn);
      if (r.answer !== undefined) {
        this.log(`bridge: match offer ${o.id}: ${r.answer ? 'accepted' : 'declined'}`);
        this.toUi({ t: 'offer-answer', offerId: o.id, accept: r.answer });
      }
      return this.sendView(o.ov.view());
    }
    const m = this.match;
    if (!m && btn && this.practicePad(btn)) return;
    if (!btn || MENU_ONLY.includes(btn) || !m?.pb || m.phase !== 'menu') return;
    const r = m.pb.input(btn, Date.now());
    this.log(`bridge: overlay ${btn} -> ${m.pb.mode} cursor ${m.pb.cursor}`);
    this.pbOut(m, r);
  }

  /** Send a PostBattle step's output: peer messages, the view (re-sent every tick: UDP), the outcome once. */
  pbOut(m, r) {
    for (const msg of r.toPeer) this.sendPb(m, msg);
    if (m.phase === 'menu' || m.phase === 'picked') this.sendView(r.view);
    if (!r.done || m.pbDone) return;
    m.pbDone = r.done;
    if (r.done.result !== 'search') {
      // decided: the server answers within seconds; without it (lobby connection gone) the game must not keep the overlay
      const done = r.done;
      m.timers.push(setTimeout(() => {
        if (this.match === m && m.pbDone === done && (m.phase === 'menu' || m.phase === 'picked')) this.seriesEnd(m, 'self', 'unconfirmed');
      }, this.pbConfirmMs));
    }
    this.log(`bridge: match ${m.id}: overlay outcome ${r.done.result}${r.done.reason ? ` (${r.done.reason})` : ''}`);
    if (r.done.result === 'search') return this.seriesEnd(m, r.done.reason === 'opponent' ? 'opponent' : 'self', r.done.reason === 'timeout' ? 'timeout' : 'left');
    if (r.done.result === 'rematch') m.phase = 'picked';             // until the server confirms (rematch-go)
    this.toUi({ t: 'pb-done', result: r.done.result, setup: r.done.setup });
  }

  /** Confirmed inputs of a tournament game -> the lobby server, which passes them on to spectators. Sent from the
   *  match's UDP socket to the rendezvous address; never to the opponent, never waited on. */
  specInputs(buf) {
    const m = this.match;
    if (!m?.spec || !m.udp || !m.rendezvous?.host) return;
    const p = parseInputsPacket(buf);
    if (!p) return;
    // after an in-game rematch the frames belong to the new match (m.id stays the series' first match for the UI)
    const msg = Buffer.from(JSON.stringify({ t: 'sp.in', matchId: m.specId ?? m.id, playerId: m.me, key: m.key, ...p }));
    const send = b => { try { m.udp.send(b, m.rendezvous.port, m.rendezvous.host); } catch {} };
    send(msg);
    // UDP to the server can be lost: the last few batches go again every second (the server drops duplicates)
    m.specRecent = [...(m.specRecent ?? []), msg].slice(-SPEC_RECENT);
    if (!m.specResend) { m.specResend = setInterval(() => { if (this.match === m) for (const b of m.specRecent) send(b); }, 1000); m.timers.push(m.specResend); }
  }

  // ---------- tournament spectating ----------
  // The game replays a match it is not part of: the battle starts like a match (same characters, stage and seed: a
  // rematch round's seed is rematchSeed(seriesId, round), as the players' bridges use), the DLL runs mode=replay, and
  // the players' confirmed inputs come from the lobby server (sp.in, UDP) and go to the DLL in frame order (S6 type 8).
  // Every second sp.sub tells the server the next frame wanted (also a resend request after a loss).
  async spectate(msg) {
    if (!msg.matchId || !msg.key || !msg.me || !Array.isArray(msg.players) || !msg.rendezvous?.host) throw new Error('bad spectate message');
    // only from the game's main menu (or a fight / setup the watch left): anywhere else (a mode the game was left in)
    // the replay would drive that mode's inputs
    const gs = this.gameState();
    if (this.direct && !['ready', 'loading', 'battle', 'missing', 'starting'].includes(gs))
      throw new Error('SOULCALIBUR VI is not on its main menu. Go back to the main menu in the game, then press Watch again.');
    this.end('spectating');
    this.endSpectate('new spectate');
    // a new fight while the game still shows the last one (a rematch round, the next fight in the lobby): back to its
    // main menu first, then a fresh start like any watch. The replay never started in the old fight: the game sat
    // hidden behind the VS screen until the mod gave up 150 s later (2026-12-11).
    const tok = this.specTok = (this.specTok ?? 0) + 1;
    if (this.direct && (gs === 'battle' || gs === 'loading')) {
      writeAtomic(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n');
      this.log('bridge: spectating: the game goes back to its main menu first');
      const t0 = Date.now(), wait = this.specMenuWaitMs ?? 20000;
      while (this.gameState() !== 'ready' && Date.now() - t0 < wait) await new Promise(r => setTimeout(r, 250));
      if (tok !== this.specTok) return;                     // a newer watch came meanwhile: that one goes on
    }
    // a same-setup rematch restarts in place with rematchSeed (players' bridges); a changed setup starts anew with the server seed
    const seed = msg.round > 0 && msg.kind !== 'change' ? rematchSeed(msg.seriesId ?? msg.matchId, msg.round) : msg.seed;
    writeAtomic(this.overridePath, overrideText({ ...msg, seed }, this.matchCreations(msg, true)));
    this.writeCtl(`mode=replay rbuf=${SPEC_BUFFER_FRAMES} rid=${msg.matchId}\n`);
    const sp = this.spec = { id: msg.matchId, key: msg.key, me: msg.me, rv: msg.rendezvous, next: 0, pend: new Map(), frames: [], need: 0, sentTo: 0, timers: [] };
    sp.udp = dgram.createSocket('udp4');
    // sp.in only from the server's address (findings PA-9, as R4 for match.peer)
    try { sp.rvAddr = (await dns.promises.lookup(sp.rv.host, { family: 4 })).address; } catch {}
    sp.udp.on('message', (b, ri) => { if (ri.address === sp.rvAddr && ri.port === sp.rv.port) this.onSpecUdp(sp, b); });
    sp.udp.on('error', e => this.log('bridge: spectator udp error ' + e.message));
    await new Promise(r => sp.udp.bind(0, r));
    const sub = () => {
      if (this.spec !== sp) return;
      const b = Buffer.from(JSON.stringify({ t: 'sp.sub', matchId: sp.id, playerId: sp.me, key: sp.key, have: sp.next, au: !!this.auOn }));
      try { sp.udp.send(b, sp.rv.port, sp.rv.host); } catch {}
    };
    sub();
    sp.timers.push(setInterval(sub, 1000));
    sp.timers.push(setInterval(() => this.sendWatch(), 1000));  // the watch view: the DLL drops it when not refreshed for 3 s
    // no frames at all: neither player's game sends any (a fight between bots has no game). Without this the replay
    // waited at frame 0 for minutes with the game hidden (2026-12-11).
    sp.timers.push(setTimeout(() => {
      if (this.spec !== sp || sp.next > 0) return;
      this.toUi({ t: 'spec-nodata', matchId: sp.id });
      this.endSpectate('no game data from the players');
    }, this.specNoDataMs ?? SPEC_NODATA_MS));
    sp.timers.push(setInterval(() => this.specCheck(sp), Math.min(1000, this.specStallMs ?? 12000)));
    try { fs.rmSync(path.join(this.modDir, 'sc6probe_menu.txt'), { force: true }); } catch {}
    if (this.direct) {
      writeAtomic(this.directSettingPath, directSetting({ ...msg, seed }));
      writeAtomic(this.directPath, `match=${msg.matchId}\n`);
      if (this.launch) await this.launch(this.log);
    }
    this.status("Spectating: the battle replays from the players' inputs, a little behind them.");
    this.log(`bridge: spectating match ${msg.matchId} (round ${msg.round ?? 0})`);
  }

  onSpecUdp(sp, b) {
    let m; try { m = JSON.parse(b.toString()); } catch { return; }
    if (this.spec === sp && m?.t === 'sp.au') return this.onSpecAu(sp, m);       // the commentary (commentary-agent.js)
    if (this.spec !== sp || m.t !== 'sp.in' || m.matchId !== sp.id || !Array.isArray(m.inputs) || !Number.isInteger(m.from)) return;
    m.inputs.forEach((x, i) => { const f = m.from + i; if (f >= sp.next && !sp.pend.has(f)) sp.pend.set(f, x); });
    sp.gotAt = Date.now();
    // a player's checksum for the chunk's last frame, relayed as sent: hex only (a non-hex one made BigInt throw in
    // specPump, which ended every spectator's launcher; security review 2026-12-21)
    if (typeof m.sum === 'string' && /^[0-9a-fA-F]{1,16}$/.test(m.sum)) sp.sum = { at: m.from + m.inputs.length - 1, v: m.sum };
    while (sp.pend.has(sp.next)) { sp.frames[sp.next] = sp.pend.get(sp.next); sp.pend.delete(sp.next); sp.next++; }
    this.specPump(sp, sp.sentTo);
  }

  /** Once a second while spectating: has the replay played out (spec-done), or did it stop for good (spec-nodata)?
   *  Judged by the frame the DLL plays, not by the one it needs: that stands still whenever the DLL's buffer is full,
   *  which ended a good watch during the stage intro (2026-12-16). */
  specCheck(sp) {
    if (this.spec !== sp || sp.done) return;
    const now = Date.now(), stall = this.specStallMs ?? 12000, still = now - (sp.playedAt ?? now);
    const started = sp.played >= 0, dry = started && sp.played >= sp.next - 1;   // every frame that came has been played
    // over for the players: the replay is done once it has played what came (a few frames may stay unplayed after the KO)
    if (this.specFinal === sp.id && started &&
        ((sp.played >= sp.next - SPEC_LEFTOVER && still >= (this.specTailMs ?? SPEC_TAIL_MS) && now - (sp.gotAt ?? 0) >= 1500) || still >= SPEC_FROZEN_MS)) {
      sp.done = true;
      this.log(`bridge: spectating ${sp.id}: played out (frame ${sp.played} of ${sp.next})`);
      return this.toUi({ t: 'spec-done', matchId: sp.id });
    }
    // on screen but it will not move again: stop, never a frozen fight
    if (!sp.shown) return;
    const stalled = now - (sp.needSeen ?? now) >= stall                          // the game stopped asking
      || (sp.played === undefined ? now - (sp.needAt?.at ?? now) >= stall        // a DLL without the playhead
        : started ? (dry && still >= stall) || still >= SPEC_FROZEN_MS           // no more inputs / frozen
          : now - (sp.shownAt ?? now) >= SPEC_INTRO_MS);                         // frame 0 never started
    if (!stalled) return;
    this.toUi({ t: 'spec-nodata', matchId: sp.id, stalled: true });
    this.endSpectate('the fight stopped coming');
  }

  /** The spectator's DLL needs frame `need` next and plays frame `played` (S6 type 9, every 250 ms): send a window from there. */
  specNeed(need, played) {
    const sp = this.spec;
    if (!sp) return;
    sp.need = need; sp.needSeen = Date.now();
    if (played !== sp.played) { sp.played = played; sp.playedAt = Date.now(); if (Number.isInteger(played)) this.toUi({ t: 'spec-frame', matchId: sp.id, played }); }
    // the replay is playing (the DLL asks past frame 0): the fight is on screen, so the game comes forward (side / full
    // as the watch column says). Until then it stays hidden and quiet: setup, loading and an in-place rematch's restart
    // are never seen, the launcher shows its VS screen instead (2026-12-11).
    // The DLL keeps reporting the last fight's frame until the new replay plays, so only a need that moved since the
    // first one heard counts, and only in the battle scene: it showed the game's main menu and character select (2026-12-11).
    if (sp.firstNeed === undefined) sp.firstNeed = need;
    if (need !== sp.needAt?.need) sp.needAt = { need, at: Date.now() };
    if (!sp.shown && need > 0 && need !== sp.firstNeed && this.gameState() === 'battle' && this.windowControl && !this.match) {
      sp.shown = true; sp.shownAt = Date.now();
      this.setWindow(this.watchWindow());
      this.log(`bridge: spectating ${sp.id}: the fight is on screen - game window shown`);
    }
    this.specPump(sp, need);
  }

  // frames [from, min(have, need + window)) to the DLL, in batches; never more than the window ahead of the replay
  specPump(sp, from) {
    if (!this.dll) return;                                        // the game is not up yet: keep them
    const end = Math.min(sp.next, sp.need + SPEC_WINDOW);
    for (let f = Math.max(from, 0); f < end; f += 120) {
      const chunk = sp.frames.slice(f, Math.min(end, f + 120));
      const last = f + chunk.length - 1;
      let sum = 0n; try { if (sp.sum?.at === last) sum = BigInt('0x' + sp.sum.v); } catch {}
      try { this.dllSock.send(inputsPacket(8, f, chunk, sum), this.dll.port, this.dll.address); } catch {}
    }
    sp.sentTo = Math.max(sp.sentTo, end);
  }

  endSpectate(reason) {
    const sp = this.spec;
    if (!sp) return;
    for (const t of sp.timers) { clearInterval(t); clearTimeout(t); }
    try { sp.udp.close(); } catch {}
    this.writeCtl('mode=off\n');
    this.spec = null;
    // stopped (not replaced by another fight): the game leaves the replay for its main menu, so it is not left in a
    // hidden battle and the next Watch starts from the menu
    if (this.direct && !['new spectate', 'new match'].includes(reason)) {
      try { writeAtomic(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n'); } catch {}
    }
    const docked = this.watch && ['side', 'full'].includes(this.windowState);
    this.watch = null;
    this.sendWatch();                                             // ends the overlay's watch view at once
    if (docked) this.setWindow('hide');                           // the game window back behind the launcher, normal size
    for (const f of [this.overridePath, this.directPath]) { try { fs.rmSync(f, { force: true }); } catch {} }
    this.log(`bridge: spectating ${sp.id} ended (${reason})`);
  }

  /** The server confirmed the rematch: netplay on for the new battle, the battle restarts in place with the agreed seed. */
  rematchGo(m, newMatchId) {
    m.specId = newMatchId; m.specRecent = [];          // spectators: the new game's inputs go to the new match
    try { fs.rmSync(this.resultPath, { force: true }); } catch {}   // the finished battle's result
    m.round++;
    m.phase = 'battle'; m.reported = false; m.lost = false; m.pb = null; m.pbDone = null; m.leaveAfterWin = null;
    clearInterval(m.pbTimer); m.pbQ = []; m.pbSeq = 0; m.pbAcked = 0; m.pbIn = 0; m.pbHold = null; m.pbEarly = null;
    m.startedSec = Math.floor(Date.now() / 1000); m.startedMs = Date.now();
    const side = m.side === 2 ? 2 : 1, d = m.netplay.delay;
    this.writeCtl(`mode=ggpo side=${side} gport=${this.ggpoPort} gremote=${this.dllPort} gdelay=${d} gpdelay=${d} gsums=1${m.spec ? ' gspec=1' : ''} timeout=5000 gwait=150000 mid=${newMatchId}\n`);
    writeAtomic(this.restartPath, `seed=${rematchSeed(m.seriesId, m.round)}\n`);
    for (const ms of [0, 100, 300]) setTimeout(() => { if (this.match === m && m.phase === 'battle') this.sendView(null); }, ms);
    this.log(`bridge: match ${m.id}: rematch ${m.round} confirmed by the server (${newMatchId}) - netplay on, battle restarting`);
    this.toUi({ t: 'rematch', round: m.round, kind: 'same' });
  }

  /** The watch view while spectating (launcher: {view:'side'|'full', widget, total, bar}): the game window beside the
   *  launcher's chat column or fullscreen with the overlay's chat widget and names/score bar. `total` = chat lines so far
   *  (lines that arrive while fullscreen count as unread). Exclusive fullscreen cannot be placed: today's 'show' stays. */
  specView(msg) {
    if (!this.spec) return;
    const w = this.watch ??= { view: 'side', widget: true, unread: 0, total: Number.isInteger(msg.total) ? msg.total : 0, bar: watchBar(null) };   // lines before watching are not new
    if (this.exclusiveFullscreen()) {
      if (w.view !== 'show') { w.view = 'show'; this.toUi({ t: 'spec-view-state', view: 'show', reason: 'exclusive' }); }
      return this.sendWatch();
    }
    if (['side', 'full'].includes(msg.view)) w.view = msg.view;
    w.widget = msg.widget !== false;
    w.bar = watchBar(msg.bar);
    const total = Number.isInteger(msg.total) && msg.total >= 0 ? msg.total : w.total;
    if (w.view === 'full' && total > w.total) w.unread += total - w.total;
    if (w.view === 'side') w.unread = 0;
    w.total = total;
    this.placeWatch();
    this.sendWatch();
  }

  /** Tab / the widget / Back in the game: side <-> full; the launcher hears the new view. */
  toggleView() {
    const w = this.watch;
    if (!this.spec || !w || !['side', 'full'].includes(w.view)) return;
    w.view = w.view === 'side' ? 'full' : 'side';
    if (w.view === 'side') w.unread = 0;
    this.toUi({ t: 'spec-view-state', view: w.view });
    this.placeWatch();
    this.sendWatch();
  }

  /** Pad Y / H in fullscreen: hide or show the names/score bar. Kept for the rest of the session (the next set too). */
  toggleScore() {
    this.watchScore = !(this.watchScore ?? true);
    this.sendWatch();
  }

  /** The window state for a visible spectated game: the watch view's, else 'show'. */
  watchWindow() { return this.spec && ['side', 'full'].includes(this.watch?.view) ? this.watch.view : 'show'; }
  /** While the game window is on screen, it follows the watch view. */
  placeWatch() { if (['show', 'side', 'full'].includes(this.windowState)) this.setWindow(this.watchWindow()); }
  /** The game is set to exclusive fullscreen (an explicit FullscreenMode=0, as the DLL checks): its window cannot be placed. */
  exclusiveFullscreen() {
    try { return /^FullscreenMode=0\s*$/m.test(fs.readFileSync(this.gameSettingsFile ?? GAME_SETTINGS_FILE, 'utf8')); } catch { return false; }
  }

  /** The watch view to the DLL ('S6' 1 type 10, JSON {view, unread, widget, score, bar}; empty = none: not spectating, or 'show'). */
  sendWatch() {
    if (!this.dll || !this.dllSock) return;
    const w = this.watch, on = this.spec && w && ['side', 'full'].includes(w.view);
    try { this.dllSock.send(chatPacket(on ? { view: w.view, unread: w.unread, widget: w.widget, score: this.watchScore ?? true, bar: w.bar } : null), this.dll.port, this.dll.address); } catch {}
  }

  /** The overlay view to the DLL ('S6' 1 type 4, JSON; empty = hide). */
  sendView(view) {
    if (!this.dll || !this.dllSock) return;
    const body = view ? Buffer.from(JSON.stringify(view)) : Buffer.alloc(0);
    try { this.dllSock.send(Buffer.concat([Buffer.from([0x53, 0x36, 1, 4]), body]), this.dll.port, this.dll.address); } catch {}
  }

  /** The HUD's connection types to the DLL ('S6' 1 type 5, JSON {me, opp}). */
  sendHud(m) {
    if (!this.dll || !this.dllSock) return;
    const body = Buffer.from(JSON.stringify(hudBody(m, this.ctype)));
    try { this.dllSock.send(Buffer.concat([Buffer.from([0x53, 0x36, 1, 5]), body]), this.dll.port, this.dll.address); } catch {}
  }

  sendPeer(m, obj) {
    if (!m.udp || !m.peerAddr) return;
    this.peerUdp(m, Buffer.from(JSON.stringify({ ...obj, matchId: m.id, from: m.me })));
  }

  /** One datagram to the linked peer, through the harness's fake network when --netsim is on (never otherwise). */
  peerUdp(m, buf) {
    const send = () => { try { if (m.udp && m.peerAddr) m.udp.send(buf, m.peerAddr.port, m.peerAddr.address); } catch {} };
    if (this.netsim) this.netsim.send(send); else send();
  }

  /** One link datagram to an address, through the harness's fake network when --netsim is on (never otherwise). */
  netUdp(m, buf, port, address) {
    const send = () => { try { m.udp?.send(buf, port, address); } catch {} };
    if (this.netsim) this.netsim.send(send); else send();
  }

  /** The series ends: someone left the after-battle menu (or Leave in the launcher), or picked Random Stage. */
  seriesEnd(m, who, reason = 'left') {
    if (this.match !== m) return;
    if (who === 'self' && m.udp) {
      // tell the opponent (three times: UDP may drop one), and close our socket only after the sends went out
      for (let i = 0; i < 3; i++) this.sendPeer(m, { t: 'leave', reason });
      const udp = m.udp; m.udp = null;
      setTimeout(() => { try { udp.close(); } catch {} }, 300);
    }
    this.log(`bridge: match ${m.id}: ${who === 'self' ? 'we' : 'the opponent'} ended the rematch series (${reason})`);
    this.toUi({ t: 'series-end', who, reason });
    const scene = this.game.lastScene ?? '';
    if (this.direct && /^VersusBattle/.test(scene)) { try { writeAtomic(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n'); } catch {} }
    this.end('rematch series over');
  }

  /** Game volume (launcher Options, 0-100): the DLL sets the game's Windows audio volume from this file. The game's music,
   *  effect and voice levels are in its save data and stay in its own options menu. */
  setGameVolume(value) {
    const v = Math.round(Number(value));
    if (!(v >= 0 && v <= 100)) return;
    try { writeAtomic(path.join(this.modDir, 'sc6hook_volume.txt'), v + String.fromCharCode(10)); } catch (e) { this.log('bridge: could not write the volume file: ' + e.message); }
  }

  /** Levels, delay and headphone 3D sound (Options > Sound) for the DLL, which applies them at once, also in a fight. */
  setSound(sound) {
    try {
      const line = writeSoundFile(this.modDir, path.join(this.uiDir ?? '', 'ears'), sound);
      if (line !== this.soundLine) { this.soundLine = line; this.log(`bridge: game sound ${line}`); }
    } catch (e) { this.log('bridge: could not write the sound file: ' + e.message); }
  }
  /** What the DLL could do with them (sound.js readSoundState), to the launcher when it changed. */
  pollSoundState() {
    const st = readSoundState(this.modDir), text = JSON.stringify(st);
    if (!st || text === this.soundStateSeen) return;
    this.soundStateSeen = text; this.toUi({ t: 'sound-state', ...st });
  }

  /** Button bindings (Options > Controls) for the DLL, which applies them in launcher fights, also a running one. */
  setBinds(binds) {
    if (!binds || typeof binds !== 'object') return;
    try {
      const line = writeBindsFile(this.modDir, binds);
      if (line !== this.bindsLine) { this.bindsLine = line; this.log(`bridge: button bindings ${line}`); }
    } catch (e) { this.log('bridge: could not write the bindings file: ' + e.message); }
  }

  /** Controllers that are not Xbox-type: what each of their buttons is, for the DLL, which reads them for the game. */
  setPads(maps, icons, seen) {
    try { if (writePadsFile(this.modDir, maps, icons, seen)) this.log('bridge: controller file written'); }
    catch (e) { this.log('bridge: could not write the controller file: ' + e.message); }
  }

  /** Background blur on/off for the mod; it applies it in the running game. */
  setGameBlur(on) {
    if (typeof on !== 'boolean') return;
    (this.gfx ??= {}).blur = on ? 1 : 0;
    this.gfxWrite();
  }

  /** Smoother motion (hook/interp.inc.c): fights drawn at the screen's rate, the fight itself stays at 60. Off = no file: that part of the DLL
   *  sleeps. The numbers are places in this game's executable (tools/interp_run.py probe finds them again). */
  setGameSmooth(on) {
    if (typeof on !== 'boolean') return;
    const f = path.join(this.modDir, 'sc6hook_interp.txt');
    try { if (on) writeAtomic(f, 'mode=blend cam=410 bones=920 bidx=944 c2w=270 dyn=85 xf=84' + String.fromCharCode(10)); else fs.rmSync(f, { force: true }); }
    catch (e) { this.log('bridge: could not write the smooth motion file: ' + e.message); }
  }

  /** The performance panel in fights (hook/perf.inc.c): its file names the numbers to show; none = no file. */
  setGamePerf(show) {
    if (!Array.isArray(show)) return;
    const f = path.join(this.modDir, 'sc6hook_perf.txt'), words = ['fps', 'ms', 'slow', 'delay'].filter(k => show.includes(k));
    try { if (words.length) writeAtomic(f, words.join(' ') + String.fromCharCode(10)); else fs.rmSync(f, { force: true }); }
    catch (e) { this.log('bridge: could not write the performance panel file: ' + e.message); }
  }

  /** Anti-aliasing: the game's own TAA or the steadier one (less shimmer, measured by the owner 2026-12-18). */
  setGameAa(mode) {
    if (mode !== 'default' && mode !== 'steady') return;
    (this.gfx ??= {}).aa = mode;
    this.gfxWrite();
  }

  /** Texture filter: trilinear, or anisotropic 2x-16x; default = what the game's Quality gives (8x at Epic). */
  setGameFilter(v) {
    if (!['default', 'trilinear', '2', '4', '8', '16'].includes(v)) return;
    (this.gfx ??= {}).filter = v;
    this.gfxWrite();
  }

  /** Fighter lighting per stage (ui/stage-light.js): { code: { fighters, stage, tint? } }, percent and the stage's colors; stages left out keep the game's own light. */
  setStageLight(stages) {
    if (!stages || typeof stages !== 'object' || Array.isArray(stages)) return;
    const ok = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    (this.gfx ??= {}).fit = Object.entries(stages).filter(([c, v]) => /^STG\d{3}(_[A-Z])*$/.test(c) && ok(v?.fighters, 0, 100) && ok(v?.stage, 100, 200))
      .map(([c, v]) => `fit ${c} ${v.fighters} ${v.stage}${v.tint === true ? ' tint' : ''}`);
    this.gfxWrite();
  }

  /** One lighting switch (LIGHT_KEYS); all off = the base game's own lighting. */
  setGameLight(key, on) {
    if (!LIGHT_KEYS.includes(key) || typeof on !== 'boolean') return;
    (this.gfx ??= {})[key] = on ? 1 : 0;
    this.gfxWrite();
  }

  /** Lighter shadows, percent; 0 = the game's own. The mod leaves it out while HDR is on. This is the launcher's value from before
   *  every screen had its own (hdr.js shade), which wins. */
  setGameShade(v) {
    if (!Number.isInteger(v) || v < 0 || v > 100) return;
    this.shadeBefore = v;                            // from before every screen had its own
    (this.gfx ??= {}).shade = this.hdrCurrent().profile.shade ?? v;
    this.gfxWrite();
  }

  /** sc6probe_gfx.txt: one "key value" line per known setting (blur, aa, scale, filter, bright, shade, LIGHT_KEYS) and one "fit stage fighters% stage% [tint]" per changed stage; the mod applies each when it changes. */
  gfxWrite() {
    const g = this.gfx ?? {}, lines = [];
    if (g.blur !== undefined) lines.push('blur ' + g.blur);
    if (g.aa) lines.push('aa ' + g.aa);
    if (g.scale) lines.push('scale ' + g.scale);
    if (g.filter) lines.push('filter ' + g.filter);
    if (g.bright !== undefined) lines.push('bright ' + g.bright);
    if (g.shade !== undefined) lines.push('shade ' + g.shade);
    for (const k of LIGHT_KEYS) if (g[k] !== undefined) lines.push(k + ' ' + g[k]);
    if (g.fit) lines.push(...g.fit);
    if (!lines.length && !g.fit) return;
    try { writeAtomic(path.join(this.modDir, 'sc6probe_gfx.txt'), lines.join(String.fromCharCode(10)) + String.fromCharCode(10)); } catch (e) { this.log('bridge: could not write the graphics file: ' + e.message); }
  }

  // ---------- the game's graphics settings (launcher Options) ----------
  sendGameSettings(applied = false) {
    try { this.toUi({ t: 'game-settings', settings: readGameSettings(this.gameSettingsFile ?? GAME_SETTINGS_FILE), applied }); }
    catch (e) { this.toUi({ t: 'game-settings', error: 'The settings file of SOULCALIBUR VI was not found (start the game once).' }); }
  }

  /** The game reads its settings when it starts and writes them when it closes: close it, write, let the watchdog start it again. */
  async applyGameSettings(s) {
    if (this.match) return this.toUi({ t: 'game-settings', error: 'Finish the match first.' });
    const file = this.gameSettingsFile ?? GAME_SETTINGS_FILE;
    try {
      readGameSettings(file);
      if (this.closeGameFn && this.gameState() !== 'missing') { this.setWindow('hide'); this.lastRelaunch = Date.now(); await this.closeGameFn(); }
      writeGameSettings(file, s);
      this.log('bridge: game settings written ' + JSON.stringify(s));
      this.lastRelaunch = 0;                       // the next game poll (state missing) starts it again with the new settings
      this.sendGameSettings(true);
    } catch (e) { this.lastRelaunch = 0; this.toUi({ t: 'game-settings', error: e.message }); }
  }

  /** Ranked match offer (hub mm.offer, relayed by the UI): our overlay in the game, over Training. The countdown runs
   *  on our own clock from the offer's length (the hub's clock may differ); the view is re-sent every 250 ms (UDP). */
  showOffer(msg) {
    this.hideOffer();
    const now = Date.now();
    // the game only shows the offer when it is on screen (Practice). Hidden on its main menu it stays behind the
    // launcher, which has its own offer box: bringing it forward put the game's menu over the launcher
    const onScreen = () => !this.windowControl || ['show', 'side', 'full'].includes(this.windowState);
    const o = this.offer = { id: msg.offerId, ov: new Offer({ now, deadline: now + (msg.ms ?? 15000), opponent: msg.opponent, ping: msg.ping, bars: msg.bars, ctypes: msg.ctypes }) };
    o.timer = setInterval(() => {
      if (this.offer !== o) return clearInterval(o.timer);
      o.ov.tick(Date.now());
      const v = o.ov.view();
      if (onScreen()) this.sendView(v);
      if (v.timer === 0) setTimeout(() => this.hideOffer(o.id), 1500);   // the hub's offer_end follows; never linger
    }, 250);
    o.timer.unref?.();
    if (onScreen()) {
      if (this.windowControl) this.setWindow('show');
      this.sendView(o.ov.view());
    }
    this.log(`bridge: match offer ${o.id} from ${msg.opponent?.username ?? '?'} (ping ${msg.ping} ms, ${msg.bars} bars)`);
  }

  hideOffer(id) {
    const o = this.offer;
    if (!o || (id && o.id !== id)) return;
    clearInterval(o.timer);
    this.offer = null;
    if (!this.match?.pb && !this.trainingMode?.menuUp) this.sendView(null);   // the Practice menu under it comes back
  }

  // ---------- Send report (pre-alpha): only the mod's own logs, only on the player's click ----------
  reportSources() {
    const logsDir = this.logsDir ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'logs');
    return { logsDir, modDir: this.modDir, ue4ssLogPath: path.join(this.modDir, '..', '..', 'UE4SS.log') };
  }

  /** What Send report would send: file names and sizes (the launcher shows this before the player confirms). */
  async reportPreview() {
    const crashes = await (this.crashInfo ?? gameCrashes)();
    const r = collectReport({ ...this.reportSources(), versions: {}, sys: {}, note: '', playerId: '', crashes });
    this.toUi({ t: 'report-preview', files: r.files.map(f => ({ name: f.name, size: f.text.length })) });
  }

  /** Collects, gzips and uploads the report to the lobby server's POST /report with the player's session token. */
  async sendReport({ note = '', playerId = '', token = '', lobby = null } = {}) {   // lobby: the server the UI is logged into
    try {
      const [sys, crashes] = await Promise.all([(this.sysInfo ?? systemInfo)(), (this.crashInfo ?? gameCrashes)()]);
      const r = collectReport({ ...this.reportSources(), versions: { launcher: VERSION, ctype: this.ctype ?? null }, sys, note, playerId, crashes });
      const origin = new URL((lobby || this.lobbyUrl).replace(/^ws/, 'http')).origin;
      const res = await fetch(origin + '/report', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/gzip' },
        body: zlib.gzipSync(Buffer.from(JSON.stringify(r))), signal: AbortSignal.timeout(20000) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'The server answered ' + res.status + '.');
      this.log('bridge: report ' + body.id + ' sent (' + r.files.length + ' files)');
      this.toUi({ t: 'report', ok: true, id: body.id });
    } catch (e) {
      this.log('bridge: report failed: ' + e.message);
      this.toUi({ t: 'report', ok: false, error: e.message });
    }
  }

  /** Ranked test link: link up with the candidate through the lobby rendezvous and ping it (probe.js). Never
   *  while a match runs. The result goes to the UI, which sends it to the hub as mm.probe_result. */
  async probe(msg) {
    const reply = r => this.toUi({ t: 'probe_result', probeId: msg.probeId, ...r });
    if (this.match || !msg.rendezvous?.host || !msg.rendezvous?.port) return reply({ failed: true });
    this.probeCtl?.cancel?.();
    const control = this.probeCtl = {};
    const r = await runProbe({ probeId: msg.probeId, me: msg.me, peerId: msg.peerId, key: msg.key, rendezvous: msg.rendezvous,
      ms: msg.ms ?? 2000, linkMs: 5000, local: { address: lanAddress() }, control });
    if (this.probeCtl === control) this.probeCtl = null;
    this.log(`bridge: test link ${msg.probeId} with ${msg.peerId}: ${r.failed ? 'failed' : `ping ${r.ping} ms, lost ${r.lost}, jitter ${r.jitter}`}`);
    reply({ ...r, ctype: this.ctype ?? null });
  }

  // ---------- UDP rendezvous + hole punch ----------
  async openUdp() {
    const m = this.match;
    const udp = dgram.createSocket('udp4');
    m.udp = udp;
    // the server's address: match.peer over UDP is only taken from there (else anyone could pick our peer)
    try { m.rendezvousAddr = (await dns.promises.lookup(m.rendezvous.host, { family: 4 })).address; }
    catch (e) { this.log(`bridge: cannot resolve ${m.rendezvous.host} (${e.code ?? e.message}); the peer comes over the lobby WebSocket only`); }
    await new Promise(res => udp.bind(0, res));
    const local = { address: lanAddress(), port: udp.address().port };
    udp.on('message', (buf, rinfo) => this.onUdp(m, buf, rinfo));
    udp.on('error', e => this.log('bridge: udp error ' + e.message));
    const hello = Buffer.from(JSON.stringify({ matchId: m.id, playerId: m.me, key: m.key, local }));
    const rv = setInterval(() => {
      if (this.match !== m || m.peer) return;
      udp.send(hello, m.rendezvous.port, m.rendezvous.host);
    }, 500);
    udp.send(hello, m.rendezvous.port, m.rendezvous.host);
    m.timers.push(rv);
    const started = Date.now();
    const watchdog = setInterval(() => {
      if (this.match !== m || m.linked) return;
      if (Date.now() - started > this.linkTimeoutMs) {
        this.log(`bridge: match ${m.id}: no link after ${Math.round(this.linkTimeoutMs / 1000)} s (${m.peer ? 'the opponent did not answer' : 'the lobby did not introduce the opponent'})`);
        this.toUi({ t: 'error', text: 'Could not reach your opponent over UDP (NAT/firewall). The match setup is still applied locally.' });
        clearInterval(watchdog);
      }
    }, 500);
    m.timers.push(watchdog);
    this.status('Looking for your opponent on the network…');
  }

  setPeer(peer, peerId) {
    const m = this.match;
    if (!m || !peer?.address || !peer?.port || m.peer) return;
    m.peer = { ...peer, id: peerId };
    this.log(`bridge: peer ${peerId} at ${peer.address}:${peer.port}${peer.local ? ` (lan ${peer.local.address}:${peer.local.port})` : ''}`);
    const targets = [peer];
    if (peer.local?.address && peer.local?.port) targets.push(peer.local);
    const punch = setInterval(() => {
      if (this.match !== m || m.linked) return;
      const pkt = Buffer.from(JSON.stringify({ t: 'punch', matchId: m.id, from: m.me, ts: Date.now() }));
      for (const tg of targets) this.netUdp(m, pkt, tg.port, tg.address);   // harness: the fake network delays the link ping too
    }, 200);
    m.timers.push(punch);
  }

  /** Once linked: from the opponent's linked address, or one it announced (public, LAN; exact port). Two players on one
   *  network can link over different paths, each then sends from an address the other did not link to. */
  fromPeer(m, rinfo) {
    if (!m.peerAddr) return false;
    return [m.peerAddr, m.peer, m.peer?.local].some(a => a && a.address === rinfo.address && a.port === rinfo.port);
  }

  onUdp(m, buf, rinfo) {
    if (this.match !== m || buf.length > 2048) return;
    if (this.fromPeer(m, rinfo)) m.lastPeerSeen = Date.now();
    if (buf.length >= 2 && buf[0] === 0x47 && buf[1] === 0x36) {
      // 'G6': the opponent's GGPO datagram; deliver it to our DLL's GGPO port from the DLL socket (its GGPO remote)
      if (this.netcode === 'ggpo' && m.linked && this.fromPeer(m, rinfo)) {
        this.dllSock.send(buf.subarray(2), this.ggpoPort, '127.0.0.1');
        this.relayed.toDll++;
      }
      return;
    }
    if (buf.length >= 4 && buf[0] === 0x53 && buf[1] === 0x36) {
      // game input from the opponent's DLL (lockstep INPUT, type 2 only: views, HUD, replay frames are ours alone):
      // only accept it from the linked peer, pass it to our DLL
      if (buf[3] === 2 && m.linked && this.fromPeer(m, rinfo) && this.dll) {
        this.dllSock.send(buf, this.dll.port, this.dll.address);
        this.relayed.toDll++;
      }
      return;
    }
    let pkt; try { pkt = JSON.parse(buf.toString()); } catch { return; }
    if (pkt.t === 'match.peer' && pkt.matchId === m.id) {
      if (rinfo.address === m.rendezvousAddr && rinfo.port === m.rendezvous?.port) this.setPeer(pkt.peer, pkt.peerId);
      return;
    }
    if (pkt.matchId !== m.id || !m.peer || pkt.from !== m.peer.id) return;
    if (pkt.t === 'punch') {                                 // answered to the peer's known IPs only (any port: NAT)
      if (![m.peer.address, m.peer.local?.address].includes(rinfo.address)) return;
      this.netUdp(m, Buffer.from(JSON.stringify({ t: 'punch-ack', matchId: m.id, from: m.me, ts: pkt.ts, ad: 1 })), rinfo.port, rinfo.address);
      return;
    }
    // everything else only from the opponent: once linked its exact addresses, before that one of its known IPs
    // (public or LAN; NAT may change the port). The match id and player ids are no secret.
    if (m.linked ? !this.fromPeer(m, rinfo)
      : ![m.peer.address, m.peer.local?.address].includes(rinfo.address)) return;
    if (pkt.t === 'ka') {                                    // keep-alive (lastPeerSeen already updated)
      if (typeof pkt.ct === 'string') m.peerCtype = pkt.ct.slice(0, 8);
      if (Array.isArray(pkt.fi)) m.peerFighters = pkt.fi.filter(x => typeof x === 'string');
      if (Array.isArray(pkt.sl)) m.peerStages = pkt.sl.filter(x => typeof x === 'string');
      return;
    }
    if (pkt.t === 'delay') return this.peerDelay(m, pkt);
    if (pkt.t === 'pb') return this.recvPb(m, pkt);
    if (pkt.t === 'sum') return this.peerSum(m, pkt);
    if (pkt.t === 'pb-ack') { if (pkt.r === m.round && pkt.seq > (m.pbAcked ?? 0)) m.pbAcked = pkt.seq; return; }
    if (pkt.t === 'leave') {
      if (!m.series) return;
      if (m.phase === 'battle' && m.pbEarly?.length) {
        // their overlay was already open: the fight is over on their side and our result is on its way. The overlay
        // messages they sent (Return to Search) end the series once it is in; a disconnect only if it never comes.
        if (!m.leaveWait) m.timers.push(m.leaveWait = setTimeout(() => { if (this.match === m && m.phase === 'battle') this.linkLost(m, 'opponent', 'left'); }, this.leaveWaitMs));
        return;
      }
      if (!(m.phase === 'menu' || m.phase === 'picked')) return this.linkLost(m, 'opponent', 'left');   // they quit a confirmed fight
      return this.seriesEnd(m, 'opponent', pkt.reason === 'timeout' ? 'timeout' : 'left');
    }
    if (pkt.t === 'punch-ack' && !m.linked) {
      m.linked = true;
      m.peerAddr = { address: rinfo.address, port: rinfo.port };
      m.lastPeerSeen = Date.now();
      const ka = setInterval(() => {
        if (this.match !== m || !m.udp) return;
        m.udp.send(Buffer.from(JSON.stringify({ t: 'ka', matchId: m.id, from: m.me, ct: this.ctype ?? '?',
          fi: ROSTER.filter(r => r.gameId !== null).map(r => r.id), sl: this.onlineStages().map(st => st.code) })), m.peerAddr.port, m.peerAddr.address);
        if (++m.kaCount % 2 === 0) this.sendHud(m);
      }, 1000);
      m.kaCount = 0;
      m.timers.push(ka);
      const ping = Date.now() - pkt.ts;
      if (m.mode === 'ranked' && this.netcode === 'ggpo' && pkt.ad === 1) this.agreeDelay(m, ping);
      else this.netplayOn(m, ping, this.fixedDelay ?? (this.netcode === 'ggpo' ? Agent.ggpoDelayFor(ping) : Agent.delayFor(ping)), false);
      return;
    }
    if (pkt.t === 'punch-ack' && m.agree?.samples) m.agree.samples.push(...pingOf(pkt.ts));
  }

  /** Switches the DLL to netplay with this input delay. locked: the same on both PCs, and it stays for the whole match. */
  netplayOn(m, ping, delay, locked) {
    const side = m.side === 2 ? 2 : 1, ggpo = this.netcode === 'ggpo';
    m.netplay = { delay, netcode: this.netcode };
    this.writeCtl(ggpo
      ? `mode=ggpo side=${side} gport=${this.ggpoPort} gremote=${this.dllPort} gdelay=${delay} gpdelay=${delay} gsums=1${locked ? '' : ' ' + GGPO_ADAPT}${m.spec ? ' gspec=1' : ''} timeout=5000 mid=${m.id}\n`
      : `mode=netplay side=${side} delay=${delay} bridge=${this.dllPort} timeout=5000\n`);
    this.log(`bridge: linked with ${m.peer.id} via ${m.peerAddr.address}:${m.peerAddr.port}, ping ${ping} ms; ${ggpo ? 'GGPO rollback' : 'netplay'} on (side ${m.side}, delay ${delay} frames${locked ? ', agreed and locked' : ''})`);
    this.toUi({ t: 'linked', ping, delay });
  }

  /** Ranked: neither player may have less input delay than the other. Each PC measures the link (the median of a few
   *  pings: one slow answer must not count for a whole match), tells the other, and both take the step for the higher
   *  value. Sent until the other PC says it has it, so a lost packet cannot leave the two with different delays. */
  agreeDelay(m, first) {
    const a = m.agree = { theirs: m.agree?.theirs, samples: Number.isFinite(first) && first >= 0 ? [first] : [] };
    const t0 = Date.now();
    let asked = 0;
    const tick = setInterval(() => {
      if (this.match !== m || !m.udp) return clearInterval(tick);
      if (Date.now() - t0 > this.linkTimeoutMs) {            // like a link that never came: say so, the lobby ends the match
        clearInterval(tick);
        if (a.done) return;                                  // only their "got it" is missing: the fight is on
        this.log(`bridge: match ${m.id}: no input delay agreed after ${Math.round(this.linkTimeoutMs / 1000)} s (the opponent did not answer)`);
        this.toUi({ t: 'error', text: 'Your opponent\'s launcher stopped answering before the fight. The match cannot start.' });
        return;
      }
      if (a.mine === undefined) {
        if (asked < AGREE_PINGS || !a.samples.length) {
          asked++;
          this.netUdp(m, Buffer.from(JSON.stringify({ t: 'punch', matchId: m.id, from: m.me, ts: Date.now() })), m.peerAddr.port, m.peerAddr.address);
        }
        if (a.samples.length <= AGREE_PINGS && Date.now() - t0 < AGREE_MS) return;
        if (!a.samples.length) return;
        a.mine = a.samples.sort((x, y) => x - y)[a.samples.length >> 1];
        a.samples = null;
      }
      if (a.done && a.acked) return clearInterval(tick);
      this.sendDelay(m);
      this.settleDelay(m);
    }, 60);
    m.timers.push(tick);
  }

  sendDelay(m) {
    const a = m.agree;
    this.netUdp(m, Buffer.from(JSON.stringify({ t: 'delay', matchId: m.id, from: m.me, ping: a.mine, got: a.theirs !== undefined })), m.peerAddr.port, m.peerAddr.address);
  }

  settleDelay(m) {
    const a = m.agree;
    if (a.done || a.mine === undefined || a.theirs === undefined) return;
    a.done = true;
    this.netplayOn(m, a.mine, Agent.ggpoDelayFor(Math.max(a.mine, a.theirs)), true);
  }

  /** The opponent's ping reading. It can come before our own link is up. */
  peerDelay(m, pkt) {
    if (m.mode !== 'ranked' || !Number.isFinite(pkt.ping) || pkt.ping < 0) return;
    const a = m.agree ??= {};
    a.theirs ??= pkt.ping;                                   // the first one counts: it is what they use themselves
    if (pkt.got) a.acked = true;
    if (!m.linked || a.mine === undefined) return;
    this.settleDelay(m);
    if (!pkt.got) this.sendDelay(m);
  }
}

// HDR output and the game's screen (hdr-agent.js)
Object.assign(Agent.prototype, hdrMethods, barsMethods, ringEdgeMethods, clawMethods, creatorMethods, downloadMethods, practiceMethods, commentaryMethods);

// ---------- CLI ----------
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const modDir = process.env.SC6_MOD_DIR ?? DEFAULT_MOD_DIR;
  const agent = new Agent({
    modDir,
    wsPort: Number(process.env.SC6_BRIDGE_PORT ?? 7462),
    dllPort: Number(process.env.SC6_DLL_PORT ?? 7471),
    fixedDelay: process.env.SC6_DELAY ? Number(process.env.SC6_DELAY) : null,
    netcode: process.env.SC6_NETCODE === 'ggpo' ? 'ggpo' : 'lockstep',
    ggpoPort: Number(process.env.SC6_GGPO_PORT ?? 7472),
    obsPort: Number(process.env.SC6_OBS_PORT ?? 7463),     // the Conventus OBS plugin (commentary)
    direct: process.env.SC6_DIRECT !== '0',                 // straight into the battle (SC6_DIRECT=0: use the menus)
    launch: process.env.SC6_AUTOLAUNCH === '1' ? launchGame : null,
  });
  agent.listen().catch(e => { console.error('bridge: ' + e.message); process.exit(1); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => agent.close().then(() => process.exit(0)));
}
