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

/** The created-fighters setting line: the Creator, acting Creator or a Mod may switch it while the tournament is open; others only see it. */
export function creationSetting(t, me) {
  const on = t?.allowCreations === true;
  return { canToggle: !!t && (t.hostId === me || t.acting === me || (t.roles?.mods ?? []).includes(me)) && t.state === 'open', on, text: `Created fighters: ${on ? 'allowed' : 'not allowed'}` };
}

// ---------- tournament roles (the server decides; these only choose what to draw) ----------
const TAGS = { creator: 'Creator', mod: 'Mod', tech: 'Stream Tech', stream: 'Stream', commentator: 'Commentator', player: 'Player', spectator: 'Spectator', system: 'Conventus' };
const ROLE_KEYS = { mod: 'mods', tech: 'streamTechs', stream: 'streams', commentator: 'commentators' };

export const tagLabel = tag => TAGS[tag] ?? '';

const has = (t, role, id) => (t.roles?.[ROLE_KEYS[role]] ?? []).includes(id);
const entrant = (t, id) => (t.entrants ?? []).some(e => e.id === id);

/** Every tag a person holds, highest first (as the server orders chat tags). */
export function tagsOf(t, id) {
  const r = [];
  if (t.hostId === id) r.push('creator');
  for (const k of ['mod', 'tech', 'stream', 'commentator']) if (has(t, k, id)) r.push(k);
  if (entrant(t, id)) r.push('player');
  return r.length ? r : ['spectator'];
}

/** The left-hand panels this viewer gets: Organizer and Stream crew only when the server sent their data. */
export const panels = t => ['players', ...(t.staff ? ['organizer'] : []), ...(t.crew ? ['crew'] : [])];

/** Roles the viewer may give or take on a person: [{role, on}] (empty: no menu). */
export function roleMenu(t, me, id) {
  if (!me || me === id || id === t.hostId) return [];
  const creator = t.hostId === me, acting = t.acting === me, tech = has(t, 'tech', me);
  const may = [...(creator ? ['mod'] : []), ...(creator || acting ? ['tech'] : []), ...(creator || acting || tech ? ['stream', 'commentator'] : [])];
  return may.filter(r => !(r === 'stream' || r === 'commentator') || !entrant(t, id) || has(t, r, id))
    .map(role => ({ role, on: has(t, role, id) }));
}

/** Entrants, then role holders not in the bracket: [{id, name, tags}]. */
/** The in-game spectator chat: the last 8 tournament chat lines as {tag, name, text}. */
export function specChatLines(chat) {
  return (chat ?? []).slice(-8).map(c => ({ tag: c.tag ?? '', name: c.name ?? '', text: c.text ?? '' }));
}

/** Streams and Commentators follow the set on stream (the server already sends them there); null for anyone else. */
export function followSet(t) {
  const r = t?.me?.roles ?? [];
  return t?.streamSet && (r.includes('stream') || r.includes('commentator')) ? t.streamSet : null;
}

/** The in-game chat state for me: a Stream is a clean feed (Off) unless the Stream Tech turned its chat on. */
export function specChatFor(t, myId, chosen) {
  if ((t?.me?.roles ?? []).includes('stream') && !(t.streamChat ?? []).includes(myId)) return 'off';
  return chosen;
}

export function people(t) {
  const ids = [t.hostId, ...(t.entrants ?? []).map(e => e.id), ...Object.values(t.roles ?? {}).flat()];
  return [...new Set(ids.filter(Boolean))].map(id => ({ id, name: t.names?.[id] ?? id, tags: tagsOf(t, id) }));
}
