// Friends screen: the pure parts (labels and row markup). The wiring is in friends.js.

const LABELS = { menu: 'In the menus', queue: 'Searching for a match', match: 'In a match', tournament: 'In a tournament', offline: 'Offline' };
export const statusLabel = s => LABELS[s] ?? LABELS.offline;

export function countLabel(friends) {
  if (!friends.length) return 'No friends yet';
  return `${friends.filter(f => f.online).length} of ${friends.length} online`;
}

/** The friends table body: online friends first (the server sorts), with what each is doing. `link` writes a name
 *  that opens the player's profile page (profile-page.js). */
export function friendRowsHtml(friends, esc, link = (id, name) => esc(name)) {
  return friends.map(f => `<tr class="${f.online ? 'is-online' : 'is-offline'}" data-player="${esc(f.id)}" data-name="${esc(f.username)}">
      <td><span class="fr-dot" aria-hidden="true"></span>${link(f.id, f.username)}</td>
      <td class="fr-status">${esc(statusLabel(f.status))}</td>
      <td class="fr-actions"><button class="btn" data-fr-remove="${esc(f.id)}" data-name="${esc(f.username)}">Remove</button><button class="btn" data-fr-block="${esc(f.id)}" data-name="${esc(f.username)}">Block</button></td></tr>`).join('');
}

const KINDS = {
  incoming: p => `<button class="btn btn-gilt" data-fr-accept="${p}">Accept</button><button class="btn" data-fr-decline="${p}">Decline</button><button class="btn" data-fr-block="${p}">Block</button>`,
  outgoing: p => `<button class="btn" data-fr-cancel="${p}">Cancel</button>`,
  blocked: p => `<button class="btn" data-fr-unblock="${p}">Unblock</button>`,
};

/** Rows of the request inbox, the sent requests and the block list. */
export function requestRowsHtml(kind, list, esc) {
  return list.map(p => `<tr><td>${esc(p.username)}</td><td class="fr-actions">${KINDS[kind](esc(p.id))}</td></tr>`).join('');
}
