// HDR output in the bridge (design docs/design/specs/2026-12-18-hdr-output-design.md), mixed into Agent.
// Launcher messages: hdr-get -> hdr-state; hdr-set {profile} (saved; the live file at once; on/off restarts the game);
// hdr-screen {device} (the screen the game runs on: sc6hook_screen.txt for the DLL, the game's resolution, restart);
// hdr-tune {on} (Practice with the game beside the launcher's HDR column, the watch view's dock layout).
// Before every game start hdrPrepare() puts Engine.ini and sc6probe_hdr.txt in line with the saved profile.
import fs from 'node:fs';
import path from 'node:path';
import { SLIDERS, screenKey, setEngineHdr, hdrLine, parseScreens, HdrStore, HDR_FILE, cleanProfile, reshadePresent } from './hdr.js';
import { GAME_SETTINGS_FILE, writeGameSettings } from './gamesettings.js';

export const ENGINE_INI_FILE = path.join(path.dirname(GAME_SETTINGS_FILE), 'Engine.ini');

function writeAtomic(file, text) {
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}

const placeOf = s => `${s.left},${s.top}`;

/** The screen a choice names: its key (edid|name, kept when Windows renumbers the screens) or, from before that, its
 *  device (\\.\DISPLAYn); null when it is not plugged in. Identical monitors share a key: the one at place `at`. */
export function chosenScreen(screens, choice, at = '') {
  if (!choice) return null;
  const same = screens.filter(s => screenKey(s) === choice);
  return same.find(s => placeOf(s) === at) ?? same[0] ?? screens.find(s => s.device === choice) ?? null;
}

/** The chosen screen, else the Windows main screen, else the first; null when the DLL has listed none yet. */
export function pickScreen(screens, choice, at) {
  return chosenScreen(screens, choice, at) ?? screens.find(s => s.primary) ?? screens[0] ?? null;
}

export const hdrMethods = {
  hdrStore() { return (this._hdrStore ??= new HdrStore(this.hdrFile ?? HDR_FILE)); },

  hdrScreens() {
    try { return parseScreens(fs.readFileSync(path.join(this.modDir, 'sc6hook_screens.txt'), 'utf8')); } catch { return []; }
  },

  /** { screens, device (the choice), screen (the one used), key, profile } */
  hdrCurrent() {
    const store = this.hdrStore(), screens = this.hdrScreens(), screen = pickScreen(screens, store.screen, store.at);
    const key = screen ? screenKey(screen) : '';
    return { screens, device: store.screen, screen, key, profile: store.get(key, screen?.peak ?? 0) };
  },

  sendHdr(extra = {}) {
    const c = this.hdrCurrent();
    const win64 = path.resolve(this.modDir, '..', '..', '..');
    const chosen = chosenScreen(c.screens, c.device, this.hdrStore().at);
    this.toUi({ t: 'hdr-state', screens: c.screens, screen: chosen ? chosen.device : (c.device.includes('|') ? '' : c.device), key: c.key, profile: c.profile, winHdr: !!c.screen?.hdr,
      reshade: (this._reshade ??= reshadePresent(win64)), sliders: SLIDERS, ...extra });
  },

  /** Engine.ini keys only when HDR is on and Windows HDR is on for the screen; the mod's live line. */
  hdrPrepare() {
    this.hdrWatch();
    this.hdrScreenFile();
    const c = this.hdrCurrent(), on = !!(c.profile.on && c.screen?.hdr);
    const ini = this.engineIniFile ?? ENGINE_INI_FILE;
    const store = this.hdrStore();
    this._reshade = undefined;                       // looked at once per game start, not on every slider step
    try {
      const t = fs.readFileSync(ini, 'utf8'), n = on || store.ini ? setEngineHdr(t, on) : t;   // HDR never used: the player's own lines stay
      if (n !== t) { writeAtomic(ini, n); this.log(`bridge: HDR ${on ? 'on' : 'off'} in the game's Engine.ini`); }
      if (on) store.ini = true;
    } catch (e) {
      if (on) {                                      // the game starts without HDR: no HDR values on an SDR picture
        this.log('bridge: could not set HDR in Engine.ini: ' + e.message);
        this.toUi({ t: 'hdr-state', error: "HDR could not be turned on: the game's Engine.ini cannot be written." });
        c.profile = { ...c.profile, on: false };
      }
    }
    this.hdrLive(c);
  },

  /** sc6hook_screen.txt for the DLL: the chosen screen's device as Windows numbers it now; none when it is unplugged */
  hdrScreenFile() {
    const s = chosenScreen(this.hdrScreens(), this.hdrStore().screen, this.hdrStore().at), f = path.join(this.modDir, 'sc6hook_screen.txt');
    try { if (s) writeAtomic(f, s.device + '\n'); else fs.rmSync(f, { force: true }); }
    catch (e) { this.log('bridge: could not write the screen file: ' + e.message); }
  },

  hdrLive(c = this.hdrCurrent()) {
    const f = path.join(this.modDir, 'sc6probe_hdr.txt');
    try {
      if (c.screen) writeAtomic(f, hdrLine(c.profile, c.screen));
      else fs.rmSync(f, { force: true });
    } catch (e) { this.log('bridge: could not write the HDR file: ' + e.message); }
    (this.gfx ??= {}).scale = c.profile.scale;   // render scale follows the screen, like its HDR values
    this.gfxWrite();
  },

  /** the launcher window onto the chosen screen (Options > Game > Screen; the Windows main screen for none), all of it
   *  less one px like Edge's own full screen: the launcher and the game share a screen (owner 2026-12-18). Nothing
   *  before the game has listed the screens once. */
  hdrPlaceLauncher() {
    const s = pickScreen(this.hdrScreens(), this.hdrStore().screen, this.hdrStore().at);
    if (!s || !this.placeLauncherFn) return;
    try { this.placeLauncherFn({ left: s.left, top: s.top, width: s.right - s.left, height: s.bottom - s.top - 1 }); }
    catch (e) { this.log('bridge: could not move the launcher window: ' + e.message); }
  },

  /** HDR tuning is over, whatever ended it (Done, the game gone, a match, Practice that never opened) */
  hdrTuneEnd() {
    if (!this.hdrTuning) return;
    this.hdrTuning = false;
    this.toUi({ t: 'hdr-tune', on: false });
  },

  /** close the running game; the watchdog starts it again (hdrPrepare runs before that start, see relaunchGame);
   *  closed: work for when it has closed (the game writes its settings file on the way out) */
  async hdrRestart(closed) {
    this.hdrRestarting = (async () => {
      if (this.closeGameFn && this.gameState() !== 'missing') { this.setWindow('hide'); this.lastRelaunch = Date.now(); await this.closeGameFn(); }
      await closed?.();                               // (health bars: the pak swap, which may wait for Windows to let go of the file)
      this.hdrPrepare();
      this.lastRelaunch = 0;
    })();
    await this.hdrRestarting;
  },

  /** after a restart for HDR (on / off, screen): until the new game is on its main menu (at most maxMs), so Adjust in
   *  Practice pressed meanwhile opens Practice in the new game, not in the closing one (owner 2026-12-18) */
  async hdrAfterRestart(maxMs = 180000) {
    if (!this.hdrRestarting) return;
    await this.hdrRestarting;
    const t0 = Date.now();
    while (this.gameState() !== 'ready' && Date.now() - t0 < maxMs) await new Promise(r => setTimeout(r, this.hdrReadyPollMs ?? 1000));
    this.hdrRestarting = null;
  },

  /** the game window while Training is open: beside the launcher's HDR column when tuning, else the normal show */
  trainingWindow() { return this.hdrTuning ? 'tune' : 'show'; },

  async handleHdr(msg) {
    if (msg.t === 'hdr-get') { this.hdrWatch?.(); return this.sendHdr(); }
    if (msg.t === 'hdr-tune') {
      if (!msg.on) {
        this.hdrTuning = false;
        // Done leaves Practice: the mod goes back to the main menu and parks there (owner 2026-12-18: there was no way out)
        // hidden first, so the game's own fade and its main menu stay behind the launcher (owner 2026-12-18)
        if (this.trainingMode?.open) {
          this.trainingLeaving();
          try { writeAtomic(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n'); } catch {}
        }
        return this.toUi({ t: 'hdr-tune', on: false });
      }
      this.hdrTuning = true;
      await this.hdrAfterRestart();
      // a dark stage with a dark fighter and a burning one: shadows and highlights show in the same picture (owner 2026-12-26)
      try { await this.openTraining({ left: 'nightmare', right: 'inferno', stage: 'STG012', tune: true }); }
      catch (e) { this.hdrTuning = false; return this.toUi({ t: 'hdr-tune', on: false, error: e.message }); }
      return this.toUi({ t: 'hdr-tune', on: true });
    }
    if ((msg.t === 'hdr-set' || msg.t === 'hdr-screen') && this.match) return this.toUi({ t: 'hdr-state', error: 'Finish the match first.' });
    if (msg.t === 'hdr-set') {
      const c = this.hdrCurrent();
      const p = cleanProfile(msg.profile, c.screen?.peak ?? 0);
      this.hdrStore().set(c.key, p);
      if (p.on !== c.profile.on) { await this.hdrRestart(); this.sendHdr({ applied: true }); }
      else { this.hdrLive(); this.sendHdr(); }
      return;
    }
    if (msg.t === 'hdr-screen') {
      const device = typeof msg.device === 'string' ? msg.device : '';
      const screens = this.hdrScreens(), s = screens.find(x => x.device === device);
      this.hdrStore().choose(s ? screenKey(s) : device, s ? placeOf(s) : '');   // the screen itself: Windows renumbers them when one is unplugged
      if (s || !device) this.hdrScreenFile();
      else { try { writeAtomic(path.join(this.modDir, 'sc6hook_screen.txt'), device + '\n'); } catch {} }
      const used = s ?? (device ? null : pickScreen(screens, ''));   // '' = the Windows main screen; an unplugged one: left as it is
      this.hdrPlaceLauncher();
      await this.hdrRestart(() => {
        if (!used) return;
        try { writeGameSettings(this.gameSettingsFile ?? GAME_SETTINGS_FILE, { width: used.right - used.left, height: used.bottom - used.top }); }
        catch (e) { this.log('bridge: could not set the game resolution for the screen: ' + e.message); }
      });
      return this.sendHdr({ applied: true });
    }
  },

  /** the DLL rewrites sc6hook_screens.txt when a screen or its Windows HDR changes: tell the launcher, fix the live line */
  hdrWatch() {
    if (this._hdrWatch) return;
    if (!this.match) { this.hdrScreenFile(); this.hdrLive(); }   // the launcher may start with the game already running
    const list = () => { try { return fs.readFileSync(path.join(this.modDir, 'sc6hook_screens.txt'), 'utf8'); } catch { return null; } };
    let last = list();                               // (none yet on a first run: its first appearance counts as a change)
    this._hdrWatch = setInterval(() => {
      const t = list();
      if (t !== null && t !== last) this.hdrScreensChanged();
      last = t;
    }, 2000);
    this._hdrWatch.unref?.();
  },

  /** a screen came or went (or renumbered): the DLL's screen file, the live line and the launcher follow the choice */
  hdrScreensChanged() {
    this.hdrScreenFile();
    if (!this.match) this.hdrLive();   // no resolution or curve change under a running match
    this.hdrPlaceLauncher();
    this.sendHdr();
  },
};
