# Developer notes (component details, environment variables, test rigs)

A community netplay layer for SOULCALIBUR VI (Steam). It runs on its own self-hosted server and never touches Bandai Namco's official online.

## What works now (Phase 1a)
- **Login** with permanent unique player IDs (`SC6-XXXX-XXXX`), scrypt-hashed passwords, resumable sessions, one live login per account.
- **Lobby browser**: search, create (name, size, region, optional password), join.
- **Lobby room**: live chat (rate-limited), challenges, host kick, host migration, winner-stays queue.
- **Matchmaking**: casual (first come, first served) and ranked (Elo, provisional K-factor, a search window that widens with wait time, tiers, leaderboard, forfeit on leaving).
- **Character select**: both players see each other's cursor and lock in real time, with a timer, a Random pick, and keyboard controls.
- **P2P rendezvous**: a UDP endpoint exchange for NAT hole punching, with a key for each match.

## Game bridge (works in game, Phase 1b)
Each player runs a small local agent next to the game:
```
cd bridge
npm install
npm start          # ws://127.0.0.1:7462 for the lobby UI; SC6_MOD_DIR overrides the mod folder
npm test           # e2e: lobby server + two agents + fake mod folders
```
When the lobby starts a match, the agent writes the agreed characters (as fight-style ids) and the shared seed to the mod's
`override.txt`. The UE4SS mod applies them while the match loads, including the HUD names. The mod writes the winner to
`result.txt` the moment the match is decided, and the agent reports it to the lobby. The agent also links the two PCs over
UDP (rendezvous through the lobby server, then hole punching) and reports the ping. That link will carry inputs next.

## Netplay (delay-based lockstep, works in game)
`hook/sc6hook.dll` (built with `hook/build.bat`, loaded by the UE4SS mod) hooks the game's per-player input fetch
(`SoulcaliburVI.exe+0x3EEE80`, installed only if its 15 bytes match). When the bridge links two PCs it switches the DLL
into `mode=netplay side=1|2 delay=D`: every frame the local controller is scheduled D frames ahead and sent through the
bridges over the UDP link; the game is fed both players' inputs for the frame and waits if the opponent's has not
arrived. D is picked from the measured ping (2-8 frames). Both players must start **Versus with both slots set to
human** (CPU-controlled fighters bypass the input path).
Tests: `python hook/run_lockstep_test.py` (two stand-in PCs over a simulated network with latency, jitter and loss),
`bridge/test` (relay between two agents), and the in-game checks in MODLOG.md.

## Not done yet
- **No rollback during long animations** (planned for a future patch): hold rollback while a Critical Edge or another long
  cinematic plays. Both games confirm the same inputs as it starts, then play it without rewinding. Today only the time
  after a KO is held this way.
- **Two-PC match on real hardware** (everything is verified on one PC so far).
- **Rollback** (hide the delay by predicting and re-simulating): research in progress. The game has its own battle
  state serializer (`exe+0x3841E0` / `exe+0x384540`, used by training save/load and the end-of-match replay) and its sim
  reads input by frame number from the input log, so save, load and re-simulation can all use the game's own code.
  `sc6hook.dll` has a lab mode (`mode=rblab rbdet=300`) that measures state size, save/load cost and determinism
  in a real match (offline test: `python hook/run_rblab_test.py`). Details in MODLOG.md, "Rollback research 1".

## Launcher (play through it)
```
cd server && npm start            # a local lobby server: then set SC6_LOBBY=ws://localhost:7460/ws (default: the public lobby)
cd bridge && npm run launcher     # opens the launcher window and preloads the game hidden
```
The launcher opens as its own window (Microsoft Edge app mode; without Edge: Chrome, Brave, Vivaldi or Chromium, else the
default browser; `SC6_BROWSER=<exe>` picks one; signed out of any browser account; all in `bridge/src/appwindow.js`;
profile in `%LOCALAPPDATA%\SC6Netplay\launcher`, so you log in once). Title screen → Press Start (Enter, or A / Start on a pad) → log in or create an account → main menu:
**Casual** (quick match, lobby browser, practice vs a scripted test opponent), **Ranked** (find match, leaderboard),
**Character creator** (coming soon), **Options** (lobby server, show the game window, log out).
SOULCALIBUR VI starts in the background and waits on its main menu, hidden. A matchup goes character select → VS screen
→ the game window comes forward at the battle intro (~15–20 s) → after the result the game hides and the launcher shows
it. Run the game in windowed or borderless mode; exclusive fullscreen does not hide cleanly.
Environment: `SC6_LOBBY` (default `wss://conventus-sc6.duckdns.org/ws`, the public Conventus lobby; set `ws://localhost:7460/ws` for a local server), `SC6_MOD_DIR`, `SC6_NETCODE=lockstep` (default GGPO),
`SC6_NO_GAME=1` (screens only), `SC6_NO_EDGE=1` (no window; open http://127.0.0.1:7462/ yourself).

### Two launchers on one PC (match test)
```
node tools/two_launchers.js            # two launcher windows: A = your game, B = a simulated opponent PC
node tools/two_launchers.js --auto     # plays both sides by itself and prints PASS/FAIL
```
Launcher B runs a fake game (`bridge/src/fakegame.js`): it walks the same scenes and runs the scripted GGPO opponent
where its game would be. Everything between A and B is real: lobby server, matchmaking, character select, the UDP link
between the two bridges, and GGPO across it. In manual mode, log in with a different account in each window and
queue the same mode in both. Close any other launcher window or tab on the same ports first: a bridge serves one UI.

### HDR output and the game's screen (Options > Game)
The engine's own HDR (UE 4.17), in borderless with Windows HDR on; design `docs/superpowers/specs/2026-12-18-hdr-output-design.md`.
- `sc6hook_screens.txt` (DLL, `hook/screens.inc.c`): one line per screen, `device name edid hdr peak left top right bottom primary`.
- `sc6hook_screen.txt` (bridge): the chosen device; the DLL keeps the game window on that screen (missing = Windows main screen).
- `sc6probe_hdr.txt` (bridge, `bridge/src/hdr.js` `hdrLine`): `on device sat con gamma gain hi sh hud w h`, read by
  the HDR section of `Scripts/main.lua` on the game thread: output device, HUD level, resolution and a colour grade on every
  PostProcessVolume / CameraComponent (their own values times the sliders).
- `%LOCALAPPDATA%\SC6Netplay\hdr.json`: the choice and one profile per screen (EDID id + name). Starting values by peak:
  below 800 nits the 27GL850 set, 800 and above the LG TV set (MODLOG 2026-12-18).
- Engine.ini `[SystemSettings]` gets only `r.HDR.EnableHDROutput=1`, `r.HDR.Display.ColorGamut=0`,
  `r.HDR.UI.CompositeMode=1`, and only while HDR is on for a screen with Windows HDR on; off removes exactly those.
- Why scRGB (output device 5/6): the game's swap chain is FP16, which Windows reads as linear scRGB, so PQ (3/4) looks grey.
  `r.HDR.Display.OutputDevice` from Engine.ini does not take at start: the mod sets 3, then the wanted value.
- ReShade's SDR effects distort the HDR picture; the launcher shows a hint when `dxgi.dll` is ReShade.

### Health bar packs (Options > Health bars)
Design and pack format: `docs/superpowers/specs/2026-12-20-health-bar-packs-design.md`.
- Packs: `%LOCALAPPDATA%\SC6Netplay\healthbars\<id>` (bars.json + PNGs; `.sc6bars` = the same zipped); `applied.json` there
  names the one in use; `.game\` caches the game's own health bar pictures as PNGs.
- Apply writes `Content\Paks\~mods\zzz_ConventusHealthBars_P.pak` (bridge/src/healthbars.js, gameart/texwrite.js,
  gameart/pakwrite.js) while the game is closed (hdrRestart), then the watchdog starts the game.

## Run the server
The lobby server is written in Rust (`rust-server/`, needs [Rust](https://rustup.rs)); `server/` holds its JS test
suite and an `npm start` wrapper.
```
cd rust-server && cargo build --release -p conventus-server   # rust-server/target/release/conventus-server(.exe)
cd server
npm install
npm start          # runs the binary: http://localhost:7460 (UI + /ws), UDP 7461 (rendezvous), UI from ../ui
npm test           # builds the Rust core as a Node add-on (src/sc6.node) and runs the 130+ hub tests against it
node wire/smoke.mjs ../rust-server/target/release/conventus-server.exe   # the same checks over real sockets
```
- `rust-server/core`: all server logic (hub, accounts, ratings, ranked, filters, tournaments, reports), no I/O.
- `rust-server/server`: the `conventus-server` binary (HTTP, WebSocket, UDP, settings, 1 s tick).
- `rust-server/node`: test-only Node add-on; `server/src/*.js` are thin facades over it with the old JS API, so
  `server/test/*.test.js` (and `bridge/test`) exercise the Rust code. `server/src/roster.js` stays plain JS (the
  launcher ships it); `test/roster-parity.test.js` keeps it equal to `core/src/roster.rs`.
- A server behaviour change goes in `rust-server/core`, with its test in `server/test`.

Environment: `SC6_PORT`, `SC6_UDP_PORT`, `SC6_DATA` (accounts file), `SC6_PORTRAITS` (optional folder of portraits you extracted from **your own** install, served at `/portraits/<id>.png` and `<id>_icon.png`; none ship with the mod). All settings: `conventus-server --help` or [server-setup.md](server-setup.md).

To host for others, see [server-setup.md](server-setup.md): open TCP 7460 and UDP 7461, and put TLS in front for anything public.

## Credits
Built with Claude Code and the universal-modder toolkit. Uses UE4SS (MIT) and ws (MIT). SOULCALIBUR is a trademark of Bandai Namco Entertainment. This is an unofficial fan project.
