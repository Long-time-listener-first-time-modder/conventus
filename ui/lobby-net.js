// SPDX-License-Identifier: MIT
// Lobby members' connection (pure): each member's ping to the lobby server and wired / Wi-Fi, as a short badge with
// signal bars, like Fightcade's lobby list. Tested in bridge/test/lobby-net.test.js.
const CT = { wired: 'Wired', wifi: 'Wi-Fi' };

/** { text, bars 0-4, title } for one member; bars 0 = not measured yet. */
export function netBadge(ping, ctype) {
  const ct = CT[ctype] ?? '';
  if (!Number.isFinite(ping)) return { text: ct || '…', bars: 0, title: 'Not measured yet' };
  const bars = ping <= 60 ? 4 : ping <= 120 ? 3 : ping <= 200 ? 2 : 1;
  return { text: `${Math.round(ping)} ms${ct ? ' · ' + ct : ''}`, bars, title: `Ping to the lobby server${ct ? `, ${ct} connection` : ''}` };
}
