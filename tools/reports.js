// SPDX-License-Identifier: MIT
// tools/reports.js - the server owner turns player reports into a fix list
// (docs/design/specs/2026-12-16-report-triage-design.md).
//   node tools/reports.js [--server user@host] [--no-open]             gets new reports (the server is remembered)
//   node tools/reports.js --from <dir>                                 adds the reports of a folder instead
//   node tools/reports.js --status <id> new|fixing|fixed [version]     "fixed" needs the version it is fixed in
// Everything stays in reports/ on this PC (git-ignored): raw/, fixes/<id>.md, summary.html, status.json, config.json.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyse, readReport } from './triage/detect.js';
import { group } from './triage/group.js';
import { brief, page } from './triage/render.js';
import { fetchReports, NAME_RE } from './triage/fetch.js';
import { compareSemver } from '../bridge/src/updatecheck.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
function readJson(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`${f} is damaged: ${e.message}`);
  }
}
const writeJson = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');

export function setStatus(dir, id, state, version) {
  if (!/^[a-z0-9-]+$/.test(id ?? '') || !['new', 'fixing', 'fixed'].includes(state)) throw new Error('usage: --status <id> new|fixing|fixed [version]');
  if (state === 'fixed' && compareSemver(version, version) !== 0) throw new Error('"fixed" needs the version it is fixed in, like 0.3.4-alpha');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'status.json'), st = readJson(f);
  if (state === 'new') delete st[id]; else st[id] = state === 'fixed' ? { state, version } : { state };
  writeJson(f, st);
}

/** Reads <dir>/raw and writes the page and the briefs. */
export function build(dir, root = ROOT) {
  const raw = path.join(dir, 'raw'), fixes = path.join(dir, 'fixes'), reports = [], bad = [];
  fs.mkdirSync(raw, { recursive: true }); fs.mkdirSync(fixes, { recursive: true });
  for (const f of fs.readdirSync(raw).filter(n => NAME_RE.test(n)).sort()) {
    try { reports.push(analyse(readReport(fs.readFileSync(path.join(raw, f))), f)); } catch (e) { bad.push(`${f}: ${e.message}`); }
  }
  const g = group(reports, readJson(path.join(dir, 'status.json')));
  for (const f of fs.readdirSync(fixes).filter(n => n.endsWith('.md'))) fs.rmSync(path.join(fixes, f));   // made new each time
  for (const p of g.problems) fs.writeFileSync(path.join(fixes, p.id + '.md'), brief(p, root));
  fs.writeFileSync(path.join(dir, 'summary.html'), page(g));
  return { ...g, bad };
}

function main(args) {
  const dir = path.join(ROOT, 'reports'), raw = path.join(dir, 'raw'), cfgFile = path.join(dir, 'config.json');
  const opt = n => {
    const i = args.indexOf(n);
    if (i < 0) return null;
    if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`${n} needs a value`);
    return args[i + 1];
  };
  const si = args.indexOf('--status'), from = opt('--from'), server = opt('--server') ?? readJson(cfgFile).server;
  fs.mkdirSync(raw, { recursive: true });
  if (si >= 0) { setStatus(dir, ...args.slice(si + 1, si + 4).filter(a => !a.startsWith('--'))); console.log('Saved.'); }
  else if (from) { for (const f of fs.readdirSync(from).filter(n => NAME_RE.test(n))) fs.copyFileSync(path.join(from, f), path.join(raw, f)); }
  else if (server) { console.log(`${fetchReports({ server, rawDir: raw })} new report(s) from the server.`); writeJson(cfgFile, { server }); }
  else console.log('No server set yet (--server user@host): using the reports already here.');
  const g = build(dir);
  console.log(`${g.reports.length} report(s), ${g.players} player(s), ${g.problems.length} problem(s)`);
  g.problems.forEach((p, i) => console.log(`${i + 1}. [${p.state}] ${p.title} - ${p.times}x, ${p.players} player(s)   ${p.id}`));
  if (g.unknown.length) console.log(`${g.unknown.length} report(s) without a known problem: read their notes on the page.`);
  for (const b of g.bad) console.log('Could not read ' + b);
  const out = path.join(dir, 'summary.html');
  console.log(out);
  if (!args.includes('--no-open') && process.platform === 'win32') spawn('explorer.exe', [out], { detached: true, stdio: 'ignore' }).unref();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
}
