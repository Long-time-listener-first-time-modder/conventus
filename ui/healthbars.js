// Options > Advanced > Health bars: pick, preview and apply a health bar pack; install, export, delete, and "Make your own" (a
// starter pack of the game's own pictures to paint over). The packs and the game's pictures live with the bridge
// (/healthbars, bridge/src/healthbars-agent.js). Pure helpers first (tested in bridge/test/healthbars.test.js).

export const GAME_OWN = '';                       // the picker's value for the game's own health bars

/** The picker's rows: the game's own first, then the packs by name; the one in use says so. */
export function barsOptions(index) {
  const inUse = index?.applied ?? null;
  return [{ value: GAME_OWN, label: `The game's own${inUse ? '' : ' (in use)'}` },
    ...(index?.packs ?? []).map(p => ({ value: p.id, label: `${p.name}${p.author ? ' - ' + p.author : ''}${p.id === inUse ? ' (in use)' : ''}` }))];
}

/** The preview cards for a pick: [{ name, game (url|null), pack (url|null), size, note }]. pack: its bars.json, or null
 *  for the game's own. Pictures the game does not have are listed with a note (they are skipped when applied). */
export function barsCards(index, id, pack) {
  const game = new Map((index?.game?.pictures ?? []).map(p => [p.name.toLowerCase(), p]));
  const gameUrl = p => `/healthbars/game/${encodeURIComponent(p.png)}`;
  if (!pack) return [...game.values()].map(p => ({ name: p.name, game: gameUrl(p), pack: null, size: `${p.w}x${p.h}`, note: '' }));
  return Object.entries(pack.pictures ?? {}).map(([name, file]) => {
    const g = game.get(name.toLowerCase());
    return { name, game: g ? gameUrl(g) : null, pack: `/healthbars/${encodeURIComponent(id)}/${encodeURIComponent(file)}`,
      size: g ? `${g.w}x${g.h}` : '', w: g?.w, h: g?.h,
      note: g || index?.game?.state !== 'ready' ? '' : 'Not one of the health bar pictures found in your game files.' };
  });
}

/** The line under the buttons after Apply: what happened, and which pictures were not used. */
export function applyText(r) {
  if (!r) return '';
  const bad = (r.report ?? []).filter(x => !x.ok), stretched = (r.report ?? []).filter(x => x.ok && x.resized);
  const parts = [r.message ?? (r.ok ? 'Applied.' : 'Not applied.')];
  if (stretched.length) parts.push(`Stretched to the game's size: ${stretched.map(x => `${x.name} (${x.from} to ${x.w}x${x.h})`).join(', ')}.`);
  if (bad.length) parts.push(`Not used: ${bad.map(x => `${x.name} (${x.error})`).join('; ')}.`);
  return parts.join(' ');
}

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** { toast(text) } -> { render() } */
export function createHealthBars({ toast = () => {} } = {}) {
  let index = null, pick = null, pack = null, polling = null, busy = false, shown = null, rev = Date.now();
  const status = t => { $('#bars-status').textContent = t; };
  async function post(path, body, type) {
    const r = await fetch(path, { method: 'POST', body, headers: type ? { 'Content-Type': type } : {} });
    const j = await r.json().catch(() => ({}));
    if (!r.ok && !('message' in j)) throw new Error(j.error ?? 'failed');
    rev = Date.now();
    return j;
  }
  async function refresh() {
    try { index = await (await fetch('/healthbars/index.json', { cache: 'no-store' })).json(); }
    catch { index = null; status('The health bar packs need the launcher.'); return; }
    if (pick === null || (pick !== GAME_OWN && !index.packs.some(p => p.id === pick))) pick = index.applied ?? GAME_OWN;
    clearTimeout(polling);
    if (index.game?.state === 'preparing') polling = setTimeout(refresh, 1500);   // the game's pictures are being read
    await load();
  }
  async function load() {
    pack = null;
    if (pick) { try { pack = await (await fetch(`/healthbars/${encodeURIComponent(pick)}/bars.json`, { cache: 'no-store' })).json(); } catch {} }
    draw();
  }
  function draw() {
    const sel = $('#bars-pick'); if (!sel || !index) return;
    sel.innerHTML = barsOptions(index).map(o => `<option value="${esc(o.value)}"${o.value === pick ? ' selected' : ''}>${esc(o.label)}</option>`).join('');
    const own = pick === GAME_OWN, inUse = (index.applied ?? GAME_OWN) === pick;
    $('#bars-export').hidden = own; $('#bars-delete').hidden = own;
    $('#bars-apply').textContent = inUse && !own ? 'Apply again' : 'Apply';
    $('#bars-apply').disabled = busy || (own && inUse);           // already the game's own: nothing to restart for
    const g = index.game ?? {};
    const gameLine = g.state === 'preparing' ? 'Reading the health bar pictures from your game files…'
      : g.state === 'failed' ? `Your game's pictures could not be read: ${g.error}`
      : g.state === 'ready' && !g.pictures.length ? 'No health bar pictures were found in your game files.' : '';
    $('#bars-starter').disabled = g.state !== 'ready' || !g.pictures.length;
    if (!$('#bars-status').dataset.after) status(gameLine || `Packs folder: ${index.dir}`);
    const cards = barsCards(index, pick, own ? null : pack), q = `?r=${rev}`;
    const preview = !own && pack?.preview ? `<img class="bars-shot" alt="Preview of ${esc(pack.name)}" src="/healthbars/${encodeURIComponent(pick)}/${encodeURIComponent(pack.preview)}${q}">` : '';
    const html = preview + (cards.length ? `<div class="bars-grid">${cards.map(c => `<figure class="bars-card" tabindex="0">
      <div class="bars-pair">${c.game ? `<div class="bars-pic"><img alt="" loading="lazy" src="${esc(c.game)}"><small>Game</small></div>` : ''}${c.pack ? `<div class="bars-pic"><img alt="" loading="lazy" src="${esc(c.pack)}${q}" data-w="${esc(c.w ?? '')}" data-h="${esc(c.h ?? '')}"><small>Pack</small></div>` : ''}</div>
      <figcaption>${esc(c.name)}${c.size ? ` <small>${esc(c.size)}</small>` : ''}${c.note ? `<small class="bars-note">${esc(c.note)}</small>` : ''}</figcaption></figure>`).join('')}</div>` : '');
    if (html === shown) return;                        // unchanged: keep the scroll position and the highlight
    $('#bars-preview').innerHTML = shown = html;
    for (const img of $('#bars-preview').querySelectorAll('img[data-w]')) img.onload = () => {   // a picture not at the game's size is stretched
      const w = Number(img.dataset.w), h = Number(img.dataset.h);
      if (w && (img.naturalWidth !== w || img.naturalHeight !== h)) img.closest('figure').querySelector('figcaption').insertAdjacentHTML('beforeend', `<small class="bars-note">Your picture is ${img.naturalWidth}x${img.naturalHeight}: it is stretched to ${w}x${h}.</small>`);
    };
  }
  const after = t => { $('#bars-status').dataset.after = '1'; status(t); };
  $('#bars-pick').onchange = e => { pick = e.target.value; delete $('#bars-status').dataset.after; load(); };
  $('#bars-apply').onclick = async () => {
    busy = true; $('#bars-apply').disabled = true; after(pick ? 'Building the health bars from your game files…' : 'Putting the game\'s own health bars back…');
    try {
      const r = await post('/healthbars/apply', JSON.stringify({ id: pick || null }), 'application/json');
      after(applyText(r)); if (r.ok) toast(pick ? 'Health bars applied.' : 'The game\'s own health bars are back.');
      await refresh();
    } catch (e) { after('Not applied: ' + e.message); }
    finally { busy = false; draw(); }
  };
  $('#bars-install').onclick = () => $('#bars-file').click();
  $('#bars-file').onchange = async e => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    try {
      const r = await post('/healthbars/install', await f.arrayBuffer(), 'application/octet-stream');
      pick = r.id; delete $('#bars-status').dataset.after; await refresh();
      toast(`Health bar pack "${r.pack.name}" installed. Press Apply to use it.${r.warnings?.length ? ' Some of its pictures were left out.' : ''}`);
    } catch (err) { toast(`That pack could not be installed: ${err.message}.`); }
  };
  $('#bars-starter').onclick = async () => {
    try {
      const r = await post('/healthbars/starter');
      pick = r.id; await refresh();
      await post(`/healthbars/folder?id=${encodeURIComponent(r.id)}`);
      after(`"${r.name}" holds your game's own health bar pictures. Paint over them in any paint program, then press Apply. Its README.txt explains the rest.`);
    } catch (err) { toast(`Could not make the pack: ${err.message}.`); }
  };
  $('#bars-export').onclick = () => { const a = document.createElement('a'); a.href = `/healthbars/${encodeURIComponent(pick)}.sc6bars`; a.download = pick + '.sc6bars'; a.click(); };
  $('#bars-folder').onclick = () => post(`/healthbars/folder${pick ? `?id=${encodeURIComponent(pick)}` : ''}`).catch(() => {});
  $('#bars-delete').onclick = () => {
    $('#bars-delete-text').textContent = `Delete the health bar pack "${pack?.name ?? pick}" from this PC?`;
    $('#bars-delete-dialog').showModal(); $('#bars-delete-no').focus();
  };
  $('#bars-delete-no').onclick = () => $('#bars-delete-dialog').close();
  $('#bars-delete-yes').onclick = async () => {
    $('#bars-delete-dialog').close();
    try { await post(`/healthbars/${encodeURIComponent(pick)}/delete`); pick = null; await refresh(); toast('Health bar pack deleted.'); }
    catch (e) { toast(`Not deleted: ${e.message}.`); }
  };
  $('#screen-options .tab[data-tab="bars"]').addEventListener('click', () => { if (!busy) refresh(); });   // packs dropped into the folder meanwhile
  return { render: () => { if (!busy) { delete $('#bars-status').dataset.after; pick = null; } refresh(); } };
}
