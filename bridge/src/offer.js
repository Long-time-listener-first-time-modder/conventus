// SPDX-License-Identifier: MIT
// Ranked match offer overlay (ranked mode design 2026-11-26): shown in the game (over Training) when the hub found an
// opponent that passes both players' filters. Same view shape as PostBattle.view(), so the DLL draws it unchanged.

export const BADGE_LABELS = { wins100: '100 Wins', streak10: '10 Streak', clean50: 'Clean 50', top10: 'Top 10' };
export const badgeLabel = id => (id?.startsWith('tier:') ? id.slice(5) : BADGE_LABELS[id] ?? id);
const CTYPE = { wired: 'Wired', wifi: 'Wi-Fi' };

export class Offer {
  /** @param {{now:number, deadline:number, opponent:object, ping:number, bars:number, ctypes:{me:string,opp:string}}} o */
  constructor({ now, deadline, opponent, ping, bars, ctypes }) {
    Object.assign(this, { now, deadline, opponent: opponent ?? {}, ping, bars, ctypes: ctypes ?? {} });
    this.cursor = 0;          // 0 Accept, 1 Decline
    this.answer = null;
  }

  tick(now) { this.now = now; }

  /** The player answered elsewhere (the launcher window): lock the overlay to that answer. */
  setAnswer(accept) { if (this.answer === null) this.answer = accept === true; }

  /** btn: 'up' | 'down' | 'a' | 'b' ... -> { answer: boolean } once, else {}. */
  input(btn) {
    if (this.answer !== null) return {};
    if (btn === 'left' || btn === 'right') { this.cursor = btn === 'left' ? 0 : 1; return {}; }   // Accept | Decline sit in a row
    if (btn !== 'a') return {};
    this.answer = this.cursor === 0;
    return { answer: this.answer };
  }

  view() {
    const secs = Math.max(0, Math.ceil((this.deadline - this.now) / 1000));
    const o = this.opponent;
    const badges = (o.shownBadges ?? []).map(b => `[${badgeLabel(b)}]`).join(' ');
    const lines = [
      [o.username, o.rank, badges].filter(Boolean).join('   '),
      o.reliability == null ? 'Reliability: new player' : `Reliability ${o.reliability}%`,
      `Ping ${this.ping} ms   ${'|'.repeat(this.bars ?? 1)}   You: ${CTYPE[this.ctypes.me] ?? '?'}   Them: ${CTYPE[this.ctypes.opp] ?? '?'}`,
    ];
    let items = ['Accept', 'Decline'].map((label, i) => ({ label, sel: i === this.cursor }));
    if (this.answer !== null) { items = []; lines.push(this.answer ? 'Waiting for opponent...' : 'Declined - searching again...'); }
    return { title: 'MATCH FOUND', timer: secs, timerHot: secs <= 5, list: false, items, lines };
  }
}
