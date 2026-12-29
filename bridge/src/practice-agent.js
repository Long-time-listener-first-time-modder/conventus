// SPDX-License-Identifier: MIT
// The Practice menu in the bridge, mixed into Agent: practicemenu.js decides, this moves it. While Practice is open a
// 250 ms tick keeps the DLL's flag alive (packet 19: Start / Tab / Back+X are ours), re-sends the view while the menu is
// up, and keeps sc6probe_pm.txt fresh for the mod, which runs the menu's commands in the game and answers in
// sc6probe_pmstate.txt. One batch of commands at a time: the next goes out when the mod has finished the last one.
import fs from 'node:fs';
import path from 'node:path';
import { ROSTER } from '../../server/src/roster.js';
import { pickable, readOwned } from './dlc.js';
import { PracticeMenu, practiceDefaults, practiceSetup, practiceKept, practiceRestore, parsePmState } from './practicemenu.js';

const PM_ON = 1, PM_REC = 2, PM_LIST = 4, PM_SEARCH = 8;                       // hook/practice.inc.c
const KEPT_FILE = 'sc6probe_practice_settings.json';           // the menu's settings, kept as the game keeps them
const LEAVE_MS = 350;                                           // the game's window hides through a file its DLL polls

export const practiceMethods = {
  /** The Practice battle is on screen: the launcher's menu takes over from the game's pause menu. */
  practiceStart(t = this.trainingMode) {
    if (!t?.setup || t.pm) return;                              // HDR tuning has its own controls (no setup)
    if (!this.practiceValues) {
      let kept = null; try { kept = JSON.parse(fs.readFileSync(path.join(this.modDir, KEPT_FILE), 'utf8')); } catch {}
      this.practiceValues = practiceRestore(practiceDefaults(), kept);
    }
    const fighters = pickable(ROSTER, { ...(t.search ? { mode: 'ranked', ladder: t.search.ladder } : { mode: 'casual' }), owned: readOwned(this.modDir, ROSTER) }).map(r => ({ id: r.id, name: r.name }));
    t.pm = new PracticeMenu({ fighters, stages: this.stagesList(), cur: t.setup, values: this.practiceValues });
    t.pm.search = t.search ?? null;
    Object.assign(t, { menuUp: false, q: [], sent: null, seq: Date.now() % 1e9, beatAt: 0, st: null });
    t.q.push(practiceSetup(this.practiceValues));
    t.pmTimer = setInterval(() => this.practiceTick(t), this.practiceTickMs ?? 250);
    t.pmTimer.unref?.();
    this.practiceTick(t);
  },

  practiceFile(t) {
    t.beatAt = Date.now();
    try { fs.writeFileSync(path.join(this.modDir, 'sc6probe_pm.txt.tmp'), `beat=${t.beatAt}\nseq=${t.seq}\n${(t.sent ?? []).join('\n')}\n`);
      fs.renameSync(path.join(this.modDir, 'sc6probe_pm.txt.tmp'), path.join(this.modDir, 'sc6probe_pm.txt')); } catch {}
  },

  practiceTick(t) {
    if (this.trainingMode !== t || t.leaving || !t.pm) return clearInterval(t.pmTimer);
    let st = null; try { st = parsePmState(fs.readFileSync(path.join(this.modDir, 'sc6probe_pmstate.txt'), 'utf8')); } catch {}
    if (st) {
      t.st = st;
      Object.assign(t.pm.game, { m1: st.m1, m2: st.m2, replay: st.replay });
      if (t.sent && st.seq === t.seq && st.state === 'idle') { t.sent = null; if (!t.q.length) t.hold = false; }
    }
    if (!t.sent && t.q.length) { t.sent = t.q.shift(); t.seq++; this.practiceFile(t); }
    else if (Date.now() - t.beatAt > 1000) this.practiceFile(t);
    const list = t.sent !== null && st?.state === 'list';
    if (list !== t.listUp) { t.listUp = list; this.log(`bridge: practice menu: the game's list ${list ? 'is open' : 'closed'}`); }
    this.practiceSearch(t);
    this.practiceSend(t);
  },

  // ---------- ranked search in Practice: the launcher window searches, this says when it may ----------
  /** The search runs while the player can fight: wanted (the menu's row) and neither the menu nor a list of the game open. */
  practiceSearch(t, may = true) {
    const s = t?.search; if (!s) return;
    const run = may && s.on && !!t.open && !t.menuUp && !t.listUp;
    if (run === s.run) return;
    s.run = run; if (!run) t.searching = false;
    this.toUi({ t: 'practice-search', run });
  },
  /** The lobby server's answer: on = searching. stopped: the server ended the search, so it waits for Start search. */
  searchState({ on, stopped }) {
    const t = this.trainingMode, s = t?.search; if (!s) return;
    t.searching = !!on;
    if (!stopped) return;
    s.on = false; s.note = String(stopped).slice(0, 90); this.practiceSearch(t);
  },

  /** The DLL's flag and, when the menu is up, its view (never over a match offer, never over the game's own list). */
  practiceSend(t) {
    if (!this.dll || !this.dllSock) return;
    const flags = PM_ON | (this.practiceValues.mode === 2 ? PM_REC : 0) | (t.listUp ? PM_LIST : 0)
      | (t.searching && !t.menuUp && !t.listUp && !this.offer ? PM_SEARCH : 0);
    try { this.dllSock.send(Buffer.from([0x53, 0x36, 1, 19, flags]), this.dll.port, this.dll.address); } catch {}
    if (this.offer) return;
    const view = t.listUp ? null : t.menuUp ? t.pm.view() : t.hold ? { hold: true } : null;
    if (view || t.viewSent) this.sendView(view);
    t.viewSent = !!view;
  },

  /** A button from the game window; true when it was the Practice menu's. */
  practicePad(btn) {
    const t = this.trainingMode;
    if (!t?.pm || t.leaving) return false;
    if (t.listUp || t.hold) return true;
    const run = (...cmds) => { if (cmds.length) t.q.push(cmds); };
    if (!t.menuUp) {
      if (btn === 'menu') { t.menuUp = true; run('pause 1'); this.log('bridge: practice menu open'); }
      else if (btn === 'reset') run('reset');
    } else if (!t.sent?.some(c => /^open /.test(c)) && !t.q.some(b => b.some(c => /^open /.test(c)))) {   // a list on its way: wait for it
      const r = t.pm.input(btn), a = r.action;
      if (r.cmds.some(c => /^set /.test(c))) { try { fs.writeFileSync(path.join(this.modDir, KEPT_FILE), JSON.stringify(practiceKept(this.practiceValues))); } catch {} }
      if (a?.do === 'run') { t.menuUp = false; t.hold = true; run('pause 0', ...r.cmds); }
      else run(...r.cmds);
      if (a?.do === 'search') {
        const s = t.search; s.on = !s.on; delete s.note;
        this.log(`bridge: practice menu: search ${s.on ? 'on' : 'off'}`);
        if (s.on) { t.menuUp = false; run('pause 0'); }
      }
      if (a?.do === 'resume' || a?.do === 'reset') { t.menuUp = false; run('pause 0', ...(a.do === 'reset' ? ['reset'] : [])); }
      else if (a?.do === 'exit') return this.practiceLeave(t), true;
      else if (a?.do === 'change') return this.practiceChange(t, a).catch(e => this.toUi({ t: 'error', text: e.message })), true;
    }
    this.practiceTick(t);
    return true;
  },

  practiceStop(t) {
    clearInterval(t?.pmTimer);
    if (!t?.pm) return;
    this.practiceSearch(t, false);
    this.sendView(null);
    if (this.dll && this.dllSock) try { this.dllSock.send(Buffer.from([0x53, 0x36, 1, 19]), this.dll.port, this.dll.address); } catch {}
    for (const f of ['sc6probe_pm.txt', 'sc6probe_pmstate.txt']) { try { fs.rmSync(path.join(this.modDir, f), { force: true }); } catch {} }
  },

  /** Exit to launcher: the launcher is in front before the game leaves the fight, so no menu of the game is ever seen. */
  practiceLeave(t) {
    this.trainingLeaving(t);
    setTimeout(() => { if (this.trainingMode === t) try { fs.writeFileSync(path.join(this.modDir, 'sc6probe_menu.txt'), 'menu\n'); } catch {} }, this.practiceLeaveMs ?? LEAVE_MS);
  },

  /** Another fighter or stage: behind the launcher's Practice splash the game starts Practice again with it. */
  async practiceChange(t, { left, right, stage }) {
    const s = { ...t.setup };
    if (left) Object.assign(s, { left, leftColor: undefined, leftWeapon: undefined, leftCreation: undefined });
    if (right) Object.assign(s, { right, rightColor: undefined, rightWeapon: undefined, rightCreation: undefined });
    if (stage) s.stage = stage;
    this.trainingLeaving(t);
    this.toUi({ t: 'training', state: 'loading', left: s.left, right: s.right, stage: s.stage });
    await new Promise(r => setTimeout(r, this.practiceLeaveMs ?? LEAVE_MS));
    if (this.trainingMode !== t || this.match) return;          // a match was found meanwhile
    await this.openTraining(s, t);
  },
};
