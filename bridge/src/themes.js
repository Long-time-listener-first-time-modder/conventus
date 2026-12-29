// SPDX-License-Identifier: MIT
// Launcher themes on this PC (%LOCALAPPDATA%\SC6Netplay\themes): installs .sc6theme files (a zip of theme.json plus
// the theme's own pictures, videos, sounds and font), keeps what the editor saves, exports a theme back to a .sc6theme, and lists
// .sc6theme files a player drops into the folder (the install path that needs no mouse). Every theme passes
// ui/themes.js validateTheme: no code, no CSS, only known values and files of allowed types and sizes.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { validateTheme, themeId, isFont, isVideo, sameName, nextVersion, BUILTIN, TOKENS, LIMITS } from '../../ui/themes.js';

const ENTRY_NAME = /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,63}$/;

/** entries: [{ name, data: Buffer }] -> a zip (deflated; videos, which do not get smaller, are stored as they are) */
export function writeZip(entries) {
  const locals = [], centrals = []; let off = 0;
  for (const { name, data } of entries) {
    const nm = Buffer.from(name, 'utf8'), stored = /\.(mp4|webm)$/i.test(name), method = stored ? 0 : 8, packed = stored ? data : zlib.deflateRawSync(data), crc = zlib.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28);
    ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, packed); centrals.push(ch, nm);
    off += 30 + nm.length + packed.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A zip -> [{ name, data }]. Flat files with plain names only; stored or deflated; at most maxTotal bytes unpacked.
 *  lazy: [{ name, size, read() }] instead, for files too big to unpack all at once (ground textures). */
export function readZip(buf, { maxTotal = LIMITS.total, lazy = false } = {}) {
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a theme file (no zip directory)');
  const count = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16), total = 0;
  const out = [];
  for (let k = 0; k < count; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged theme file');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;                                        // folder entries carry nothing
    if (!ENTRY_NAME.test(name) || name.includes('..')) throw new Error(`file name not allowed in a theme: ${name}`);
    total += size; if (total > maxTotal) throw new Error('theme file is too big');
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('damaged theme file');
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28), raw = buf.subarray(start, start + csize);
    if (method !== 0 && method !== 8) throw new Error('theme file uses an unsupported compression');
    const read = () => {
      const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
      if (data.length !== size) throw new Error('damaged theme file');
      return data;
    };
    out.push(lazy ? { name, size, read } : { name, data: read() });
  }
  return out;
}

const FILE_KEYS = TOKENS.filter(t => t.kind === 'file').map(t => t.key);
const SOURCE = '.source';                 // inside a theme folder: the dropped .sc6theme it came from

/** The editor's save request as one block of bytes: [length of the JSON, 4 bytes LE][JSON with assets: [{ name, size }]][the files]. */
export function readSave(buf) {
  if (buf.length < 4) throw new Error('damaged request');
  const n = buf.readUInt32LE(0); if (4 + n > buf.length) throw new Error('damaged request');
  const { assets = [], ...rest } = JSON.parse(buf.toString('utf8', 4, 4 + n)), files = {}; let at = 4 + n;
  for (const { name, size } of assets) {
    if (!Number.isInteger(size) || size < 0 || at + size > buf.length || !ENTRY_NAME.test(name)) throw new Error('damaged request');
    files[name] = buf.subarray(at, at + size); at += size;
  }
  return { ...rest, assets: files };
}

export function createThemeStore(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}          // there from the start, for dropped files
  const folder = id => path.join(dir, id);
  const safeId = id => typeof id === 'string' && /^[a-z0-9-]{1,44}$/.test(id) && !Object.hasOwn(BUILTIN, id);
  // A theme folder can also be copied in by hand: what it holds is checked on every read, as an installed one was
  // (its raw values used to reach file paths, the page's CSS and the editor's HTML; security review 2026-12-21).
  const readJson = id => {
    let json; try { json = JSON.parse(fs.readFileSync(path.join(folder(id), 'theme.json'), 'utf8')); } catch { return null; }
    const sizes = {}; try { for (const n of fs.readdirSync(folder(id))) { const st = fs.statSync(path.join(folder(id), n)); if (st.isFile()) sizes[n] = st.size; } } catch {}
    const r = validateTheme(json, { files: sizes });
    return r.ok ? r.theme : null;
  };

  /** Writes a checked theme: theme.json plus only the files its values use. */
  function write(id, theme, files, source) {
    const f = folder(id), tmp = f + '.new';
    fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    for (const k of FILE_KEYS) { const n = theme.values[k]; if (n) fs.writeFileSync(path.join(tmp, n), files[n]); }
    fs.writeFileSync(path.join(tmp, 'theme.json'), JSON.stringify(theme, null, 2));
    if (source) fs.writeFileSync(path.join(tmp, SOURCE), source);
    fs.rmSync(f, { recursive: true, force: true }); fs.renameSync(tmp, f);
  }
  function check(json, files) {
    const sizes = Object.fromEntries(Object.entries(files).map(([n, d]) => [n, d.length]));
    const r = validateTheme(json, { files: sizes });
    if (!r.ok) throw new Error(r.errors[0] ?? 'not a usable theme');
    const ff = r.theme.values.fontFile;
    if (ff && !isFont(files[ff])) { delete r.theme.values.fontFile; r.errors.push('the font file is not a font and was ignored'); }
    for (const t of TOKENS) { const n = t.ext === 'video' && r.theme.values[t.key]; if (n && !isVideo(files[n])) { delete r.theme.values[t.key]; r.errors.push(`${t.label} is not a video and was ignored`); } }
    return r;
  }
  const installed = () => {
    let ids = []; try { ids = fs.readdirSync(dir).filter(safeId); } catch {}
    return ids.map(id => { const t = readJson(id); return t && { id, name: t.name, author: t.author ?? '', editedBy: t.editedBy ?? '' }; }).filter(Boolean);
  };
  /** A folder for a theme of this name that no theme has yet (two names in other scripts can give the same one). */
  function freeId(name) {
    const base = themeId(name); let id = base;
    for (let n = 2; fs.existsSync(folder(id)); n++) id = `${base.slice(0, 38)}-${n}`;
    return id;
  }
  function unpack(buf) {
    const entries = readZip(buf), files = Object.fromEntries(entries.map(e => [e.name, e.data]));
    if (!files['theme.json']) throw new Error('not a theme file (no theme.json inside)');
    let json; try { json = JSON.parse(files['theme.json'].toString('utf8')); } catch { throw new Error('theme.json is not valid JSON'); }
    delete files['theme.json'];
    const { theme, errors } = check(json, files);
    return { theme, files, errors };
  }
  /** name: installed under another name; replace: overwrite the theme that has its name. Neither: a version number keeps both. */
  function install(buf, { name = null, replace = false, source = null } = {}) {
    const { theme, files, errors } = unpack(buf), list = installed();
    if (name !== null) { theme.name = String(name).trim().slice(0, 40); if (!theme.name) throw new Error('the theme has no name'); }
    const other = sameName(theme.name, list);
    if (other && !replace) theme.name = nextVersion(theme.name, list.map(t => t.name));
    const id = other && replace ? other.id : freeId(theme.name);
    fs.mkdirSync(dir, { recursive: true });
    write(id, theme, files, source);
    return { id, theme, warnings: errors };
  }
  function scanDropped() {
    let names = []; try { names = fs.readdirSync(dir); } catch { return; }
    const known = new Set(names.filter(n => !n.includes('.')).map(id => { try { return fs.readFileSync(path.join(folder(id), SOURCE), 'utf8'); } catch { return null; } }));
    for (const n of names) {
      if (!/\.sc6theme$/i.test(n) || known.has(n)) continue;
      try { install(fs.readFileSync(path.join(dir, n)), { source: n }); } catch {}      // an unusable dropped file is skipped
    }
  }
  return {
    dir,
    install: (buf, how) => install(buf, how),
    /** Before installing (under `name`, else its own): { name, versioned } when a theme here has that name already, else null. */
    clash(buf, name = null) {
      const list = this.list(), own = name ?? unpack(buf).theme.name, other = sameName(own, list);
      return other && { name: other.name, versioned: nextVersion(own, list.map(t => t.name)) };
    },
    list() {
      scanDropped();
      return installed()
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    get(id) { return safeId(id) ? readJson(id) : null; },
    /** A file the theme uses, as a path, or null. */
    file(id, name) {
      const t = this.get(id); if (!t || typeof name !== 'string' || !ENTRY_NAME.test(name) || name.includes('..') || !FILE_KEYS.some(k => t.values?.[k] === name)) return null;
      const p = path.join(folder(id), name); return fs.existsSync(p) ? p : null;
    },
    /** The editor: id = the theme being edited (its files are kept where still used), assets = new files { name: Buffer },
     *  replace = another theme, of the same name, that the player said to overwrite. */
    save({ id = null, theme, assets = {}, replace = null }) {
      for (const x of [id, replace]) if (x !== null && !safeId(x)) throw new Error('that theme cannot be changed');
      const files = {};
      if (id) for (const k of FILE_KEYS) { const n = this.file(id, theme.values?.[k]); if (n) files[theme.values[k]] = fs.readFileSync(n); }
      Object.assign(files, assets);
      const r = check(theme, files); let newId = id ?? replace;
      if (!newId) {                                                 // a new theme never replaces another one unless told to
        const list = this.list();
        if (sameName(r.theme.name, list)) r.theme.name = nextVersion(r.theme.name, list.map(t => t.name));
        newId = freeId(r.theme.name);
      }
      fs.mkdirSync(dir, { recursive: true });
      let source = null; try { source = fs.readFileSync(path.join(folder(newId), SOURCE), 'utf8'); } catch {}
      write(newId, r.theme, files, source);
      if (replace && replace !== newId) this.remove(replace);       // a theme renamed over another one: the other one goes
      return { id: newId, theme: r.theme, warnings: r.errors };
    },
    exportZip(id) {
      const t = this.get(id); if (!t) throw new Error('no such theme');
      const entries = [{ name: 'theme.json', data: Buffer.from(JSON.stringify(t, null, 2)) }];
      for (const k of FILE_KEYS) { const p = this.file(id, t.values?.[k]); if (p && !entries.some(e => e.name === t.values[k])) entries.push({ name: t.values[k], data: fs.readFileSync(p) }); }
      return writeZip(entries);
    },
    remove(id) {
      if (!safeId(id)) throw new Error('that theme cannot be deleted');
      let source = null; try { source = fs.readFileSync(path.join(folder(id), SOURCE), 'utf8'); } catch {}
      fs.rmSync(folder(id), { recursive: true, force: true });
      if (source && /^[^\\/]+\.sc6theme$/i.test(source)) fs.rmSync(path.join(dir, source), { force: true });
    },
  };
}
