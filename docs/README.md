# Documentation

## For people

| Read this | For |
|---|---|
| [../README.md](../README.md) | What Conventus is, how to install it and how to use every screen |
| [developer-notes.md](developer-notes.md) | How each part works: lobby, bridge, netcode, launcher, environment variables, test rigs |
| [server-setup.md](server-setup.md) | Hosting your own lobby server |
| [profile-themes.md](profile-themes.md) | Making a profile theme |
| [theme-template/](theme-template/README.md) | Making a launcher theme |
| [../tools/README.md](../tools/README.md) | Scripts for server owners, and the art and pack generators |
| [../MODLOG.md](../MODLOG.md) | Shared development history: findings, in-game checks and dead ends |

## For coding agents

| Read this | For |
|---|---|
| [../AGENTS.md](../AGENTS.md) | Repository map, commands and contribution rules |
| [../agents/README.md](../agents/README.md) | Agent-only context and archived review results |

## Designs and plans

One row for each feature, oldest first. They describe the feature as it was planned; the code and the developer notes are what is true now.

| Date | Feature | Design | Plan |
|---|---|---|---|
| 2026-11-24 | Launcher | [design](design/specs/2026-11-24-launcher-design.md) | [plan](design/plans/2026-11-24-launcher.md) |
| 2026-11-25 | In-game rematch | [design](design/specs/2026-11-25-in-game-rematch-design.md) |  |
| 2026-11-26 | Post-battle overlay + in-fight connection HUD | [design](design/specs/2026-11-26-post-battle-overlay-design.md) | [plan](design/plans/2026-11-26-post-battle-overlay.md) |
| 2026-11-26 | Pre-alpha installer + client logger | [design](design/specs/2026-11-26-pre-alpha-installer-design.md) | [plan](design/plans/2026-11-26-pre-alpha-installer.md) |
| 2026-11-26 | Ranked mode: search filters, match offer, ranks and rewards | [design](design/specs/2026-11-26-ranked-mode-design.md) | [plan](design/plans/2026-11-26-ranked-mode.md) |
| 2026-11-27 | Character creator menu item | [design](design/specs/2026-11-27-character-creator-design.md) | [plan](design/plans/2026-11-27-character-creator.md) |
| 2026-11-27 | Rust lobby server | [design](design/specs/2026-11-27-rust-server-design.md) | [plan](design/plans/2026-11-27-rust-server.md) |
| 2026-11-27 | Tournament mode | [design](design/specs/2026-11-27-tournament-mode-design.md) | [plan](design/plans/2026-11-27-tournament-mode.md) |
| 2026-12-03 | Launcher-only character select | [design](design/specs/2026-12-03-launcher-character-select-design.md) | [plan](design/plans/2026-12-03-launcher-character-select.md) |
| 2026-12-03 | Two ranked ladders (Purist / No Holds Barred) | [design](design/specs/2026-12-03-ranked-ladders-design.md) | [plan](design/plans/2026-12-03-ranked-ladders.md) |
| 2026-12-04 | Launcher themes | [design](design/specs/2026-12-04-launcher-themes-design.md) |  |
| 2026-12-09 | Created characters online | [design](design/specs/2026-12-09-created-characters-online-design.md) | [plan](design/plans/2026-12-09-created-characters-online.md) |
| 2026-12-09 | Spectator chat in the game |  | [plan](design/plans/2026-12-09-spectator-chat.md) |
| 2026-12-09 | Tournament roles, organizer tools, invites and backup | [design](design/specs/2026-12-09-tournament-roles-design.md) | [plan](design/plans/2026-12-09-tournament-roles.md) |
| 2026-12-09 | Tournament views (part 2) | [design](design/specs/2026-12-09-tournament-views-design.md) |  |
| 2026-12-10 | Installer theme: full dark | [design](design/specs/2026-12-10-installer-theme-design.md) | [plan](design/plans/2026-12-10-installer-theme.md) |
| 2026-12-10 | Spectator watch view: chat on the right, fullscreen with a chat widget | [design](design/specs/2026-12-10-spectator-watch-view-design.md) | [plan](design/plans/2026-12-10-spectator-watch-view.md) |
| 2026-12-10 | Version guard: no match, no crash on mismatched builds | [design](design/specs/2026-12-10-version-guard-design.md) |  |
| 2026-12-11 | After-battle flow: overlay for every match, after the win animation, clearer choices | [design](design/specs/2026-12-11-after-battle-flow-design.md) | [plan](design/plans/2026-12-11-after-battle-flow.md) |
| 2026-12-11 | Steam profile pictures | [design](design/specs/2026-12-11-steam-avatars-design.md) | [plan](design/plans/2026-12-11-steam-avatars.md) |
| 2026-12-16 | Player reports -> fix list | [design](design/specs/2026-12-16-report-triage-design.md) |  |
| 2026-12-17 | Live lobby bots and crowd test | [design](design/specs/2026-12-17-live-bots-design.md) |  |
| 2026-12-18 | Anti-aliasing, Screen tab and one-screen Options | [design](design/specs/2026-12-18-aa-options-design.md) | [plan](design/plans/2026-12-18-aa-options.md) |
| 2026-12-18 | Background blur toggle | [design](design/specs/2026-12-18-background-blur-design.md) | [plan](design/plans/2026-12-18-background-blur.md) |
| 2026-12-18 | HDR output | [design](design/specs/2026-12-18-hdr-output-design.md) | [plan](design/plans/2026-12-18-hdr-output.md) |
| 2026-12-18 | Lighting and shadows options | [design](design/specs/2026-12-18-lighting-options-design.md) | [plan](design/plans/2026-12-18-lighting-options.md) |
| 2026-12-20 | Button bindings and Button check | [design](design/specs/2026-12-20-button-binds-design.md) |  |
| 2026-12-20 | Health bar packs (Options > Health bars) | [design](design/specs/2026-12-20-health-bar-packs-design.md) |  |
| 2026-12-20 | Commentary into OBS and into viewers' games | [design](design/specs/2026-12-20-obs-commentary-design.md) |  |
| 2026-12-25 | Frame interpolation: pictures at the screen's rate, the fight at 60 (built, not run in the real game) | [design](design/specs/2026-12-25-frame-interpolation-design.md) |  |
