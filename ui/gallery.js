// SPDX-License-Identifier: MIT
// The picture gallery: one window with a tile per choice, used for the health bars (ui/healthbars.js) and the launcher
// themes (ui/look.js). It opens on the tile in use; A / Enter / a click picks, B / Esc closes with nothing changed, and
// Y / the Menu key / the More button lists what else can be done. Pure helpers first (tested in bridge/test/gallery.test.js).

export const MORE = '+more';                       // the last tile: Get more (never an id: those have no "+")
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** items: [{ id, name, sub, inUse }]. The pictures come after (they are read one by one). */
export function tilesHtml(items, more) {
  return items.map(i => `<button class="gal-tile${i.inUse ? ' in-use' : ''}" type="button" data-tile="${esc(i.id)}"${i.inUse ? ' data-autofocus' : ''}><span class="gal-pic"></span><b>${esc(i.name)}</b><small>${i.inUse ? 'In use' : esc(i.sub)}</small></button>`).join('')
    + (more ? `<button class="gal-tile" type="button" data-tile="${MORE}"><span class="gal-pic gal-plus" aria-hidden="true">+</span><b>Get more</b><small>From the Conventus page</small></button>` : '');
}

/** The theme tiles: those that come with the launcher first, then the installed ones. */
export const themeTiles = (list, inUse) => list.map(t => ({ id: t.id, name: t.name, inUse: t.id === inUse,
  sub: t.builtin ? '' : [t.author && `by ${t.author}`, t.editedBy && `edited by ${t.editedBy}`].filter(Boolean).join(', ') }));

const $ = s => document.querySelector(s);

/** open({ title, hint, side, big, items, start, picture(id), onMore, menu(id) -> [[key, label]], onMenu(key, id), onFocus(id),
 *  onPick(id), onClose(picked), from }); big: a large picture of the highlighted tile beside the tiles; side: the window
 *  stands at the left, so the launcher behind it can be seen. */
export function createGallery() {
  const dlg = $('#gallery'), grid = $('#gal-grid'), menu = $('#gallery-menu');
  let o = null, at = null, picked = false, round = 0;
  const tile = id => [...grid.children].find(t => t.dataset.tile === id);
  function draw(focus) {
    const mine = ++round, pics = new Map();
    grid.innerHTML = tilesHtml(o.items, !!o.onMore); at = null; o.pics = pics;
    for (const i of o.items) Promise.resolve(o.picture(i.id)).then(h => {
      if (mine !== round) return;
      pics.set(i.id, h); tile(i.id).querySelector('.gal-pic').innerHTML = h; if (at === i.id) big();
    }).catch(() => {});
    (tile(focus) ?? grid.children[0]).focus();
  }
  function big() { $('#gal-big').innerHTML = o.pics.get(at) ?? ''; $('#gal-name').textContent = o.items.find(i => i.id === at)?.name ?? ''; }
  function land(id) {
    if (id === at) return;
    at = id; grid.querySelector('.is-at')?.classList.remove('is-at'); tile(id).classList.add('is-at');
    if (id === MORE) { $('#gal-big').innerHTML = ''; $('#gal-name').textContent = 'More to download'; } else { big(); o.onFocus?.(id); }
    $('#gal-more').disabled = !items().length;
  }
  const items = () => (at === null || at === MORE ? o.menu(null) : o.menu(at));
  function close(p) { picked = p; dlg.close(); }
  function openMenu() {
    const list = items(); if (!list.length || menu.open) return false;
    menu.innerHTML = `<h3>${esc(at === MORE ? o.title : o.items.find(i => i.id === at)?.name)}</h3>` + list.map(([k, t]) => `<button class="btn wide" type="button" data-act="${esc(k)}">${esc(t)}</button>`).join('');
    menu.showModal(); menu.querySelector('button').focus();
    return true;
  }
  grid.addEventListener('focusin', e => { const t = e.target.closest('.gal-tile'); if (t) land(t.dataset.tile); });
  // left / right walk through all tiles, from the end of one row to the next (never off to the buttons below)
  document.addEventListener('keydown', e => {   // on the document: a controller's presses arrive there
    const d = { ArrowLeft: 'previousElementSibling', ArrowRight: 'nextElementSibling' }[e.key], t = d && dlg.open && !menu.open && document.activeElement?.closest('.gal-tile'); if (!t) return;
    e.preventDefault(); e.stopImmediatePropagation(); t[d]?.focus();
  }, true);
  grid.addEventListener('click', e => {
    const t = e.target.closest('.gal-tile'); if (!t) return;
    const id = t.dataset.tile, was = o;
    close(true); if (id === MORE) { was.onClose?.(false); was.onMore(); } else was.onPick(id);
  });
  dlg.addEventListener('contextmenu', e => { e.preventDefault(); const t = e.target.closest('.gal-tile'); t?.focus(); openMenu(); });
  menu.addEventListener('click', e => {
    if (e.target === menu) return menu.close();
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = at === MORE ? null : at; menu.close(); o.onMenu(b.dataset.act, id);
  });
  $('#gal-more').onclick = openMenu; $('#gal-close').onclick = () => close(false);
  dlg.addEventListener('close', () => { round++; if (!picked) o.onClose?.(false); o.from?.focus(); });
  return {
    open(opts) {
      o = opts; picked = false; dlg.classList.toggle('gal-side', !!o.side); dlg.classList.toggle('gal-has-big', !!o.big);
      $('#gal-title').textContent = o.title; $('#gal-hint').textContent = o.hint ?? '';
      dlg.showModal(); draw(o.start);
    },
    /** The list changed while it is open (a pack deleted). */
    update(list, focus) { if (!dlg.open) return; o.items = list; draw(focus); },
    close: () => { if (dlg.open) close(true); },
    isOpen: () => dlg.open,
    padMenu: () => dlg.open && !document.querySelector('dialog[open]:not(#osk):not(#gallery)') && openMenu(),
  };
}
