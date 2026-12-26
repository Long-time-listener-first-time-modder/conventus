// The Downloads window: extra ground textures, themes and health bar packs from the project's release page, fetched and
// installed by the bridge (/downloads, bridge/src/downloads-agent.js). Opened from Options > Advanced (ground
// textures, health bars) and Options > Launcher (themes), each on its own tab. A download goes on while the window is closed.
// Pure helpers first (tested in bridge/test/downloads.test.js).

export const TABS = ['ground', 'theme', 'bars'];

/** 1617000000 -> "1.6 GB", 2400000 -> "2.4 MB", 90000 -> "0.1 MB" */
export const sizeText = n => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e8 ? `${Math.round(n / 1e6)} MB` : `${Math.max(0.1, n / 1e6).toFixed(1)} MB`);

/** The line beside the bar: what is going on with the running download. */
export function jobText(j) {
  if (!j) return '';
  if (j.state === 'waiting') return `${j.name}: waiting until the match is over`;
  if (j.state === 'installing') return `${j.name}: installing…`;
  return `${j.name}: ${sizeText(j.got)} of ${sizeText(j.total)}${j.speed ? ` (${sizeText(j.speed)}/s)` : ''}`;
}

/** A theme's or pack's button. here: installed, nothing to do (still reachable, so the list scrolls with keys and pad). */
export function itemButton(item, job) {
  if (job?.key === item.key) return { text: job.state === 'installing' ? 'Installing' : 'Downloading', off: true };
  if (item.state === 'have') return { text: 'Installed', off: true, here: true };
  return { text: item.state === 'update' ? 'Update' : 'Download', off: !!job };
}

/** The ground textures' page: { note, button (or null), toggle, remove } */
export function groundView(g, job, catalog) {
  const mine = job?.key === 'ground', have = g.have > 0, left = g.size ? ` (${sizeText(g.size)})` : '';
  const button = mine ? { text: 'Downloading', off: true } : g.state === 'have' || !g.available ? null
    : { text: (g.state === 'part' ? 'Download the rest' : g.state === 'update' ? 'Update' : 'Download') + left, off: !!job };
  const note = have ? `${g.have} of ${g.stages} stages installed, ${sizeText(g.disk)} on your drive.`
    : g.available ? `${g.stages} stages. ${sizeText(g.size)} to download, ${sizeText(g.disk)} on your drive.`
    : catalog?.state === 'loading' ? 'Loading the list…' : 'Nothing to download yet.';
  return { note, button, toggle: have, on: g.on, remove: have, off: !!job };
}

/** The text on the button in Options > Advanced. */
export const groundLabel = g => (!g?.have ? 'Download' : g.on ? 'On' : 'Off');

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** { toast(text), onInstalled(type) } -> { open(tab, from), render(), stepTab(dir) } */
export function createDownloads({ toast = () => {}, onInstalled = () => {} } = {}) {
  const dlg = $('#downloads'), ask = $('#downloads-ask'), list = $('#dl-list');
  let ix = null, tab = 'ground', from = null, timer = null, watching = false, message = '', switching = false, yes = null, shown = '';
  const call = async (path, body) => {
    const r = await fetch('/downloads/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const j = await r.json().catch(() => null); if (!j) throw new Error('the launcher did not answer');
    return j;
  };
  async function load(local = false) {
    clearTimeout(timer);
    try { ix = await (await fetch('/downloads/index.json' + (local ? '?local=1' : ''), { cache: 'no-store' })).json(); }
    catch { ix = null; message = 'The downloads need the launcher.'; }
    if (watching && ix && !ix.job) {                       // the download has ended
      watching = false; const l = ix.last;
      if (l) { message = l.message; if (!dlg.open || l.ok) toast(l.message); if (l.ok) onInstalled(l.key.split('/')[0]); }
    }
    if (ix?.job) watching = true;
    draw();
    // the button that had the highlight is gone (Cancel, or one that is greyed out now): on to the pack's own button
    const a = document.activeElement; if (dlg.open && !ask.open && (a === document.body || a?.offsetParent === null || a?.disabled)) (byKey(ix?.last?.key) ?? first()).focus();
    if (ix && (ix.job || (dlg.open && ix.catalog.state === 'loading'))) timer = setTimeout(load, 500, true);
  }
  function draw() {
    $('#ground-open').textContent = groundLabel(ix?.ground);
    if (!dlg.open) return;
    for (const t of dlg.querySelectorAll('.tab')) { const on = t.dataset.tab === tab; t.classList.toggle('is-on', on); t.setAttribute('aria-selected', on); }
    const cat = ix?.catalog, job = ix?.job, failed = cat?.state === 'failed';
    const html = !ix ? '' : tab === 'ground' ? groundHtml(job, cat) : itemsHtml(job, cat);
    if (html !== shown) {                                  // the highlight and the place in the list stay
      const had = list.contains(document.activeElement) ? document.activeElement.dataset.dl : null, top = list.scrollTop;
      list.innerHTML = shown = html; list.scrollTop = top;
      if (had) (byKey(had) ?? first()).focus({ preventScroll: true });
    }
    $('#dl-job').hidden = !job;
    if (job) { $('#dl-job-text').textContent = jobText(job); $('#dl-bar').value = job.total ? job.got / job.total : 0; $('#dl-cancel').disabled = job.state === 'installing' && job.key !== 'ground'; }
    $('#dl-status').textContent = message || (failed ? cat.error : tab === 'ground' ? 'Only you see them, and online play stays the same. Switching them on or off restarts the game.' : 'A download is installed at once. You choose in Options when to use it.');
    $('#dl-again').hidden = !failed;
  }
  function groundHtml(job, cat) {
    const v = groundView(ix.ground, job, cat), off = switching ? ' disabled' : '';
    return `<div class="dl-ground"><p>Sharper ground for the stages, drawn new for Conventus with much more detail than the game's own.</p><p class="hint">${esc(v.note)}</p>`
      + (v.toggle ? `<label class="toggle-row"><input type="checkbox" class="toggle" data-dl="switch"${v.on ? ' checked' : ''}${v.off ? ' disabled' : off}><span>Ground textures<small>Off shows the game's own ground.</small></span></label>` : '')
      + '<div class="row">' + (v.button ? `<button class="btn btn-gilt" type="button" data-dl="ground"${v.button.off ? ' disabled' : off}>${esc(v.button.text)}</button>` : '')
      + (v.remove ? `<button class="btn" type="button" data-dl="remove"${v.off ? ' disabled' : off}>Remove</button>` : '') + '</div></div>';
  }
  function itemsHtml(job, cat) {
    const items = ix.items.filter(i => i.type === tab);
    if (!items.length) return `<p class="hint dl-none">${cat.state === 'loading' ? 'Loading the list…' : cat.state === 'failed' ? '' : tab === 'theme' ? 'No themes to download yet.' : 'No health bar packs to download yet.'}</p>`;
    return items.map(i => { const b = itemButton(i, job);
      return `<div class="dl-item">${i.picture ? `<img alt="" loading="lazy" src="${esc(i.picture)}">` : '<span class="dl-nopic"></span>'}<div><b>${esc(i.name)}</b><small>${i.author ? `by ${esc(i.author)}, ` : ''}${esc(sizeText(i.size))}</small></div>`
        + `<button class="btn${b.here ? ' dl-here' : ' btn-gilt'}" type="button" data-dl="${esc(i.key)}"${b.here ? ' aria-disabled="true"' : b.off ? ' disabled' : ''}>${esc(b.text)}</button></div>`; }).join('');
  }
  const byKey = k => [...list.querySelectorAll('[data-dl]')].find(e => e.dataset.dl === k && !e.disabled);
  const first = () => list.querySelector('[data-dl]:not([disabled])') ?? (ix?.job ? $('#dl-cancel') : $('#dl-again').hidden ? dlg.querySelector('.tab.is-on') : $('#dl-again'));
  const show = t => { tab = t; message = ''; shown = null; list.scrollTop = 0; draw(); };

  async function start(key) {
    message = '';
    try { const r = await call('start', { key }); if (r.ok) watching = true; else message = r.message; } catch (e) { message = `Not started: ${e.message}.`; }
    await load(); if (ix?.job) $('#dl-cancel').focus();
  }
  async function ground(path, body, doing) {
    switching = true; message = doing; draw();
    try { message = (await call(path, body)).message; } catch (e) { message = `Not changed: ${e.message}.`; }
    switching = false; shown = null; await load(); first().focus();
  }
  function question(text, label, then) { $('#dl-ask-text').textContent = text; $('#dl-ask-yes').textContent = label; yes = then; ask.showModal(); $('#dl-ask-no').focus(); }

  list.addEventListener('click', e => {
    const b = e.target.closest('button[data-dl]'); if (!b || b.getAttribute('aria-disabled')) return;
    const key = b.dataset.dl, g = ix.ground;
    if (key === 'ground') question(`Download the ground textures? ${sizeText(g.size)} to download. You can cancel at any time and go on later. They stay off until you switch them on.`, 'Download', () => start('ground'));
    else if (key === 'remove') question(`Remove the ground textures from this PC? That frees ${sizeText(g.disk)}. To use them again you download them again.${g.on ? ' The game restarts.' : ''}`, 'Remove', () => ground('ground/remove', null, 'Removing the ground textures…'));
    else start(key);
  });
  list.addEventListener('change', e => { if (e.target.dataset.dl === 'switch') ground('ground', { on: e.target.checked }, e.target.checked ? 'Switching the ground textures on…' : 'Switching the ground textures off…'); });
  for (const t of dlg.querySelectorAll('.tab')) t.onclick = () => show(t.dataset.tab);
  $('#dl-cancel').onclick = async () => { await call('cancel').catch(() => {}); await load(); first().focus(); };
  $('#dl-again').onclick = async () => { message = 'Loading the list…'; draw(); await call('refresh').catch(() => {}); message = ''; await load(); first().focus(); };
  $('#dl-done').onclick = () => dlg.close();
  $('#dl-ask-no').onclick = () => ask.close();
  $('#dl-ask-yes').onclick = () => { ask.close(); yes?.(); };
  dlg.addEventListener('close', () => from?.focus());
  async function open(t, opener) {
    from = opener; tab = t; message = ''; shown = null; dlg.showModal(); $('#dl-done').focus();
    const untouched = () => dlg.open && !ask.open && [$('#dl-done'), document.body].includes(document.activeElement);
    await load(); if (untouched()) first().focus();
    for (let n = 0; n < 40 && ix?.catalog.state === 'loading' && dlg.open; n++) await new Promise(r => setTimeout(r, 500));
    if (untouched() || document.activeElement?.classList.contains('tab')) first().focus();
  }
  $('#ground-open').onclick = e => open('ground', e.currentTarget);
  $('#theme-more').onclick = e => open('theme', e.currentTarget);
  $('#bars-more').onclick = e => open('bars', e.currentTarget);
  return { open, render: () => load(true),
    stepTab(dir) { show(TABS[(TABS.indexOf(tab) + dir + TABS.length) % TABS.length]); first().focus(); } };
}
