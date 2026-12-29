// SPDX-License-Identifier: MIT
// Health bar packs in the bridge (healthbars.js), mixed into Agent. HTTP under /healthbars/ for the launcher's
// Options > Advanced > Health bars page (ui/healthbars.js):
//   GET  /healthbars/index.json         { packs, applied, dir, game: { state, pictures, error }, last }
//   GET  /healthbars/game/<name>.png    one of the game's own health bar pictures (made from the player's game files)
//   GET  /healthbars/<id>/<file>        a pack's picture;  GET /healthbars/<id>.sc6bars  the pack as a file to share
//   POST /healthbars/install (a .sc6bars), /healthbars/starter, /healthbars/apply {id|null}, /healthbars/<id>/delete,
//        /healthbars/folder (opens the packs folder) - POSTs only from the launcher's own page.
// Apply builds the pak, closes the hidden game (the watchdog starts it again, as for HDR) and puts the pak in ~mods
// while the game is closed; never during a match. Before every game start barsPrepare() rebuilds the pak when the game
// files changed (a game update) and drops it when its pack is gone.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createBarsStore, exportGamePictures, buildBarsPak, buildBarsPakAsync, readApplied, writeApplied, BARS_PAK, MODS_DIR, BARS_LIMITS, PACK_FILE } from './healthbars.js';
import { readZip } from './themes.js';
import { writeOverlayStyle } from './overlaystyle.js';
import { artStamp } from './gameart/extract.js';

export const DEFAULT_BARS_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'healthbars');
/** the pack the launcher ships with: on from the first game start, until the player chooses in Options (launcher.js sets barsDefault) */
export const DEFAULT_PACK = fileURLToPath(new URL('./healthbars-packs/conventus-moonlit.sc6bars', import.meta.url));
/** shipped beside it, to choose in Options (launcher.js sets barsMore) */
export const MORE_PACKS = [fileURLToPath(new URL('./healthbars-packs/conventus-gilt.sc6bars', import.meta.url))];
/** Bumped when the pak a pack makes changes (2: life bar leant back, soul gauge crops placed; 3: older Conventus packs
 *  brought in line, healthbars.js oldPackFixes; 5: sharp timer digits): an applied pack is rebuilt at the next game start. */
export const BARS_BUILD = '|bars5';
const BUNDLED = '.bundled';                             // in a pack folder: the hash of the shipped pack it holds
const markBundled = (store, id, buf) => fs.writeFileSync(path.join(store.folder(id), BUNDLED), crypto.createHash('sha256').update(buf).digest('hex'));
const CHOSEN = '.chosen';                               // in the packs folder: a pack (or the game's own bars) was put on once
const ADDED = '.added-';                                // + pack id, in the packs folder: a shipped pack was put in the list once (deleted since: it stays away)
const OLD_DEFAULT = 'conventus-gilt';                   // the default until 0.3.19: in every list already, so a missing one was deleted
const LOCKED = ['EBUSY', 'EPERM', 'EACCES'];
const GAME_PICS = '.game';                              // inside the packs folder: the game's own pictures (a cache)

export const barsMethods = {
  barsStore() { return (this._bars ??= createBarsStore(this.barsDir ?? DEFAULT_BARS_DIR)); },
  barsPakPath() { return path.join(this.gameDir, MODS_DIR, BARS_PAK); },
  barsGameDir() { return path.join(this.barsStore().dir, GAME_PICS); },
  barsStamp() { return (this.barsStampFn ?? artStamp)(this.gameDir) + BARS_BUILD; },
  barsBuild(args) { return (this.barsBuildFn ?? buildBarsPak)(args); },

  /** the game's own health bar pictures, made once per game version; state preparing / ready / failed */
  barsGamePictures() {
    const g = (this._barsGame ??= { state: 'idle' });
    if (g.state === 'failed' && Date.now() - g.at > 60000) g.state = 'idle';   // try again a minute later (the game may be installed by then)
    if (g.state === 'idle') {
      g.state = 'preparing';
      setTimeout(() => {
        try {
          const j = (this.barsExportFn ?? exportGamePictures)({ gameDir: this.gameDir, outDir: this.barsGameDir() });
          Object.assign(g, { state: 'ready', pictures: j.pictures.map(({ name, w, h, format, png, path: p }) => ({ name, w, h, format, png, path: p })) });
          this.log?.(`bridge: health bars: ${j.pictures.length} game pictures found`);
        } catch (e) { Object.assign(g, { state: 'failed', error: e.message, at: Date.now() }); this.log?.('bridge: health bars: ' + e.message); }
      }, 0);
    }
    return { state: g.state, pictures: g.pictures ?? [], error: g.error };
  },

  /** pack id (or null: the game's own) -> { ok, applied, restarted, report, message } */
  async barsApply(id) {
    if (this.match) return { ok: false, message: 'Finish the match first.' };
    if (this._barsBusy) return { ok: false, message: 'Already applying a pack.' };
    this._barsBusy = true;
    try {
      const store = this.barsStore(), out = this.barsPakPath(), tmp = out + '.new';
      let report = [];
      if (id) {
        const pack = store.get(id); if (!pack) return { ok: false, message: 'That pack is not on this PC any more.' };
        const r = await (this.barsBuildFn ?? buildBarsPakAsync)({ gameDir: this.gameDir, pack, packDir: store.folder(id) });
        if (this.match) return { ok: false, message: 'Finish the match first.' };      // one began while the pack was built
        report = r.report;
        if (!r.pak) return { ok: false, report, message: 'None of the pack\'s pictures could be used, so nothing changed.' };
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(tmp, r.pak);
      }
      let err = null;
      const place = async () => {
        for (let n = this.barsRetries ?? 80; ; n--) {       // the game is gone, but Windows may hold its pak for a moment longer
          try {
            if (id) fs.renameSync(tmp, out); else fs.rmSync(out, { force: true });
            writeOverlayStyle(store.dir, id, id && store.get(id));
            writeApplied(store.dir, id ? { id, stamp: this.barsStamp() } : null);
            return fs.writeFileSync(path.join(store.dir, CHOSEN), '');
          } catch (e) {
            if (LOCKED.includes(e.code) && n > 0) { await new Promise(r => setTimeout(r, this.barsRetryMs ?? 250)); continue; }
            err = e; try { fs.rmSync(tmp, { force: true }); } catch {}
            return;
          }
        }
      };
      const running = this.gameState?.() !== 'missing';
      let restarted = false;
      if (running && this.closeGameFn) { await this.hdrRestart(place); restarted = true; }
      else await place();
      if (err) {
        const locked = LOCKED.includes(err.code);
        return { ok: false, report, message: locked ? 'The game has its health bar file open: close the game, then press Apply again.' : 'Could not write the health bar file: ' + err.message };
      }
      this.log?.(`bridge: health bars ${id ? `"${id}" applied` : 'back to the game\'s own'}${restarted ? ' (game restarted)' : ''}`);
      const later = running && !restarted;
      return { ok: true, applied: id ?? null, restarted, report,
        message: (id ? 'Applied.' : 'Back to the game\'s own health bars.') + (later ? ' They show from the next time the game starts.' : restarted ? ' The game restarts to load them.' : '') };
    } catch (e) { return { ok: false, message: e.message }; }
    finally { this._barsBusy = false; }
  },

  /** before a game start, until a choice was made: the shipped pack is installed and put on. Never stops the start. */
  async barsFirstUse() {
    this.barsAddShipped();
    this.barsRefreshDefault();
    for (const f of this.barsMore ?? []) this.barsRefreshDefault(f);
    try {
      const store = this.barsStore(), chosen = path.join(store.dir, CHOSEN);
      if (!this.barsDefault || fs.existsSync(chosen)) return;
      if (readApplied(store.dir)) return fs.writeFileSync(chosen, '');
      const buf = fs.readFileSync(this.barsDefault), name = path.parse(this.barsDefault).name;
      const id = store.get(name) ? name : store.install(buf).id;                          // a start that failed before left it installed
      markBundled(store, id, buf);
      const r = await this.barsApply(id);
      if (!r.ok) this.log?.('bridge: health bars: the launcher\'s own pack was not put on - ' + r.message);
    } catch (e) { this.log?.('bridge: health bars: ' + e.message); }
  },

  /** the shipped packs join the list, each once; what is on stays on */
  barsAddShipped() {
    for (const f of [this.barsDefault, ...(this.barsMore ?? [])].filter(Boolean)) try {
      const store = this.barsStore(), id = path.parse(f).name, mark = path.join(store.dir, ADDED + id);
      if (fs.existsSync(mark)) continue;
      const deleted = id === OLD_DEFAULT && fs.existsSync(path.join(store.dir, CHOSEN));
      if (!store.get(id) && !deleted) { const buf = fs.readFileSync(f); store.install(buf, { id }); markBundled(store, id, buf); }
      fs.writeFileSync(mark, '');
    } catch (e) { this.log?.('bridge: health bars: ' + e.message); }
  },

  /** before a game start: the shipped pack, once installed, is kept as this launcher ships it (a launcher update can
   *  fix its pictures). A copy from a launcher before this check counts when its name is the shipped pack's. Never stops
   *  the start. */
  barsRefreshDefault(file = this.barsDefault) {
    try {
      if (!file) return;
      const store = this.barsStore(), id = path.parse(file).name, have = store.get(id);
      if (!have) return;
      const buf = fs.readFileSync(file), hash = crypto.createHash('sha256').update(buf).digest('hex');
      let was = null; try { was = fs.readFileSync(path.join(store.folder(id), BUNDLED), 'utf8'); } catch {}
      if (was === hash) return;
      if (was === null) {                                   // installed before this check: ours only when the name is ours
        const j = JSON.parse(readZip(buf).find(e => e.name === PACK_FILE)?.data.toString('utf8') ?? '{}');
        if (j.name !== have.name) return;
      }
      store.install(buf, { id });
      markBundled(store, id, buf);
      const a = readApplied(store.dir);
      if (a?.id === id) writeApplied(store.dir, { id, stamp: '' });                     // rebuilt at this start (barsPrepare)
      this.log?.(`bridge: health bars: "${id}" updated to the launcher's own copy`);
    } catch (e) { this.log?.('bridge: health bars: ' + e.message); }
  },

  /** before a game start: the applied pack's pak is there and built from these game files */
  barsPrepare() {
    this.barsBuildApplied();
    if (!this.modDir) return;
    try {                                                   // for the mod: how much bigger this pack wants the timer
      const store = this.barsStore(), a = readApplied(store.dir), k = a && store.get(a.id)?.timerScale, f = path.join(this.modDir, 'sc6probe_timer.txt');
      if (k > 1) fs.writeFileSync(f, String(k)); else fs.rmSync(f, { force: true });
    } catch (e) { this.log?.('bridge: health bars: ' + e.message); }
  },
  barsBuildApplied() {
    try {
      const store = this.barsStore(), a = readApplied(store.dir), out = this.barsPakPath();
      const pack = a && store.get(a.id);
      writeOverlayStyle(store.dir, a?.id, pack);            // the in-game overlay's look goes with the pack
      if (!a) return;
      if (!pack) { fs.rmSync(out, { force: true }); writeApplied(store.dir, null); this.log?.('bridge: health bars: the applied pack is gone - the game\'s own are back'); return; }
      const stamp = this.barsStamp();
      if (a.stamp === stamp && fs.existsSync(out)) return;
      const r = this.barsBuild({ gameDir: this.gameDir, pack, packDir: store.folder(a.id) });
      if (!r.pak) { fs.rmSync(out, { force: true }); writeApplied(store.dir, null); this.log?.('bridge: health bars: the pack no longer fits the game files - removed'); return; }
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out + '.new', r.pak); fs.renameSync(out + '.new', out);
      writeApplied(store.dir, { id: a.id, stamp });
      this.log?.(`bridge: health bars: "${a.id}" rebuilt for the current game files`);
    } catch (e) { this.log?.('bridge: health bars: ' + e.message); }
  },

  serveBars(req, res, url) {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    const png = file => fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); res.end(data);
    });
    const store = this.barsStore(), p = url.pathname;
    if (req.method === 'GET') {
      if (p === '/healthbars/index.json') {
        this.barsAddShipped();
        const a = readApplied(store.dir);
        return json(200, { packs: store.list(), applied: a?.id ?? null, dir: store.dir, game: this.barsGamePictures(), last: this._barsLast ?? null });
      }
      let m = p.match(/^\/healthbars\/game\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,95}\.png)$/);
      if (m) {
        const g = this._barsGame;
        return g?.state === 'ready' && g.pictures.some(x => x.png === m[1]) ? png(path.join(this.barsGameDir(), m[1])) : (res.writeHead(404), res.end());
      }
      m = p.match(/^\/healthbars\/([a-z0-9-]{1,44})\.sc6bars$/);
      if (m) {
        try { const zip = store.exportZip(m[1]); res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${m[1]}.sc6bars"` }); return res.end(zip); }
        catch { return json(404, { error: 'no such pack' }); }
      }
      m = p.match(/^\/healthbars\/([a-z0-9-]{1,44})\/([^/]+)$/);
      if (m) {
        let name; try { name = decodeURIComponent(m[2]); } catch { return json(400, { error: 'bad name' }); }
        if (name === 'bars.json') { const pk = store.get(m[1]); return pk ? json(200, pk) : json(404, { error: 'no such pack' }); }
        const f = store.file(m[1], name);
        return f ? png(f) : (res.writeHead(404), res.end());
      }
      res.writeHead(404); return res.end();
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    if (!this.ownOrigins().includes(req.headers.origin)) return json(403, { error: 'only the launcher may change health bars' });
    const chunks = []; let size = 0, over = false;
    req.on('data', d => { size += d.length; if (size > BARS_LIMITS.total + (2 << 20)) { over = true; req.destroy(); return; } chunks.push(d); });
    req.on('end', async () => {
      if (over) return;
      const body = Buffer.concat(chunks);
      try {
        if (p === '/healthbars/install') return json(200, store.install(body));
        if (p === '/healthbars/starter') {
          const g = this.barsGamePictures();
          if (g.state !== 'ready') return json(409, { error: g.state === 'failed' ? `the game's pictures could not be read: ${g.error}` : 'the game\'s pictures are still being read' });
          const idx = JSON.parse(fs.readFileSync(path.join(this.barsGameDir(), 'index.json'), 'utf8'));
          return json(200, store.starter(idx, this.barsGameDir()));
        }
        if (p === '/healthbars/apply') {
          const { id = null } = body.length ? JSON.parse(body.toString('utf8')) : {};
          const r = await this.barsApply(typeof id === 'string' ? id : null);
          this._barsLast = r;
          return json(r.ok ? 200 : 409, r);
        }
        if (p === '/healthbars/folder') {
          const id = url.searchParams.get('id'), d = (id && store.folder(id)) || store.dir;
          try { this.openFolder(d); } catch {}
          return json(200, { ok: true, dir: d });
        }
        const m = p.match(/^\/healthbars\/([a-z0-9-]{1,44})\/delete$/);
        if (m) {
          if (readApplied(store.dir)?.id === m[1]) return json(409, { error: 'that pack is in use: apply another one (or the game\'s own) first' });
          store.remove(m[1]); return json(200, { ok: true });
        }
        json(404, { error: 'unknown health bar request' });
      } catch (e) { json(400, { error: e.message }); }
    });
  },
};
