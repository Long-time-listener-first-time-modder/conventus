// SPDX-License-Identifier: MIT
/** The versions at the bottom of the title screen: Conventus' own and the game's Steam build. */
export const versionLine = c => [c?.version && `Conventus v${c.version}`, c?.gameBuild && `SOULCALIBUR VI build ${c.gameBuild}`].filter(Boolean).join(' · ');
/** A lobby server that does not know one of our messages is older than this launcher: say so, and what to do about it. */
export const oldServerText = v => `Version mismatch: this server is older than your launcher${v ? ` (v${v})` : ''}, so some features won't work here. The server's host needs to update it, or pick another server at the login screen.`;
