// Launcher themes in the page: picks, applies, installs, exports and deletes themes, and the theme editor (Options >
// Launcher). The values and checks are ui/themes.js; installed themes live with the bridge (/themes, bridge/src/themes.js).
import { BUILTIN, TOKENS, fullValues, themeVars, colorHex, fromHex, parseColor, nextSwatch, fontStack } from './themes.js';

const KEY = 'sc6.look', CACHE = 'sc6.lookCache', SCENE = 'sc6.scene';
const FONTS = ['game', 'Georgia', 'Palatino Linotype', 'Times New Roman', 'Segoe UI', 'Trebuchet MS', 'Verdana', 'Cinzel', 'Consolas', 'Impact'];
const FILE_ACCEPT = { image: '.png,.jpg,.jpeg,.webp', music: '.ogg,.mp3,.wav', sound: '.ogg,.mp3,.wav' };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// one-time: the old "Background theme" choice (sc6.theme) becomes the Background setting
if (localStorage.getItem('sc6.theme') === 'campfire' && localStorage.getItem(SCENE) === null) localStorage.setItem(SCENE, 'campfire');

/** { onAudio({ music, sounds }), toast(text), sfx } */
export function createLook({ onAudio = () => {}, toast = () => {}, sfx = null } = {}) {
  let installed = [], themesDir = '', current = null;
  const url = (id, f) => `/themes/${encodeURIComponent(id)}/${encodeURIComponent(f)}`;
  const selectedId = () => localStorage.getItem(KEY) || 'default';

  async function load(id) {
    if (Object.hasOwn(BUILTIN, id)) return { ...BUILTIN[id] };
    try { const r = await fetch(url(id, 'theme.json'), { cache: 'no-store' }); if (r.ok) return { ...(await r.json()), id }; } catch {}
    return null;
  }
  /** Shows a theme (a saved one, or the editor's draft with blob: URLs for files not saved yet). */
  function apply(theme, { persist = true, urls = {} } = {}) {
    const b = document.body, v = fullValues(theme), look = theme.look ?? 'game';
    const fileUrl = k => urls[k] ?? (v[k] && theme.id ? url(theme.id, v[k]) : null);
    let scene = localStorage.getItem(SCENE) || v.scene;
    if (scene === 'image' && !fileUrl('background')) scene = 'none';
    const vars = look === 'game' ? themeVars(theme) : {};
    if (look === 'game' && fileUrl('background')) vars['--t-bgimage'] = `url("${fileUrl('background')}")`;
    for (const k of [...b.style]) if (k.startsWith('--t-')) b.style.removeProperty(k);
    for (const [k, val] of Object.entries(vars)) b.style.setProperty(k, val);
    const sceneChanged = b.dataset.scene !== scene;
    b.dataset.look = look; b.dataset.scene = scene;
    if (persist) {
      const cached = Object.fromEntries(Object.entries(vars).filter(([k]) => k !== '--t-bgimage'));
      localStorage.setItem(CACHE, JSON.stringify({ look, scene: scene === 'image' ? 'none' : scene, vars: cached }));
    }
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
    const sel = $('#opt-theme'); if (!sel) return;
    const id = selectedId(), list = [...Object.values(BUILTIN), ...installed];
    sel.innerHTML = list.map(t => `<option value="${esc(t.id)}"${t.id === id ? ' selected' : ''}>${esc(t.name)}${t.author && !t.builtin ? ' - ' + esc(t.author) : ''}</option>`).join('');
    const custom = !Object.hasOwn(BUILTIN, id);
    $('#theme-export').hidden = !custom; $('#theme-delete').hidden = !custom;
    $('#theme-edit').textContent = custom ? 'Edit theme' : 'Make theme';
    $('#opt-scene').value = localStorage.getItem(SCENE) ?? '';
    $('#theme-hint').textContent = `Or put .sc6theme files in ${themesDir || 'the themes folder'}: they show up in this list.`;
  }
  async function post(path, body, type) {
    const r = await fetch(path, { method: 'POST', body, headers: type ? { 'Content-Type': type } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? 'failed');
    return j;
  }

  // ---------- Options > Launcher controls ----------
  $('#opt-theme').onchange = e => select(e.target.value);
  $('#opt-scene').onchange = e => { if (e.target.value) localStorage.setItem(SCENE, e.target.value); else localStorage.removeItem(SCENE); if (current) apply(current); };
  $('#theme-install').onclick = () => $('#theme-file').click();
  $('#theme-file').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try {
      const r = await post('/themes/install', await f.arrayBuffer(), 'application/octet-stream');
      await refresh(); await select(r.id);
      toast(`Theme "${r.theme.name}" installed.${r.warnings?.length ? ' Some settings it had were not usable and were left out.' : ''}`);
    } catch (err) { toast(`That theme could not be installed: ${err.message}.`); }
  };
  $('#theme-export').onclick = () => { const a = document.createElement('a'); a.href = `/themes/${encodeURIComponent(selectedId())}.sc6theme`; a.download = selectedId() + '.sc6theme'; a.click(); };
  $('#theme-delete').onclick = () => {
    $('#theme-delete-text').textContent = `Delete the theme "${current?.name ?? selectedId()}" from this PC?`;
    $('#theme-delete-dialog').showModal(); $('#theme-delete-no').focus();
  };
  $('#theme-delete-no').onclick = () => $('#theme-delete-dialog').close();
  $('#theme-delete-yes').onclick = async () => {
    $('#theme-delete-dialog').close();
    try { await post(`/themes/${encodeURIComponent(selectedId())}/delete`); await refresh(); await select('default'); toast('Theme deleted.'); }
    catch (err) { toast(`The theme could not be deleted: ${err.message}.`); }
  };
  $('#theme-edit').onclick = () => openEditor();

  // ---------- the editor ----------
  let draft = null, picked = {}, blobs = {}, saved = false;
  function previewUrls() { return Object.fromEntries(Object.entries(blobs)); }
  function row(t) {
    const v = fullValues(draft)[t.key];
    const ctl = (() => {
      switch (t.kind) {
        case 'color': { const a = parseColor(v)?.a ?? 1;
          return `<input type="color" data-key="${t.key}" value="${colorHex(v)}" aria-label="${esc(t.label)}">
                  <input type="range" data-alpha="${t.key}" min="0" max="1" step="0.05" value="${a}" aria-label="${esc(t.label)} opacity" title="Opacity">`; }
        case 'font': { const list = FONTS.includes(v) ? FONTS : [...FONTS, v];
          return `<select data-key="${t.key}">${list.map(f => `<option value="${esc(f)}"${f === v ? ' selected' : ''} style="font-family:${esc(fontStack(f))}">${f === 'game' ? 'The game\'s font' : esc(f)}</option>`).join('')}</select>`; }
        case 'choice': return `<select data-key="${t.key}">${t.choices.map(([id, label]) => `<option value="${id}"${id === v ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
        case 'number': return `<input type="range" data-key="${t.key}" min="${t.min}" max="${t.max}" step="${t.step}" value="${v}">`;
        case 'file': return `<span class="te-file">${esc(v ?? 'None')}</span><button class="btn" type="button" data-pick="${t.key}">Choose…</button>`
          + `<button class="btn" type="button" data-clear="${t.key}"${v ? '' : ' disabled'}>Clear</button>`
          + `<input type="file" data-file="${t.key}" accept="${FILE_ACCEPT[t.ext]}" hidden>`;
      }
    })();
    return `<div class="te-row"><span>${esc(t.label)}</span><div class="te-ctl">${ctl}</div></div>`;
  }
  function renderEditor() {
    $('#te-rows').innerHTML =
      `<label class="te-row"><span>Name</span><input id="te-name" maxlength="40" value="${esc(draft.name)}"></label>`
      + `<label class="te-row"><span>Made by</span><input id="te-author" maxlength="40" value="${esc(draft.author ?? '')}"></label>`
      + TOKENS.map(row).join('');
  }
  function setValue(key, value) { draft.values = { ...draft.values, [key]: value }; apply(draft, { persist: false, urls: previewUrls() }); }
  function openEditor() {
    const base = current && !current.builtin ? current : { ...BUILTIN.default, values: { scene: fullValues(current ?? BUILTIN.default).scene } };
    draft = { id: base.builtin ? undefined : base.id, look: 'game', name: base.builtin ? 'My theme' : base.name, author: base.author && !base.builtin ? base.author : '',
      values: { ...base.values } };
    picked = {}; for (const u of Object.values(blobs)) URL.revokeObjectURL(u); blobs = {}; saved = false;
    $('#te-title').textContent = base.builtin ? 'Make theme' : `Edit "${base.name}"`;
    renderEditor();
    apply(draft, { persist: false });
    $('#theme-editor').showModal(); $('#te-name').focus();
  }
  const rows = $('#te-rows');
  function onEdit(el) {
    if (el.id === 'te-name') { draft.name = el.value; return; }
    if (el.id === 'te-author') { draft.author = el.value; return; }
    if (el.dataset.alpha) { const k = el.dataset.alpha; setValue(k, fromHex(colorHex(fullValues(draft)[k]), Number(el.value))); return; }
    const k = el.dataset.key; if (!k) return;
    const t = TOKENS.find(x => x.key === k);
    if (t.kind === 'color') setValue(k, fromHex(el.value, parseColor(fullValues(draft)[k])?.a ?? 1));
    else if (t.kind === 'number') setValue(k, Number(el.value));
    else setValue(k, el.value);
  }
  rows.addEventListener('input', e => onEdit(e.target));
  rows.addEventListener('change', e => { if (e.target.tagName === 'SELECT') onEdit(e.target); });
  rows.addEventListener('click', e => {
    const pick = e.target.dataset?.pick, clear = e.target.dataset?.clear;
    if (pick) rows.querySelector(`input[data-file="${pick}"]`).click();
    if (clear) { const v = { ...draft.values }; delete v[clear]; delete picked[clear]; delete blobs[clear]; draft.values = v;
      if (clear === 'background' && v.scene === 'image') delete v.scene;
      apply(draft, { persist: false, urls: previewUrls() }); renderEditor(); rows.querySelector(`[data-pick="${clear}"]`)?.focus(); }
  });
  rows.addEventListener('change', e => {
    const k = e.target.dataset?.file; if (!k) return;
    const f = e.target.files?.[0]; if (!f) return;
    const name = k + '.' + f.name.split('.').pop().toLowerCase();
    picked[k] = { name, file: f }; if (blobs[k]) URL.revokeObjectURL(blobs[k]); blobs[k] = URL.createObjectURL(f);
    draft.values = { ...draft.values, [k]: name };
    if (k === 'background') draft.values.scene = 'image';
    apply(draft, { persist: false, urls: previewUrls() }); renderEditor(); rows.querySelector(`[data-pick="${k}"]`)?.focus();
  });
  /** D-pad / arrow left-right on a colour field: the next swatch (the colour picker itself needs a mouse). */
  function stepColor(el, dir) {
    const k = el.dataset.key; if (!draft || !k) return;
    const c = nextSwatch(fullValues(draft)[k], dir);
    el.value = colorHex(c); setValue(k, c); sfx?.play('move');
  }
  async function save() {
    const assets = {};
    for (const [k, p] of Object.entries(picked)) if (draft.values[k] === p.name) {
      const bytes = new Uint8Array(await p.file.arrayBuffer()); let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      assets[p.name] = btoa(bin);
    }
    const r = await post('/themes/save', JSON.stringify({ id: draft.id ?? null, theme: { format: 1, name: draft.name, author: draft.author, values: draft.values }, assets }), 'application/json');
    saved = true; $('#theme-editor').close();
    await refresh(); await select(r.id);
    return r;
  }
  $('#te-save').onclick = async () => { try { const r = await save(); toast(`Theme "${r.theme.name}" saved.`); } catch (err) { toast(`The theme could not be saved: ${err.message}.`); } };
  $('#te-export').onclick = async () => { try { await save(); $('#theme-export').click(); } catch (err) { toast(`The theme could not be saved: ${err.message}.`); } };
  $('#te-cancel').onclick = () => $('#theme-editor').close();
  $('#theme-editor').addEventListener('close', () => { if (!saved && current) apply(current); });   // cancelled: the saved theme comes back

  return {
    async start() { await refresh(); await select(selectedId()); },
    refresh, render, stepColor,
  };
}
