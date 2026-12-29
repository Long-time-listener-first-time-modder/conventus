// SPDX-License-Identifier: MIT
import { badgeLabel } from './offer.js';
// PostBattle: the launcher's after-battle overlay for one player (replaces the game's own result menu).
// Pure state machine: the bridge feeds it controller buttons, peer messages and the clock, and gets back what to send to
// the peer, the view the DLL draws verbatim, and once the outcome. Both PCs run one; they agree through the peer
// messages alone:
//   - The menu runs top to bottom: Rematch (or Ready, once something changed), Change character, Change stage, Leave.
//     Rematch / Ready, and picking a fighter or a stage, all mean "ready on this setup"; B takes the ready back until a
//     decision is proposed. The peer's ready counts only if it was for the same setup (key), so a change crossing a
//     ready on the wire never counts as agreement.
//   - Presses in the first GUARD_MS after opening are ignored (a button mashed at the end of the fight).
//   - canRematch false (a lobby where others wait): only Leave.
//     Both ready -> 'rematch' when the setup is the finished match's, else 'change' (a reload with the new setup).
//   - Any stage/character change clears both readies.
//   - Losers' choice: the winner of the fight cannot open Stage Select (its row says the loser picks), and a stage-open /
//     stage pick from a winner's PC is ignored. Without a winner (both PCs report won false), Stage Select belongs to the
//     first player to open it: compared by their open timestamps, tie -> side 1. Both PCs compare the same two numbers,
//     so exactly one wins even with clock skew.
//   - 30 s from opening, or Leave on either side -> 'search' (reason 'timeout' / 'self' / 'opponent').
//   - The outcome is decided once; later events change nothing. The PC that completes the pair proposes it ('commit'
//     with the setup) and decides only when the other PC confirms ('commit-ok'); the other PC takes the proposal even
//     if it changed something in the meantime. Two proposals crossing on the wire: side 1's wins on both PCs.
//   - Two stage picks crossing on the wire: the later pick (its timestamp) wins on both PCs, tie -> side 1's.
export const OVERLAY_MS = 30_000;
export const GUARD_MS = 500;
const REMATCH = 0, CHARS = 1, STAGE = 2, LEAVE = 3;
const LIST_ROWS = 10;

export class PostBattle {
  /**
   * @param {{side:1|2, now:number, stage:string, chars:{me:string, opp:string}, stages:{code:string,name:string}[],
   *          fighters:{id:string,name:string}[], won:boolean, rated?:boolean, guardMs?:number, canRematch?:boolean,
   *          set?:{me:number,opp:number,ft:number}|null, leaveHint?:string, note?:string}} o
   */
  constructor(o) {
    this.side = o.side; this.won = o.won; this.draw = o.draw === true; this.rated = o.rated !== false;
    this.stages = o.stages; this.fighters = o.fighters;
    this.base = { stage: o.stage, me: o.chars.me, opp: o.chars.opp };
    this.cur = { ...this.base };
    this.deadline = o.now + OVERLAY_MS;
    this.now = o.now;
    this.guardUntil = (o.guardMs ?? GUARD_MS) > 0 ? o.now + (o.guardMs ?? GUARD_MS) : -Infinity;
    this.opts = { canRematch: true, set: null, leaveHint: 'Back to search', note: '' };
    this.setOptions(o);
    this.oppChanged = null;        // what the opponent changed after our ready ('fighter' | 'stage')
    this.mode = 'main';            // 'main' | 'stage' | 'chars'
    this.cursor = 0;
    this.ready = { me: null, opp: null };   // setup key each side is ready on
    this.stageOwner = null;        // null | 'me' | 'opp'
    this.stageTs = 0;
    this.stageAt = 0;              // when the current stage was picked (the later pick wins on both PCs)
    this.done = null;
    this.proposal = null;          // the setup key this PC proposed, until the other PC confirms it
  }

  /** The opponent won the fight: true when this PC lost and the result had a winner (won is only ever this PC's view). */
  oppWon() { return this.won === false && !this.draw; }

  key(s = this.cur) { return `${s.stage}|${this.side === 1 ? s.me : s.opp}|${this.side === 1 ? s.opp : s.me}`; }
  changed() { return this.key() !== this.key(this.base); }

  /** Lobby / set options from the server's result (may arrive after opening). */
  setOptions(o = {}) {
    for (const k of ['canRematch', 'set', 'leaveHint', 'note']) if (o[k] !== undefined) this.opts[k] = o[k];
    if (!this.opts.canRematch && this.mode !== 'main') { this.mode = 'main'; }
  }

  /** The menu entries shown in main mode, in order (indices REMATCH..LEAVE; only LEAVE when no rematch is allowed). */
  _entries() { return this.opts.canRematch ? [REMATCH, CHARS, STAGE, LEAVE] : [LEAVE]; }

  input(btn, now) {
    const out = { toPeer: [] };
    if (now !== undefined) this.now = now;
    if (this.done || this.now < this.guardUntil) return this._out(out);
    if (this.mode === 'main') this._main(btn, out);
    else this._list(btn, out);
    this._decide(out);
    return this._out(out);
  }

  peer(msg) {
    const out = { toPeer: [] };
    if (this.done || msg?.t !== 'pb') return this._out(out);
    switch (msg.a) {
      case 'ready': this.ready.opp = msg.v; break;
      case 'unready': this.ready.opp = null; break;
      case 'stage-open':
        if (this.won === false && this.oppWon()) break;   // losers' choice: the winner never owns Stage Select
        if (this.stageOwner === 'me' && (this.stageTs < msg.ts || (this.stageTs === msg.ts && this.side === 1))) break;
        this.stageOwner = 'opp';
        if (this.mode === 'stage') { this.mode = 'main'; this.cursor = STAGE; }
        break;
      case 'stage-close': if (this.stageOwner === 'opp') this.stageOwner = null; break;
      case 'stage':
        if (this.won === false && this.oppWon()) break;
        if (this.stages.some(s => s.code === msg.v) && (msg.ts > this.stageAt || (msg.ts === this.stageAt && this.side === 2))) {
          if (this.ready.me) this.oppChanged = 'stage';
          this.cur.stage = msg.v; this.stageAt = msg.ts; this._cleared();
        }
        break;
      case 'commit': {                   // the other PC proposes setup v: that decides, whatever changed here since
        const final = this.proposal && this.proposal !== msg.v && this.side === 1 ? this.proposal : msg.v;
        if (this._finish(final)) out.toPeer.push({ t: 'pb', a: 'commit-ok', v: final });
        break;
      }
      case 'commit-ok': if (this.proposal) this._finish(msg.v); break;
      case 'char': if (this.fighters.some(f => f.id === msg.v)) { if (this.ready.me) this.oppChanged = 'fighter'; this.cur.opp = msg.v; this._cleared(); } break;
      case 'search': this.done = { result: 'search', reason: msg.v === 'timeout' ? 'timeout' : 'opponent' }; break;
    }
    this._decide(out);
    return this._out(out);
  }

  tick(now) {
    this.now = now;
    const out = { toPeer: [] };
    if (!this.done && !this.proposal && now >= this.deadline) {   // a proposal waits for its answer (the bridge gives up later)
      this.done = { result: 'search', reason: 'timeout' };
      out.toPeer.push({ t: 'pb', a: 'search', v: 'timeout' });
    }
    return this._out(out);
  }

  _main(btn, out) {
    const entries = this._entries();
    let i = Math.max(0, entries.indexOf(this.cursor));
    if (btn === 'up') this.cursor = entries[(i + entries.length - 1) % entries.length];
    else if (btn === 'down') this.cursor = entries[(i + 1) % entries.length];
    else if (!entries.includes(this.cursor)) this.cursor = entries[0];
    if (btn === 'b') {
      if (this.ready.me && !this.proposal) { this.ready.me = null; out.toPeer.push({ t: 'pb', a: 'unready' }); }
      return;
    }
    if (btn !== 'a') return;
    if (this.cursor === REMATCH) this._setReady(out);
    else if (this.cursor === STAGE) {
      if (this.stageOwner === 'opp' || this.won === true) return;   // losers' choice
      if (this.stageOwner !== 'me') { this.stageOwner = 'me'; this.stageTs = this.now; out.toPeer.push({ t: 'pb', a: 'stage-open', ts: this.now }); }
      this.mode = 'stage'; this.cursor = Math.max(0, this.stages.findIndex(s => s.code === this.cur.stage));
    } else if (this.cursor === CHARS) {
      this.mode = 'chars'; this.cursor = Math.max(0, this.fighters.findIndex(f => f.id === this.cur.me));
    } else if (this.cursor === LEAVE) {
      this.done = { result: 'search', reason: 'self' };
      out.toPeer.push({ t: 'pb', a: 'search', v: 'self' });
    }
  }

  _list(btn, out) {
    const list = this.mode === 'stage' ? this.stages : this.fighters;
    if (btn === 'up') this.cursor = (this.cursor + list.length - 1) % list.length;
    else if (btn === 'down') this.cursor = (this.cursor + 1) % list.length;
    else if (btn === 'a' || btn === 'b') {
      if (btn === 'a') {
        if (this.mode === 'stage') {
          const v = list[this.cursor].code;
          if (v !== this.cur.stage) { this.cur.stage = v; this.stageAt = this.now; this._cleared(); out.toPeer.push({ t: 'pb', a: 'stage', v, ts: this.now }); }
        } else {
          const v = list[this.cursor].id;
          if (v !== this.cur.me) { this.cur.me = v; this._cleared(); out.toPeer.push({ t: 'pb', a: 'char', v }); }
        }
      }
      if (this.mode === 'stage' && this.stageOwner === 'me') { this.stageOwner = null; out.toPeer.push({ t: 'pb', a: 'stage-close' }); }
      this.cursor = this.mode === 'stage' ? STAGE : CHARS;
      this.mode = 'main';
      if (btn === 'a') this._setReady(out);           // the pick is this player's ready on the (changed) setup
    }
  }

  _setReady(out) {
    this.ready.me = this.key();
    this.oppChanged = null;
    out.toPeer.push({ t: 'pb', a: 'ready', v: this.ready.me });
  }

  _cleared() { this.ready.me = null; this.ready.opp = null; }

  _decide(out) {
    if (this.done || this.proposal) return;
    const k = this.key();
    if (this.ready.me === k && this.ready.opp === k) {
      this.proposal = k;
      out.toPeer.push({ t: 'pb', a: 'commit', v: k });   // decided once the other PC confirms (commit-ok)
    }
  }

  /** The final outcome for setup key k (side 1's character first); false for a malformed key. */
  _finish(k) {
    const [stage, c1, c2] = String(k).split('|');
    const setup = { stage, me: this.side === 1 ? c1 : c2, opp: this.side === 1 ? c2 : c1 };
    if (!stage || !setup.me || !setup.opp) return false;
    this.done = k === this.key(this.base) ? { result: 'rematch' } : { result: 'change', setup };
    return true;
  }

  _out(out) { return { toPeer: out.toPeer, view: this.view(), done: this.done }; }

  /** Ranked result from the server (match.result rankChange): promotion / demotion / new titles on the overlay. */
  setRankChange(rc) { this.rankChange = rc ?? null; }

  rankLines() {
    const rc = this.rankChange;
    if (!rc) return [];
    const out = [];
    if (rc.promoted) out.push(`Promoted to ${rc.to.name}`);
    else if (rc.demoted) out.push(`Down to ${rc.to.name}`);
    if (rc.unlocked?.length) out.push(`New title: ${rc.unlocked.map(badgeLabel).join(", ")}`);
    return out;
  }

  /** The Ready entry's hint: what the next fight changes ("Start with Kilik", "Start on Lakeside Coliseum", both). */
  changeHint(name, stageName) {
    const parts = [];
    if (this.cur.me !== this.base.me) parts.push(`with ${name(this.cur.me)}`);
    if (this.cur.opp !== this.base.opp) parts.push(`vs ${name(this.cur.opp)}`);
    if (this.cur.stage !== this.base.stage) parts.push(`on ${stageName}`);
    return `Start ${parts.join(' ')}`;
  }

  view() {
    const left = Math.max(0, this.deadline - this.now), secs = Math.ceil(left / 1000);   // left: exact ms, the DLL moves the bar smoothly with it
    const total = OVERLAY_MS / 1000;
    const title = this.won ? 'YOU WIN' : 'YOU LOSE';
    const st = this.opts.set;
    const score = st ? `Set ${st.me}-${st.opp}  (first to ${st.ft})` : '';
    const stageName = this.stages.find(s => s.code === this.cur.stage)?.name ?? this.cur.stage;
    const name = id => this.fighters.find(f => f.id === id)?.name ?? id;
    const k = this.key();
    const tag = r => (r === k ? '  (Ready)' : '');
    // the menu shows each of these in a place of its own; lines = the notes under them. The lists have room for lines only.
    const info = { me: name(this.cur.me), meReady: this.ready.me === k, opp: name(this.cur.opp), oppReady: this.ready.opp === k, stage: stageName };
    const lines = this.mode === 'main' || this.done ? [] : [`Stage: ${stageName}`, `You: ${info.me}${tag(this.ready.me)}    Opponent: ${info.opp}${tag(this.ready.opp)}`];
    lines.push(...this.rankLines());
    if (this.done) {
      const msg = { rematch: 'Rematch!', change: 'Loading next fight...', search: 'Leaving...' }[this.done.result];
      return { title, timer: secs, left, total, timerHot: false, score, ...info, status: msg, act: false, items: [], lines };
    }
    let items, status = '', act = false;                     // act: this player is the one being waited for
    if (this.mode === 'main') {
      const changed = this.changed();
      const def = {
        [REMATCH]: changed ? { label: 'Ready', hint: this.changeHint(name, stageName) } : { label: 'Rematch', hint: 'Same fighters, same stage' },
        [CHARS]: { label: 'Change character', hint: 'Pick a new fighter' },
        [STAGE]: this.won === true ? { label: 'Change stage', hint: 'Loser picks the stage', dim: true }
          : this.stageOwner === 'opp' ? { label: 'Change stage', hint: 'Opponent is choosing', dim: true } : { label: 'Change stage', hint: 'Same fighters, new stage' },
        [LEAVE]: { label: 'Leave', hint: this.opts.leaveHint, sep: this.opts.canRematch },
      };
      items = this._entries().map(e => ({ ...def[e], sel: e === this.cursor || (this._entries().length === 1) }));
      if (this.opts.note) lines.push(this.opts.note);
      if (this.opts.canRematch) {
        if (this.stageOwner === 'opp') status = 'Opponent is choosing the stage';
        else if (this.oppChanged && this.ready.me !== k) { act = true; status = `Opponent changed ${this.oppChanged === 'fighter' ? 'fighter' : 'the stage'} - press Ready to fight`; }
        else if (this.ready.opp === k && this.ready.me !== k) { act = true; status = changed ? 'Opponent is ready - press Ready' : 'Opponent wants a rematch'; }
        else if (this.ready.me === k || this.proposal) status = this.proposal ? 'Starting...' : 'Waiting for opponent...  (B: cancel)';
        else status = `Both players choose ${changed ? 'Ready' : 'Rematch'} to fight again`;
      }
      if (!this.rated) lines.push('Friendly match (ranked series rate their first 3 matches)');
    } else {
      const list = this.mode === 'stage' ? this.stages.map(s => ({ v: s.code, label: s.name })) : this.fighters.map(f => ({ v: f.id, label: f.name }));
      const curV = this.mode === 'stage' ? this.cur.stage : this.cur.me;
      const start = Math.min(Math.max(0, this.cursor - Math.floor(LIST_ROWS / 2)), Math.max(0, list.length - LIST_ROWS));
      items = list.slice(start, start + LIST_ROWS).map((e, i) => ({ label: e.label, sel: start + i === this.cursor, mark: e.v === curV }));
      lines.push(this.mode === 'stage' ? 'Choose the stage (B: back)' : 'Choose your fighter (B: back)');
    }
    return { title, timer: secs, left, total, timerHot: secs <= 10, score, list: this.mode !== 'main', ...(this.mode === 'main' ? { ...info, status, act } : {}), items, lines };
  }
}
