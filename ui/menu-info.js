// SPDX-License-Identifier: MIT
// The panel beside a menu (main menu, Casual, Ranked): a picture of the highlighted item and what there is to know about it.
// The pictures are the ones Fighter lighting per stage already has (ui/stage-light), and the launcher's own moon.
const stage = code => `stage-light/${code}-own.webp`;
const online = s => (s ? [['Players online', s.online], ['Open lobbies', s.lobbies], ['Fights going on', s.inMatch]] : []);
/** ladder: { rank, rating, wins, losses, placement } of the player */
const rankRow = (name, l) => (l ? [[name, l.rank, { rank: l.rank, more: l.placement ? '' : l.rating }]] : []);
const ladder = (l, waiting) => [...rankRow('Your rank', l), ...(l ? [['Won and lost', `${l.wins} – ${l.losses}`]] : []), ['Searching now', waiting ?? 0]];

const INFO = {
  casual: () => ({ pic: stage('STG006_V'), title: 'Casual', text: 'Unrated fights: quick matches, lobbies with friends, and Practice.', rows: c => online(c.stats) }),
  ranked: () => ({ pic: stage('STG018'), title: 'Ranked', text: 'Rated fights in two rule sets, each with its own rank and leaderboard.', rows: c => [...rankRow('Purist', c.ladders?.purist), ...rankRow('No Holds Barred', c.ladders?.nhb)] }),
  tournament: () => ({ pic: stage('STG010'), title: 'Tournament', text: 'Join a bracket or run your own, with staff roles and stream tools. Games are unrated.', rows: () => [['Format', 'Double elimination'], ['Sets', 'Best of 3, grand final best of 5'], ['Size', 'Up to 500 players']] }),
  creator: () => ({ pic: stage('STG013'), title: 'Character creator', text: "Opens the game's own Character Creation. Leaving it brings you back here.", rows: () => [['Where you can use them', 'Casual, lobbies, No Holds Barred Ranked and Practice']] }),
  options: () => ({ pic: stage('STG014'), title: 'Options', text: 'Graphics, lighting, sound, controls, themes, health bars and your account.', rows: () => [] }),
  exit: () => ({ pic: 'moon-painted.webp', title: 'Exit', text: 'Closes the launcher and the game.', rows: () => [] }),
  login: () => ({ pic: 'moon-painted.webp', title: 'Log in', text: 'You are offline. Log in or create an account to play online.', rows: () => [] }),
  practice: () => ({ pic: stage('STG015_R'), title: 'Practice', text: "The game's Training mode with the launcher's own menu. Pick both fighters and the stage first; Exit returns here.", rows: () => [] }),
  quick: () => ({ pic: stage('STG016'), title: 'Quick match', text: 'Fight anyone else who is searching. Unrated.', rows: c => [['Searching now', c.stats?.queued?.casual ?? 0], ...online(c.stats).slice(0, 1)] }),
  browser: () => ({ pic: stage('STG017_V'), title: 'Lobby browser', text: 'Join a room or make your own for 2 to 50 fighters: chat, fight, or watch the others.', rows: c => online(c.stats).slice(0, 2) }),
  purist: () => ({ pic: stage('STG001'), title: 'Purist Ranked', text: 'The standard cast, DLC included. No Inferno, no created fighters.', rows: c => ladder(c.ladders?.purist, c.stats?.queued?.purist) }),
  nhb: () => ({ pic: stage('STG004'), title: 'No Holds Barred Ranked', text: 'Anything goes: Inferno, every fighter you own and your created fighters.', rows: c => ladder(c.ladders?.nhb, c.stats?.queued?.nhb) }),
  leaderboard: () => ({ pic: stage('STG011'), title: 'Leaderboard', text: 'The top fighters of each ranked mode.', rows: c => ['purist', 'nhb'].map(k => [k === 'purist' ? 'First in Purist' : 'First in No Holds Barred', c.top?.[k]?.username ?? 'Nobody yet', { rank: c.top?.[k]?.rankName, more: c.top?.[k]?.rating }]) }),
};
export const INFO_KEYS = Object.keys(INFO);
export const menuPic = key => INFO[key]?.().pic ?? null;

/** key: the item's data-info. ctx: { stats (the server's numbers), ladders (the player's), top: { purist, nhb } }; esc, rankIcon: app.js's */
export function menuInfoHtml(key, ctx, { esc, rankIcon }) {
  const i = INFO[key]?.(); if (!i) return '';
  const rows = i.rows(ctx).map(([k, v, x]) => `<dt>${esc(k)}</dt><dd>${x?.rank ? rankIcon(x.rank) : ''}<span>${esc(v)}${x?.more != null && x.more !== '' ? ` <b>${esc(x.more)}</b>` : ''}</span></dd>`).join('');
  return `<h3>${esc(i.title)}</h3><p>${esc(i.text)}</p>${rows ? `<dl>${rows}</dl>` : ''}`;
}
