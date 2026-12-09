// Pure helpers for the Tournament screens: turn the server's tn.state bracket into columns the launcher draws.
// No DOM here (tested with node: bridge/test/tournament-view.test.js).

const slot = (t, s, k) => {
  const pid = s[k];
  return { id: pid, name: pid === 'BYE' ? 'BYE' : pid ? (t.names?.[pid] ?? pid) : 'TBD', wins: (pid && s.wins?.[pid]) || 0, won: !!pid && s.winner === pid };
};

function setView(t, s) {
  return {
    id: s.id, side: s.side, round: s.round, bestOf: s.bestOf, state: s.state,
    a: slot(t, s, 'a'), b: slot(t, s, 'b'),
    live: s.state === 'playing', called: s.state === 'called', matchId: s.matchId ?? null,
    hidden: s.a === 'BYE' || s.b === 'BYE',
  };
}

/** {W: [[set...] per round], L: [...], GF: [GF, GF2 when in play]} */
export function bracketColumns(t) {
  const W = [], L = [], GF = [];
  for (const s of t.sets ?? []) {
    const v = setView(t, s);
    if (s.side === 'W') (W[s.round - 1] ??= []).push(v);
    else if (s.side === 'L') (L[s.round - 1] ??= []).push(v);
    else if (s.id === 'GF' || s.state !== 'waiting') GF.push(v);
  }
  return { W, L, GF };
}

export function roundName(side, round, last) {
  if (side === 'GF') return round === 2 ? 'Grand final reset' : 'Grand final';
  const s = side === 'W' ? 'Winners' : 'Losers';
  return round === last ? `${s} final` : `${s} round ${round}`;
}

/** Where a player stands: open | called | playing | waiting | eliminated | champion | spectator */
export function myStatus(t, pid) {
  const inIt = (t.entrants ?? []).some(e => e.id === pid);
  if (!inIt) return { kind: 'spectator' };
  if (t.state === 'open') return { kind: 'open', checkedIn: t.entrants.find(e => e.id === pid).checkedIn };
  if (t.champion === pid) return { kind: 'champion' };
  const mine = (t.sets ?? []).find(s => (s.state === 'called' || s.state === 'playing') && (s.a === pid || s.b === pid));
  if (mine) return { kind: mine.state, setId: mine.id };
  const losses = (t.sets ?? []).filter(s => s.state === 'done' && s.loser === pid).length;
  if (losses >= 2 || t.state === 'done') return { kind: 'eliminated' };
  return { kind: 'waiting' };
}

/** The created-fighters setting line: the host may switch it while the tournament is open; others only see it. */
export function creationSetting(t, me) {
  const on = t?.allowCreations === true;
  return { canToggle: !!t && t.hostId === me && t.state === 'open', on, text: `Created fighters: ${on ? 'allowed' : 'not allowed'}` };
}
