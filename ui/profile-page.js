// SPDX-License-Identifier: MIT
// Player profile page: a full-page view of any player's profile in the theme they picked (profile-themes.js), opened
// by clicking or right-clicking a player's name (friends list, lobby members, lobby chat, leaderboard), the Y button /
// Menu key on a focused name, or "View my profile" (Home, Options > Account). Your own page has Edit profile (also
// in Options > Account), where you pick your theme;
// the number goes to the lobby server (profile.set { profileTheme }) and is also kept on this PC, so a lobby server
// that does not keep it yet still shows yours. Other players' pages use the number the server sends (plain if none or
// unknown). During matchmaking the offer card shows the opponent's name on their plate.
import { PROFILE_THEMES, themeOf, themeFile, readThemeJson, themeVars, myThemeNumber, fitSize } from './profile-themes.js';

const LOCAL_KEY = 'sc6.profileTheme';

export function installProfilePage({ S, H, $, send, esc, toast, avatarHtml, badgeHtml, badgeName, rankIcon, LADDER_NAME }) {
  const dlg = $('#player-page'), menu = $('#player-menu');
  const jsons = new Map();                                   // theme id -> checked profile.json (or a promise of it)
  const local = () => { try { return Number(localStorage.getItem(LOCAL_KEY)) || 0; } catch { return 0; } };
  const myN = () => myThemeNumber(S.me, local());
  const themeFor = p => (p?.id && p.id === S.me?.id ? themeOf(S.pp?.editing ?? myN()) : themeOf(p?.profileTheme));

  function loadJson(t) {
    if (!t) return Promise.resolve(null);
    if (!jsons.has(t.id)) {
      jsons.set(t.id, fetch(themeFile(t, 'profile.json')).then(r => (r.ok ? r.json() : null)).then(j => readThemeJson(j)).catch(() => readThemeJson(null)));
    }
    return Promise.resolve(jsons.get(t.id));
  }

  /** Writes a name into its box (banner or plate), as big as fits. */
  function fitName(el, maxPx) {
    if (!el || !el.clientWidth) return;
    el.style.fontSize = fitSize(maxPx, 9, s => { el.style.fontSize = s + 'px'; return el.scrollWidth <= el.clientWidth + 1; }) + 'px';
  }

  // ---------- plates (offer card, Edit profile list) ----------
  /** A player's name on their theme's plate (plain: just the name). */
  function plateHtml(p, n = undefined) {
    const t = n === undefined ? themeFor(p) : themeOf(n);
    if (!t) return `<span class="pplate plain"><b>${esc(p?.username ?? p?.name ?? '')}</b></span>`;
    return `<span class="pplate" data-pt="${esc(t.id)}" style="background-image:url('${themeFile(t, 'plate.png')}')"><b>${esc(p?.username ?? p?.name ?? '')}</b></span>`;
  }
  /** Places and sizes the names on the plates under root (after they are in the page). */
  function fitPlates(root) {
    for (const el of root?.querySelectorAll?.('.pplate[data-pt]') ?? []) {
      const t = PROFILE_THEMES.find(x => x.id === el.dataset.pt); if (!t) continue;
      loadJson(t).then(j => {
        if (!j) return;
        const b = el.querySelector('b'); if (!b) return;
        b.style.left = j.nameArea.x * 100 + '%'; b.style.width = j.nameArea.w * 100 + '%';
        for (const [k, v] of Object.entries(themeVars(j.colors))) el.style.setProperty(k, v);
        fitName(b, el.clientHeight * 0.55);
      });
    }
  }

  // ---------- the page ----------
  S.pp = null;                                              // { id, player, online, pending, editing }
  function open(id, name = '', edit = false) {
    if (!id) return;
    closeMenu();
    const mine = id === S.me?.id;
    S.pp = { id, player: mine ? S.me : { id, username: name }, online: mine, pending: true, editing: mine && edit ? myN() : undefined };
    render();
    if (!dlg.open) dlg.showModal();
    send({ t: 'profile', playerId: id });
    setTimeout(() => (dlg.querySelector('.pp-pick.is-on') ?? dlg.querySelector('.pp-actions .btn') ?? dlg)?.focus?.({ preventScroll: true }), 0);
  }
  // Options > Account: your profile page, or straight into Edit profile
  const mineOr = edit => () => { if (S.me) open(S.me.id, S.me.username, edit); else toast('Log in to see your profile.'); };
  if ($('#opt-view-profile')) $('#opt-view-profile').onclick = mineOr(false);
  if ($('#opt-edit-profile')) $('#opt-edit-profile').onclick = mineOr(true);
  function close() { closeMenu(); if (dlg.open) dlg.close(); }
  dlg.addEventListener('close', () => { S.pp = null; });

  function rowsHtml(p) {
    return `<dl class="prof-rows">
      ${p.shownTitle ? `<dt>Title</dt><dd>${esc(badgeName(p.shownTitle))}</dd>` : ''}
      ${(p.shownBadges ?? []).length ? `<dt>Badges</dt><dd>${badgeHtml(p.shownBadges)}</dd>` : ''}
      ${p.wins != null ? `<dt>Record</dt><dd>${esc(p.wins)} – ${esc(p.losses)}${p.casualGames ? ` <small>· ${esc(p.casualGames)} casual</small>` : ''}</dd>` : ''}
      ${'reliability' in p ? `<dt>Reliability</dt><dd>${p.reliability == null ? '<small>no ranked games</small>' : `${esc(p.reliability)}%`}</dd>` : ''}
      ${['purist', 'nhb'].map(k => { const l = p.ladders?.[k]; return l ? `
      <dt class="lad">${esc(LADDER_NAME[k])}</dt><dd class="prank">${rankIcon(l.rank)}<span>${esc(l.rank)} <b>${esc(l.rating)}</b>${l.rankedGames < 20 && !l.placement ? ' <small>provisional</small>' : ''}
        <small>${esc(l.wins)} – ${esc(l.losses)}${l.peakRankName && l.peakRankName !== l.rank && !l.placement ? ` · best ${esc(l.peakRankName)}` : ''}</small></span></dd>` : ''; }).join('')}
    </dl>`;
  }

  function actionsHtml(p) {
    const mine = p.id === S.me?.id;
    if (S.pp?.editing !== undefined) return `<button class="btn" type="button" data-pp="cancel">Cancel</button><button class="btn btn-gilt" type="button" data-pp="save">Save</button>`;
    const friend = (S.friends?.friends ?? []).some(f => f.id === p.id), asked = (S.friends?.outgoing ?? []).some(f => f.id === p.id);
    const blocked = (S.friends?.blocked ?? []).some(f => f.id === p.id);
    const out = [];
    if (mine) out.push('<button class="btn btn-gilt" type="button" data-pp="edit">Edit profile</button>');
    else {
      if (canChallenge(p.id)) out.push('<button class="btn btn-gilt" type="button" data-pp="challenge">Challenge</button>');
      if (!friend && !asked && !blocked && p.username) out.push('<button class="btn" type="button" data-pp="friend">Add friend</button>');
      if (!blocked) out.push('<button class="btn" type="button" data-pp="block">Block</button>');
    }
    out.push('<button class="btn" type="button" data-pp="close" data-sfx="cancel">Close</button>');
    return out.join('');
  }

  function pickerHtml(p) {
    const cur = S.pp.editing;
    const card = (n, label) => `<button class="pp-pick${cur === n ? ' is-on' : ''}" type="button" data-pick="${n}" aria-pressed="${cur === n}">${plateHtml(p, n)}<small>${esc(label)}</small></button>`;
    return `<div class="pp-picker" role="group" aria-label="Profile theme">${card(0, 'Plain')}${PROFILE_THEMES.map(t => card(t.n, t.name)).join('')}</div>`;
  }

  function render() {
    const s = S.pp; if (!s) return;
    const p = s.player ?? {}, t = themeFor(p);
    dlg.dataset.theme = t ? t.id : 'plain';
    for (const k of [...dlg.style]) if (k.startsWith('--pp-')) dlg.style.removeProperty(k);
    $('#pp-bg').style.backgroundImage = t ? `url('${themeFile(t, 'background.jpg')}')` : '';
    const img = $('#pp-banner-img');
    if (t) { img.src = themeFile(t, 'banner.png'); img.hidden = false; } else { img.removeAttribute('src'); img.hidden = true; }
    $('#pp-banner').classList.toggle('plain', !t);
    const nm = $('#pp-name');
    nm.textContent = p.username ?? '';
    nm.style.left = nm.style.width = '';
    const status = p.id === S.me?.id ? 'You' : s.pending ? '' : s.online ? 'Online' : 'Offline';
    $('#pp-body').innerHTML = `
      <div class="pid-row">${avatarHtml(p, 'lg')}<div>
        <div class="pp-status${s.online ? ' on' : ''}">${status ? `<i class="fr-dot" aria-hidden="true"></i>${esc(status)}` : ''}</div>
        <div class="pid">${esc(p.id ?? '')}</div></div></div>
      ${s.editing !== undefined ? pickerHtml(p) : s.pending && !p.ladders ? '<p class="hint">Loading…</p>' : rowsHtml(p)}`;
    $('#pp-actions').innerHTML = actionsHtml(p);
    fitPlates($('#pp-body'));
    loadJson(t).then(j => {
      if (S.pp !== s || !j) { requestAnimationFrame(() => fitName(nm, $('#pp-banner').clientHeight * 0.42)); return; }
      for (const [k, v] of Object.entries(themeVars(j.colors))) dlg.style.setProperty(k, v);
      nm.style.left = j.nameArea.x * 100 + '%'; nm.style.width = j.nameArea.w * 100 + '%';
      requestAnimationFrame(() => fitName(nm, $('#pp-banner').clientHeight * 0.42));
    });
  }

  function canChallenge(id) {
    const l = S.lobby; if (!l || !S.me) return false;
    const them = l.members?.find(m => m.id === id), me = l.members?.find(m => m.id === S.me.id);
    return !!(them?.looking && !them.playing && me && !me.playing);
  }

  function setMine(n) {
    try { localStorage.setItem(LOCAL_KEY, String(n)); } catch {}
    if (S.me) S.me = { ...S.me, profileTheme: n || null };
    send({ t: 'profile.set', profileTheme: n });
  }

  dlg.addEventListener('click', e => {
    if (e.target === dlg) return close();                   // outside the page's content: the backdrop edge
    const pick = e.target.closest('[data-pick]');
    if (pick && S.pp) { S.pp.editing = Number(pick.dataset.pick); render(); setTimeout(() => dlg.querySelector(`[data-pick="${S.pp.editing}"]`)?.focus({ preventScroll: true }), 0); return; }
    const b = e.target.closest('[data-pp]'); if (!b || !S.pp) return;
    const p = S.pp.player ?? {};
    switch (b.dataset.pp) {
      case 'close': close(); break;
      case 'edit': S.pp.editing = myN(); render(); setTimeout(() => dlg.querySelector('.pp-pick.is-on')?.focus({ preventScroll: true }), 0); break;
      case 'cancel': S.pp.editing = undefined; render(); setTimeout(() => dlg.querySelector('[data-pp="edit"]')?.focus({ preventScroll: true }), 0); break;
      case 'save': { const n = S.pp.editing; S.pp.editing = undefined; setMine(n); S.pp.player = S.me; render(); toast(n ? `Profile theme: ${themeOf(n).name}.` : 'Profile theme: plain.'); setTimeout(() => dlg.querySelector('[data-pp="edit"]')?.focus({ preventScroll: true }), 0); break; }
      case 'friend': send({ t: 'friend.request', name: p.username }); b.disabled = true; break;
      case 'block': send({ t: 'friend.block', id: p.id }); toast(`${p.username ?? 'Player'} is blocked.`); close(); break;
      case 'challenge': send({ t: 'lobby.challenge', playerId: p.id }); toast('Challenge sent.'); close(); break;
    }
  });
  // Esc / B while choosing a theme: back to the page, not out of it
  dlg.addEventListener('cancel', e => { if (S.pp?.editing !== undefined) { e.preventDefault(); S.pp.editing = undefined; render(); } });

  // ---------- server replies ----------
  H.profile = (orig => m => {
    const p = m.player;
    // my theme as the server keeps it: saved here too (a server without it, or none set: the one saved here counts)
    if (p?.id && p.id === S.me?.id && themeOf(p.profileTheme)) { try { localStorage.setItem(LOCAL_KEY, String(themeOf(p.profileTheme).n)); } catch {} }
    orig?.(m);
    if (S.pp && p?.id === S.pp.id) { S.pp.player = p; S.pp.online = !!m.online; S.pp.pending = false; render(); }
  })(H.profile);
  H.error = (orig => m => {
    if (S.pp?.pending && (m.code === 'no_player' || m.code === 'slow_down')) close();
    orig?.(m);
  })(H.error);
  // a match offer must be in sight: the page (a modal window) would cover it
  H['mm.offer'] = (orig => m => { close(); orig?.(m); })(H['mm.offer']);
  H.welcome = (orig => m => { orig?.(m); if (local() && m.player && m.player.profileTheme == null) send({ t: 'profile.set', profileTheme: local() }); })(H.welcome);

  // ---------- names: click opens the page, right-click / Menu key / Y opens a small menu ----------
  function menuFor(el, x, y) {
    const id = el.dataset.player, name = el.dataset.name ?? '';
    if (!id) return;
    const mine = id === S.me?.id, friend = (S.friends?.friends ?? []).some(f => f.id === id);
    const items = [['profile', mine ? 'View my profile' : 'View profile']];
    if (!mine && canChallenge(id)) items.push(['challenge', 'Challenge']);
    if (!mine && !friend && name) items.push(['friend', 'Add friend']);
    menu.innerHTML = `<h3>${esc(name)}</h3>${items.map(([k, t]) => `<button class="btn wide" type="button" data-pm="${k}">${esc(t)}</button>`).join('')}`;
    menu.dataset.player = id; menu.dataset.name = name;
    // by the mouse: next to the pointer; from the keyboard or a pad: in the middle of the screen
    menu.classList.toggle('at', x != null);
    menu.style.left = menu.style.top = '';
    menu.showModal();
    if (x != null) {
      const r = menu.getBoundingClientRect(), z = parseFloat(document.documentElement.style.zoom) || 1;
      menu.style.left = Math.max(4, Math.min(innerWidth / z - r.width / z - 4, x / z)) + 'px';
      menu.style.top = Math.max(4, Math.min(innerHeight / z - r.height / z - 4, y / z)) + 'px';
    }
    menu.querySelector('button')?.focus({ preventScroll: true });
  }
  function closeMenu() { if (menu.open) menu.close(); }
  menu.addEventListener('click', e => {
    if (e.target === menu) return closeMenu();
    const b = e.target.closest('[data-pm]'); if (!b) return;
    const id = menu.dataset.player, name = menu.dataset.name;
    closeMenu();
    if (b.dataset.pm === 'profile') open(id, name);
    else if (b.dataset.pm === 'challenge') { send({ t: 'lobby.challenge', playerId: id }); toast('Challenge sent.'); }
    else if (b.dataset.pm === 'friend') send({ t: 'friend.request', name });
  });
  document.addEventListener('contextmenu', e => {
    const el = e.target.closest?.('[data-player]'); if (!el || dlg.contains(el)) return;
    e.preventDefault();
    const mouse = e.button === 2 || (e.clientX || e.clientY);   // the Menu key fires this too, with no pointer position
    menuFor(el, mouse ? e.clientX : null, mouse ? e.clientY : null);
  });
  document.addEventListener('click', e => {
    const el = e.target.closest?.('.pname-link[data-player]'); if (!el || dlg.contains(el)) return;
    open(el.dataset.player, el.dataset.name);
  });

  /** The Y button on a focused name (or a control in a row with a player): the same menu. true if it did something. */
  function padMenu(el) {
    const row = el?.closest?.('[data-player]'); if (!row || dlg.contains(row) || menu.open) return false;
    menuFor(row, null, null);
    return true;
  }

  /** A name that opens the player's page (button: reachable by d-pad / Tab). */
  const nameLink = (id, name, inner = esc(name)) => (id ? `<button class="pname-link" type="button" data-player="${esc(id)}" data-name="${esc(name)}">${inner}</button>` : inner);
  /** A name in running text (chat): right-click / click only. */
  const nameSpan = (id, name, inner = esc(name)) => (id ? `<span class="pname-link" data-player="${esc(id)}" data-name="${esc(name)}">${inner}</span>` : inner);

  return { open, close, plateHtml, fitPlates, nameLink, nameSpan, padMenu, myThemeNumber: myN };
}
