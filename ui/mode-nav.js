// Where the launcher goes after a match: back to the menu of the mode it was played in.
const SCREEN = { ranked: 'ranked', casual: 'casual', practice: 'casual', training: 'casual', tournament: 'tournament' };
const TEXT = { ranked: 'Ranked', casual: 'Casual', tournament: 'the bracket', lobby: 'the lobby', browser: 'the lobby browser', home: 'the menu' };

/** inLobby: the player is still in a lobby room (lobby matches return there, else to the lobby browser). */
export function modeScreen(mode, inLobby = false) {
  if (mode === 'lobby') return inLobby ? 'lobby' : 'browser';
  return SCREEN[mode] ?? 'home';
}
export function modeBackText(mode, inLobby = false) {
  return `Back to ${TEXT[modeScreen(mode, inLobby)]}.`;
}

/** A match result that ends with the opponent gone (forfeit win, no contest): straight back to the mode menu. */
export function leavesForMenu(reason, won) {
  return (reason === 'forfeit' && won) || reason === 'no_contest';
}

/** What B / Esc does while searching: 'cancel' the search, 'decline' a match offer, 'none' (offer answered: wait),
 *  or null when not searching (the screen's normal Back). */
export function searchBackAction(search, offer) {
  if (offer) return offer.answered ? 'none' : 'decline';
  return search ? 'cancel' : null;
}
