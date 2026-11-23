# SC6 Netplay (work in progress)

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
- **Two-PC match on real hardware** (everything is verified on one PC so far).
- **Rollback** (hide the delay by predicting and re-simulating): research in progress. The game has its own battle
  state serializer (`exe+0x3841E0` / `exe+0x384540`, used by training save/load and the end-of-match replay) and its sim
  reads input by frame number from the input log, so save, load and re-simulation can all use the game's own code.
  `sc6hook.dll` has a lab mode (`mode=rblab rbdet=300`) that measures state size, save/load cost and determinism
  in a real match (offline test: `python hook/run_rblab_test.py`). Details in MODLOG.md, "Rollback research 1".

## Run the server
```
cd server
npm install
npm start          # http://localhost:7460 (UI + /ws), UDP 7461 (rendezvous)
npm test
```
Environment: `SC6_PORT`, `SC6_UDP_PORT`, `SC6_DATA` (accounts file), `SC6_PORTRAITS` (optional folder of portraits you extracted from **your own** install, served at `/portraits/<id>.png` and `<id>_icon.png`; none ship with the mod).

To host for others, open TCP 7460 and UDP 7461. Put TLS in front for anything public.

## Credits
Built with Claude Code and the universal-modder toolkit. Uses UE4SS (MIT) and ws (MIT). SOULCALIBUR is a trademark of Bandai Namco Entertainment. This is an unofficial fan project.
