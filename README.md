# SC6 Netplay

An unofficial, community-run online mode for **SOULCALIBUR VI** (Steam, PC). It adds its own lobby server, casual and
ranked matchmaking, and peer-to-peer netcode (GGPO rollback, with delay-based lockstep as a fallback). It never touches
Bandai Namco's official online.

> **Status: pre-alpha.** Everything works on one PC with a simulated opponent; full matches between two real PCs are
> still being tested. Expect bugs, and use **Send report** in the launcher when something breaks.

## Install (players)

1. Own SOULCALIBUR VI on Steam and launch it once normally.
2. Download `SC6Netplay-Setup-<version>.exe` from the [Releases](../../releases) page.
3. Run it. Windows SmartScreen may warn about an unsigned app: **More info → Run anyway**.
4. Click through **Next → Finish**. The setup finds the game folder, installs the mod (UE4SS + `sc6hook.dll`) and the
   launcher (with its own Node runtime), and opens the launcher.

Uninstall from **Windows Settings → Apps**. It removes everything it installed and puts back any game file it replaced.

## Play

1. Open **SC6 Netplay** from the Start menu. The game starts hidden in the background.
2. On the title screen press **Enter** (or **A / Start** on a pad), then log in or create an account. Your permanent
   player ID looks like `SC6-XXXX-XXXX`.
3. Pick a mode:
   - **Casual**: quick match, lobby browser (chat, challenges, winner-stays queue), or practice against a test opponent.
   - **Ranked**: find a rated match (Elo with tiers) and see the leaderboard.
   - **Options**: lobby server, game volume, show the game window, log out.
4. After character select the game window comes forward for the fight and hides again after the result.

Run the game in **windowed or borderless** mode; exclusive fullscreen does not hide cleanly.

## Hosting a server

The lobby server is a single program, `conventus-server`, for Windows and Linux: no Node.js, no database, nothing
else to install. Unpack the release archive, run it, and open **TCP 7460** and **UDP 7461**. Accounts live in one
JSON file next to it. Settings, `wss://` behind Caddy or nginx, systemd, Windows service and Docker:
[docs/server-setup.md](docs/server-setup.md).

## Build from source

Requirements: Windows 10/11, [Node.js](https://nodejs.org) 20+, Visual Studio Build Tools (MSVC, for the hook DLL),
[UE4SS](https://github.com/UE4SS-RE/RE-UE4SS) in the game's `Binaries\Win64` folder, and
[Inno Setup 6](https://jrsoftware.org/isinfo.php) for the installer.

```powershell
cd rust-server; cargo build --release -p conventus-server   # lobby server (Rust, needs rustup.rs)
cd server; npm install; npm test; npm start     # its test suite; npm start runs it: http://localhost:7460, UDP 7461
cd bridge; npm install; npm test                # launcher / game agent
npm run launcher                                # open the launcher against the local server
hook\build_ggpo.bat; hook\build.bat             # rebuild ggpo.lib and hook\out\sc6hook.dll (needs VS 2022 Build Tools)
.\installer\build.ps1 -Lobby wss://your.server/ws   # build installer\out\SC6Netplay-Setup-<version>.exe
```

`hook/out/sc6hook.dll` is kept in the repository so the launcher and installer work without MSVC; everything else in
`hook/out/` is build output. More
detail on every component, environment variable and test rig is in [docs/developer-notes.md](docs/developer-notes.md).

## Project layout

| Folder | What is in it |
|---|---|
| [`server/`](server) | Lobby server (Node): accounts, lobbies, chat, matchmaking, ranked ratings, UDP rendezvous, tester reports |
| [`bridge/`](bridge) | Launcher and local game agent (Node): talks to the lobby, drives the game, links the two PCs over UDP |
| [`ui/`](ui) | Launcher interface (HTML/CSS/JS), served by the bridge |
| [`hook/`](hook) | `sc6hook.dll` (C, MSVC): input hook, lockstep and GGPO netcode, in-game overlay; vendored [GGPO](hook/ggpo) |
| [`game/ue4ss/SC6NetplayProbe/`](game/ue4ss/SC6NetplayProbe) | UE4SS Lua mod: applies characters and seed, reports results, loads the DLL |
| [`installer/`](installer) | Inno Setup script and build script for the setup .exe |
| [`deploy/`](deploy) | Caddy and systemd files for a hosted lobby server |
| [`tools/`](tools) | Test harnesses and reverse-engineering scripts (game automation, two-launcher match test, scanners) |
| [`docs/`](docs) | [Documentation index](docs/README.md): developer notes, server setup, design specs and plans |
| [`MODLOG.md`](MODLOG.md) | Development log |

## Contributing

Bug reports, desync reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License and credits

SC6 Netplay is licensed under the [GNU GPL v3.0](LICENSE). Vendored GGPO keeps its own MIT license
([hook/ggpo/LICENSE](hook/ggpo/LICENSE)). Uses UE4SS (MIT) and ws (MIT).

SOULCALIBUR is a trademark of Bandai Namco Entertainment. This is an unofficial fan project, not affiliated with or
endorsed by Bandai Namco. No game files or assets are included; you need your own copy of the game.
