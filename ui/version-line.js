/** The versions at the bottom of the title screen: Conventus' own and the game's Steam build. */
export const versionLine = c => [c?.version && `Conventus v${c.version}`, c?.gameBuild && `SOULCALIBUR VI build ${c.gameBuild}`].filter(Boolean).join(' · ');
