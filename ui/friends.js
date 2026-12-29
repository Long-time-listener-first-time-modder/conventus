// SPDX-License-Identifier: MIT
// Friends screen: online friends first with what they are doing, the request inbox, add by name, remove / block, and
// invites to a lobby (from here or from the lobby's Invite friends window). The top bar's Friends button opens it.
// Installed by app.js with its helpers. Every control is a button or a text field, so mouse, keyboard and gamepad
// (spatial nav, on-screen keyboard) all work.
import { friendRowsHtml, requestRowsHtml, countLabel, inviteRowsHtml } from './friends-view.js';

export function installFriends({ S, H, $, send, esc, go, toast, onScreen, playerLink }) {
  S.friends = { friends: [], incoming: [], outgoing: [], blocked: [] };
  let poll = null;
  const sent = {}, invites = [];                  // when each friend was invited; the invites I got and have not answered
  let inviteNext = null;                          // the friend to invite once the lobby made for it is open
  const dlg = $('#invite-dialog'), got = $('#invited-dialog');

  /** New rows; the highlight stays on the button it was on (the list refreshes by itself). */
  function fill(el, html) {
    if (el.dataset.html === html) return;
    const a = document.activeElement, had = el.contains(a) ? Object.entries(a.dataset).find(([k]) => k.startsWith('fr') || k === 'player') : null;
    el.innerHTML = html; el.dataset.html = html;
    if (had) [...el.querySelectorAll('button')].find(b => b.dataset[had[0]] === had[1])?.focus({ preventScroll: true });
  }

  const section = (id, kind, list) => {
    $(`#fr-${id}-rows`).innerHTML = requestRowsHtml(kind, list, esc);
    $(`#fr-${id}`).hidden = list.length === 0;
  };

  function render() {
    const f = S.friends;
    const ctx = { members: S.lobby?.members, sent };
    fill($('#fr-rows'), friendRowsHtml(f.friends, esc, playerLink, ctx));
    fill($('#invite-rows'), inviteRowsHtml(f.friends, esc, ctx));
    $('#invite-empty').hidden = f.friends.some(x => x.online);
    $('#fr-count').textContent = countLabel(f.friends);
    $('#fr-empty').hidden = f.friends.length > 0;
    section('in', 'incoming', f.incoming);
    section('out', 'outgoing', f.outgoing);
    section('blocked', 'blocked', f.blocked);
    const badge = $('#friends-badge');
    if (badge) { badge.textContent = f.incoming.length ? ` (${f.incoming.length})` : ''; badge.parentElement.title = f.incoming.length ? 'New friend requests' : ''; }
  }

  Object.assign(H, {
    'friend.list'(m) { S.friends = { friends: m.friends, incoming: m.incoming, outgoing: m.outgoing, blocked: m.blocked }; render(); },
    'friend.request'(m) { toast(`${m.from.username} wants to be your friend.`); },
    'friend.requested'(m) { toast(`Request sent to ${m.player.username}.`); },
    'friend.added'(m) { toast(`You and ${m.player.username} are friends.`); },
  });

  // ---------- invites to a lobby ----------
  function invite(id) {
    if (S.lobby) return send({ t: 'lobby.invite', id });
    inviteNext = id; send({ t: 'lobby.create' });       // no lobby yet: open one, then invite (lobby.state)
  }
  function showInvite() {
    const m = invites[0]; if (!m || got.open) return;
    $('#invited-text').textContent = `${m.from.username} invites you to the lobby "${m.lobby.name}" (${m.lobby.players} of ${m.lobby.maxPlayers} fighters).${S.lobby ? ' You leave the lobby you are in.' : ''}`;
    got.returnValue = ''; got.showModal(); $('#invited-yes').focus();
  }
  $('#invited-yes').onclick = () => got.close('join');
  $('#invited-no').onclick = () => got.close();
  got.addEventListener('close', () => {                 // B / Esc is a no
    const m = invites.shift();
    if (m && got.returnValue === 'join') { invites.length = 0; dlg.close(); send({ t: 'lobby.join', lobbyId: m.lobby.id }); }
    else if (m) send({ t: 'lobby.invite.decline', lobbyId: m.lobby.id });
    setTimeout(showInvite, 0);
  });
  Object.assign(H, {
    'lobby.invited'(m) { if (S.match || invites.some(x => x.lobby.id === m.lobby.id)) return; invites.push(m); showInvite(); },
    'lobby.invite.sent'(m) { sent[m.player.id] = Date.now(); toast(`Invite sent to ${m.player.username}.`); render(); },
    'lobby.invite.declined'(m) { toast(`${m.by.username} declined the invite.`); },
  });
  H['lobby.state'] = (orig => m => { orig?.(m); const id = inviteNext; inviteNext = null; if (id) send({ t: 'lobby.invite', id }); if (dlg.open || S.screen === 'friends') render(); })(H['lobby.state']);
  H['lobby.left'] = (orig => m => { dlg.close(); orig?.(m); })(H['lobby.left']);
  H['error'] = (orig => m => { if (m.re === 'lobby.create') inviteNext = null; orig?.(m); })(H['error']);
  dlg.addEventListener('click', e => { const b = e.target.closest('[data-fr-invite]'); if (b && !b.getAttribute('aria-disabled')) invite(b.dataset.frInvite); });
  $('#invite-done').onclick = () => dlg.close();
  dlg.addEventListener('close', () => $('#lobby-invite').focus());
  $('#lobby-invite').onclick = () => {
    render(); refresh(); dlg.showModal(); (dlg.querySelector('[data-fr-invite]') ?? $('#invite-done')).focus();
  };

  // the list refreshes while the screen or the invite window is open (status changes are not pushed)
  function refresh() {
    send({ t: 'friend.list' });
    clearInterval(poll);
    poll = setInterval(() => { if (S.screen === 'friends' || dlg.open) send({ t: 'friend.list' }); else { clearInterval(poll); poll = null; } }, 10000);
  }
  onScreen('friends', () => { render(); refresh(); });
  // the inbox count on the menu entry: ask once after logging in
  H['welcome'] = ((orig) => m => { orig?.(m); send({ t: 'friend.list' }); })(H['welcome']);

  $('#fr-add-form').onsubmit = e => {
    e.preventDefault();
    const name = $('#fr-add-name').value.trim();
    if (!name) return;
    send({ t: 'friend.request', name });
    $('#fr-add-name').value = '';
  };
  $('#fr-refresh').onclick = () => send({ t: 'friend.list' });

  const act = { frAccept: 'friend.accept', frDecline: 'friend.decline', frCancel: 'friend.cancel', frRemove: 'friend.remove', frBlock: 'friend.block', frUnblock: 'friend.unblock' };
  $('#screen-friends').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('frInvite' in b.dataset) { if (!b.getAttribute('aria-disabled')) invite(b.dataset.frInvite); return; }
    const key = Object.keys(act).find(k => k in b.dataset);
    if (!key) return;
    send({ t: act[key], id: b.dataset[key] });
    // keep the focus in the list after a row disappears (gamepad / keyboard users would otherwise lose their place)
    setTimeout(() => ($('#screen-friends .fr-actions .btn') ?? $('#fr-add-name'))?.focus({ preventScroll: true }), 150);
  });
}
