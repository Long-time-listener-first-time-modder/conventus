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
   - **Tournament**: double-elimination brackets with organizer roles and invite codes (see below).
   - **Options**: lobby server, game volume, show the game window, log out.
4. After character select the game window comes forward for the fight and hides again after the result.

Run the game in **windowed or borderless** mode; exclusive fullscreen does not hide cleanly.

## Tournaments

Double-elimination brackets for 4-16 players, run by the lobby server (sets best of 3, grand final best of 5).

**Roles** (each tournament has its own; tags show in its chat):

| Role | Given by | Can do |
|---|---|---|
| Creator | made the tournament | everything; names Mods and Stream Techs; Go public |
| Mod | Creator | kick, disqualify, fix a score or a set's winner, re-call a set, +2 minutes, pause/resume, seed order, mute in chat |
| Stream Tech | Creator | names Streams and Commentators, puts a set on stream |
| Stream / Commentator | Stream Tech | watch the set on stream (in-game views come later) |
| Player / Spectator | joining / watching | play / watch and chat |

The lobby server checks every role action itself; the Organizer and Stream crew tabs (and invite codes, the action log)
are only sent to the people allowed to see them. A Mod can't change results of a set they play in.

**Invite only.** New tournaments start hidden. Hand out codes like `CNV-7K2Q-XM4P` (Organizer tab, 1-16 uses each,
revocable); players type them in **Join with code**. Press **Go public** to list the tournament for everyone.

**If the Creator or the server drops.** The bracket lives on the lobby server, so it keeps going when the Creator
disconnects; after 5 minutes away the first connected Mod becomes acting Creator until they return. The server saves
every tournament to `tournaments.json` (next to the accounts file) and loads it on restart, **paused**: a game that was
being played is not counted, and nothing is forfeited until a Creator or Mod presses Resume.

**Watching in the game.** Spectators see the tournament chat on the right of the game window: **Tab** or the pad's
**Back / View** button minimizes it, and the tournament screen's **Chat in game** picks Shown, Minimized or Off.
Streams and Commentators follow the set on stream automatically; a Stream's game shows no chat (a clean feed) unless
the Stream Tech turns it on in the Stream crew tab.

**Streaming with OBS (Stream Tech).** The Stream crew tab shows every running set (score, seeds, Close / Upset) with
Put on stream. Add a Browser source in OBS at `http://127.0.0.1:7462/obs.html` (1920 × 1080): it shows the set on
stream from your launcher. Put player pictures in the assets folder (Open assets folder) as `Name.png`.

**How much data watching costs** (on the lobby server's upload, per watcher; players' connections are never used):

| Watching | Data |
|---|---|
| In the launcher (bracket and chat) | a few kB per score change, about 0.2 kB per chat line |
| In the game (relayed inputs) | about 1 kB/s (7 kbit/s) while a game runs |

A server with 10 Mbit/s upload could feed roughly 1,000 in-game watchers in theory; a few hundred is comfortable.
Watchers never slow the players: their fight runs peer to peer and the relay only copies inputs already played.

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
