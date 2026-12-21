// Friends screen: online friends first with what they are doing, the request inbox, add by name, remove / block.
// Installed by app.js with its helpers. Every control is a button or a text field, so mouse, keyboard and gamepad
// (spatial nav, on-screen keyboard) all work. Inviting a friend to a match is not here yet: the server's direct
// challenge only works between players in the same lobby.
import { friendRowsHtml, requestRowsHtml, countLabel } from './friends-view.js';

export function installFriends({ S, H, $, send, esc, go, toast, onScreen, playerLink }) {
  S.friends = { friends: [], incoming: [], outgoing: [], blocked: [] };
  let poll = null;

  const section = (id, kind, list) => {
    $(`#fr-${id}-rows`).innerHTML = requestRowsHtml(kind, list, esc);
    $(`#fr-${id}`).hidden = list.length === 0;
  };

  function render() {
    const f = S.friends;
    $('#fr-rows').innerHTML = friendRowsHtml(f.friends, esc, playerLink);
    $('#fr-count').textContent = countLabel(f.friends);
    $('#fr-empty').hidden = f.friends.length > 0;
    section('in', 'incoming', f.incoming);
    section('out', 'outgoing', f.outgoing);
    section('blocked', 'blocked', f.blocked);
    const badge = $('#friends-badge');
    if (badge) { badge.textContent = f.incoming.length ? ` (${f.incoming.length} new)` : ''; }
  }

  Object.assign(H, {
    'friend.list'(m) { S.friends = { friends: m.friends, incoming: m.incoming, outgoing: m.outgoing, blocked: m.blocked }; render(); },
    'friend.request'(m) { toast(`${m.from.username} wants to be your friend.`); },
    'friend.requested'(m) { toast(`Request sent to ${m.player.username}.`); },
    'friend.added'(m) { toast(`You and ${m.player.username} are friends.`); },
  });

  // the list refreshes while the screen is open (status changes are not pushed)
  onScreen('friends', () => {
    send({ t: 'friend.list' });
    clearInterval(poll);
    poll = setInterval(() => { if (S.screen === 'friends') send({ t: 'friend.list' }); else { clearInterval(poll); poll = null; } }, 10000);
  });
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
    const key = Object.keys(act).find(k => k in b.dataset);
    if (!key) return;
    send({ t: act[key], id: b.dataset[key] });
    // keep the focus in the list after a row disappears (gamepad / keyboard users would otherwise lose their place)
    setTimeout(() => ($('#screen-friends .fr-actions .btn') ?? $('#fr-add-name'))?.focus({ preventScroll: true }), 150);
  });
}
