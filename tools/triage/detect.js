// SPDX-License-Identifier: MIT
// detect.js - reads one player report (bridge/src/report.js) and finds the known problems in it. Report text comes from
// players' PCs: it is only matched and quoted, never run, and sizes are capped.
import zlib from 'node:zlib';

const MAX = 32 * 1024 * 1024, MAX_LINE = 400;
const DROP = {
  link: 'the opponent went silent', disconnected: 'the rollback link was cut', stalled: 'the fight stood still waiting for the opponent',
  'never-connected': 'the two games never connected', 'never-started': "the opponent's game never started the fight",
  desync: 'a rollback snapshot could not be loaded',
};

/** What each kind of problem is: how bad (1 = first), where its log lines come from and how to go after it. */
export const KINDS = {
  crash: { sev: 1, code: [],
    repro: 'Repeat what the notes and the last log lines describe, with the same launcher version. For a crash in sc6hook.dll, look the offset up in a build of that version; for another module, see what the mod was doing just before.',
    unknown: "The call stack: Windows' record holds only the module and offset. Ask the player for the .dmp file in %LOCALAPPDATA%\\CrashDumps (tools/minidump_fault.py reads it)." },
  hang: { sev: 1, code: [],
    repro: 'Repeat the last steps in the log and watch whether the game stops answering.',
    unknown: 'Where it hung: Windows records no address for a hang.' },
  desync: { sev: 1, code: ['rb_checksum', '# match=%s', 'DESYNC at frame'],
    repro: 'Run tools/two_launchers.js with the same fighters and a similar ping, then compare the two sc6hook_sums.txt files with tools/ggposums.py.',
    unknown: 'Which part of the game state differs: the checksum only says that it does, from the named frame on.' },
  drop: { sev: 1, code: ["'lost the opponent'", 'gg_net_state("lost '],
    repro: 'Run tools/two_launchers.js with a similar ping and loss; for a silent opponent, close one launcher or cut its network mid-fight.',
    unknown: 'What happened on the other PC, unless its report is named above.' },
  'no-link': { sev: 2, code: ['no link after'],
    repro: 'Check UDP 7461 on the server first, then try two PCs on the same kind of networks as the players.',
    unknown: 'The router or firewall type on each side.' },
  'game-closed': { sev: 2, code: ['our game was lost'],
    repro: 'Repeat the last log lines. If nothing closes the game, the player probably closed it.',
    unknown: 'Why it closed. Windows recorded no crash, so the player or another program may have closed it. Launchers before the crash records (2026-12-16) never say.' },
  creation: { sev: 2, code: ['created fighters ${'],
    repro: 'Build the same kind of created fighter and pick it in a lobby match.',
    unknown: 'Which part of the fighter failed, if the game log does not say.' },
  restart: { sev: 2, code: ["'restart')"],
    repro: 'Fight and pick Rematch several times with tools/two_launchers.js --rematch.',
    unknown: 'What the game was showing when the restart failed.' },
  'rollback-start': { sev: 2, code: ['ggpo: start_session failed', 'ggpo: add_player failed'],
    repro: 'Start a match while another program holds the same UDP port.',
    unknown: 'Which program held the port.' },
  version: { sev: 2, code: ['version guard: '],
    repro: 'Install the older version, then update over it while the game runs.',
    unknown: 'How the player updated.' },
};

export function readReport(gz) {
  const r = JSON.parse(zlib.gunzipSync(gz, { maxOutputLength: MAX }).toString('utf8'));
  if (!r || typeof r !== 'object' || !Array.isArray(r.files) || !r.meta || typeof r.meta !== 'object') throw new Error('not a report');
  return r;
}

const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const word = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const DAY = 86400000;
// log times are the player's local time: kept as "UTC" numbers and only compared with each other
const at = (Y, M, D, h, m, s) => Date.UTC(+Y, +M - 1, +D, +h, +m, +s);

function launcherLines(name, text) {
  const n = /^launcher-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.log$/.exec(name);
  if (!n) return null;
  let prev = at(...n.slice(1)), day = at(n[1], n[2], n[3], 0, 0, 0);
  const start = prev, lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\[(\d\d):(\d\d):(\d\d)/.exec(raw);
    if (m) {
      let t = day + ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000;
      if (t < prev - DAY / 2) { day += DAY; t += DAY; }       // past midnight
      prev = t;
    }
    if (raw) lines.push({ t: prev, line: raw.slice(0, MAX_LINE) });
  }
  return { start, lines };
}

/** Lines that carry a date: the mod log (launchers from 2026-12-16 on), UE4SS and the crash records. */
function datedLines(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/.exec(raw);
    if (m) out.push({ t: at(...m.slice(1)), line: raw.slice(0, MAX_LINE) });
  }
  return out;
}

function readSums(text) {
  const h = /^# match=([\w-]+) side=([12])\r?\n/.exec(text);
  if (!h) return null;
  const frames = new Map();
  for (const l of text.split(/\r?\n/)) {
    const f = l.split(/\s+/);
    if (f.length === 5 && /^\d+$/.test(f[0]) && f[3] === '1') frames.set(+f[0], { round: f[1], time: f[2], sum: f[4] });
  }
  return { match: h[1], side: +h[2], frames };
}

/** One launcher log line -> [kind, sub, title, match id] or null. An opponent or player who chose to leave is no problem. */
function problemIn(line) {
  let m;
  if ((m = /bridge: match ([\w-]+): lost the opponent \(([\w-]+)\)/.exec(line)))
    return m[2] === 'left' ? null : ['drop', m[2], `Match dropped: ${DROP[m[2]] ?? m[2]}`, m[1]];
  if ((m = /bridge: match ([\w-]+): DESYNC at frame (\d+)/.exec(line))) return ['desync', 'live', `Games out of step from frame ${m[2]} (live check)`, m[1]];
  if ((m = /bridge: match ([\w-]+): (?:our game was lost|we ended the rematch series) \(game\)/.exec(line)))
    return ['game-closed', '', 'Game closed during a match, no crash recorded', m[1]];
  if ((m = /bridge: match ([\w-]+): no link after \d+ s \((the lobby|the opponent)/.exec(line)))
    return m[2] === 'the lobby' ? ['no-link', 'lobby', 'Could not connect: the lobby never introduced the opponent', m[1]]
      : ['no-link', 'peer', 'Could not connect: the opponent did not answer', m[1]];
  if ((m = /bridge: match ([\w-]+): we ended the rematch series \(restart\)/.exec(line))) return ['restart', '', 'Rematch did not start', m[1]];
  if ((m = /bridge: match ([\w-]+): created fighters (\{.*\})/.exec(line))) {
    const bad = [...m[2].matchAll(/"[LR]":"([a-z]+)"/g)].map(x => x[1]).find(x => x !== 'ok');
    return bad ? ['creation', bad, `Created fighter not built (${bad})`, m[1]] : null;
  }
  if ((m = /version guard: match ([\w-]+) is for netcode/.exec(line))) return ['version', 'match', 'Match refused: the two players have different versions', m[1]];
  if ((m = /version guard: (mismatch|game-updated)\b/.exec(line)))
    return ['version', m[1], m[1] === 'mismatch' ? 'Mod files do not match the launcher' : 'The game was updated and the mod does not fit it', null];
  return null;
}

/** One report -> { file, player, created, version, ..., problems: [{ kind, key, title, match, occ, t, version, evidence }], sums }. */
export function analyse(report, file) {
  const meta = report.meta, v = meta.versions ?? {}, sys = meta.sys ?? {};
  const gpus = (Array.isArray(sys.gpus) ? sys.gpus : []).map(g => str(g, 80)).filter(g => g && !/virtual|basic (display|render)|remote|parsec/i.test(g));
  const out = {
    file, player: str(meta.playerId, 40) || '?', created: str(meta.created, 40), note: str(meta.note, 2000).trim(),
    version: str(v.launcher, 40) || '?', connection: str(v.ctype, 20) || '?', gpu: gpus.join(' + ') || '?', windows: str(sys.windows, 60) || '?',
    problems: [], sums: null, ping: null,
  };
  const texts = report.files.filter(f => typeof f?.name === 'string' && typeof f.text === 'string');
  const get = name => texts.find(f => f.name === name)?.text ?? '';
  const sessions = texts.map(f => launcherLines(f.name, f.text)).filter(Boolean).sort((a, b) => a.start - b.start);
  for (const s of sessions) s.version = s.lines.map(l => /launcher: version (\S{1,40})/.exec(l.line)?.[1]).find(Boolean) ?? out.version;
  const hook = datedLines(get('sc6hook.log')), ue = datedLines(get('UE4SS-filtered.log'));
  const near = (list, t, before, n) => list.filter(l => l.t <= t + 2000 && l.t >= t - before).slice(-n).map(l => l.line);
  const add = (kind, sub, title, t, match = null, upto = null) => {
    const s = sessions.filter(x => x.start <= t).at(-1), lines = s?.lines ?? [];
    const end = upto ?? lines.findLastIndex(l => l.t <= t + 2000);
    const key = sub ? `${kind}-${sub}` : kind, occ = match ?? `${out.player}@${t}`;
    if (out.problems.some(p => p.key === key && p.occ === occ)) return;
    out.problems.push({ kind, key, title, match, occ, t, version: s?.version ?? out.version,
      evidence: { launcher: lines.slice(Math.max(0, end - 19), end + 1).map(l => l.line), mod: near(hook, t, 60000, 15), game: near(ue, t, 30000, 10) } });
  };

  // crashes first: a lost game next to a crash record is that crash, not a problem of its own
  const crashes = [], first = sessions[0]?.start ?? Infinity;
  for (const { t, line } of datedLines(get('game-crashes.txt'))) {
    if (t < first) continue;                                  // from before the sessions in this report
    crashes.push(t);
    const c = /\] crash module=(\S+) version=\S+ code=(\S+) offset=(\S+)/.exec(line);
    if (c) add('crash', `${word(c[1])}-${word(c[3])}`, `Game crashed in ${c[1]} (code ${c[2]}, offset ${c[3]})`, t);
    else add('hang', '', 'Game stopped answering', t);
  }
  for (const s of sessions) s.lines.forEach(({ t, line }, i) => {
    const p = problemIn(line);
    if (!p || (p[0] === 'game-closed' && crashes.some(c => Math.abs(c - t) <= 60000))) return;
    add(p[0], p[1], p[2], t, p[3], i);
  });
  for (const { t, line } of hook) {
    if (t >= first && /ggpo: (start_session|add_player) failed/.test(line)) add('rollback-start', '', 'Rollback session did not start', t);
  }
  const ping = [...get('sc6hook.log').matchAll(/ggpo: frame=.*? ping=(\d+) ms/g)].map(m => +m[1]).sort((a, b) => a - b);
  if (ping.length) out.ping = ping[ping.length >> 1];
  out.sums = readSums(get('sc6hook_sums.txt'));
  out.lastT = sessions.at(-1)?.lines.at(-1)?.t ?? 0;
  out.lastVersion = sessions.at(-1)?.version ?? out.version;
  out.lines = sessions.at(-1)?.lines.slice(-20).map(l => l.line) ?? [];
  return out;
}
