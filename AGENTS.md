# Working on Conventus (for AI assistants and new contributors)

Conventus is an unofficial online mode for SOULCALIBUR VI on PC: a launcher, a game mod with rollback netcode, and a
lobby server. Read this first, then only the folder you need.

## Where things are
| Folder | What it is | Language | Start with |
|---|---|---|---|
| `ui/` | The launcher's screens (a web page in an app window) | JS, CSS, HTML | `app.js`, `index.html`, `style.css` |
| `bridge/` | The launcher program: starts the game, talks to the lobby and the mod | Node.js | `src/launcher.js`, `src/agent.js` |
| `hook/` | `sc6hook.dll` in the game: rollback, inputs, in-game overlay | C | `sc6hook.c`, `overlay.inc.c` |
| `game/ue4ss/` | The Lua mod: starts matches and reads the game's menus | Lua | `SC6NetplayProbe/Scripts/main.lua` |
| `rust-server/` | The lobby server: accounts, lobbies, ranked, tournaments, reports | Rust | `core/src/hub/` |
| `server/` | Tests of the lobby server, and the fighter list | Node.js | `test/`, `src/roster.js` |
| `obs-plugin/` | Commentary audio for OBS | C | `README.md` |
| `installer/` | Builds the Windows setup program | PowerShell, Inno Setup | `build.ps1` |
| `deploy/` | Service and web server files for a Linux host | | `../docs/server-setup.md` |
| `tools/` | Test and maintenance scripts | JS, Python | `README.md` |
| `docs/` | Guides, designs, history | | `README.md` |

How a match flows: `ui` asks `rust-server` for an opponent, `bridge` gets the match, the Lua mod starts the fight, and
the two `sc6hook.dll`s exchange inputs directly.

## Commands
```powershell
cd bridge; npm test                       # launcher and UI
cd server; npm test                       # builds the Rust core, then the lobby tests
cd rust-server; cargo test --release
hook\build.bat                            # the DLL and its own tests (Visual Studio Build Tools)
node tools/layout_check.js                # every launcher screen at 11 window sizes
pwsh installer/build.ps1                  # installer/out/Conventus-Setup-<version>.exe
```

## Rules
- Never touch the game's official online modes or Bandai Namco servers.
- Never commit game files, extracted art, keys, passwords or player data. `hook/out/sc6hook.dll` is the only build output in git:
  commit it together with every hook change.
- Every launcher feature works with mouse, keyboard and gamepad, and shows in the button legend.
- No page scrolls and nothing sits under the button legend. Long lists scroll inside their own frame.
- Reuse the launcher's existing panels, colours and buttons (`ui/style.css`). In-game panels use `ov_panel` (`hook/overlay.inc.c`).
- Leaving a screen goes one level up, with focus on the item that opened it.
- Write a failing test before a fix. Keep the line endings a file already has.
- Anything checked in the real game gets an entry at the end of `MODLOG.md`. Older entries are never edited, so their paths can be out of date.
- The version is `VERSION` in `bridge/src/config.js`.
