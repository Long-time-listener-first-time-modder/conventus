// SPDX-License-Identifier: MIT
// Launcher themes in the page: picks, applies, installs, exports and deletes themes, and the theme editor (Options >
// Launcher). The values and checks are ui/themes.js; installed themes live with the bridge (/themes, bridge/src/themes.js).
import { BUILTIN, TOKENS, fullValues, themeVars, colorHex, fromHex, parseColor, nextSwatch, fontStack, isFont, FONT_NAME, THEME_FONT, sameName, nextVersion, isVideo, marksOn, paintOn, nearestVideo, EDITOR_TABS, editorTab, LIMITS, LAYOUT, layoutCss, cleanLayout, credits } from './themes.js';
import { themeTiles } from './gallery.js';
import { motionOk } from './embers.js';

const KEY = 'sc6.look', CACHE = 'sc6.lookCache', SCENE = 'sc6.scene';
const FONTS = ['game', 'Cinzel Decorative', 'Georgia', 'Palatino Linotype', 'Times New Roman', 'Segoe UI', 'Trebuchet MS', 'Verdana', 'Cinzel', 'Consolas', 'Impact'];
const FILE_ACCEPT = { image: '.png,.jpg,.jpeg,.webp', music: '.ogg,.mp3,.wav', sound: '.ogg,.mp3,.wav', font: '.ttf,.otf,.woff,.woff2', video: '.mp4,.webm' };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// one-time: the old "Background theme" choice (sc6.theme) becomes the Background setting
if (localStorage.getItem('sc6.theme') === 'campfire' && localStorage.getItem(SCENE) === null) localStorage.setItem(SCENE, 'campfire');

/** { onAudio({ music, sounds }), toast(text), sfx, gallery (gallery.js), onMore() } */
export function createLook({ me = () => null, onAudio = () => {}, toast = () => {}, sfx = null, gallery = null, onMore = () => {} } = {}) {
  let installed = [], themesDir = '', current = null;
  let rev = 0;   // goes up with every saved, installed or deleted theme: a replaced picture or sound has the same name, and the page would keep the old one
  const url = (id, f) => `/themes/${encodeURIComponent(id)}/${encodeURIComponent(f)}${rev ? `?v=${rev}` : ''}`;
  const selectedId = () => localStorage.getItem(KEY) || 'default';

  async function load(id) {
    if (Object.hasOwn(BUILTIN, id)) return { ...BUILTIN[id] };
    try { const r = await fetch(url(id, 'theme.json'), { cache: 'no-store' }); if (r.ok) return { ...(await r.json()), id }; } catch {}
    return null;
  }
  /** The theme's layout: one style element, rewritten when it changes. */
  function setLayoutCss(css) {
    let st = $('#theme-layout');
    if (!st) { st = document.createElement('style'); st.id = 'theme-layout'; document.head.appendChild(st); }
    if (st.textContent !== css) st.textContent = css;
  }
  // the painted trim around windows: the picture is in the default look's gold; another theme gets it in its own "Selected item" colour
  let trimFor = BUILTIN.default.values.selected;
  async function tintTrim(colour) {
    const own = colour ?? BUILTIN.default.values.selected; if (own === trimFor) return;
    trimFor = own;
    if (own === BUILTIN.default.values.selected) return document.body.style.removeProperty('--fi');
    const img = new Image(); img.src = 'stroke-frame.webp'; try { await img.decode(); } catch { return; }
    if (own !== trimFor) return;
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height), to = parseColor(own), from = parseColor(BUILTIN.default.values.selected);
    for (let i = 0; i < d.data.length; i += 4) { d.data[i] *= to.r / from.r; d.data[i + 1] *= to.g / from.g; d.data[i + 2] *= to.b / from.b; }
    g.putImageData(d, 0, 0); document.body.style.setProperty('--fi', `url("${c.toDataURL()}")`);
  }
  let face = null, faceUrl = null;
  /** The font file inside the theme, loaded by the launcher itself (null: none). */
  function useFont(u) {
    if (u === faceUrl) return;
    if (face) document.fonts.delete(face);
    face = null; faceUrl = u; if (!u) return;
    face = new FontFace(THEME_FONT, `url("${u}")`); document.fonts.add(face); face.load().catch(() => {});
  }
  // the background video: the one nearest to the window's shape. It stands still while the game is in front, the launcher is
  // hidden, or motion is off (software drawing, Windows' reduced motion)
  const film = $('#bg-video'); let filmUrl = null, gameShown = false, shown = null;
  function playVideo() { if (filmUrl && !gameShown && !document.hidden && motionOk()) film.play().catch(() => {}); else film.pause(); }
  function useVideo(u) {
    if (u !== filmUrl) { filmUrl = u; if (u) film.src = u; else { film.removeAttribute('src'); film.load(); } }
    playVideo();
  }
  film.muted = true; film.addEventListener('loadeddata', playVideo); document.addEventListener('visibilitychange', playVideo);
  let shapeTimer;
  addEventListener('resize', () => { clearTimeout(shapeTimer); shapeTimer = setTimeout(() => { if (filmUrl && shown) apply(...shown); }, 300); });
  /** Shows a theme (a saved one, or the editor's draft with blob: URLs for files not saved yet). */
  function apply(theme, { persist = true, urls = {}, ownScene = false } = {}) {   // ownScene: the theme's background even when Options > Background has another
    const b = document.body, v = fullValues(theme), look = theme.look ?? 'game';
    const fileUrl = k => urls[k] ?? (v[k] && theme.id ? url(theme.id, v[k]) : null);
    let scene = (!ownScene && localStorage.getItem(SCENE)) || v.scene;
    const video = look === 'game' && scene === 'video' ? nearestVideo(v, innerWidth / innerHeight) : null;
    if (scene === 'video' && !video) scene = 'image';
    if (scene === 'image' && !fileUrl('background')) scene = 'none';
    shown = [theme, { persist, urls, ownScene }]; useVideo(video && fileUrl(video));
    const vars = look === 'game' ? themeVars(theme) : {};
    if (look === 'game' && fileUrl('background')) vars['--t-bgimage'] = `url("${fileUrl('background')}")`;
    useFont(look === 'game' ? fileUrl('fontFile') : null);
    setLayoutCss(look === 'game' ? layoutCss(v.layout) : '');
    for (const k of [...b.style]) if (k.startsWith('--t-')) b.style.removeProperty(k);
    for (const [k, val] of Object.entries(vars)) b.style.setProperty(k, val);
    const sceneChanged = b.dataset.scene !== scene;
    b.dataset.look = look; b.dataset.scene = scene; b.dataset.marks = marksOn(theme) ? 'on' : 'off'; b.dataset.paint = look === 'game' && paintOn(theme) ? 'on' : 'off';
    if (persist) {
      const cached = Object.fromEntries(Object.entries(vars).filter(([k]) => k !== '--t-bgimage'));
      localStorage.setItem(CACHE, JSON.stringify({ look, scene: scene === 'image' || scene === 'video' ? 'none' : scene, marks: b.dataset.marks, paint: b.dataset.paint, layout: look === 'game' ? layoutCss(v.layout) : '', vars: cached }));
    }
    tintTrim(b.dataset.paint === 'on' ? v.selected : null);
    if (sceneChanged) dispatchEvent(new CustomEvent('sc6-theme'));
    const sounds = {};
    for (const t of TOKENS) if (t.sfx && fileUrl(t.key)) sounds[t.sfx] = fileUrl(t.key);
    onAudio({ music: fileUrl('music'), sounds });
  }
  async function select(id) {
    const t = await load(id) ?? BUILTIN.default;
    localStorage.setItem(KEY, t.id ?? 'default'); current = t; apply(t);
    render();
  }
  async function refresh() {
    try { const r = await (await fetch('/themes/index.json', { cache: 'no-store' })).json(); installed = r.themes ?? []; themesDir = r.dir ?? ''; }
    catch { installed = []; }
    render();
  }
  function render() {
    const btn = $('#opt-theme'); if (!btn) return;
    btn.textContent = tiles().find(t => t.inUse)?.name ?? 'Default';
    $('#opt-scene').value = localStorage.getItem(SCENE) ?? '';
    $('#theme-hint').textContent = `Or put .sc6theme files in ${themesDir || 'the themes folder'}: they show up with the themes.`;
  }
  async function post(path, body, type) {
    const r = await fetch(path, { method: 'POST', body, headers: type ? { 'Content-Type': type } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? 'failed');
    rev = Date.now();
    return j;
  }

  // ---------- Options > Launcher controls ----------
  const tiles = () => themeTiles([...Object.values(BUILTIN), ...installed], selectedId());
  // the gallery: the launcher itself shows the highlighted theme, and goes back to the one in use when nothing is picked
  let trying = null, tryTimer;
  function tryOut(id) {
    clearTimeout(tryTimer); trying = id;
    tryTimer = setTimeout(async () => { const t = await load(id); if (t && trying === id && gallery.isOpen()) apply(t, { persist: false }); }, 120);
  }
  function untry() { clearTimeout(tryTimer); trying = null; }
  async function themePicture(id) {   // a small panel with its title and button, in the theme's own colours
    const t = await load(id); if (!t) return '<span class="gal-none">No picture</span>';
    const v = fullValues(t), bg = t.id && v.background && !Object.hasOwn(BUILTIN, id) ? `url("${url(id, v.background)}")` : '';
    const s = document.createElement('span'); s.className = 'gal-theme'; if (paintOn(t)) s.dataset.paint = 'on'; s.innerHTML = '<span class="gt-panel"><i>Aa</i><em>Text</em><u>Button</u></span>';
    for (const [k, val] of Object.entries(themeVars(t))) s.style.setProperty(k, val);
    if (bg) s.style.backgroundImage = bg;
    return s.outerHTML;
  }
  const custom = id => !!id && !Object.hasOwn(BUILTIN, id);
  $('#opt-theme').onclick = async () => {
    await refresh();
    gallery.open({ title: 'Themes', hint: 'The launcher shows the highlighted theme. It stays only when you choose it.', side: true, items: tiles(), start: selectedId(), from: $('#opt-theme'),
      picture: themePicture, onMore, onFocus: id => { if (id !== (trying ?? selectedId())) tryOut(id); }, onPick: id => { untry(); select(id); }, onClose: () => { untry(); if (current) apply(current); },
      menu: id => [['install', 'Install a theme'], ...(custom(id) ? [['export', 'Export'], ['delete', 'Delete']] : [])], onMenu: (k, id) => actions[k](id) });
  };
  $('#opt-scene').onchange = e => { if (e.target.value) localStorage.setItem(SCENE, e.target.value); else localStorage.removeItem(SCENE); if (current) apply(current); };
  $('#theme-file').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try {
      const bytes = await f.arrayBuffer(), send = how => post(`/themes/install${how}`, bytes, 'application/octet-stream');
      let r = await send('');
      if (r.clash) {                                                 // a theme here has that name: overwrite, rename, number, or stop
        const a = await askSameName(r.clash.name, r.clash.versioned, async name => (await send(`?name=${encodeURIComponent(name)}`)));
        if (a.answer === 'no') return;
        r = a.result ?? await send(a.answer === 'yes' ? '?how=replace' : `?name=${encodeURIComponent(r.clash.versioned)}`);
        if (r.clash) throw new Error('its name was taken meanwhile');
      }
      untry(); gallery.close(); await refresh(); await select(r.id);
      toast(`Theme "${r.theme.name}" installed.${r.warnings?.length ? ' Some settings it had were not usable and were left out.' : ''}`);
    } catch (err) { toast(`That theme could not be installed: ${err.message}.`); }
  };
  let going = null;
  const actions = {
    install: () => $('#theme-file').click(),
    export: id => { const a = document.createElement('a'); a.href = `/themes/${encodeURIComponent(id)}.sc6theme`; a.download = id + '.sc6theme'; a.click(); },
    delete: id => {
      going = id; $('#theme-delete-text').textContent = `Delete the theme "${installed.find(t => t.id === id)?.name ?? id}" from this PC?`;
      $('#theme-delete-dialog').showModal(); $('#theme-delete-no').focus();
    },
  };
  $('#theme-delete-no').onclick = () => $('#theme-delete-dialog').close();
  $('#theme-delete-yes').onclick = async () => {
    $('#theme-delete-dialog').close();
    try { await post(`/themes/${encodeURIComponent(going)}/delete`); untry(); if (going === selectedId()) await select('default'); await refresh(); gallery.update(tiles(), selectedId()); toast('Theme deleted.'); }
    catch (err) { toast(`The theme could not be deleted: ${err.message}.`); }
  };
  // Theme editor: make a new theme, or open one already here to change it
  $('#theme-edit').onclick = () => {
    const id = selectedId(), opts = [['', 'A new theme'], ...installed.map(t => [t.id, `Edit: ${t.name}${t.author ? ` (by ${t.author})` : ''}`])];
    $('#theme-open-pick').innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${v === id ? ' selected' : ''}>${esc(l)}</option>`).join('');
    $('#theme-open-dialog').showModal(); $('#theme-open-pick').focus();
  };
  $('#theme-open-no').onclick = () => $('#theme-open-dialog').close();
  $('#theme-open-yes').onclick = async () => {
    const id = $('#theme-open-pick').value; $('#theme-open-dialog').close();
    if (!id) return openEditor(null);
    const t = await load(id); if (!t) { toast('That theme could not be opened.'); return; }
    if (id !== selectedId()) { localStorage.setItem(KEY, id); current = t; apply(t); render(); }
    openEditor(t);
  };

  // ---------- the editor ----------
  let draft = null, picked = {}, blobs = {}, saved = false, sceneSet = false;   // sceneSet: a background was chosen in the editor
  function previewUrls() { return Object.fromEntries(Object.entries(blobs)); }
  let pcFonts = [], mayShare = new Set(), asking = null;   // the fonts installed on this PC (the bridge asks Windows; a couple of seconds the first time), and those whose maker lets anyone pass them on
  function fontOptions(v) {
    const opt = f => `<option value="${esc(f)}"${f === v ? ' selected' : ''} style="font-family:${esc(fontStack(f))}">${f === 'game' ? 'The game\'s font' : esc(f)}</option>`;
    const own = pcFonts.filter(f => !FONTS.includes(f)), top = FONTS.includes(v) || own.includes(v) ? FONTS : [...FONTS, v];
    return own.length ? `<optgroup label="Suggested">${top.map(opt).join('')}</optgroup><optgroup label="On this PC">${own.map(opt).join('')}</optgroup>` : top.map(opt).join('');
  }
  const loadFonts = () => asking ??= askFonts();
  async function askFonts() {
    try { const l = await (await fetch('/fonts.json', { cache: 'no-store' })).json(); pcFonts = l.map(f => f.name); mayShare = new Set(l.filter(f => f.share).map(f => f.name)); } catch {}
    if (!pcFonts.length) { asking = null; return; }                  // asked again the next time the editor opens
    const sel = $('#te-rows select[data-key="font"]');
    if (sel && draft) { sel.innerHTML = fontOptions(fullValues(draft).font); showFontFile(); }
  }
  /** What the Font file row says: the file in the theme, or whether the chosen font of this PC goes into the theme when it is saved. */
  function fontFileText() {
    const v = fullValues(draft);
    if (v.fontFile) return 'Inside the theme';
    if (v.font === 'game' || !pcFonts.length) return 'None';
    return mayShare.has(v.font) ? 'Added when you save' : 'Not added: may not be shared';
  }
  function showFontFile() {
    const c = $('#te-rows [data-clear="fontFile"]'); if (!c || !draft) return;
    c.disabled = !draft.values.fontFile; c.parentElement.querySelector('.te-file').textContent = fontFileText();
  }
  function row(t) {
    const v = fullValues(draft)[t.key];
    const ctl = (() => {
      switch (t.kind) {
        case 'color': { const a = parseColor(v)?.a ?? 1;
          return `<input type="color" data-key="${t.key}" value="${colorHex(v)}" aria-label="${esc(t.label)}">
                  <input type="range" data-alpha="${t.key}" min="0" max="1" step="0.05" value="${a}" aria-label="${esc(t.label)} opacity" title="Opacity">`; }
        case 'font': return `<select data-key="${t.key}">${fontOptions(v)}</select>`;
        case 'choice': return `<select data-key="${t.key}">${t.choices.map(([id, label]) => `<option value="${id}"${id === v ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
        case 'layout': { const n = Object.values(v ?? {}).reduce((a, s) => a + Object.keys(s).length, 0);
          return `<span class="te-file">${n ? `${n} block${n > 1 ? 's' : ''} moved` : 'As the launcher has it'}</span><button class="btn" type="button" data-arrange>Arrange screens…</button>`
            + `<button class="btn" type="button" data-clear="layout"${n ? '' : ' disabled'}>Reset all</button>`; }
        case 'number': return `<input type="range" data-key="${t.key}" min="${t.min}" max="${t.max}" step="${t.step}" value="${esc(v)}">`;
        case 'file': return `<span class="te-file">${esc(t.key === 'fontFile' ? fontFileText() : v ?? 'None')}</span><button class="btn" type="button" data-pick="${t.key}">Choose…</button>`
          + `<button class="btn" type="button" data-clear="${t.key}"${v ? '' : ' disabled'}>Clear</button>`
          + `<input type="file" data-file="${t.key}" accept="${FILE_ACCEPT[t.ext]}" hidden>`;
      }
    })();
    return `<div class="te-row"><span>${esc(t.label)}</span><div class="te-ctl">${ctl}</div></div>`;
  }
  /** Made by: your account's name on a new theme, the maker's on another's (locked); typed only offline. Edited by: you. */
  function whoRows() {
    const c = credits({ isNew: draft.isNew, author: draft.author, editedBy: draft.editedBy, typed: draft.author }, me());
    const locked = v => `<span class="te-locked">${esc(v)}</span>`;
    return `<div class="te-row"><span>Made by</span>${me() || (!draft.isNew && draft.author) ? locked(c.author || 'Nobody') : `<input id="te-author" maxlength="40" value="${esc(draft.author ?? '')}">`}</div>`
      + (c.editedBy ? `<div class="te-row"><span>Edited by</span>${locked(c.editedBy)}</div>` : '');
  }
  let tab = 'colours';
  const rows = $('#te-rows');
  function openTab(id) { tab = id; renderEditor(); rows.scrollTop = 0; (rows.querySelector('button, input, select') ?? $('#te-name')).focus({ preventScroll: true }); sfx?.play('tab'); }
  $('#te-tabs').addEventListener('click', e => { const id = e.target.dataset?.te; if (id) openTab(id); });
  /** LB / RB, Page Up / Down: the editor's tab before or after. */
  function stepTab(dir) { const i = EDITOR_TABS.findIndex(([id]) => id === tab), n = EDITOR_TABS.length; openTab(EDITOR_TABS[(i + dir + n) % n][0]); }
  function renderEditor() {
    $('#te-names').innerHTML =
      `<label class="te-row"><span>Name</span><input id="te-name" maxlength="40" value="${esc(draft.name)}"></label>`
      + whoRows();
    $('#te-tabs').innerHTML = EDITOR_TABS.map(([id, label]) => `<button class="tab${id === tab ? ' is-on' : ''}" type="button" role="tab" aria-selected="${id === tab}" data-te="${id}">${label}</button>`).join('');
    rows.innerHTML = TOKENS.filter(t => editorTab(t) === tab).map(row).join('');
  }
  const preview = () => apply(draft, { persist: false, urls: previewUrls(), ownScene: sceneSet });
  function setValue(key, value) { if (key === 'scene') sceneSet = true; draft.values = { ...draft.values, [key]: value }; preview(); }
  /** theme: an installed theme to change, or null for a new one (it starts from the look on screen now). */
  function openEditor(theme) {
    const base = theme ?? { ...BUILTIN.default, values: { ...((current?.builtin && current.look === 'game' ? current : BUILTIN.default).values), scene: fullValues(current ?? BUILTIN.default).scene } };
    draft = { id: base.builtin ? undefined : base.id, look: 'game', name: base.builtin ? 'My theme' : base.name, author: base.author && !base.builtin ? base.author : '',
      editedBy: base.builtin ? '' : base.editedBy ?? '', isNew: !!base.builtin, values: { ...base.values } };
    picked = {}; for (const u of Object.values(blobs)) URL.revokeObjectURL(u); blobs = {}; saved = sceneSet = false; tab = 'colours';
    $('#te-title').textContent = base.builtin ? 'Make theme' : `Edit "${base.name}"`;
    renderEditor();
    apply(draft, { persist: false });
    $('#theme-editor').showModal(); $('#te-name').focus(); loadFonts();
  }
  function onEdit(el) {
    if (el.id === 'te-name') { draft.name = el.value; return; }
    if (el.id === 'te-author') { draft.author = el.value; return; }
    if (el.dataset.alpha) { const k = el.dataset.alpha; setValue(k, fromHex(colorHex(fullValues(draft)[k]), Number(el.value))); return; }
    const k = el.dataset.key; if (!k) return;
    const t = TOKENS.find(x => x.key === k);
    if (t.kind === 'color') setValue(k, fromHex(el.value, parseColor(fullValues(draft)[k])?.a ?? 1));
    else if (t.kind === 'number') setValue(k, Number(el.value));
    else if (t.kind === 'font') { dropFile('fontFile'); setValue(k, el.value); showFontFile(); }   // another font: the old one's file goes
    else setValue(k, el.value);
  }
  function dropFile(k) {
    const v = { ...draft.values }; delete v[k]; delete picked[k]; if (blobs[k]) URL.revokeObjectURL(blobs[k]); delete blobs[k]; draft.values = v;
  }
  for (const el of [rows, $('#te-names')]) el.addEventListener('input', e => onEdit(e.target));
  rows.addEventListener('change', e => { if (e.target.tagName === 'SELECT') onEdit(e.target); });
  rows.addEventListener('click', e => {
    const pick = e.target.dataset?.pick, clear = e.target.dataset?.clear;
    if (pick) rows.querySelector(`input[data-file="${pick}"]`).click();
    if (e.target.dataset?.arrange !== undefined) openArrange();
    if (clear) { dropFile(clear); const v = draft.values;
      if (clear === 'background' && v.scene === 'image') delete v.scene;
      if (v.scene === 'video' && !nearestVideo(v, 1)) delete v.scene;
      if (clear === 'fontFile') delete v.font;
      preview(); renderEditor(); rows.querySelector(`[data-pick="${clear}"]`)?.focus(); }
  });
  rows.addEventListener('change', async e => {
    const k = e.target.dataset?.file; if (!k) return;
    const f = e.target.files?.[0]; if (!f) return;
    const t = TOKENS.find(x => x.key === k);
    if (f.size > LIMITS[t.ext]) { e.target.value = ''; toast(`That file is too big: ${t.label} can be up to ${LIMITS[t.ext] >> 20} MB.`); return; }
    if (t.ratio) {
      const r = isVideo(new Uint8Array(await f.slice(0, 12).arrayBuffer())) ? await videoShape(f) : 0;
      if (!r) { e.target.value = ''; toast('That video cannot be played here. Use an MP4 (H.264) or WebM video.'); return; }
      if (Math.abs(Math.log(r / t.ratio)) > 0.06) toast(`That video is not ${t.label.slice(6)}, so its edges are cut off to fit.`);
    }
    if (k === 'fontFile' && !isFont(new Uint8Array(await f.slice(0, 12).arrayBuffer()))) { e.target.value = ''; toast('That file is not a font the launcher can use (TTF, OTF, WOFF or WOFF2).'); return; }
    const name = k + '.' + f.name.split('.').pop().toLowerCase();
    picked[k] = { name, file: f }; if (blobs[k]) URL.revokeObjectURL(blobs[k]); blobs[k] = URL.createObjectURL(f);
    draft.values = { ...draft.values, [k]: name };
    if (k === 'background') { draft.values.scene = 'image'; sceneSet = true; }
    if (t.ratio) { draft.values.scene = 'video'; sceneSet = true; }
    if (k === 'fontFile') { const n = f.name.replace(/\.[^.]+$/, '').slice(0, 48); draft.values.font = FONT_NAME.test(n) ? n : 'My font'; }
    preview(); renderEditor(); rows.querySelector(`[data-pick="${k}"]`)?.focus();
  });
  /** A video file's width / height, or 0 when the launcher cannot play it. */
  function videoShape(f) {
    return new Promise(res => {
      const v = document.createElement('video'), u = URL.createObjectURL(f), done = r => { clearTimeout(late); URL.revokeObjectURL(u); res(r); };
      const late = setTimeout(() => done(0), 10000);
      v.onloadedmetadata = () => done(v.videoHeight ? v.videoWidth / v.videoHeight : 0); v.onerror = () => done(0);
      v.preload = 'metadata'; v.src = u;
    });
  }
  /** D-pad / arrow left-right on a colour field: the next swatch (the colour picker itself needs a mouse). */
  function stepColor(el, dir) {
    const k = el.dataset.key; if (!draft || !k) return;
    const c = nextSwatch(fullValues(draft)[k], dir);
    el.value = colorHex(c); setValue(k, c); sfx?.play('move');
  }
  /** The chosen font of this PC goes into the theme, where its maker allows that, so others see it without installing it. */
  async function packFont() {
    const { font, fontFile } = fullValues(draft);
    if (fontFile || font === 'game') return;
    await loadFonts(); if (!mayShare.has(font)) return;
    const r = await fetch(`/fonts/file?name=${encodeURIComponent(font)}`, { cache: 'no-store' }); if (!r.ok) return;
    const file = await r.blob(), name = `fontFile.${r.headers.get('X-Font-Ext') === 'otf' ? 'otf' : 'ttf'}`;
    picked.fontFile = { name, file }; draft.values = { ...draft.values, fontFile: name };
  }
  /** Another theme has this name: -> { answer: 'yes' (overwrite it) | 'no' | 'version' (a number after the name) | 'rename', result }.
   *  rename(name): offers Rename too; it tries the new name and gives { clash } when that one is taken as well. */
  function askSameName(name, versioned, rename = null) {
    const d = $('#theme-same-dialog'), field = $('#theme-same-name');
    const typing = on => { $('#theme-same-label').hidden = !on; $('#theme-same-yes').hidden = $('#theme-same-version').hidden = on;
      $('#theme-same-no').textContent = on ? 'Cancel' : 'No'; $('#theme-same-rename').textContent = on ? 'Use this name' : 'Rename'; $('#theme-same-rename').classList.toggle('btn-gilt', on); };
    typing(false); $('#theme-same-rename').hidden = !rename;
    $('#theme-same-text').textContent = `This will overwrite the theme with the same name, "${name}". Are you sure? "Add version number" keeps both and saves this one as "${versioned}".`;
    return new Promise(res => {
      let answer = 'no', result = null;                              // B / Esc too
      for (const a of ['yes', 'no', 'version']) $(`#theme-same-${a}`).onclick = () => { answer = a; d.close(); };
      $('#theme-same-rename').onclick = async () => {
        if ($('#theme-same-label').hidden) { typing(true); field.value = name; field.focus(); field.select(); return; }
        const wanted = field.value.trim(); if (!wanted) { $('#theme-same-text').textContent = 'Type a name for the theme.'; field.focus(); return; }
        let r; try { r = await rename(wanted); } catch (err) { r = { clash: true, error: err.message }; }
        if (!d.open) return;
        if (r.clash) { $('#theme-same-text').textContent = r.error ? `That did not work: ${r.error}.` : `You have a theme called "${r.clash.name}" too. Type another name.`; field.focus(); field.select(); return; }
        answer = 'rename'; result = r; d.close();
      };
      field.onkeydown = e => { if (e.key === 'Enter' && e.isTrusted) { e.preventDefault(); $('#theme-same-rename').click(); } };
      d.onclose = () => res({ answer, result });
      d.showModal(); $('#theme-same-version').focus();
    });
  }
  /** One block of bytes (bridge/src/themes.js readSave): a video as base64 JSON would be a third bigger and slow. */
  function packSave(json, files) {
    const head = new TextEncoder().encode(JSON.stringify(json)), n = new DataView(new ArrayBuffer(4)); n.setUint32(0, head.length, true);
    return new Blob([n.buffer, head, ...files]);
  }
  let saving = false;
  async function save() {
    if (saving) return null;
    saving = true; try { return await saveDraft(); } finally { saving = false; }
  }
  /** -> what the bridge saved, or null when the player went back to the editor. */
  async function saveDraft() {
    await refresh();
    const other = sameName(draft.name, installed, draft.id); let replace = null;
    if (other) {
      const versioned = nextVersion(draft.name, installed.map(t => t.name)), { answer } = await askSameName(other.name, versioned);
      if (answer === 'no') { $('#te-name').focus(); $('#te-name').select(); return null; }
      if (answer === 'version') { draft.name = versioned; $('#te-name').value = versioned; } else replace = other.id;
    }
    const assets = [], files = [];
    await packFont();
    for (const [k, p] of Object.entries(picked)) if (draft.values[k] === p.name) {
      assets.push({ name: p.name, size: p.file.size }); files.push(p.file);
    }
    const r = await post('/themes/save', packSave({ id: draft.id ?? null, replace, theme: { format: 1, name: draft.name, ...credits({ isNew: draft.isNew, author: draft.author, editedBy: draft.editedBy, typed: draft.author }, me()), values: draft.values }, assets }, files), 'application/octet-stream');
    if (sceneSet) localStorage.removeItem(SCENE);                    // the background just chosen shows, not the one from Options
    saved = true; $('#theme-editor').close();
    await refresh(); await select(r.id);
    return r;
  }
  $('#te-save').onclick = async () => { try { const r = await save(); if (r) toast(`Theme "${r.theme.name}" saved.`); } catch (err) { toast(`The theme could not be saved: ${err.message}.`); } };
  $('#te-export').onclick = async () => { try { if (await save()) actions.export(selectedId()); } catch (err) { toast(`The theme could not be saved: ${err.message}.`); } };
  $('#te-cancel').onclick = () => $('#theme-editor').close();
  $('#theme-editor').addEventListener('close', () => { if (!saved && !arranging && !testing && current) apply(current); if (tour.open) tour.close(); });

  // ---------- the editor's tutorial (its button, top right): each step opens the right tab and lights up what it explains ----------
  const TOUR = [
    ['The theme editor', 'Everything you change shows at once behind this window. Nothing is kept until you save. This tour takes a minute; Close ends it any time.', null, '#te-title'],
    ['Name and maker', 'Give the theme a name. "Made by" is your account\'s name and cannot be changed. When you edit someone else\'s theme their name stays, and yours is added as "Edited by".', null, '#te-names'],
    ['Tabs', 'The settings are on tabs. Click one, or use LB / RB on a controller, Q / E on a keyboard.', null, '#te-tabs'],
    ['Colours', 'Every colour of the launcher. The square picks a colour; the slider beside it sets how see-through it is. With a controller: A, then left / right steps through ready-made colours.', 'colours', '#te-rows'],
    ['Font', 'Pick any font on this PC. Fonts whose maker allows sharing go into the theme, so others see them without installing anything. Or add a font file of your own.', 'font', '#te-rows'],
    ['Background', 'A built-in scene, your own picture, or your own videos: one each for 16:9, 21:9 and 48:9 screens. The launcher plays the one that fits the window best, without sound.', 'background', '#te-rows'],
    ['Shapes', 'The corners of panels and buttons (rounded, cut, scooped, notched, pill, pointed), how big they are, and how thick the lines are.', 'shapes', '#te-rows'],
    ['Layout', 'Arrange screens shows each screen with a handle on every block. Drag a block to move it, its corner to size it; it snaps to the grid. With keys or a pad: A on a block, then the arrows. LB / RB change screens.', 'layout', '#te-rows'],
    ['Sounds', 'Your own menu music and interface sounds. Clear puts the game\'s back.', 'sounds', '#te-rows'],
    ['Test theme', 'Try the theme all over the launcher before you keep it. The bar at the bottom brings you back here.', null, '#te-test'],
    ['Save', 'Save keeps it on this PC. Save and export also makes a .sc6theme file to share. If another theme has the same name, you are asked first: overwrite it, keep both with a version number, or go back.', null, '#te-save'],
  ];
  const tour = $('#theme-tour'); let step = 0;
  function showStep(i) {
    step = i; const [title, text, onTab, spot] = TOUR[i];
    if (onTab && onTab !== tab) { tab = onTab; renderEditor(); }
    document.querySelector('.tour-spot')?.classList.remove('tour-spot');
    const el = $(spot); el?.classList.add('tour-spot'); el?.scrollIntoView?.({ block: 'nearest' });
    $('#tour-title').textContent = title; $('#tour-text').textContent = text; $('#tour-count').textContent = `${i + 1} of ${TOUR.length}`;
    $('#tour-back').disabled = i === 0; $('#tour-next').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
    $(i === 0 ? '#tour-next' : document.activeElement?.id === 'tour-back' ? '#tour-back' : '#tour-next').focus();
  }
  $('#te-tour').onclick = () => { tour.showModal(); showStep(0); };   // its own modal: the editor waits behind it, Esc / B closes it
  $('#tour-next').onclick = () => (step < TOUR.length - 1 ? showStep(step + 1) : tour.close());
  $('#tour-back').onclick = () => step > 0 && showStep(step - 1);
  $('#tour-close').onclick = () => tour.close();
  tour.addEventListener('close', () => { document.querySelector('.tour-spot')?.classList.remove('tour-spot'); if ($('#theme-editor').open) $('#te-tour').focus(); });
  // Test theme: the editor steps aside and the launcher works as usual in the draft; the bar brings the editor back
  let testing = false;
  $('#te-test').onclick = () => {
    testing = true; $('#theme-editor').close();
    $('#theme-test-bar').hidden = false; $('#theme-test-back').focus(); toast('Testing the theme: go anywhere in the launcher, then Back to the editor.');
  };
  $('#theme-test-back').onclick = () => {
    $('#theme-test-bar').hidden = true; preview();                 // another screen may have changed the theme on show
    $('#theme-editor').showModal(); testing = false; $('#te-test').focus();
  };

  // ---------- Layout > Arrange screens ----------
  // The editor steps aside and one screen at a time shows as it is, with a handle over each block. Mouse: drag a handle to
  // move the block, its corner to size it. Keys / pad: A on a handle starts moving it, A again sizes it, A once more (or B)
  // ends; the arrows / d-pad move or size it one grid step. LB / RB: the next screen. Positions snap to the grid.
  let arranging = false, aScreen = LAYOUT[0][0], aMode = null, hidden0 = null, screen0 = null;
  const aDlg = $('#arrange'), aBlocks = $('#arrange-blocks');
  const snapStep = () => Number($('#arrange-snap').value);
  const section = s => $(`#screen-${s}`);
  function showScreen(s) {
    aScreen = s;
    for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== `screen-${s}`;
    document.body.dataset.screen = s;
    $('#arrange-tabs').innerHTML = LAYOUT.map(([id, label]) => `<button class="tab${id === s ? ' is-on' : ''}" type="button" role="tab" aria-selected="${id === s}" data-screen="${id}">${label}</button>`).join('');
    drawHandles();
  }
  function blocksOf(s) { return (LAYOUT.find(x => x[0] === s)?.[2] ?? []).map(([key, label, sel]) => ({ key, label, el: section(s)?.querySelector(sel) })).filter(b => b.el); }
  function drawHandles() {
    const keep = document.activeElement?.dataset?.block;
    aBlocks.innerHTML = blocksOf(aScreen).map(b => `<button class="arrange-handle" type="button" data-block="${b.key}">${esc(b.label)}<i data-grip></i></button>`).join('');
    placeHandles();
    if (keep) aBlocks.querySelector(`[data-block="${keep}"]`)?.focus();
    const g = snapStep() || 100; $('#arrange-grid').style.cssText = `--gx: ${g}vw; --gy: ${g}vh`; $('#arrange-grid').hidden = !snapStep();
  }
  // the launcher's UI scale zooms the page: boxes measure in zoomed pixels, while 100vw spans the window in those same units
  const zoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const winW = () => innerWidth * zoom(), winH = () => innerHeight * zoom();
  function placeHandles() {
    const z = zoom();
    for (const b of blocksOf(aScreen)) {
      const h = aBlocks.querySelector(`[data-block="${b.key}"]`), r = b.el.getBoundingClientRect(); if (!h) continue;
      Object.assign(h.style, { left: r.left / z + 'px', top: r.top / z + 'px', width: r.width / z + 'px', height: r.height / z + 'px' });
      h.classList.toggle('moving', aMode?.key === b.key && aMode.kind === 'move'); h.classList.toggle('sizing', aMode?.key === b.key && aMode.kind === 'size');
    }
  }
  const layoutOf = () => draft.values.layout ?? {};
  function setBlock(key, p) {
    const l = structuredClone(layoutOf()); (l[aScreen] ??= {});
    if (p) l[aScreen][key] = p; else delete l[aScreen][key];
    draft.values = { ...draft.values, layout: cleanLayout(l) }; if (!draft.values.layout) delete draft.values.layout;
    preview(); requestAnimationFrame(placeHandles);
  }
  /** Where a block is now, in % of the window: { left, top, width, height } and its stored move { x, y, w, h }. */
  function measure(key) {
    const b = blocksOf(aScreen).find(x => x.key === key), r = b.el.getBoundingClientRect(), p = layoutOf()[aScreen]?.[key] ?? { x: 0, y: 0 };
    return { left: r.left / winW() * 100, top: r.top / winH() * 100, width: r.width / winW() * 100, height: r.height / winH() * 100, p };
  }
  const snap = v => { const g = snapStep(); return g ? Math.round(v / g) * g : Math.round(v * 10) / 10; };
  /** Moves a block so its top-left corner lands at (left, top) % of the window, on the grid. */
  function moveTo(key, m, left, top) {
    const x = m.p.x + snap(left) - m.left, y = m.p.y + snap(top) - m.top;
    setBlock(key, { ...m.p, x: Math.max(-100, Math.min(100, x)), y: Math.max(-100, Math.min(100, y)) });
  }
  function sizeTo(key, m, width, height) {
    setBlock(key, { ...m.p, w: Math.max(2, Math.min(100, snap(width))), h: Math.max(2, Math.min(100, snap(height))) });
  }
  aBlocks.addEventListener('pointerdown', e => {
    const h = e.target.closest('.arrange-handle'); if (!h) return;
    e.preventDefault(); h.focus(); h.setPointerCapture(e.pointerId);
    const key = h.dataset.block, m = measure(key), sx = e.clientX, sy = e.clientY, sizing = e.target.dataset.grip !== undefined;
    const onMove = ev => {
      const dx = (ev.clientX - sx) / winW() * 100, dy = (ev.clientY - sy) / winH() * 100;
      if (sizing) sizeTo(key, { ...m, p: layoutOf()[aScreen]?.[key] ?? m.p }, m.width + dx, m.height + dy);
      else { const now = measure(key); moveTo(key, now, m.left + dx, m.top + dy); }
    };
    const onUp = () => { h.removeEventListener('pointermove', onMove); h.removeEventListener('pointerup', onUp); h.removeEventListener('pointercancel', onUp); };
    h.addEventListener('pointermove', onMove); h.addEventListener('pointerup', onUp); h.addEventListener('pointercancel', onUp);
  });
  // A / Enter / a click without dragging on a handle: move, then size, then done
  aBlocks.addEventListener('click', e => {
    const h = e.target.closest('.arrange-handle'); if (!h || e.detail > 0) return;        // a mouse click was a drag
    const key = h.dataset.block;
    aMode = aMode?.key !== key ? { key, kind: 'move' } : aMode.kind === 'move' ? { key, kind: 'size' } : null;
    sfx?.play(aMode ? 'decide' : 'cancel'); placeHandles(); hint();
  });
  document.addEventListener('keydown', e => {                // before the launcher's own keys: they would move the focus
    if (!aDlg.open || !aMode) return;
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); aMode = null; placeHandles(); hint(); sfx?.play('cancel'); return; }
    if (!d) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const g = snapStep() || 0.5, m = measure(aMode.key);
    if (aMode.kind === 'move') moveTo(aMode.key, m, m.left + d[0] * g, m.top + d[1] * g);
    else sizeTo(aMode.key, m, m.width + d[0] * g, m.height + d[1] * g);
    sfx?.play('move');
  }, true);
  function hint() {
    const b = aMode && blocksOf(aScreen).find(x => x.key === aMode.key);
    $('#arrange-hint').textContent = b ? `${aMode.kind === 'move' ? 'Moving' : 'Sizing'} "${b.label}": WASD or the d-pad, Space / A for ${aMode.kind === 'move' ? 'size' : 'done'}, Tab / B to stop.`
      : 'Drag a block to move it, its corner to size it. With keys or a pad: Space / A on a block, then WASD or the d-pad. Q / E or LB / RB: other screens.';
  }
  $('#arrange-tabs').addEventListener('click', e => { const s = e.target.dataset?.screen; if (s) { aMode = null; showScreen(s); hint(); firstBlock(); sfx?.play('tab'); } });
  function firstBlock() { (aBlocks.querySelector('[data-block]') ?? $('#arrange-done')).focus(); }
  function stepScreen(dir) { const i = LAYOUT.findIndex(([id]) => id === aScreen), n = LAYOUT.length; aMode = null; showScreen(LAYOUT[(i + dir + n) % n][0]); hint(); firstBlock(); sfx?.play('tab'); }
  $('#arrange-snap').onchange = () => drawHandles();
  $('#arrange-flip').onclick = () => $('#arrange-bar').classList.toggle('top');
  $('#arrange-reset').onclick = () => { const l = structuredClone(layoutOf()); delete l[aScreen]; draft.values = { ...draft.values, layout: cleanLayout(l) }; if (!draft.values.layout) delete draft.values.layout; aMode = null; preview(); requestAnimationFrame(placeHandles); hint(); };
  $('#arrange-done').onclick = () => aDlg.close();
  function openArrange() {
    arranging = true; hidden0 = [...document.querySelectorAll('.screen')].map(el => [el, el.hidden]); screen0 = document.body.dataset.screen;
    $('#theme-editor').close(); aMode = null;
    aDlg.showModal(); showScreen(aScreen); hint(); firstBlock();
  }
  aDlg.addEventListener('close', () => {                      // Done, Esc or B: back to the editor, on its Layout tab
    for (const [el, h] of hidden0 ?? []) el.hidden = h;
    document.body.dataset.screen = screen0 ?? ''; aMode = null; aBlocks.innerHTML = '';
    $('#theme-editor').showModal(); arranging = false; tab = 'layout'; renderEditor(); rows.querySelector('[data-arrange]')?.focus();
  });
  addEventListener('resize', () => { if (aDlg.open) placeHandles(); });   // cancelled: the saved theme comes back

  return {
    async start() { await refresh(); await select(selectedId()); },
    refresh, render, stepColor, stepTab, stepScreen,
    arranging: () => (aDlg.open && aMode?.kind) || null,
    setGameShown(on) { gameShown = on; playVideo(); },
  };
}
