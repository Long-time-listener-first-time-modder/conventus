// SOULCALIBUR VI roster. `gameId` is filled in once the game-side mapping is found
// (UE4SS live view on the versus character-select widget); until then the UI only uses `id`/`name`.
// `dlc: true` entries need the season pass content; the client hides ones the local install lacks.

export const ROSTER = [
  { id: 'sophitia',   name: 'Sophitia',    gameId: null },
  { id: 'siegfried',  name: 'Siegfried',   gameId: null },
  { id: 'nightmare',  name: 'Nightmare',   gameId: null },
  { id: 'mitsurugi',  name: 'Mitsurugi',   gameId: null },
  { id: 'taki',       name: 'Taki',        gameId: null },
  { id: 'voldo',      name: 'Voldo',       gameId: null },
  { id: 'ivy',        name: 'Ivy',         gameId: null },
  { id: 'kilik',      name: 'Kilik',       gameId: null },
  { id: 'xianghua',   name: 'Xianghua',    gameId: null },
  { id: 'maxi',       name: 'Maxi',        gameId: null },
  { id: 'astaroth',   name: 'Astaroth',    gameId: null },
  { id: 'seongmina',  name: 'Seong Mi-na', gameId: null },
  { id: 'groh',       name: 'Grøh',        gameId: null },
  { id: 'zasalamel',  name: 'Zasalamel',   gameId: null },
  { id: 'talim',      name: 'Talim',       gameId: null },
  { id: 'yoshimitsu', name: 'Yoshimitsu',  gameId: null },
  { id: 'tira',       name: 'Tira',        gameId: null },
  { id: 'raphael',    name: 'Raphael',     gameId: null },
  { id: 'cervantes',  name: 'Cervantes',   gameId: null },
  { id: 'azwel',      name: 'Azwel',       gameId: null },
  { id: 'geralt',     name: 'Geralt',      gameId: null },
  { id: 'inferno',    name: 'Inferno',     gameId: null },
  { id: '2b',         name: '2B',          gameId: null, dlc: true },
  { id: 'amy',        name: 'Amy',         gameId: null, dlc: true },
  { id: 'cassandra',  name: 'Cassandra',   gameId: null, dlc: true },
  { id: 'hilde',      name: 'Hilde',       gameId: null, dlc: true },
  { id: 'haohmaru',   name: 'Haohmaru',    gameId: null, dlc: true },
  { id: 'setsuka',    name: 'Setsuka',     gameId: null, dlc: true },
  { id: 'hwangseo',   name: 'Hwangseo',    gameId: null, dlc: true },
];

export const ROSTER_IDS = new Set(ROSTER.map(c => c.id));

// Stage ids are placeholders until mapped from the game; 'random' lets the server pick.
export const STAGES = [
  'random',
];
