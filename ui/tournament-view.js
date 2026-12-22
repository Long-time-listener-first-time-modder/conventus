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
  if ((t.dq ?? []).includes(pid)) return { kind: 'eliminated' };      // disqualified, or dropped out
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

/** The left-hand panels this viewer gets: Organizer and Stream crew only when the server sent their data; Stream for a
 *  Stream; Commentary for a Stream Tech or a Commentator. */
export const panels = t => ['players', ...(t.staff ? ['organizer'] : []), ...(t.crew ? ['crew'] : []),
  ...((t.me?.roles ?? []).includes('stream') ? ['stream'] : []),
  ...((t.me?.roles ?? []).some(r => r === 'tech' || r === 'commentator') ? ['commentary'] : [])];   // commentary.js

/** Roles the viewer may give or take on a person: [{role, on}] (empty: no menu). */
export function roleMenu(t, me, id) {
  if (!me || me === id || id === t.hostId) return [];
  const creator = t.hostId === me, acting = t.acting === me, tech = has(t, 'tech', me);
  const may = [...(creator ? ['mod'] : []), ...(creator || acting ? ['tech'] : []), ...(creator || acting || tech ? ['stream', 'commentator'] : [])];
  return may.filter(r => !(r === 'stream' || r === 'commentator') || !entrant(t, id) || has(t, r, id))
    .map(role => ({ role, on: has(t, role, id) }));
}

/** Entrants, then role holders not in the bracket: [{id, name, tags}]. */
/** Streams and Commentators follow the set on stream (the server already sends them there); null for anyone else. */
export function followSet(t) {
  const r = t?.me?.roles ?? [];
  return t?.streamSet && (r.includes('stream') || r.includes('commentator')) ? t.streamSet : null;
}

/** A set's round label from its id (W1-2, L3-1, GF, GF2), with the side's last round named "final". */
function setRound(t, id) {
  if (id === 'GF' || id === 'GF2') return roundName('GF', id === 'GF2' ? 2 : 1);
  const m = /^([WL])(\d+)-/.exec(id ?? '');
  if (!m) return id ?? '';
  const last = Math.max(...(t.sets ?? []).map(s => (s.id ?? '').startsWith(m[1]) ? Number(/^[WL](\d+)-/.exec(s.id)?.[1] ?? 0) : 0));
  return roundName(m[1], Number(m[2]), last);
}
const cardPlayer = (t, s, id) => ({ id, name: t.names?.[id] ?? id ?? '?', seed: t.seeds?.[id] ?? null, wins: s.wins?.[id] ?? 0 });

/** The Stream Tech's multiview board: one card per called or playing set. close = both players at match point;
 * upset = the lower seed (the bigger number) leads. */
export function setCards(t) {
  return (t?.sets ?? []).filter(s => s.state === 'called' || s.state === 'playing').map(s => {
    const a = cardPlayer(t, s, s.a), b = cardPlayer(t, s, s.b), need = Math.ceil((s.bestOf ?? 3) / 2);
    const lead = a.wins > b.wins ? a : b.wins > a.wins ? b : null, other = lead === a ? b : a;
    return {
      id: s.id, round: setRound(t, s.id), state: s.state, bestOf: s.bestOf, a, b, onStream: t.streamSet === s.id,
      close: a.wins === need - 1 && b.wins === need - 1,
      upset: !!lead && lead.seed != null && other.seed != null && lead.seed > other.seed,
    };
  });
}

/** What the OBS overlay page shows: the set on stream (names, seeds, score, round), or live:false. */
export function obsState(t, title) {
  const s = (t?.sets ?? []).find(x => x.id === t?.streamSet);
  if (!s) return { live: false, title };
  const p = id => { const c = cardPlayer(t, s, id); return { name: c.name, seed: c.seed, wins: c.wins }; };
  return { live: true, title, round: setRound(t, s.id), bestOf: s.bestOf, a: p(s.a), b: p(s.b) };
}

export function people(t) {
  const ids = [t.hostId, ...(t.entrants ?? []).map(e => e.id), ...Object.values(t.roles ?? {}).flat()];
  return [...new Set(ids.filter(Boolean))].map(id => ({ id, name: t.names?.[id] ?? id, tags: tagsOf(t, id) }));
}

// ---------- big tournaments (up to 500 players) ----------

/** Applies a `tn.delta` (rust-server tn_scale.rs: the same for everyone; tn.me carries the viewer's own part) to the tournament the launcher holds. Returns the new tournament, or
 *  null when it can't be applied (another tournament, or a missed update): then ask the server with tn.sync. */
export function applyDelta(t, m) {
  if (!t || !m || t.id !== m.id || t.rev !== m.base) return null;
  const n = { ...t, rev: m.rev }, d = m.d ?? {};
  if (d.set) Object.assign(n, d.set);
  for (const k of d.unset ?? []) delete n[k];
  if (d.sets) {
    const at = new Map((n.sets ?? []).map((s, i) => [s.id, i]));
    n.sets = [...(n.sets ?? [])];
    for (const s of d.sets) { const i = at.get(s.id); if (i == null) n.sets.push(s); else n.sets[i] = s; }
  }
  if (d.entrants) {
    const del = new Set(d.entrants.del ?? []);
    const e = (n.entrants ?? []).filter(x => !del.has(x.id)), at = new Map(e.map((x, i) => [x.id, i]));
    for (const x of d.entrants.up ?? []) { const i = at.get(x.id); if (i == null) { at.set(x.id, e.length); e.push(x); } else e[i] = x; }
    n.entrants = e;
  }
  for (const k of ['names', 'calls']) {
    if (!d[k]) continue;
    const o = { ...(n[k] ?? {}) };
    for (const x of d[k].del ?? []) delete o[x];
    Object.assign(o, d[k].up ?? {});
    n[k] = o;
  }
  return n;
}

/** Applies a `tn.me` (the viewer's own roles, and the staff / crew data their roles see) to the tournament held. */
export function applyMe(t, m) {
  if (!t || !m || t.id !== m.id) return null;
  const n = { ...t };
  for (const k of ['me', 'staff', 'crew']) { if (k in m) n[k] = m[k]; else delete n[k]; }
  return n;
}

/** A bracket too big to draw whole: shown a round at a time with a search. */
export const isBig = t => (t?.entrants?.length ?? 0) > 32;

/** Rounds on a side ('W' | 'L'). */
export const roundCount = (t, side) => Math.max(0, ...(t?.sets ?? []).filter(s => s.side === side).map(s => s.round));

/** The round to open a big bracket on: the viewer's own running set, else the earliest round with a set called or on. */
export function liveRound(t, me) {
  const sets = t?.sets ?? [];
  const mine = sets.find(s => (s.state === 'called' || s.state === 'playing') && (s.a === me || s.b === me));
  if (mine && mine.side !== 'GF') return { side: mine.side, round: mine.round };
  for (const side of ['W', 'L']) {
    const r = sets.filter(s => s.side === side && (s.state === 'called' || s.state === 'playing')).map(s => s.round);
    if (r.length) return { side, round: Math.min(...r) };
  }
  return t?.state === 'done' ? { side: 'GF', round: 1 } : { side: 'W', round: 1 };
}

/** Sets whose players' names contain q (any case), byes left out, at most `limit`: [setView]. */
export function searchSets(t, q, limit = 40) {
  const needle = String(q ?? '').trim().toLowerCase();
  if (!needle) return [];
  const out = [];
  for (const s of t?.sets ?? []) {
    if (s.a === 'BYE' || s.b === 'BYE') continue;
    const hit = [s.a, s.b].some(id => id && (t.names?.[id] ?? '').toLowerCase().includes(needle)) || (s.id ?? '').toLowerCase() === needle;
    if (hit) { out.push(setView(t, s)); if (out.length >= limit) break; }
  }
  return out;
}

/** People matching q (name, any case), at most `limit`; with the total that matched. */
export function filterPeople(list, q, limit = 120) {
  const needle = String(q ?? '').trim().toLowerCase();
  const all = needle ? list.filter(p => (p.name ?? '').toLowerCase().includes(needle)) : list;
  return { shown: all.slice(0, limit), total: all.length };
}

/** The Stream Tech's board for a big bracket: the set on stream, close ones, upsets, then the top seeds; at most `limit`. */
export function boardCards(t, limit = 24) {
  const best = c => Math.min(c.a.seed ?? 999, c.b.seed ?? 999);
  const cards = setCards(t).sort((x, y) => (y.onStream - x.onStream) || (y.close - x.close) || (y.upset - x.upset) || (best(x) - best(y)));
  return { shown: cards.slice(0, limit), total: cards.length };
}

/** A Mod's result tools are locked on a set they play in (the server refuses them); the Creator is not limited. */
export const lockedForMe = (t, s, me) => !!s && t?.hostId !== me && (s.a === me || s.b === me);

// what each role is for and where its tools are (the left column's "Your role" box)
const GUIDE = {
  creator: ['Creator', 'You run the tournament: start it, name Mods and Stream Techs, go public.', 'organizer'],
  mod: ['Mod', 'Fix scores, re-call sets, pause, kick or disqualify, hand out invite codes. Not on your own sets.', 'organizer'],
  tech: ['Stream Tech', 'Pick the set on stream, name Streams and Commentators, set up OBS.', 'crew'],
  stream: ['Stream', 'Your game shows the set on stream, for capture. Nothing to press.', 'stream'],
  commentator: ['Commentator', 'Your game follows the set on stream. Go on air from Commentary.', 'commentary'],
  player: ['Player', 'Check in before the start, then press Ready when your match is called.', null],
  spectator: ['Watching', 'Pick a live set to watch it in your game.', null],
};
/** [{tag, title, text, tab}] for each role the viewer holds, highest first. */
export function roleGuide(t, me) {
  return tagsOf(t, me).map(tag => { const [title, text, tab] = GUIDE[tag]; return { tag, title, text, tab }; });
}

/** The bracket as plain data for web pages and graphics (names, not ids), and the sets as CSV. */
export function bracketExport(t) {
  const nm = id => id === 'BYE' ? 'BYE' : id ? (t.names?.[id] ?? id) : null;
  const sets = (t.sets ?? []).map(s => ({
    id: s.id, side: s.side, round: s.round, roundName: setRound(t, s.id), bestOf: s.bestOf, state: s.state,
    a: { name: nm(s.a), wins: (s.a && s.wins?.[s.a]) || 0 }, b: { name: nm(s.b), wins: (s.b && s.wins?.[s.b]) || 0 },
    winner: nm(s.winner), loser: nm(s.loser), winnerTo: s.toW ?? null, loserTo: s.toL ?? null, onStream: t.streamSet === s.id,
  }));
  const data = {
    id: t.id, name: t.name, state: t.state, size: t.size, format: 'Double elimination', players: t.entrants?.length ?? 0,
    champion: nm(t.champion), onStream: t.streamSet ?? null,
    entrants: (t.entrants ?? []).map(e => ({ name: nm(e.id), seed: t.seeds?.[e.id] ?? null, out: (t.dq ?? []).includes(e.id) })),
    sets,
  };
  const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = 'set,round,state,best_of,player_a,wins_a,player_b,wins_b,winner,loser,winner_to,loser_to';
  const rows = sets.filter(s => s.a.name !== 'BYE' && s.b.name !== 'BYE').map(s => [s.id, s.roundName, s.state, s.bestOf, s.a.name, s.a.wins, s.b.name, s.b.wins,
    s.winner, s.loser, s.winnerTo?.set, s.loserTo?.set].map(q).join(','));
  return { json: JSON.stringify(data, null, 2), csv: [head, ...rows].join('\n') + '\n' };
}

// ---------- upcoming tournaments (main menu news) ----------
/** "Sat, Jan 3 · 7:00 PM" in the viewer's own time zone and clock. */
export function newsWhen(ms, locale) {
  const d = new Date(ms);
  const day = d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
}
/** The days a start can be picked on: today and the next 119, as [{value: 'YYYY-MM-DD', label}]. */
export function newsDays(now = Date.now(), locale, n = 120) {
  const out = [], d = new Date(now);
  d.setHours(12, 0, 0, 0);
  for (let i = 0; i < n; i++) {
    const v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ value: v, label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' }) });
    d.setDate(d.getDate() + 1);
  }
  return out;
}
/** A day ('YYYY-MM-DD') plus hour and minute, local time, as ms. */
export function newsStart(day, hour, minute) {
  const [y, m, d] = String(day).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, Number(hour) || 0, Number(minute) || 0, 0, 0).getTime();
}
