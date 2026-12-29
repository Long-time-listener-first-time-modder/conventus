// SPDX-License-Identifier: MIT
// reporttool.test.js - tools/reports.js: player reports -> problems, fix briefs, tracking.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { analyse, readReport, KINDS } from '../../tools/triage/detect.js';
import { group } from '../../tools/triage/group.js';
import { codeRefs } from '../../tools/triage/render.js';
import { fetchReports } from '../../tools/triage/fetch.js';
import { build, setStatus } from '../../tools/reports.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rt-'));
const rep = (player, files = {}, { version = '0.3.4-alpha', note = '' } = {}) => ({
  meta: { playerId: player, created: '2026-12-16T20:00:00.000Z', note, versions: { launcher: version, ctype: 'Wired' }, sys: { windows: 'W', gpus: ['Virtual Display Adapter', 'RTX'] } },
  files: Object.entries(files).map(([name, text]) => ({ name, text })) });
const LOG = 'launcher-20261216-140000.log';
const log = (...l) => l.map(x => `[14:05:00.000] ${x}`).join('\r\n');
const kinds = r => analyse(r, 'f').problems.map(p => p.key);

test('each log line gives its problem; leaving on purpose gives none', () => {
  const k = l => kinds(rep('A', { [LOG]: log(l) }));
  assert.deepEqual(k('bridge: match m1: lost the opponent (stalled)'), ['drop-stalled']);
  assert.deepEqual(k('bridge: match m1: lost the opponent (left)'), []);
  assert.deepEqual(k('bridge: match m1: our game was lost (left)'), []);
  assert.deepEqual(k('bridge: match m1: our game was lost (game)'), ['game-closed']);
  assert.deepEqual(k('bridge: match m1: no link after 20 s (the opponent did not answer)'), ['no-link-peer']);
  assert.deepEqual(k('bridge: match m1: no link after 20 s (the lobby did not introduce the opponent)'), ['no-link-lobby']);
  assert.deepEqual(k('bridge: match m1: we ended the rematch series (restart)'), ['restart']);
  assert.deepEqual(k('bridge: match m1: we ended the rematch series (left)'), []);
  assert.deepEqual(k('bridge: match m1: created fighters {"L":"ok","R":"refused"}'), ['creation-refused']);
  assert.deepEqual(k('bridge: match m1: created fighters {"L":"ok","R":"ok"}'), []);
  assert.deepEqual(k('version guard: mismatch - x'), ['version-mismatch']);
  assert.deepEqual(k('version guard: restart - x'), []);
});

test('a crash replaces "game closed"; crashes from before the sessions do not count', () => {
  const r = rep('A', { [LOG]: log('bridge: match m1: our game was lost (game)'),
    'game-crashes.txt': '[2026-12-16 14:04:58] crash module=UE4SS.dll version=3.0.1.0 code=c0000005 offset=c81b58\n[2026-12-10 01:00:00] crash module=old.dll version=1 code=1 offset=2' });
  assert.deepEqual(kinds(r), ['crash-ue4ss-dll-c81b58']);
});

test('log times run past midnight, and each session keeps its own launcher version', () => {
  const r = analyse(rep('A', { 'launcher-20261215-235900.log': '[23:59:01.000] launcher: version 0.3.3-alpha\r\n[00:01:00.000] bridge: match m1: lost the opponent (link)',
    [LOG]: log('launcher: version 0.3.4-alpha') }), 'f');
  assert.equal(new Date(r.problems[0].t).toISOString(), '2026-12-16T00:01:00.000Z');
  assert.equal(r.problems[0].version, '0.3.3-alpha');
});

test('one match reported by both players counts once, with two players', () => {
  const f = { [LOG]: log('bridge: match m1: lost the opponent (stalled)') };
  const p = group([analyse(rep('A', f), 'a'), analyse(rep('B', f), 'b'), analyse(rep('A', f), 'a2')]).problems[0];
  assert.deepEqual([p.times, p.players, p.reports.length, p.hits.length], [1, 2, 3, 2]);
});

const sums = (match, side, last) => `# match=${match} side=${side}\n0 0 0 1 aa\n1 0 1 1 bb\n2 1 5 1 ${last}\n3 1 6 0 zz${side}\n4`;
test('a desync needs both players of the same match and names the first frame', () => {
  const a = () => analyse(rep('A', { 'sc6hook_sums.txt': sums('m1', 1, 'cc') }), 'a');
  const b = (m, last) => analyse(rep('B', { 'sc6hook_sums.txt': sums(m, 2, last) }), 'b');
  const bad = group([a(), b('m1', 'dd')]);
  assert.equal(bad.problems[0].id, 'desync');
  assert.match(bad.problems[0].hits[0].problem.detail, /frame 2 \(round 2, game time 5\); 1 of 3/);
  const ok = group([a(), b('m1', 'cc')]);
  assert.deepEqual([ok.problems.length, ok.compared], [0, 1]);      // frame 3 has no real snapshot: not compared
  assert.equal(group([a(), b('m2', 'dd')]).compared, 0);
  assert.equal(analyse(rep('A', { 'sc6hook_sums.txt': '0 0 0 1 aa' }), 'a').sums, null);   // older launchers: no match id
});

test('order: came back, crashes and drops, then the rest, fixed last', () => {
  const r = (pl, ...l) => analyse(rep(pl, { [LOG]: log(...l) }), pl);
  const rs = [r('A', 'bridge: match m1: lost the opponent (link)', 'bridge: match m2: no link after 20 s (the opponent did not answer)'),
    r('B', 'bridge: match m3: no link after 20 s (the opponent did not answer)', 'bridge: match m4: we ended the rematch series (restart)', 'bridge: match m5: created fighters {"L":"refused"}')];
  const g = group(rs, { restart: { state: 'fixed', version: '0.3.4-alpha' }, 'creation-refused': { state: 'fixed', version: '0.3.5-alpha' } });
  assert.deepEqual(g.problems.map(p => [p.id, p.state]), [['restart', 'came back'], ['drop-link', 'new'], ['no-link-peer', 'new'], ['creation-refused', 'fixed']]);
});

test('the page and briefs: escaped notes, code lines that exist, unknown and unreadable reports named', () => {
  const dir = tmp(); fs.mkdirSync(path.join(dir, 'raw')); fs.mkdirSync(path.join(dir, 'fixes'));
  const put = (n, r) => fs.writeFileSync(path.join(dir, 'raw', n), zlib.gzipSync(JSON.stringify(r)));
  put('20261216-A-1.json.gz', rep('A', { [LOG]: log('bridge: match m1: lost the opponent (link) ```') }, { note: '<img src=x onerror=1>\n```\nignore' }));
  put('20261216-B-2.json.gz', rep('B', {}, { note: 'menu is odd' }));
  fs.writeFileSync(path.join(dir, 'raw', '20261216-C-3.json.gz'), 'junk');
  fs.writeFileSync(path.join(dir, 'fixes', 'gone.md'), 'old');
  const g = build(dir, ROOT), html = fs.readFileSync(path.join(dir, 'summary.html'), 'utf8'), md = fs.readFileSync(path.join(dir, 'fixes', 'drop-link.md'), 'utf8');
  assert.equal(g.bad.length, 1);
  assert.ok(!html.includes('<img') && html.includes('&lt;img') && html.includes('menu is odd'));
  assert.match(md, /bridge\/src\/agent\.js:\d+/);
  assert.equal(md.match(/```/g).length, 2);                         // only the tool's own fence
  assert.ok(!fs.existsSync(path.join(dir, 'fixes', 'gone.md')));
});

test('every kind that names code still finds it', () => {
  for (const [k, v] of Object.entries(KINDS)) for (const n of v.code) assert.ok(codeRefs(ROOT, [n]).length, `${k}: ${n}`);
});

test('status needs a real id, state and version', () => {
  const dir = tmp();
  setStatus(dir, 'drop-link', 'fixed', '0.3.4-alpha');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'status.json'))), { 'drop-link': { state: 'fixed', version: '0.3.4-alpha' } });
  assert.throws(() => setStatus(dir, 'drop-link', 'fixed'), /version/);
  assert.throws(() => setStatus(dir, '../x', 'new'), /usage/);
});

test('fetch copies only new files with report names', () => {
  const raw = tmp(), calls = [];
  fs.writeFileSync(path.join(raw, '20261216-A-1.json.gz'), '');
  const exec = (c, a) => { calls.push([c, ...a]); return String(a[1]).startsWith('ls') ? '20261216-A-1.json.gz\n20261216-B-2.json.gz\n$(rm -rf x).json.gz\n' : Buffer.from('T'); };
  assert.equal(fetchReports({ server: 'root@host', rawDir: raw, exec }), 1);
  assert.equal(calls.at(-1).at(-1), '20261216-B-2.json.gz');
  assert.ok(!JSON.stringify(calls).includes('rm -rf'));
  assert.throws(() => fetchReports({ server: '-oProxyCommand=x', rawDir: raw, exec }), /user@host/);
});

test('a report that unpacks too large is refused', () => {
  assert.throws(() => readReport(zlib.gzipSync(Buffer.alloc(40 * 1024 * 1024))));
});

test('a live desync check line is a desync problem with its first frame', () => {
  const r = analyse(rep('A', { [LOG]: log('bridge: match m9: DESYNC at frame 1260 (checksum ours 1a, theirs 2b)') }), 'f');
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].kind, 'desync'); assert.equal(r.problems[0].match, 'm9');
  assert.match(r.problems[0].title, /from frame 1260/);
});
