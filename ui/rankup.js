// SPDX-License-Identifier: MIT
// Rank-up screen: a promotion in ranked play. The screen darkens, the new rank's badge spins into frame and slams into
// the middle, then the rank's name and the ELO status show beneath it. Kept plain on purpose ("less is more"): one
// badge, one ring at the impact, two lines of text, Continue.
//   - app.js takes the player out of matchmaking first (search cancelled, the ranked rematch series ended), then calls
//     show(); the screen waits until the launcher is in front of the game.
//   - A press (A, B, Enter, Esc, a click) while it plays skips to the end; once Continue is up, it closes the screen.
//   - Ctrl+Shift+U shows a preview (the next rank on each press), for trying the look without ranking up.
// The planning half (rankUpOf, largeBadge, nextRank, RANKUP_LADDER) has no DOM, so bridge/test/rankup.test.js checks it.
import { rankTier, rankDiv } from './rankicons.js';

/** The ladder of rust-server/core/src/rating.rs (RANK_MINS): each rank's name and the rating it starts at. */
export const RANKUP_LADDER = [
  ['Initiate', [0, 1100, 1200]], ['Squire', [1300, 1350, 1400]], ['Knight', [1450, 1500, 1550]],
  ['Champion', [1600, 1650, 1700]], ['Paladin', [1750, 1800, 1850]], ['Warlord', [1900, 1965, 2030]],
  ['Soul Sovereign', [2100, 2200, 2300]],
].flatMap(([tier, mins]) => mins.map((min, i) => ({ name: `${tier} ${['III', 'II', 'I'][i]}`, min })));

/** Milliseconds: the screen darkens (dim), the badge lands at `impact`, the rank, the ELO and Continue follow. */
export const RU = { dim: 380, spinFrom: 180, impact: 1450, rank: 1600, elo: 1800, ready: 2250 };

const slug = s => s.toLowerCase().replace(/ /g, '-');

/** The big rank-up badge of a rank name ("Knight II" -> ranks/large/knight-ii.webp), or null when it isn't a rank. */
export function largeBadge(name) {
  const t = rankTier(name), d = rankDiv(name);
  return t && d ? `ranks/large/${slug(t)}-${d.toLowerCase()}.webp` : null;
}

/** The rank after `name` on the ladder ({ name, min }), or null at the top (or for a name that isn't a rank). */
export function nextRank(name) {
  const i = RANKUP_LADDER.findIndex(r => r.name === name);
  return i >= 0 && i < RANKUP_LADDER.length - 1 ? RANKUP_LADDER[i + 1] : null;
}

/** What the screen shows for a match.result, or null when it isn't this player's promotion in ranked play. */
export function rankUpOf(m, meId, ladderNames = {}) {
  const rc = m?.rankChange;
  if (!rc?.promoted || !m.ladder || !largeBadge(rc.to?.name)) return null;
  const lv = m.player?.ladders?.[m.ladder] ?? m.player ?? {};
  const delta = m.deltas?.[meId] ?? rc.delta;
  return { matchId: m.matchId, name: rc.to.name, src: largeBadge(rc.to.name), rating: lv.rating ?? null,
    delta: Number.isFinite(delta) ? delta : null, ladderName: ladderNames[m.ladder] ?? '', next: nextRank(rc.to.name) };
}

/** A preview for Ctrl+Shift+U: the rank after `prev` (wrapping round to the first promotion, Initiate II). */
export function previewRankUp(prev, ladderNames = {}) {
  const i = RANKUP_LADDER.findIndex(r => r.name === prev);
  const r = RANKUP_LADDER[i >= 1 && i < RANKUP_LADDER.length - 1 ? i + 1 : 1];
  return { matchId: null, preview: true, name: r.name, src: largeBadge(r.name), rating: r.min + 12, delta: 18,
    ladderName: ladderNames.purist ?? 'Purist Ranked', next: nextRank(r.name) };
}

// ---------- the screen ----------
export function installRankUp({ $, esc, sfx, motionOk, gameInFront = () => false }) {
  const dlg = $('#rank-up'), badge = $('#ru-badge'), ok = $('#ru-ok');
  const [dim, halo, ring, rank, elo, sub] = ['#ru-dim', '#ru-halo', '#ru-ring', '#ru-rank', '#ru-elo', '#ru-sub'].map(s => $(s));
  let anims = [], timers = [], ready = false, onClose = null;

  function clear() { for (const a of anims) a.cancel(); for (const t of timers) clearTimeout(t); anims = []; timers = []; }
  const anim = (el, frames, opts) => { if (el.animate) anims.push(el.animate(frames, { fill: 'both', ...opts })); };

  /** Everything in its final place (motion off, or a press during the show). */
  function finish() {
    clear();
    setReady();                                          // the resting CSS is the final look
  }
  function setReady() {
    if (ready) return;
    ready = true;
    ok.hidden = false;
    anim(ok, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: 'none' });
    ok.focus({ preventScroll: true });
  }

  function play() {
    ok.hidden = true;
    if (!motionOk()) {                                   // motion off: a fade, nothing flies
      finish();
      return anim(dlg, [{ opacity: 0 }, { opacity: 1 }], { duration: 250, fill: 'none' });
    }
    const ease = 'cubic-bezier(.2,.7,.3,1)';
    anim(dim, [{ opacity: 0 }, { opacity: 1 }], { duration: RU.dim, easing: 'ease-out' });
    // spins in from far up the screen, turning on its upright axis like a thrown coin, slows to face front, hangs for
    // a beat big and close, then slams down to its size (the overshoot is the impact)
    const spin = RU.impact - RU.spinFrom, h = dlg.clientHeight || 720;   // px: the page is zoomed (no vh in here)
    anim(badge, [
      { offset: 0, opacity: 0, transform: `translateY(${Math.round(-h * .48)}px) scale(.22) rotateY(0deg)`, easing: 'cubic-bezier(.15,.55,.35,1)' },
      { offset: .1, opacity: 1 },
      { offset: .74, opacity: 1, transform: 'translateY(0) scale(1.42) rotateY(1080deg)', easing: 'ease-in-out' },
      { offset: .86, opacity: 1, transform: `translateY(${Math.round(-h * .01)}px) scale(1.5) rotateY(1080deg)`, easing: 'cubic-bezier(.6,0,1,.6)' },
      { offset: .95, opacity: 1, transform: 'translateY(0) scale(.93) rotateY(1080deg)', easing: 'ease-out' },
      { offset: 1, opacity: 1, transform: 'translateY(0) scale(1) rotateY(1080deg)' },
    ], { duration: spin / .95, delay: RU.spinFrom });
    const hit = RU.impact;
    // the impact: the whole stage shakes once, a ring goes out, the halo behind the badge stays lit
    anim($('#ru-stage'), [0, -9, 7, -4, 2, 0].map((y, i) => ({ offset: i / 5, transform: `translate(${i % 2 ? -y / 2 : y / 3}px, ${y}px)` })),
      { duration: 260, delay: hit, fill: 'none' });
    anim(ring, [{ opacity: .9, transform: 'scale(.55)' }, { opacity: 0, transform: 'scale(2.3)' }], { duration: 650, delay: hit, easing: 'ease-out' });
    anim(halo, [{ opacity: 0, transform: 'scale(.6)' }, { offset: .25, opacity: 1, transform: 'scale(1.15)' }, { opacity: .75, transform: 'scale(1)' }],
      { duration: 900, delay: hit - 40, easing: 'ease-out' });
    for (const [el, at] of [[rank, RU.rank], [elo, RU.elo], [sub, RU.elo + 120]]) {
      anim(el, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 420, delay: at, easing: ease });
    }
    timers.push(setTimeout(() => sfx?.play?.('fire', { force: true }), hit - 30));
    timers.push(setTimeout(setReady, RU.ready));
  }

  /** Shows the rank-up for info (rankUpOf / previewRankUp). Resolves when the player closes it. */
  function show(info) {
    if (!info) return Promise.resolve();
    if (dlg.open) { const r = onClose; onClose = null; r?.(); close(); }
    badge.src = info.src; badge.alt = info.name;
    rank.textContent = info.name;
    const d = info.delta == null ? '' : ` <span class="${info.delta >= 0 ? 'delta-up' : 'delta-down'}">${info.delta >= 0 ? '+' : ''}${esc(info.delta)}</span>`;
    elo.innerHTML = info.rating == null ? '' : `ELO <b>${esc(info.rating)}</b>${d}`;
    const nx = info.next ? `Next: ${esc(info.next.name)} at ${esc(info.next.min)}` : 'The top of the ladder';
    sub.innerHTML = [info.ladderName && esc(info.ladderName), nx, info.preview && 'Preview'].filter(Boolean).join(' · ');
    ready = false;
    return new Promise(resolve => {
      onClose = resolve;
      // over the game: wait until the launcher is in front again (the bridge hides the game when the match ends)
      const start = Date.now();
      const go = () => {
        if (gameInFront() && Date.now() - start < 8000) return timers.push(setTimeout(go, 120));
        dlg.showModal();
        dlg.focus({ preventScroll: true });
        // the badge's picture is ready before it flies (a first rank-up loads it from disk)
        (badge.decode ? badge.decode().catch(() => {}) : Promise.resolve()).then(() => { if (dlg.open) play(); });
      };
      go();
    });
  }
  function close() {
    clear();
    if (dlg.open) dlg.close();
  }
  /** A press: skips the show while it plays, closes the screen once Continue is up. */
  function press() { if (ready) close(); else finish(); }

  dlg.addEventListener('close', () => { if (dlg.open) return; clear(); const r = onClose; onClose = null; r?.(); });
  dlg.addEventListener('cancel', e => { e.preventDefault(); press(); });                       // Esc
  dlg.addEventListener('click', e => { if (e.target !== ok) press(); });
  dlg.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === dlg) { e.preventDefault(); press(); } });
  ok.addEventListener('click', e => { e.stopPropagation(); close(); });
  return { show, press, close, isOpen: () => dlg.open };
}
