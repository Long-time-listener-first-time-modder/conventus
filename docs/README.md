# Documentation

| Document | What it covers |
|---|---|
| [developer-notes.md](developer-notes.md) | How each part works: lobby features, game bridge, netcode (lockstep and GGPO), launcher, environment variables, test rigs |
| [server-setup.md](server-setup.md) | Hosting the lobby server on a rented Linux VPS (Caddy for TLS, systemd unit in [`deploy/`](../deploy)) |
| [../MODLOG.md](../MODLOG.md) | Development log: every finding, in-game check and dead end, in date order |

## Design specs and plans

Each feature was designed first (spec), then built step by step (plan).

| Feature | Spec | Plan |
|---|---|---|
| Launcher | [spec](superpowers/specs/2026-11-24-launcher-design.md) | [plan](superpowers/plans/2026-11-24-launcher.md) |
| In-game rematch | [spec](superpowers/specs/2026-11-25-in-game-rematch-design.md) | — |
| Post-battle overlay | [spec](superpowers/specs/2026-11-26-post-battle-overlay-design.md) | [plan](superpowers/plans/2026-11-26-post-battle-overlay.md) |
| Pre-alpha installer and client logger | [spec](superpowers/specs/2026-11-26-pre-alpha-installer-design.md) | [plan](superpowers/plans/2026-11-26-pre-alpha-installer.md) |
| Ranked mode | [spec](superpowers/specs/2026-11-26-ranked-mode-design.md) | [plan](superpowers/plans/2026-11-26-ranked-mode.md) |
