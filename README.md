# SC6 Netplay (work in progress)

A community netplay layer for SOULCALIBUR VI (Steam). It runs on its own self-hosted server and never touches Bandai Namco's official online.

## What works now (Phase 1a)
- **Login** with permanent unique player IDs (`SC6-XXXX-XXXX`), scrypt-hashed passwords, resumable sessions, one live login per account.
- **Lobby browser**: search, create (name, size, region, optional password), join.
- **Lobby room**: live chat (rate-limited), challenges, host kick, host migration, winner-stays queue.
- **Matchmaking**: casual (first come, first served) and ranked (Elo, provisional K-factor, a search window that widens with wait time, tiers, leaderboard, forfeit on leaving).
- **Character select**: both players see each other's cursor and lock in real time, with a timer, a Random pick, and keyboard controls.
- **P2P rendezvous**: a UDP endpoint exchange for NAT hole punching, with a key for each match.

## Not done yet
- **Game bridge (UE4SS mod)**: starts offline Versus with the chosen characters, exchanges inputs P2P, and reports the winner. Until it exists, the UI offers "Link without game (test)" and players report results by hand.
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
