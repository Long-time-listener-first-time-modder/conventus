// Demo of "A new challenger approaches" and the VS screen: the real launcher page (ui/), fed by a stand-in lobby and bridge
// on this PC only. No game, no account, no server. Pictures come from this PC's art cache (none yet: names are shown).
//   node tools/vs_demo.js [--port 7599] [--no-open]
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ROSTER } from '../server/src/roster.js';
import { Agent } from '../bridge/src/agent.js';
import { createThemeStore } from '../bridge/src/themes.js';
import { serveFonts } from '../bridge/src/fonts.js';
import { readCreations, creationOf, thumbTile, thumbFull } from '../bridge/src/creations.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WebSocketServer } = createRequire(path.join(ROOT, 'bridge', 'package.json'))('ws');
const arg = n => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const PORT = Number(arg('--port')) || 7599, ORIGIN = `http://127.0.0.1:${PORT}`;
const ART = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'art');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
// the launcher's own theme requests (Options > Launcher), on a folder of its own: your themes are not touched
const themeDesk = { themes: createThemeStore(path.join(os.tmpdir(), 'sc6-demo-themes')), ownOrigins: () => [ORIGIN] };
const stages = () => { try { return Object.keys(JSON.parse(fs.readFileSync(path.join(ART, 'index.json'), 'utf8')).stages ?? {}); } catch { return []; } };

const BAR = `<div id="vs-demo"><b>Demo</b>
<select data-k="p1"></select><span>vs</span><select data-k="p2"></select><select data-k="stage"></select>
<button data-go="vs">Play VS</button><button data-go="full">Play from match found</button><button data-go="swap">Swap sides</button></div>
<style>#vs-demo { position: fixed; left: 50%; top: 8px; translate: -50% 0; z-index: 2000; display: flex; gap: 8px; align-items: center; padding: 8px 12px; font: 14px sans-serif; color: #ddd;
  background: rgba(6,6,11,.92); border: 1px solid #7d6330; } #vs-demo :is(select, button) { font: inherit; color: #eee; background: #17151c; border: 1px solid #7d6330; padding: 4px 8px; cursor: pointer; }
  body.rec #vs-demo { display: none; }</style>
<script type="module">
  const R = ${JSON.stringify(ROSTER.map(c => [c.id, c.name]))}.concat(CREATED), T = "STAGES".split(',').filter(Boolean), q = new URLSearchParams(location.search);
  const bar = document.getElementById('vs-demo'), sel = k => bar.querySelector('[data-k=' + k + ']');
  const fill = (k, l, v) => { for (const [id, name] of l) sel(k).add(new Option(name, id)); sel(k).value = q.get(k) ?? v; };
  fill('p1', R, 'mitsurugi'); fill('p2', R, 'nightmare'); fill('stage', [...T.map(t => [t, t]), ['random', 'No stage picture']], T[0] ?? 'random');
  if (q.has('rec')) document.body.classList.add('rec');
  const go = how => { if (how === 'swap') { const a = sel('p1').value; sel('p1').value = sel('p2').value; sel('p2').value = a; how = 'vs'; }
    return fetch('/demo?' + new URLSearchParams({ how, p1: sel('p1').value, p2: sel('p2').value, stage: sel('stage').value }), { method: 'POST' }); };
  window.vsDemo = go;
  // the launcher's own keys and clicks stay out of the demo bar
  for (const ev of ['keydown', 'mousedown', 'click']) bar.addEventListener(ev, e => e.stopPropagation());
  bar.addEventListener('click', e => { const how = e.target.dataset?.go; if (how) go(how); });
  for (const k of ['p1', 'p2', 'stage']) sel(k).addEventListener('change', () => go('vs'));
  if (!q.has('rec')) setTimeout(() => go('vs'), 1500);
</script>`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, ORIGIN), send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (req.headers.host !== `127.0.0.1:${PORT}`) return send(403, 'text/plain', '');
  if (url.pathname === '/demo' && req.method === 'POST') { play(Object.fromEntries(url.searchParams)); return send(204, 'text/plain', ''); }
  if (url.pathname === '/config.json') return send(200, TYPES['.json'], JSON.stringify({ lobby: `ws://127.0.0.1:${PORT}/ws`, version: 'demo', roster: ROSTER, launcher: true, modDirOk: true }));
  if (url.pathname === '/stages.json') return send(200, TYPES['.json'], JSON.stringify(stages().map(id => ({ id, name: id }))));
  if (url.pathname === '/fonts.json' || url.pathname === '/fonts/file') return void serveFonts(res, url);
  if (url.pathname.startsWith('/themes/')) return Agent.prototype.serveThemes.call(themeDesk, req, res, url);
  if (url.pathname === '/creations.json') return send(200, TYPES['.json'], JSON.stringify(creations()));
  const ct = url.pathname.match(/^\/art\/creation\/(\d{1,2})(-full)?\.png$/);
  if (ct) { let png = null; try { png = (ct[2] ? thumbFull : thumbTile)(fs.readFileSync(path.join(MOD, 'creations', `${ct[1]}.thumb`))); } catch {} return png ? send(200, 'image/png', png) : send(404, 'text/plain', ''); }
  const art = url.pathname.startsWith('/art/'), base = art ? ART : path.join(ROOT, 'ui');
  const file = path.resolve(base, '.' + (art ? url.pathname.slice(4) : url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
  if (!file.startsWith(base + path.sep)) return send(403, 'text/plain', '');
  fs.readFile(file, (err, data) => {
    if (err) return send(404, 'text/plain', '');
    if (file.endsWith('index.html')) data = data.toString().replace('</body>', () => BAR.replace('STAGES', stages().join(',')).replace('CREATED', () => JSON.stringify(creations().map(c => [`c${c.index}`, `Created: ${c.name}`])).replace(/</g, '\\u003c')) + '</body>');
    send(200, TYPES[path.extname(file)] ?? 'application/octet-stream', data);
  });
});

// your created fighters, read (only) from the mod's folder in the game this PC's launcher uses
const MOD = (() => { try { return path.join(fs.readFileSync(path.join(path.dirname(ART), 'gamedir.txt'), 'utf8').replace(/^\uFEFF/, '').trim(), 'ue4ss', 'Mods', 'SC6NetplayProbe'); } catch { return ''; } })();
const creations = () => { try { return readCreations(MOD); } catch { return []; } };
const lobby = new Set();
let n = 0;
const say = m => { for (const ws of lobby) if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
function player(side, pick) {   // pick: a roster id, or c<index>: one of your created fighters (as the opponent's: with the small picture they would send)
  const p = { side, id: side === 1 ? 'you' : 'opp', username: side === 1 ? 'PlayerOne' : 'PlayerTwo', tier: side === 1 ? 'Gold II' : 'Gold I', char: pick };
  const c = /^c\d+$/.test(pick) ? creationOf(MOD, Number(pick.slice(1))) : null;
  return c ? { ...p, char: 'creation', creation: { name: c.name, style: c.style, thumb: c.thumb } } : p;
}
function play({ how, p1, p2, stage }) {
  const matchId = `demo-${++n}`, players = [player(1, p1), player(2, p2)];
  const m = { matchId, mode: 'ranked', side: 1, seed: 1, stage, players };
  if (how !== 'full') return say({ t: 'match.start', ...m });
  say({ t: 'mm.found', matchId, mode: 'ranked', side: 1, opponent: { id: 'opp', username: 'PlayerTwo' } });
  say({ t: 'cs.state', matchId, mode: 'ranked', phase: 'select', secondsLeft: 30, players: players.map(p => ({ ...p, hover: p.side === 1 ? p.char : null, pick: null })) });
  setTimeout(() => say({ t: 'match.start', ...m }), 3600);
}
new WebSocketServer({ server }).on('connection', (ws, req) => {
  if (!req.url.startsWith('/ws')) return ws.send(JSON.stringify({ t: 'art', state: 'ready' }));   // the bridge's side
  lobby.add(ws); ws.on('close', () => lobby.delete(ws));
  ws.send(JSON.stringify({ t: 'hello', roster: ROSTER }));
  ws.send(JSON.stringify({ t: 'welcome', token: 'demo', player: { id: 'you', username: 'PlayerOne', tier: 'Gold II', rating: 1500 } }));
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`VS screen demo: ${ORIGIN}   (Ctrl+C stops it)`);
  if (!process.argv.includes('--no-open')) spawn('cmd', ['/c', 'start', '', ORIGIN], { stdio: 'ignore', detached: true }).unref();
});
