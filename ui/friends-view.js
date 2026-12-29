// SPDX-License-Identifier: MIT
// Friends screen: the pure parts (labels and row markup). The wiring is in friends.js.

const LABELS = { menu: 'In the menus', queue: 'Searching for a match', match: 'In a match', tournament: 'In a tournament', offline: 'Offline' };
export const statusLabel = s => LABELS[s] ?? LABELS.offline;

export function countLabel(friends) {
  if (!friends.length) return 'No friends yet';
  return `${friends.filter(f => f.online).length} of ${friends.length} online`;
}

const INVITE_AGAIN_MS = 20000;   // the server's own wait between two invites to the same friend
/** A friend's Invite button: { text, off }, or null when they are offline. members: who is in my lobby; sent: { id: when }. */
export function inviteButton(f, { members = [], sent = {} } = {}, now = Date.now()) {
  if (!f.online) return null;
  if (members.some(m => m.id === f.id)) return { text: 'In your lobby', off: true };
  if (f.status === 'match' || f.status === 'tournament') return { text: LABELS[f.status], off: true };
  return now - (sent[f.id] ?? -Infinity) < INVITE_AGAIN_MS ? { text: 'Invited', off: true } : { text: 'Invite', off: false };
}
const inviteHtml = (f, esc, ctx, now) => {   // greyed out, but the highlight can stay on it
  const b = inviteButton(f, ctx, now);
  return b ? `<button class="btn${b.off ? ' dl-here' : ' btn-gilt'}" type="button" data-fr-invite="${esc(f.id)}"${b.off ? ' aria-disabled="true"' : ''}>${b.text}</button>` : '';
};
/** The lobby's Invite friends window: online friends only. */
export function inviteRowsHtml(friends, esc, ctx = {}, now = Date.now()) {
  return friends.filter(f => f.online).map(f => `<tr class="is-online"><td><span class="fr-dot" aria-hidden="true"></span>${esc(f.username)}</td>
      <td class="fr-status">${esc(statusLabel(f.status))}</td><td class="fr-actions">${inviteHtml(f, esc, ctx, now)}</td></tr>`).join('');
}

/** The friends table body: online friends first (the server sorts), with what each is doing. `link` writes a name
 *  that opens the player's profile page (profile-page.js). */
export function friendRowsHtml(friends, esc, link = (id, name) => esc(name), ctx = {}, now = Date.now()) {
  return friends.map(f => `<tr class="${f.online ? 'is-online' : 'is-offline'}" data-player="${esc(f.id)}" data-name="${esc(f.username)}">
      <td><span class="fr-dot" aria-hidden="true"></span>${link(f.id, f.username)}</td>
      <td class="fr-status">${esc(statusLabel(f.status))}</td>
      <td class="fr-actions">${inviteHtml(f, esc, ctx, now)}<button class="btn" data-fr-remove="${esc(f.id)}" data-name="${esc(f.username)}">Remove</button><button class="btn" data-fr-block="${esc(f.id)}" data-name="${esc(f.username)}">Block</button></td></tr>`).join('');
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
