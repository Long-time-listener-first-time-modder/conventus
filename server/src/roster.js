// SOULCALIBUR VI roster. `gameId` = ELuxFightStyle value: the fighter is chosen by
// ULuxBattlePlayerSetup.CreationProfile(+0x150) -> ULuxCreationProfile.STYLE(+0xC8), found with tools/setupscan.py
// (2026-11-23). Same as ELuxCharacter up to Edge Master (27); DLC ids are one lower. Haohmaru is not named in the enum.
// `dlc: true` entries need the season pass content; the client hides ones the local install lacks.

export const ROSTER = [
  { id: 'sophitia',   name: 'Sophitia',    gameId: 5 },
  { id: 'siegfried',  name: 'Siegfried',   gameId: 6 },
  { id: 'nightmare',  name: 'Nightmare',   gameId: 11 },
  { id: 'mitsurugi',  name: 'Mitsurugi',   gameId: 0 },
  { id: 'taki',       name: 'Taki',        gameId: 2 },
  { id: 'voldo',      name: 'Voldo',       gameId: 4 },
  { id: 'ivy',        name: 'Ivy',         gameId: 7 },
  { id: 'kilik',      name: 'Kilik',       gameId: 8 },
  { id: 'xianghua',   name: 'Xianghua',    gameId: 9 },
  { id: 'maxi',       name: 'Maxi',        gameId: 3 },
  { id: 'astaroth',   name: 'Astaroth',    gameId: 12 },
  { id: 'seongmina',  name: 'Seong Mi-na', gameId: 1 },
  { id: 'groh',       name: 'Grøh',        gameId: 19 },
  { id: 'zasalamel',  name: 'Zasalamel',   gameId: 17 },
  { id: 'talim',      name: 'Talim',       gameId: 15 },
  { id: 'yoshimitsu', name: 'Yoshimitsu',  gameId: 10 },
  { id: 'tira',       name: 'Tira',        gameId: 16 },
  { id: 'raphael',    name: 'Raphael',     gameId: 14 },
  { id: 'cervantes',  name: 'Cervantes',   gameId: 13 },
  { id: 'azwel',      name: 'Azwel',       gameId: 20 },
  { id: 'geralt',     name: 'Geralt',      gameId: 21 },
  { id: 'inferno',    name: 'Inferno',     gameId: 26 },
  { id: '2b',         name: '2B',          gameId: 28, dlc: true },
  { id: 'amy',        name: 'Amy',         gameId: 30, dlc: true },
  { id: 'cassandra',  name: 'Cassandra',   gameId: 29, dlc: true },
  { id: 'hilde',      name: 'Hilde',       gameId: 31, dlc: true },
  { id: 'haohmaru',   name: 'Haohmaru',    gameId: null, dlc: true },
  { id: 'raksha',     name: 'Raksha',      gameId: 32, dlc: true },
  { id: 'setsuka',    name: 'Setsuka',     gameId: 33, dlc: true },
  { id: 'hwangseo',   name: 'Hwangseo',    gameId: 34, dlc: true },
];

export const ROSTER_IDS = new Set(ROSTER.map(c => c.id));

// Stage ids are placeholders until mapped from the game; 'random' lets the server pick.
export const STAGES = [
  'random',
];
