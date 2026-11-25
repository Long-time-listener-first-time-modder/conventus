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
import path from 'node:path';
import dgram from 'node:dgram';
import http from 'node:http';
import os from 'node:os';
import { execFile, execFileSync, spawn as spawnChild } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { GRID, DEFAULT_PORTRAITS_DIR, DEFAULT_SCREENSHOT_DIR, cropPortraits as realCrop } from './portraits.js';
import { ROSTER } from '../../server/src/roster.js';

const STYLE_BY_CHAR = new Map(ROSTER.filter(c => Number.isInteger(c.gameId)).map(c => [c.id, c.gameId]));

export const DEFAULT_MOD_DIR = 'E:\\Game Libraries\\SteamLibrary\\steamapps\\common\\SoulcaliburVI\\SoulcaliburVI\\Binaries\\Win64\\ue4ss\\Mods\\SC6NetplayProbe';

/** Server seeds are uint32; the game's RandomSeed is int32. */
export function toInt32(n) { return (Number(n) | 0); }

export function styleFor(charId) {
  const s = STYLE_BY_CHAR.get(charId);
  if (s === undefined) throw new Error(`no fight style for character "${charId}"`);
  return s;
}

export function overrideText(start) {
  const left = start.players.find(p => p.side === 1);
  const right = start.players.find(p => p.side === 2);
  if (!left || !right) throw new Error('start needs players on side 1 and 2');
  return `left=${styleFor(left.char)}\nright=${styleFor(right.char)}\nseed=${toInt32(start.seed)}\n`;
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

/** Battle setting for the direct start: the recorded template with the match's stage (StageCode like "STG018"). */
export function directSetting(start, template = fs.readFileSync(DIRECT_TEMPLATE, 'utf8')) {
  const o = JSON.parse(template);
  if (typeof start.stage === 'string' && /^STG\d{3}$/.test(start.stage)) o.StageSetting.StageCode = start.stage;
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
export async function launchGame(log = console.log, { isRunning = async () => !!(await gameProcess()), spawn = spawnChild } = {}) {
  if (await isRunning()) { log('bridge: game already running - it will start the match from its title / main menu'); return false; }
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
  return 'busy';                       // another game mode (training, creation, ...): the player must return to the menu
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

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function writeAtomic(file, text) {
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}

export class Agent {
  constructor({ modDir = DEFAULT_MOD_DIR, wsPort = 7462, wsHost = '127.0.0.1', pollMs = 250, linkTimeoutMs = 20000,
                dllPort = 7471, fixedDelay = null, netcode = 'lockstep', ggpoPort = 7472, log = console.log,
                direct = false, launch = null, uiDir = null, lobbyUrl = 'ws://localhost:7460/ws', gameProcess: gp = null,
                gamePollMs = 1000, windowControl = false, spawnPractice = null, relaunchDebounceMs = 60000,
                startTimeoutMs = 120000, onQuit = null, onBootCover = null, linkLostMs = 6000, portraitsDir = DEFAULT_PORTRAITS_DIR,
                screenshotDir = DEFAULT_SCREENSHOT_DIR, cropPortraits = realCrop, portraitDelayMs = 3000 } = {}) {
    // launcher: uiDir = serve the launcher UI (+ /config.json) on the WebSocket port; gameProcess = poll the game and the
    // mod's scene file for the game state; windowControl = keep the game window hidden except during a battle;
    // spawnPractice = start the scripted test opponent for practice matches
    // relaunchDebounceMs: a game that disappears is restarted (parked) at most this often; startTimeoutMs: a match whose
    // game never reaches the Versus setup scene is ended with an error
    Object.assign(this, { uiDir, lobbyUrl, gameProcessFn: gp, gamePollMs, windowControl, spawnPractice, relaunchDebounceMs, startTimeoutMs, onQuit, onBootCover, linkLostMs });
    this.game = { state: null, scene: null };
    this.windowState = null; this.lastRelaunch = 0;
    // portraits from the player's own game: only after the player agreed in the launcher ({t:'portraits', allow})
    Object.assign(this, { portraitsDir, screenshotDir, cropPortraits, portraitDelayMs, portraitsAllowed: false, portraitJob: null });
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
  get resultPath() { return path.join(this.modDir, 'result.txt'); }
  get ctlPath() { return path.join(this.modDir, 'sc6hook_ctl.txt'); }
  get directPath() { return path.join(this.modDir, 'sc6probe_direct.txt'); }
  get directSettingPath() { return path.join(this.modDir, 'direct_versus.json'); }
  get scenePath() { return path.join(this.modDir, 'sc6probe_scene.txt'); }
  get windowPath() { return path.join(this.modDir, 'sc6hook_window.txt'); }

  /** Game window (sc6hook.dll applies it): 'hide' | 'show'. Only in launcher mode (windowControl). */
  // The DLL treats a 'hide' file older than a few seconds as stale and shows the window again, so the bridge rewrites
  // it on every game poll (heartbeat) and removes it on close: a game started later without the launcher is never hidden.
  setWindow(state) {
    if (!this.windowControl) return;
    this.windowState = state;
    try { writeAtomic(this.windowPath, state); } catch (e) { this.log('bridge: could not write the window file: ' + e.message); }
  }

  /** Start the game (parked on its main menu) through `launch`; at most once per relaunchDebounceMs. */
  async relaunchGame() {
    if (!this.launch || Date.now() - this.lastRelaunch < this.relaunchDebounceMs) return false;
    this.lastRelaunch = Date.now();
    if (!fs.existsSync(this.modDir)) return false;
    try { writeAtomic(path.join(this.modDir, 'sc6probe_park.txt'), 'park\n'); } catch {}
    await this.launch(this.log);
    return true;
  }

  gameState() { return this.game.state ?? 'missing'; }

  /** Poll: game process + the mod's scene file (ignored if older than the game process) -> game state, battle start. */
  async pollGame() {
    let proc = null; try { proc = await this.gameProcessFn(); } catch {}
    let scene = null;
    if (proc) {
      try {
        const st = fs.statSync(this.scenePath);
        if (st.mtimeMs >= proc.startMs - 1000) scene = fs.readFileSync(this.scenePath, 'utf8').trim();
      } catch {}
    }
    const state = proc ? stateForScene(scene) : 'missing';
    this.game.scene = scene;
    const m = this.match;
    const stateChanged = state !== this.game.state, sceneChanged = scene !== this.game.lastScene;
    this.game.lastScene = scene;
    // the launcher's boot progress follows the scenes (launching -> engine -> logos -> title -> main menu)
    if (stateChanged || sceneChanged) this.toUi(this.gameMessage(state, scene));
    if (stateChanged) {
      this.game.state = state;
      // while the game starts, the launcher window covers it (the game shows its window a moment before its mod loads)
      try { this.onBootCover?.(state === 'starting' || (state === 'missing' && Date.now() - this.lastRelaunch < 90000)); } catch {}
      if (this.windowControl && !m && state === 'busy') this.setWindow('show');     // let the player get back to the menu
      if (this.windowControl && !m && !this.trainingMode && state === 'ready' && this.windowState === 'show') this.setWindow('hide');
      if (state === 'ready') this.silentPortraits();
    }
    const t = this.trainingMode;
    if (t?.silent && state === 'training' && !t.open) {
      // silent portrait capture during boot: the game stays hidden and muted, then goes back to its main menu
      t.open = true; clearTimeout(t.timer);
      this.capturePortraits(() => { try { writeAtomic(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n'); } catch {} });
    } else if (t?.silent && t.open && state === 'ready') {
      this.trainingMode = null;
      this.toUi({ t: 'boot', step: 'done' });
    } else if (t && state === 'training' && !t.open) {
      t.open = true; clearTimeout(t.timer);
      this.setWindow('show');
      this.capturePortraits();
      this.toUi({ t: 'training', state: 'open' });
    } else if (t?.open && state === 'ready') {
      this.trainingMode = null;
      this.setWindow('hide');
      this.toUi({ t: 'training', state: 'ended' });
      this.log('bridge: Training mode closed - back to the launcher');
    } else if (t?.open && state === 'missing') { this.trainingMode = null; this.toUi({ t: 'training', state: 'ended' }); }
    if (this.windowControl && this.windowState) this.setWindow(this.windowState);     // heartbeat
    if (state === 'missing' && this.windowControl) await this.relaunchGame();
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

  serveUi(req, res) {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/portraits/index.json') {      // which portraits this PC has (for the launcher's background)
      let ids = []; try { ids = fs.readdirSync(this.portraitsDir).map(f => f.match(/^([a-z0-9]+)_icon\.png$/)?.[1]).filter(Boolean); } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(ids));
    }
    const pm = url.pathname.match(/^\/portraits\/([a-z0-9]+_icon\.png)$/);
    if (pm) {
      return fs.readFile(path.join(this.portraitsDir, pm[1]), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); res.end(data);
      });
    }
    if (url.pathname.startsWith('/portraits/')) { res.writeHead(404); return res.end(); }
    if (url.pathname === '/config.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ lobby: this.lobbyUrl, launcher: true, modDir: this.modDir, modDirOk: fs.existsSync(this.modDir) }));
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

  /** Frames of input delay for a measured round-trip time: one-way latency + 10 ms margin, at 60 fps, 2..8. */
  static delayFor(pingMs) {
    const d = Math.ceil((pingMs / 2 + 10) / (1000 / 60));
    return Math.min(8, Math.max(2, d));
  }

  /** GGPO local frame delay: rollback hides the rest of the latency; a frame or two of delay keeps rollbacks short. */
  static ggpoDelayFor(pingMs) {
    return pingMs <= 60 ? 1 : pingMs <= 140 ? 2 : 3;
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
          m.udp.send(Buffer.concat([G6, buf]), m.peerAddr.port, m.peerAddr.address);
          this.relayed.toPeer++;
        }
        return;
      }
      if (buf.length < 4 || buf[0] !== 0x53 || buf[1] !== 0x36 || buf[2] !== 1) return;   // 'S6' v1
      if (!this.dll || this.dll.port !== rinfo.port) this.log(`bridge: game DLL connected (127.0.0.1:${rinfo.port})`);
      this.dll = { address: rinfo.address, port: rinfo.port };
      if (buf[3] !== 2) return;                                                         // HELLO
      const m = this.match;
      if (m?.linked && m.peerAddr && m.udp) {
        m.udp.send(buf, m.peerAddr.port, m.peerAddr.address);
        this.relayed.toPeer++;
      }
    });
    s.on('error', e => this.log('bridge: DLL socket error ' + e.message));
    await new Promise((res, rej) => { s.once('error', rej); s.bind(this.dllPort, '127.0.0.1', () => { s.off('error', rej); res(); }); });
    this.dllPort = s.address().port;
  }

  async listen() {
    if (this.uiDir) {
      // launcher: the UI and the WebSocket share one port
      this.http = http.createServer((req, res) => this.serveUi(req, res));
      await new Promise((res, rej) => { this.http.once('error', rej); this.http.listen(this.wsPort, this.wsHost, () => { this.http.off('error', rej); res(); }); });
      // only the launcher page itself may drive the bridge (any open website could reach ws://127.0.0.1 otherwise)
      const own = () => [`http://127.0.0.1:${this.wsPort}`, `http://localhost:${this.wsPort}`];
      this.wss = new WebSocketServer({ server: this.http, verifyClient: ({ origin }) => !origin || own().includes(origin) });
      this.wsPort = this.http.address().port;
    } else {
      this.wss = new WebSocketServer({ host: this.wsHost, port: this.wsPort });
      await new Promise((res, rej) => { this.wss.once('listening', res); this.wss.once('error', rej); });
      this.wsPort = this.wss.address().port;
    }
    if (this.gameProcessFn) {
      let busy = false;
      this.gameTimer = setInterval(() => { if (busy) return; busy = true; this.pollGame().finally(() => { busy = false; }); }, this.gamePollMs);
    }
    this.wss.on('connection', ws => {
      if (this.ui && this.ui.readyState === this.ui.OPEN) this.ui.close(4000, 'replaced by a newer UI connection');
      this.ui = ws;
      if (this.game.state) ws.send(JSON.stringify(this.gameMessage()));
      ws.on('message', data => {
        let msg; try { msg = JSON.parse(data.toString()); } catch { return; }
        this.onUi(msg).catch(e => this.toUi({ t: 'error', text: e.message }));
      });
      ws.on('close', () => { if (this.ui === ws) this.ui = null; });
    });
    await this.openDllSocket();
    this.writeCtl('mode=off\n');
    this.log(`bridge: UI socket ws://${this.wsHost}:${this.wsPort}, game DLL socket udp 127.0.0.1:${this.dllPort}, mod folder ${this.modDir}`);
    return this;
  }

  toUi(obj) { if (this.ui && this.ui.readyState === this.ui.OPEN) this.ui.send(JSON.stringify(obj)); }
  status(text) { this.log('bridge: ' + text); this.toUi({ t: 'status', text }); }

  async onUi(msg) {
    if (msg.t === 'start') return this.start(msg);
    if (msg.t === 'peer') return this.setPeer(msg.peer, msg.peerId);
    if (msg.t === 'end') return this.end('ended by UI');
    if (msg.t === 'practice') return this.practice(msg);
    if (msg.t === 'training') return this.openTraining();
    if (msg.t === 'portraits') return this.setPortraitsAllowed(msg.allow === true);
    if (msg.t === 'quit' && this.uiDir && this.onQuit) { this.end('launcher exit'); return this.onQuit(); }   // launcher menu: Exit
    if (msg.t === 'window' && (msg.state === 'show' || msg.state === 'hide')) return this.setWindow(msg.state);
  }

  /** Launcher Practice: the game's own Training mode. The mod goes main menu -> training (the game's training character
   *  select); the game window comes forward there and the launcher comes back when the game returns to its main menu. */
  async openTraining() {
    const st = this.gameState();
    if (st !== 'ready') throw new Error(st === 'missing' ? 'SOULCALIBUR VI is not running yet. The launcher is starting it; try again in a minute.'
      : 'SOULCALIBUR VI must be on its main menu first.');
    this.end('training');
    writeAtomic(path.join(this.modDir, 'sc6probe_training.txt'), 'training\n');
    this.trainingMode = { since: Date.now(), open: false };
    const t = this.trainingMode;
    t.timer = setTimeout(() => {
      if (this.trainingMode !== t || t.open) return;
      this.trainingMode = null;
      try { fs.rmSync(path.join(this.modDir, 'sc6probe_training.txt'), { force: true }); } catch {}
      this.toUi({ t: 'error', text: 'The game did not open Training mode. Check that SOULCALIBUR VI is on its main menu, then try again.' });
    }, this.startTimeoutMs);
    this.log("bridge: opening the game's Training mode");
  }

  // ---------- fighter portraits from the player's own game ----------
  havePortraits() {
    return GRID.every(t => fs.existsSync(path.join(this.portraitsDir, `${t.id}_icon.png`)));
  }

  gameMessage(state = this.gameState(), scene = this.game.lastScene ?? null) {
    return { t: 'game', state, scene, launching: state === 'missing' && Date.now() - this.lastRelaunch < 90000,
             portraits: this.trainingMode?.silent ? 'capturing' : undefined };
  }

  /** First boot after the player agreed to portraits and none exist yet: take them while the game is still hidden. */
  silentPortraits() {
    if (!this.portraitsAllowed || this.silentTried || this.match || this.trainingMode || this.portraitJob) return;
    if (this.game.state !== 'ready' || this.havePortraits()) return;
    this.silentTried = true;
    writeAtomic(path.join(this.modDir, 'sc6probe_training.txt'), 'training\n');
    const t = this.trainingMode = { since: Date.now(), open: false, silent: true };
    t.timer = setTimeout(() => {
      if (this.trainingMode !== t || t.open) return;
      this.trainingMode = null;
      try { fs.rmSync(path.join(this.modDir, 'sc6probe_training.txt'), { force: true }); } catch {}
      this.toUi({ t: 'boot', step: 'done' });
    }, this.startTimeoutMs);
    this.log('bridge: taking fighter portraits from the game (hidden)');
    this.toUi({ t: 'boot', step: 'portraits' });
  }

  setPortraitsAllowed(allow) {
    this.portraitsAllowed = allow;
    if (allow) { this.silentPortraits(); return; }
    // the player said no: remove portraits captured earlier
    try { for (const f of fs.readdirSync(this.portraitsDir)) if (/^[a-z0-9]+_icon\.png$/.test(f)) fs.rmSync(path.join(this.portraitsDir, f), { force: true }); } catch {}
  }

  /** At the game's character select (Training): the game takes its own screenshot (mod: sc6probe_shot.txt -> UE4 "shot
   *  showui"); the new file in its Screenshots folder is cropped into portraits and deleted. */
  capturePortraits(onDone = null) {
    if (this.portraitJob || !this.portraitsAllowed || this.havePortraits()) { onDone?.(); return; }
    const job = this.portraitJob = { timers: [] };
    const finish = msg => { for (const t of job.timers) clearTimeout(t); this.portraitJob = null; if (msg) this.toUi(msg); onDone?.(); };
    job.timers.push(setTimeout(() => {
      if (this.game.state !== 'training') return finish();
      const since = Date.now() - 1000;
      let before = new Set(); try { before = new Set(fs.readdirSync(this.screenshotDir)); } catch {}
      writeAtomic(path.join(this.modDir, 'sc6probe_shot.txt'), 'shot\n');
      const deadline = Date.now() + 20000;
      const look = async () => {
        let found = null;
        try {
          for (const f of fs.readdirSync(this.screenshotDir)) {
            const full = path.join(this.screenshotDir, f);
            if (/\.png$/i.test(f) && !before.has(f) && fs.statSync(full).mtimeMs >= since) found = full;
          }
        } catch {}
        if (found) {
          await new Promise(r => setTimeout(r, 500));              // let the game finish writing the file
          try {
            const r = await this.cropPortraits(found, this.portraitsDir);
            this.log(`bridge: portraits captured from the game (${r.saved.length}, rejected ${r.rejected.length}); screenshot deleted`);
            return finish({ t: 'portraits', state: 'captured', saved: r.saved, rejected: r.rejected });
          } catch (e) {
            try { fs.rmSync(found, { force: true }); } catch {}
            return finish({ t: 'portraits', state: 'failed', text: e.message });
          }
        }
        if (Date.now() > deadline) return finish({ t: 'portraits', state: 'failed', text: 'the game did not save a screenshot' });
        job.timers.push(setTimeout(look, 250));
      };
      look();
    }, this.portraitDelayMs));
  }

  /** Practice vs the scripted test opponent (no lobby server): side 1 = you, side 2 = test_ggpo peer via netrelay. */
  async practice({ char, opp, stage } = {}) {
    if (!this.spawnPractice) throw new Error('practice is not available (no test opponent configured)');
    const seed = Math.floor(Math.random() * 0x7fffffff);
    await this.start({ t: 'start', matchId: 'practice', key: 'practice', me: 'you', side: 1, seed, stage,
      players: [{ id: 'you', side: 1, char }, { id: 'test', side: 2, char: opp }] });
    const m = this.match;
    m.practice = this.spawnPractice({ log: this.log });
    m.netplay = { delay: 1, netcode: 'ggpo' };
    this.writeCtl('mode=ggpo side=1 gport=7591 gremote=7581 gdelay=1 gpdelay=1 timeout=8000\n');
    this.status('Practice vs the test opponent: the game goes straight into the battle.');
  }

  // ---------- match lifecycle ----------
  async start(msg) {
    if (!msg.matchId || !msg.key || !msg.me || !Array.isArray(msg.players)) throw new Error('bad start message');
    this.end('new match');
    if (!fs.existsSync(this.modDir)) throw new Error(`SC6 Netplay mod folder not found: ${this.modDir}`);
    const text = overrideText(msg);
    writeAtomic(this.overridePath, text);
    this.match = {
      id: msg.matchId, key: msg.key, me: msg.me, side: msg.side, startedSec: Math.floor(Date.now() / 1000),
      rendezvous: msg.rendezvous, peer: null, linked: false, reported: false, timers: [],
    };
    const lr = text.trim().replace(/\n/g, ' ');
    this.match.startedMs = Date.now();
    this.match.sawGame = !!this.game.state && this.game.state !== 'missing';
    this.watchResult();
    this.watchLink();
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
      writeAtomic(this.directSettingPath, directSetting(msg));
      writeAtomic(this.directPath, `match=${msg.matchId}\n`);
      this.status(`Characters and seed set (${lr}); the game goes straight into the battle.`);
      if (this.launch) await this.launch(this.log);
    } else {
      this.status(`Characters and seed set in the game (${lr}). Start Versus with BOTH players set to human.`);
    }
    if (msg.rendezvous?.host && msg.rendezvous?.port) await this.openUdp();
  }

  end(reason) {
    const m = this.match;
    if (!m) return;
    for (const t of m.timers) { clearInterval(t); clearTimeout(t); }
    try { m.udp?.close(); } catch {}
    try { fs.rmSync(this.overridePath, { force: true }); } catch {}
    try { fs.rmSync(this.directPath, { force: true }); } catch {}     // a match the game never picked up
    if (m.netplay) this.writeCtl('mode=off\n');
    try { m.practice?.kill(); } catch {}
    this.setWindow('hide');
    this.match = null;
    this.log(`bridge: match ${m.id} closed (${reason}); override removed${m.netplay ? ', netplay off' : ''}`);
  }

  async close() {
    this.end('agent closing');
    try { this.dllSock?.close(); } catch {}
    clearInterval(this.gameTimer);
    if (this.windowControl) { try { fs.rmSync(this.windowPath, { force: true }); } catch {} }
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

  linkLost(m, who, reason) {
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
      const winnerSide = r.winnerIndex + 1;
      this.log(`bridge: result for match ${m.id}: side ${winnerSide} won`);
      this.toUi({ t: 'result', winnerSide });
      this.end('result reported');
    }, this.pollMs);
    m.timers.push(t);
  }

  // ---------- UDP rendezvous + hole punch ----------
  async openUdp() {
    const m = this.match;
    const udp = dgram.createSocket('udp4');
    m.udp = udp;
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
      for (const tg of targets) m.udp?.send(pkt, tg.port, tg.address);
    }, 200);
    m.timers.push(punch);
  }

  onUdp(m, buf, rinfo) {
    if (this.match !== m || buf.length > 2048) return;
    if (m.peerAddr && rinfo.address === m.peerAddr.address && rinfo.port === m.peerAddr.port) m.lastPeerSeen = Date.now();
    if (buf.length >= 2 && buf[0] === 0x47 && buf[1] === 0x36) {
      // 'G6': the opponent's GGPO datagram; deliver it to our DLL's GGPO port from the DLL socket (its GGPO remote)
      if (this.netcode === 'ggpo' && m.linked && m.peerAddr && rinfo.address === m.peerAddr.address && rinfo.port === m.peerAddr.port) {
        this.dllSock.send(buf.subarray(2), this.ggpoPort, '127.0.0.1');
        this.relayed.toDll++;
      }
      return;
    }
    if (buf.length >= 4 && buf[0] === 0x53 && buf[1] === 0x36) {
      // game input from the opponent's DLL: only accept it from the linked peer, pass it to our DLL
      if (m.linked && m.peerAddr && rinfo.address === m.peerAddr.address && rinfo.port === m.peerAddr.port && this.dll) {
        this.dllSock.send(buf, this.dll.port, this.dll.address);
        this.relayed.toDll++;
      }
      return;
    }
    let pkt; try { pkt = JSON.parse(buf.toString()); } catch { return; }
    if (pkt.t === 'match.peer' && pkt.matchId === m.id) return this.setPeer(pkt.peer, pkt.peerId);
    if (pkt.matchId !== m.id || !m.peer || pkt.from !== m.peer.id) return;
    if (pkt.t === 'ka') return;                              // keep-alive (lastPeerSeen already updated)
    if (pkt.t === 'punch') {
      m.udp.send(Buffer.from(JSON.stringify({ t: 'punch-ack', matchId: m.id, from: m.me, ts: pkt.ts })), rinfo.port, rinfo.address);
    } else if (pkt.t === 'punch-ack' && !m.linked) {
      m.linked = true;
      m.peerAddr = { address: rinfo.address, port: rinfo.port };
      m.lastPeerSeen = Date.now();
      const ka = setInterval(() => {
        if (this.match !== m || !m.udp) return;
        m.udp.send(Buffer.from(JSON.stringify({ t: 'ka', matchId: m.id, from: m.me })), m.peerAddr.port, m.peerAddr.address);
      }, 1000);
      m.timers.push(ka);
      const ping = Date.now() - pkt.ts;
      const side = m.side === 2 ? 2 : 1;
      const ggpo = this.netcode === 'ggpo';
      const delay = this.fixedDelay ?? (ggpo ? Agent.ggpoDelayFor(ping) : Agent.delayFor(ping));
      m.netplay = { delay, netcode: this.netcode };
      this.writeCtl(ggpo
        ? `mode=ggpo side=${side} gport=${this.ggpoPort} gremote=${this.dllPort} gdelay=${delay} gpdelay=${delay} timeout=5000\n`
        : `mode=netplay side=${side} delay=${delay} bridge=${this.dllPort} timeout=5000\n`);
      this.log(`bridge: linked with ${m.peer.id} via ${rinfo.address}:${rinfo.port}, ping ${ping} ms; ${ggpo ? 'GGPO rollback' : 'netplay'} on (side ${m.side}, delay ${delay} frames)`);
      this.toUi({ t: 'linked', ping, delay });
    }
  }
}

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
    direct: process.env.SC6_DIRECT !== '0',                 // straight into the battle (SC6_DIRECT=0: use the menus)
    launch: process.env.SC6_AUTOLAUNCH === '1' ? launchGame : null,
  });
  agent.listen().catch(e => { console.error('bridge: ' + e.message); process.exit(1); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => agent.close().then(() => process.exit(0)));
}
