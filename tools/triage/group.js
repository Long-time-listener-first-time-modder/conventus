// SPDX-License-Identifier: MIT
// group.js - the analysed reports -> one list of problems, worst first, each counted once per match or crash.
import { compareSemver } from '../../bridge/src/updatecheck.js';
import { KINDS } from './detect.js';

/** Compares the two players' checksum files of each match (adds a desync problem to both); returns how many it could compare. */
export function addDesyncs(reports) {
  const by = new Map();
  for (const r of reports) if (r.sums) by.set(r.sums.match, [...(by.get(r.sums.match) ?? []), r]);
  let compared = 0;
  for (const [match, rs] of by) {
    const a = rs.find(r => r.sums.side === 1), b = rs.find(r => r.sums.side === 2 && r.player !== a?.player);
    if (!a || !b) continue;
    const common = [...a.sums.frames.keys()].filter(f => b.sums.frames.has(f)).sort((x, y) => x - y);
    if (!common.length) continue;
    compared++;
    const bad = common.filter(f => a.sums.frames.get(f).sum !== b.sums.frames.get(f).sum);
    if (!bad.length) continue;
    const f = a.sums.frames.get(bad[0]);
    const detail = `Match ${match}: first difference at frame ${bad[0]} (round ${+f.round + 1}, game time ${f.time}); ${bad.length} of ${common.length} compared frames differ.`;
    for (const r of [a, b]) r.problems.push({ kind: 'desync', key: 'desync', title: 'The two games went out of sync (desync)', match, occ: match,
      t: r.lastT, version: r.lastVersion, detail, evidence: { launcher: r.lines, mod: [], game: [] } });
  }
  return compared;
}

const count = (rs, key) => {
  const m = new Map();
  for (const r of rs) m.set(r[key], (m.get(r[key]) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};

/** status: { id: { state: 'fixing'|'fixed', version } }. */
export function group(reports, status = {}) {
  const compared = addDesyncs(reports), by = new Map();
  for (const r of reports) for (const p of r.problems) {
    if (!by.has(p.key)) by.set(p.key, { id: p.key, kind: p.kind, title: p.title, sev: KINDS[p.kind].sev, hits: [] });
    by.get(p.key).hits.push({ report: r, problem: p });
  }
  // one line per player for "what they share": a player who reports ten times is still one PC
  const pcs = rs => [...new Map(rs.map(r => [r.player, r])).values()];
  const everyone = pcs(reports);
  const problems = [...by.values()].map(g => {
    const rs = [...new Set(g.hits.map(h => h.report))], mine = pcs(rs), st = status[g.id] ?? {};
    // the same match or crash in several reports: one line of evidence per player and match is enough
    const hits = [...new Map(g.hits.map(h => [h.report.player + ' ' + h.problem.occ, h])).values()];
    const versions = new Map(), seen = new Set();
    for (const { problem: p } of hits) if (!seen.has(p.occ)) { seen.add(p.occ); versions.set(p.version, (versions.get(p.version) ?? 0) + 1); }
    const back = st.state === 'fixed' && hits.some(h => (compareSemver(h.problem.version, st.version) ?? -1) >= 0);
    const matches = new Set(hits.map(h => h.problem.match).filter(Boolean));
    return { ...g, hits, state: back ? 'came back' : st.state ?? 'new', fixedIn: st.version ?? null, times: seen.size, reports: rs, players: mine.length,
      versions: [...versions].sort((a, b) => b[1] - a[1]),
      shared: ['version', 'connection', 'gpu', 'windows'].map(key => ({ key, total: mine.length, all: everyone.length,
        values: count(mine, key).map(([value, n]) => ({ value, n, all: everyone.filter(r => r[key] === value).length })) })),
      // the other PC of the same match often shows the cause
      others: reports.flatMap(r => r.problems.filter(p => p.key !== g.id && matches.has(p.match)).map(p => ({ player: r.player, match: p.match, title: p.title }))) };
  });
  const rank = p => (p.state === 'came back' ? 0 : p.state === 'fixed' ? 2 : 1);
  problems.sort((a, b) => rank(a) - rank(b) || a.sev - b.sev || b.players - a.players || b.times - a.times || (a.id < b.id ? -1 : 1));
  return { problems, unknown: reports.filter(r => !r.problems.length), compared, reports, players: everyone.length };
}
