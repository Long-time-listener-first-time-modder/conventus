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

## Not done yet
- **Input exchange**: both PCs currently play their own offline Versus with the same setup. Sending controller inputs
  over the UDP link (delay-based first) is the next step.
- **Rollback**: Phase 2. It needs SCVI's battle state saved and restored every frame, plus determinism checks.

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
