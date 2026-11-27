import { badgeLabel } from './offer.js';
// PostBattle: the launcher's after-battle overlay for one player (replaces the game's own result menu).
// Pure state machine: the bridge feeds it controller buttons, peer messages and the clock, and gets back what to send to
// the peer, the view the DLL draws verbatim, and once the outcome. Both PCs run one; they agree through the peer
// messages alone:
//   - Rematch (only while nothing was changed) and OK both mean "ready on this setup". The peer's ready counts only
//     if it was for the same setup (key), so a change crossing a ready on the wire never counts as agreement.
//     Both ready -> 'rematch' when the setup is the finished match's, else 'change' (a reload with the new setup).
//   - Any stage/character change clears both readies.
//   - Stage Select belongs to the first player to open it: compared by their open timestamps, tie -> side 1. Both PCs
//     compare the same two numbers, so exactly one wins even with clock skew.
//   - 30 s from opening, or Return to Search on either side -> 'search' (reason 'timeout' / 'self' / 'opponent').
//   - The outcome is decided once; later events change nothing. The PC that completes the pair proposes it ('commit'
//     with the setup) and decides only when the other PC confirms ('commit-ok'); the other PC takes the proposal even
//     if it changed something in the meantime. Two proposals crossing on the wire: side 1's wins on both PCs.
//   - Two stage picks crossing on the wire: the later pick (its timestamp) wins on both PCs, tie -> side 1's.
export const OVERLAY_MS = 30_000;
const MAIN = ['Rematch', 'Stage Select', 'Character Select', 'Return to Search', 'OK'];
const LIST_ROWS = 10;

export class PostBattle {
  /**
   * @param {{side:1|2, now:number, stage:string, chars:{me:string, opp:string}, stages:{code:string,name:string}[],
   *          fighters:{id:string,name:string}[], won:boolean, rated?:boolean}} o
   */
  constructor(o) {
    this.side = o.side; this.won = o.won; this.rated = o.rated !== false;
    this.stages = o.stages; this.fighters = o.fighters;
    this.base = { stage: o.stage, me: o.chars.me, opp: o.chars.opp };
    this.cur = { ...this.base };
    this.deadline = o.now + OVERLAY_MS;
    this.now = o.now;
    this.mode = 'main';            // 'main' | 'stage' | 'chars'
    this.cursor = 0;
    this.ready = { me: null, opp: null };   // setup key each side is ready on
    this.stageOwner = null;        // null | 'me' | 'opp'
    this.stageTs = 0;
    this.stageAt = 0;              // when the current stage was picked (the later pick wins on both PCs)
    this.done = null;
    this.proposal = null;          // the setup key this PC proposed, until the other PC confirms it
  }

  key(s = this.cur) { return `${s.stage}|${this.side === 1 ? s.me : s.opp}|${this.side === 1 ? s.opp : s.me}`; }
  changed() { return this.key() !== this.key(this.base); }

  input(btn) {
    const out = { toPeer: [] };
    if (this.done) return this._out(out);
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
        if (this.stageOwner === 'me' && (this.stageTs < msg.ts || (this.stageTs === msg.ts && this.side === 1))) break;
        this.stageOwner = 'opp';
        if (this.mode === 'stage') { this.mode = 'main'; this.cursor = 1; }
        break;
      case 'stage-close': if (this.stageOwner === 'opp') this.stageOwner = null; break;
      case 'stage':
        if (this.stages.some(s => s.code === msg.v) && (msg.ts > this.stageAt || (msg.ts === this.stageAt && this.side === 2))) {
          this.cur.stage = msg.v; this.stageAt = msg.ts; this._cleared();
        }
        break;
      case 'commit': {                   // the other PC proposes setup v: that decides, whatever changed here since
        const final = this.proposal && this.proposal !== msg.v && this.side === 1 ? this.proposal : msg.v;
        if (this._finish(final)) out.toPeer.push({ t: 'pb', a: 'commit-ok', v: final });
        break;
      }
      case 'commit-ok': if (this.proposal) this._finish(msg.v); break;
      case 'char': if (this.fighters.some(f => f.id === msg.v)) { this.cur.opp = msg.v; this._cleared(); } break;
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
    // the main buttons sit in a row (left/right); the stage and fighter lists run top to bottom (up/down)
    if (btn === 'left') this.cursor = (this.cursor + MAIN.length - 1) % MAIN.length;
    else if (btn === 'right') this.cursor = (this.cursor + 1) % MAIN.length;
    if (btn !== 'a') return;
    const item = MAIN[this.cursor];
    if (item === 'Rematch') { if (!this.changed()) this._setReady(out); }
    else if (item === 'OK') this._setReady(out);
    else if (item === 'Stage Select') {
      if (this.stageOwner === 'opp') return;
      if (this.stageOwner !== 'me') { this.stageOwner = 'me'; this.stageTs = this.now; out.toPeer.push({ t: 'pb', a: 'stage-open', ts: this.now }); }
      this.mode = 'stage'; this.cursor = Math.max(0, this.stages.findIndex(s => s.code === this.cur.stage));
    } else if (item === 'Character Select') {
      this.mode = 'chars'; this.cursor = Math.max(0, this.fighters.findIndex(f => f.id === this.cur.me));
    } else if (item === 'Return to Search') {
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
      this.cursor = this.mode === 'stage' ? 1 : 2;
      this.mode = 'main';
    }
  }

  _setReady(out) {
    this.ready.me = this.key();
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

  view() {
    const secs = Math.max(0, Math.ceil((this.deadline - this.now) / 1000));
    const title = this.won ? 'YOU WIN' : 'YOU LOSE';
    const stageName = this.stages.find(s => s.code === this.cur.stage)?.name ?? this.cur.stage;
    const name = id => this.fighters.find(f => f.id === id)?.name ?? id;
    const k = this.key();
    const tag = r => (r === k ? '  (Ready)' : '');
    const lines = [`Stage: ${stageName}`, `You: ${name(this.cur.me)}${tag(this.ready.me)}    Opponent: ${name(this.cur.opp)}${tag(this.ready.opp)}`];
    lines.push(...this.rankLines());
    if (this.done) {
      const msg = { rematch: 'Rematch!', change: 'Loading next fight...', search: 'Returning to search...' }[this.done.result];
      return { title, timer: secs, timerHot: false, items: [], lines: [...lines, msg] };
    }
    let items;
    if (this.mode === 'main') {
      items = MAIN.map((label, i) => ({ label, sel: i === this.cursor,
        dim: (label === 'Rematch' && this.changed()) || (label === 'Stage Select' && this.stageOwner === 'opp') }));
      if (this.stageOwner === 'opp') lines.push('Opponent is choosing the stage');
      else if (this.ready.opp === k && this.ready.me !== k) lines.push(this.changed() ? 'Opponent is ready - press OK' : 'Opponent wants a rematch');
      else if (this.ready.me === k || this.proposal) lines.push('Waiting for opponent...');
      else if (this.changed()) lines.push('Press OK to fight with the changes');
      if (!this.rated) lines.push('Friendly match (ranked series rate their first 3 matches)');
    } else {
      const list = this.mode === 'stage' ? this.stages.map(s => ({ v: s.code, label: s.name })) : this.fighters.map(f => ({ v: f.id, label: f.name }));
      const curV = this.mode === 'stage' ? this.cur.stage : this.cur.me;
      const start = Math.min(Math.max(0, this.cursor - Math.floor(LIST_ROWS / 2)), Math.max(0, list.length - LIST_ROWS));
      items = list.slice(start, start + LIST_ROWS).map((e, i) => ({ label: e.label, sel: start + i === this.cursor, mark: e.v === curV }));
      lines.push(this.mode === 'stage' ? 'Choose the stage (B: back)' : 'Choose your fighter (B: back)');
    }
    return { title, timer: secs, timerHot: secs <= 10, list: this.mode !== 'main', items, lines };
  }
}
