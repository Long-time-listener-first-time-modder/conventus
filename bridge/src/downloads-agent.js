// SPDX-License-Identifier: MIT
// The launcher's Downloads window (ui/downloads.js) in the bridge, mixed into Agent: the list, one download at a time,
// and installing it. Themes and health bar packs go through the same checks as "Install" (themes.js, healthbars.js).
// Ground textures (ground.js) become one pak per stage in ~mods: off until the player switches them on, which restarts
// the hidden game. HTTP under /downloads/:
//   GET  index.json   (?local=1: without asking the release page) { catalog: { state, error }, items, ground, job, last }     GET picture/<sha256>
//   POST refresh, start { key }, cancel, ground { on }, ground/remove             only from the launcher's own page
// Nothing is fetched, installed or switched during a match.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchCatalog, download } from './downloads.js';
import { readApplied, writeApplied, openGame } from './healthbars.js';
import { artStamp } from './gameart/extract.js';
import { readGround, writeGroundPak, readGroundPak, groundSource, groundPaks, groundPak, groundDir } from './ground.js';

export const DEFAULT_DOWNLOADS_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SC6Netplay', 'downloads');
const FRESH_MS = 10 * 60000, FAILED_MS = 30000, SPARE = 200 << 20, LOCKED = ['EBUSY', 'EPERM', 'EACCES'], GROUND = 'ground';
const MATCH = 'Finish the match first.', BUSY = 'Something else is being installed. Try again in a moment.';
const gb = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const pictureType = b => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);
const free = dir => { let d = dir; while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d); const s = fs.statfsSync(d); return s.bavail * s.bsize; };

export const downloadMethods = {
  dlDir() { return this.downloadsDir ?? DEFAULT_DOWNLOADS_DIR; },
  /** what this window installed: { items: { key: { version, id } }, ground: { stages: { id: version }, missing: { id: version }, stamp } } */
  dlState() {
    if (!this._dlState) { let s = null; try { s = JSON.parse(fs.readFileSync(path.join(this.dlDir(), 'installed.json'), 'utf8')); } catch {} this._dlState = { items: { ...s?.items }, ground: { ...s?.ground, stages: { ...s?.ground?.stages }, missing: { ...s?.ground?.missing } } }; }
    return this._dlState;
  },
  dlSave() { const f = path.join(this.dlDir(), 'installed.json'); fs.mkdirSync(this.dlDir(), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(this.dlState())); fs.renameSync(f + '.tmp', f); },

  /** the list from the release page, asked for again after ten minutes, or half a minute when it failed (or force) */
  async downloadsRefresh(force = false) {
    const c = (this._dlCat ??= { state: 'idle', packs: [], at: 0 });
    if (c.state === 'loading') return c.wait;
    if (!force && Date.now() - c.at < ({ ready: FRESH_MS, failed: FAILED_MS }[c.state] ?? 0)) return;
    c.state = 'loading';
    return (c.wait = (async () => {
      try { Object.assign(c, { packs: await fetchCatalog(this.downloadsNet), state: 'ready', error: null, at: Date.now() }); }
      catch (e) { Object.assign(c, { state: 'failed', packs: [], at: Date.now(), error: 'The list of downloads could not be loaded. Check your internet connection and try again.' }); this.log?.('bridge: downloads: ' + e.message); }
    })());
  },

  dlLocal(p) { return p.type === 'theme' ? this.themes.list() : this.barsStore().list(); },
  dlItemState(p, list) {
    const s = this.dlState().items[p.key];
    if (s && list.some(x => x.id === s.id)) return s.version < p.version ? 'update' : 'have';
    return list.some(x => x.name.toLowerCase() === p.name.toLowerCase() && (x.author ?? '') === p.author) ? 'have' : 'get';      // installed by hand
  },
  dlGroundPacks() { return (this._dlCat?.packs ?? []).filter(p => p.type === GROUND); },
  /** the stages still to fetch: not here, or an older version (one the game itself does not have is not asked for again) */
  dlGroundMissing() {
    const g = this.dlState().ground, here = new Set(groundPaks(this.gameDir).map(p => p.stage));
    return this.dlGroundPacks().filter(p => !(g.missing[p.id] >= p.version) && !(here.has(p.id) && g.stages[p.id] >= p.version));
  },
  groundIndex() {
    const packs = this.dlGroundPacks(), miss = this.dlGroundMissing(), paks = groundPaks(this.gameDir), sum = (l, k) => l.reduce((n, p) => n + p[k], 0);
    const fresh = miss.filter(p => !paks.some(x => x.stage === p.id));
    return { state: !paks.length ? 'get' : fresh.length ? 'part' : miss.length ? 'update' : 'have', on: paks.some(p => p.on), have: paks.length, stages: packs.length || paks.length,
      size: sum(miss, 'size'), disk: paks.length ? paks.reduce((n, p) => n + fs.statSync(p.file).size, 0) : sum(packs, 'disk'), available: packs.length > 0 };
  },
  downloadsIndex() {
    const c = this._dlCat ?? { state: 'loading', packs: [] }, lists = {}, j = this._dlJob;
    const items = c.packs.filter(p => p.type !== GROUND).map(p => ({ key: p.key, type: p.type, name: p.name, author: p.author, size: p.size, state: this.dlItemState(p, (lists[p.type] ??= this.dlLocal(p))), picture: p.picture ? `/downloads/picture/${p.picture.sha256}` : null }));
    return { catalog: { state: c.state, error: c.error ?? null }, items, ground: this.groundIndex(), last: this._dlLast ?? null,
      job: j ? { key: j.key, name: j.name, state: j.state === 'loading' && this.match ? 'waiting' : j.state, got: j.got, total: j.total, speed: j.speed() } : null };
  },

  /** key: "theme/<id>", "bars/<id>" or "ground" (every stage that is missing). One at a time; { ok, message } at once. */
  downloadStart(key) {
    const no = message => ({ ok: false, message });
    if (this.match) return no(MATCH);
    if (this._dlJob) return no('Another download is running.');
    const list = key === GROUND ? this.dlGroundMissing() : (this._dlCat?.packs ?? []).filter(p => p.key === key && p.type !== GROUND);
    if (!list.length) return no('That download is not in the list any more.');
    const total = list.reduce((n, p) => n + p.size, 0);
    try {
      const room = this.freeSpaceFn ?? free, need = key === GROUND ? list.reduce((n, p) => n + p.disk, 0) + Math.max(...list.map(p => p.size)) + SPARE : total * 2 + SPARE;
      for (const d of key === GROUND ? [groundDir(this.gameDir), this.dlDir()] : [this.dlDir()]) {
        const f = room(d), n = d === this.dlDir() ? Math.max(...list.map(p => p.size)) + SPARE : need;
        if (f < n) return no(`Not enough free space on drive ${path.parse(path.resolve(d)).root}: ${gb(n)} are needed, ${gb(f)} are free.`);
      }
    } catch (e) { this.log?.('bridge: downloads: free space: ' + e.message); }
    const ac = new AbortController(), seen = [];
    const job = this._dlJob = { key, name: key === GROUND ? 'Ground textures' : list[0].name, state: 'loading', got: 0, total, abort: () => ac.abort(new DOMException('cancelled', 'AbortError')),
      progress(n) { job.got = n; const t = Date.now(); if (!seen.length || t - seen.at(-1)[0] >= 250) seen.push([t, n]); while (seen.length > 13) seen.shift(); },
      speed() { const a = seen[0], b = seen.at(-1); return job.state === 'loading' && a && b[0] - a[0] > 400 && Date.now() - b[0] < 3000 ? Math.max(0, Math.round((b[1] - a[1]) / (b[0] - a[0]) * 1000)) : 0; } };
    this._dlLast = null;
    this.dlRun(job, list, ac.signal).then(message => ({ ok: true, message }), e => ({ ok: false, cancelled: e.name === 'AbortError', message: e.name === 'AbortError' ? 'Download cancelled. It goes on where it stopped when you start it again.' : `Not installed: ${e.message}.` }))
      .then(r => { this._dlLast = { key, ...r }; this._dlJob = null; this.log?.(`bridge: downloads: ${key}: ${r.message}`); });
    return { ok: true };
  },
  downloadCancel() { this._dlJob?.abort(); return { ok: true }; },

  async dlRun(job, list, signal) {
    const known = new Set((this._dlCat?.packs ?? []).map(p => p.sha256));
    try { for (const n of fs.readdirSync(this.dlDir())) if (/^[0-9a-f]{64}\.(part|file)$/.test(n) && !known.has(n.slice(0, 64))) fs.rmSync(path.join(this.dlDir(), n), { force: true }); } catch {}   // pieces of older versions
    let base = 0;
    const fetchOne = async p => {
      job.state = 'loading';
      const f = await download(p, { ...this.downloadsNet, dir: this.dlDir(), signal, busy: () => !!this.match, onProgress: n => job.progress(base + n) });
      base += p.size; await this.dlQuiet(signal); job.state = 'installing';
      return f;
    };
    if (job.key !== GROUND) {
      const p = list[0], f = await fetchOne(p);
      try { return this.dlInstall(p, fs.readFileSync(f)); } finally { fs.rmSync(f, { force: true }); }
    }
    return this.dlGround(list, fetchOne, signal);
  },
  async dlQuiet(signal) { while (this.match || this._barsBusy) { signal?.throwIfAborted(); await new Promise(r => setTimeout(r, this.downloadsNet?.pollMs ?? 1000)); } },

  dlInstall(p, buf) {
    const items = this.dlState().items, old = items[p.key], mine = old && this.dlLocal(p).find(x => x.id === old.id);
    let id;
    if (p.type === 'bars') {
      const store = this.barsStore(); id = store.install(buf, mine ? { id: mine.id } : {}).id;
      if (readApplied(store.dir)?.id === id) writeApplied(store.dir, { id, stamp: '' });               // in use: built again at the next game start
    } else {
      const clash = this.themes.clash(buf, null), same = mine && clash?.name === mine.name;
      id = this.themes.install(buf, { replace: !!same }).id;
      if (mine && id !== mine.id) this.themes.remove(mine.id);                                          // the new version has another name
    }
    items[p.key] = { version: p.version, id }; this.dlSave();
    return p.type === 'bars' ? `${p.name} is installed. Pick it in Options > Advanced > Health bars.` : `${p.name} is installed. Pick it in Options > Launcher.`;
  },

  // ---------- ground textures ----------

  /** every stage one after the other: fetched, built from the player's own game files, put in place. Stages that are done stay after a break. */
  async dlGround(list, fetchOne, signal) {
    const dir = groundDir(this.gameDir), g = this.dlState().ground, wasOn = groundPaks(this.gameDir).some(p => p.on), ready = []; let game = null, skipped = 0;
    fs.mkdirSync(dir, { recursive: true });
    for (const n of fs.readdirSync(dir)) if (/^zzz_ConventusGround_.*\.(new|tmp)$/.test(n)) fs.rmSync(path.join(dir, n), { force: true });
    const settle = async () => {                                          // switched on: the game has to let go of its paks first
      if (!ready.length) return; const now = ready.splice(0);
      this._barsBusy = true;
      try { await this.groundPlace(() => { for (const p of now) { const f = path.join(dir, groundPak(p.id)); if (fs.existsSync(f + '.new')) fs.renameSync(f + '.new', f); } }, true); }
      finally { this._barsBusy = false; }
      for (const p of now) g.stages[p.id] = p.version; this.dlSave();
    };
    try {
      for (const p of list) {
        const f = await fetchOne(p);
        try {
          game ??= (this.openGameFn ?? openGame)(this.gameDir);
          const read = x => game.package(x), r = readGround(fs.readFileSync(f)), source = groundSource(r.info, read), out = path.join(dir, groundPak(p.id));
          if (r.info.stage !== p.id) throw new Error(`${p.name} is another stage's file`);
          if (!source) { g.missing[p.id] = p.version; this.dlSave(); skipped++; continue; }                // a stage this game does not have
          await writeGroundPak(out + (wasOn ? '.new' : '.off'), { ...r.info, source }, read, r.block);
          g.stamp ??= this.groundStamp();
          if (wasOn) ready.push(p); else { g.stages[p.id] = p.version; this.dlSave(); }
        } finally { fs.rmSync(f, { force: true }); }
      }
    } finally { game?.close(); await this.dlQuiet(null); await settle(); }
    const extra = skipped ? ` ${skipped} left out: your game does not have ${skipped === 1 ? 'that stage' : 'those stages'}.` : '';
    return (wasOn ? 'The ground textures are up to date.' : 'The ground textures are installed. Switch them on when you like.') + extra;
  },
  groundStamp() { return (this.groundStampFn ?? artStamp)(this.gameDir); },

  /** runs change() with the game closed (it starts again by itself) when restart is wanted and the game runs */
  async groundPlace(change, restart) {
    let err = null;
    const place = async () => {
      for (let n = this.barsRetries ?? 80; ; n--) {                      // the game is gone, but Windows may hold its paks for a moment longer
        try { change(); err = null; return; }
        catch (e) { err = e; if (!LOCKED.includes(e.code) || n <= 0) return; await new Promise(r => setTimeout(r, this.barsRetryMs ?? 250)); }
      }
    };
    const running = this.gameState?.() !== 'missing';
    if (restart && running && this.closeGameFn) await this.hdrRestart(place); else await place();
    if (err) throw new Error(LOCKED.includes(err.code) ? 'the game has the files open. Close it and try again' : err.message);
    return restart && running && !!this.closeGameFn;
  },
  async groundChange(work) {
    if (this.match) return { ok: false, message: MATCH };
    if (this._barsBusy || this._dlJob) return { ok: false, message: this._dlJob ? 'Wait for the download, or cancel it first.' : BUSY };
    this._barsBusy = true;                                                // shared with the health bars: one game restart at a time
    try { return { ok: true, message: await work() }; }
    catch (e) { return { ok: false, message: `Not changed: ${e.message}.` }; }
    finally { this._barsBusy = false; }
  },
  groundSwitch(on) {
    return this.groundChange(async () => {
      if (!groundPaks(this.gameDir).length) throw new Error('the ground textures are not installed');
      if (on) await this.groundFit();
      const again = await this.groundPlace(() => { for (const p of groundPaks(this.gameDir)) if (p.on !== on) fs.renameSync(p.file, on ? p.file.slice(0, -4) : p.file + '.off'); }, true);
      return `Ground textures ${on ? 'on' : 'off'}.${again ? ' The game restarts to load them.' : ''}`;
    });
  },
  groundRemove() {
    return this.groundChange(async () => {
      const paks = groundPaks(this.gameDir), size = paks.reduce((n, p) => n + fs.statSync(p.file).size, 0);
      await this.groundPlace(() => { for (const p of groundPaks(this.gameDir)) fs.rmSync(p.file, { force: true }); }, paks.some(p => p.on));
      this.dlState().ground = { stages: {}, missing: {} }; this.dlSave();
      return `The ground textures are removed. ${gb(size)} are free again.`;
    });
  },
  /** the paks fit the game files as they are now: after a game update a stage whose game files changed is built again, and
   *  one that no longer fits is deleted (the game then shows its own ground). Only with the game closed or the paks off. */
  async groundFit() {
    const g = this.dlState().ground, stamp = this.groundStamp(), paks = groundPaks(this.gameDir);
    if (!paks.length || g.stamp === stamp) return;
    const game = (this.openGameFn ?? openGame)(this.gameDir), read = p => game.package(p);
    try {
      for (const p of paks) {
        let old = null;
        try {
          old = readGroundPak(p.file); const source = groundSource(old.info, read);
          if (!source) throw new Error('the game does not have this stage\'s textures any more');
          if (JSON.stringify(source) === JSON.stringify(old.info.source)) continue;
          await writeGroundPak(p.file + '.new', { ...old.info, source }, read, old.block);
          old.close(); old = null; fs.renameSync(p.file + '.new', p.file);
          this.log?.(`bridge: ground textures: ${p.stage} built again for the current game files`);
        } catch (e) {
          old?.close(); old = null; fs.rmSync(p.file, { force: true }); delete g.stages[p.stage];
          this.log?.(`bridge: ground textures: ${p.stage} taken out - ${e.message}`);
        } finally { old?.close(); }
      }
    } finally { game.close(); }
    Object.assign(g, { stamp, missing: {} }); this.dlSave();
  },
  /** before a game start; never stops it */
  async groundPrepare() {
    try { if (groundPaks(this.gameDir).some(p => p.on)) await this.groundFit(); }
    catch (e) {                                                           // the game files could not be read: the game's own ground, nothing deleted
      this.log?.('bridge: ground textures: switched off - ' + e.message);
      for (const p of groundPaks(this.gameDir)) if (p.on) try { fs.renameSync(p.file, p.file + '.off'); } catch {}
    }
  },

  // ---------- HTTP ----------

  async serveDownloads(req, res, url) {
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    const p = url.pathname.slice('/downloads/'.length);
    if (req.method === 'GET') {
      if (p === 'index.json') { if (!url.searchParams.has('local')) this.downloadsRefresh(); return json(200, this.downloadsIndex()); }
      const pic = (this._dlCat?.packs ?? []).find(x => x.picture && p === 'picture/' + x.picture.sha256)?.picture;
      try {
        if (!pic) throw new Error('no such picture');
        const dir = path.join(this.dlDir(), 'pictures'), f = path.join(dir, pic.sha256 + '.file');
        if (!fs.existsSync(f)) await ((this._dlPics ??= {})[pic.sha256] ??= download(pic, { ...this.downloadsNet, dir, tries: 2, busy: () => !!this.match }).finally(() => { delete this._dlPics[pic.sha256]; }));
        const data = fs.readFileSync(f), type = pictureType(data); if (!type) throw new Error('not a picture');
        res.writeHead(200, { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'max-age=86400' }); return res.end(data);
      } catch { res.writeHead(404); return res.end(); }
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    if (!this.ownOrigins().includes(req.headers.origin)) return json(403, { error: 'only the launcher may download' });
    let body = ''; for await (const c of req) { body += c; if (body.length > 4096) { req.destroy(); return; } }
    let m; try { m = body ? JSON.parse(body) : {}; } catch { return json(400, { error: 'bad request' }); }
    if (p === 'refresh') { await this.downloadsRefresh(true); return json(200, this.downloadsIndex()); }
    const r = p === 'start' ? this.downloadStart(String(m?.key ?? '')) : p === 'cancel' ? this.downloadCancel() : p === 'ground' ? await this.groundSwitch(m?.on === true) : p === 'ground/remove' ? await this.groundRemove() : null;
    return r ? json(r.ok ? 200 : 409, r) : json(404, { error: 'unknown download request' });
  },
};
