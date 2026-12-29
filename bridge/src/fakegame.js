// SPDX-License-Identifier: MIT
// FakeGame: stands in for SOULCALIBUR VI + the mod + sc6hook.dll on a simulated "opponent PC", so two launchers can play
// a match on one machine (one real game, one fake). It speaks the same files as the real mod/DLL in its mod folder:
//   sc6probe_direct.txt (consumed) -> sc6probe_scene.txt: VersusBattleSetupScene_C_n, then VersusBattleScene_C_n
//   sc6hook_ctl.txt mode=ggpo side=S gport=G gremote=R gdelay=D -> hook/out/test_ggpo.exe peer S G R <secs> D
//     (the scripted GGPO peer sits exactly where the DLL's GGPO session would: UDP G, remote = the bridge's DLL socket)
//   mode=off -> peer stopped
//   result: copied from the real game's result.txt (resultFrom) when it changes, so both PCs report the same winner
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './practice.js';

export function spawnTestPeer(args) {
  const p = spawn(path.join(ROOT, 'hook', 'out', 'test_ggpo.exe'), args, { stdio: 'ignore', windowsHide: true });
  p.on('error', e => console.error(`fake game: scripted peer did not start (${e.message}) - build it with hook\\build.bat`));
  const exited = new Promise(r => { p.on('exit', r); p.on('error', r); });
  return { exited, kill() { try { p.kill(); } catch {} } };
}

// what a fresh SOULCALIBUR VI install writes (CRLF, as the game does): 1920x1080 borderless, epic quality
export const FAKE_GAME_SETTINGS = ['[/Script/Engine.GameUserSettings]', 'bUseVSync=False', 'ResolutionSizeX=1920', 'ResolutionSizeY=1080',
  'FullscreenMode=1', 'LastConfirmedFullscreenMode=1', 'PreferredFullscreenMode=1', 'FrameRateLimit=60.000000', '', '[ScalabilityGroups]',
  'sg.ViewDistanceQuality=3', 'sg.AntiAliasingQuality=3', 'sg.ShadowQuality=3', 'sg.PostProcessQuality=3', 'sg.TextureQuality=3',
  'sg.EffectsQuality=3', 'sg.FoliageQuality=3', ''].join('\r\n');

export class FakeGame {
  constructor({ modDir, spawnPeer = spawnTestPeer, resultFrom = null, pollMs = 250, setupMs = 3000, battleMs = 8000,
                peerSeconds = 900, log = console.log } = {}) {
    Object.assign(this, { modDir, spawnPeer, resultFrom, pollMs, setupMs, battleMs, peerSeconds, log });
    this.startMs = 0; this.matches = 0; this.peer = null; this.peerGen = 0; this.stopped = false; this.ctl = ''; this.timers = []; this.lastResult = null;
  }

  file(n) { return path.join(this.modDir, n); }

  /** The game's settings files for this stand-in PC (Engine.ini, GameUserSettings.ini) and the launcher's hdr.json,
   *  kept in a 'settings' folder of its own mod folder, so a fake-game launcher never writes the real PC's files.
   *  Made on the first call: an empty Engine.ini and a small GameUserSettings.ini, so Options and HDR have a file. */
  settingsFiles() {
    const dir = path.join(this.modDir, 'settings');
    const files = { hdrFile: path.join(dir, 'hdr.json'), engineIniFile: path.join(dir, 'Engine.ini'), gameSettingsFile: path.join(dir, 'GameUserSettings.ini') };
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(files.engineIniFile)) fs.writeFileSync(files.engineIniFile, '');
    if (!fs.existsSync(files.gameSettingsFile)) fs.writeFileSync(files.gameSettingsFile, FAKE_GAME_SETTINGS);
    return files;
  }
  scene(name) { fs.writeFileSync(this.file('sc6probe_scene.txt.tmp'), name); fs.renameSync(this.file('sc6probe_scene.txt.tmp'), this.file('sc6probe_scene.txt')); }
  async process() { return this.startMs ? { pid: process.pid, startMs: this.startMs } : null; }

  start() {
    fs.mkdirSync(this.modDir, { recursive: true });
    this.startMs = Date.now() - 1000;
    this.scene('MainMenuScene_C_0');
    try { this.lastResult = fs.readFileSync(this.resultFrom, 'utf8'); } catch { this.lastResult = null; }
    this.timer = setInterval(() => this.poll(), this.pollMs);
    this.log('fakegame: parked on the main menu');
  }

  stop() {
    this.stopped = true; clearInterval(this.timer);
    for (const t of this.timers) clearTimeout(t);
    this.peer?.kill(); this.peer = null;
  }

  poll() {
    if (fs.existsSync(this.file('sc6probe_direct.txt'))) {
      try { fs.rmSync(this.file('sc6probe_direct.txt')); } catch {}
      const n = this.matches++;
      this.log(`fakegame: direct match ${n}`);
      this.timers.push(setTimeout(() => this.scene(`VersusBattleSetupScene_C_${n}`), this.setupMs));
      this.timers.push(setTimeout(() => this.scene(`VersusBattleScene_C_${n}`), this.setupMs + this.battleMs));
    }
    let ctl = ''; try { ctl = fs.readFileSync(this.file('sc6hook_ctl.txt'), 'utf8').trim(); } catch {}
    if (ctl !== this.ctl) {
      this.ctl = ctl;
      const m = ctl.match(/^mode=ggpo side=(\d) gport=(\d+) gremote=(\d+) gdelay=(\d+)/);
      const old = this.peer, gen = ++this.peerGen; old?.kill(); this.peer = null;
      if (m) (old?.exited ?? Promise.resolve()).then(() => {   // the old peer must free its exclusively bound UDP port first
        if (gen !== this.peerGen || this.stopped) return;
        this.peer = this.spawnPeer(['peer', m[1], m[2], m[3], String(this.peerSeconds), m[4], ...(process.env.SC6_PEER_CHASE === '1' ? ['chase'] : [])]);
        this.log(`fakegame: scripted GGPO peer as side ${m[1]} on UDP ${m[2]} -> ${m[3]}`);
      });
    }
    if (this.resultFrom) {
      let r = null; try { r = fs.readFileSync(this.resultFrom, 'utf8'); } catch {}
      if (r && r !== this.lastResult) {
        this.lastResult = r;
        fs.writeFileSync(this.file('result.txt'), r);
        this.log('fakegame: result copied from the real game');
      }
    }
  }
}
