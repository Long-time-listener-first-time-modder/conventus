# Tournament Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A launcher Tournament mode: public double-elimination brackets run by the lobby server, several sets at once, live bracket spectating, then in-game spectating from relayed confirmed inputs.

**Architecture:** Pure bracket logic in `server/src/tournament.js`; `hub.js` wires it to messages and starts each game as an ordinary hub match (mode `tournament`), chaining games of a set through the existing rematch path. Stage 2: the DLL emits confirmed inputs to its bridge, the bridge forwards them to the server, the server fans them out, and a spectator's DLL replays them in a new `mode=replay`.

**Tech Stack:** Node ESM + `node:test` (server, bridge), plain JS launcher (`ui/`), C DLL (`hook/`, built with `hook/build_ggpo.bat`).

**Spec:** `docs/superpowers/specs/2026-11-27-tournament-mode-design.md`

## Global Constraints

- Offline Versus scenes only; never Bandai Namco's official online.
- 4-16 entrants; double elimination; sets best-of-3, grand final best-of-5, reset set (GF2, best-of-5) if the losers-side player wins GF.
- Seeding by `account.rating`, byes to top seeds.
- Timers: match call `TN_CALL_MS = 120000`; reconnect `TN_RECONNECT_MS = 120000`.
- Tournament games are unrated: no change to `rating`, `wins`, `losses`, `casualGames`.
- Greyed organizer options, label text exactly `In development`: Manual seeding, Kick player, Edit result, Private / invite only, Custom rules, Rated tournament, Multi-day tournament.
- Tournament state is one JSON-serialisable object; in memory only.
- Spectator traffic must never be on the players' input path: only frames already confirmed (`F - 12`, as `gg_sums` uses) are sent.
- Commit only when the user asks; never push. Base branch chosen by the user before Task 1.

## Review Focus

- Odd entrant counts (5, 7, 9, 13): byes must never produce a set with two empty sides that waits forever, and a bye in the losers side must pass the player through.
- A player who is in two sets' feeds (winners loser dropping down while their losers-side set is still unplayed): they must never be called to two sets at once.
- A player who closes the launcher mid-tournament: their pending set must resolve after `TN_RECONNECT_MS`, and every later set they feed must still resolve.
- Host leaving after Start: the tournament keeps running (host has no special power after Start).
- A spectator joining mid-game: receives the input log from frame 0 and catches up; a spectator lagging or disconnecting never sends anything to the players.

---

### Task 1: Bracket logic (`tournament.js`)

**Files:**
- Create: `server/src/tournament.js`
- Test: `server/test/tournament.test.js`

**Interfaces:**
- Produces:
  - `createTournament({id, name, hostId, size}) -> T` with `T = {id, name, hostId, size, state:'open'|'running'|'done', entrants:[{id, rating, checkedIn}], sets:[], champion:null}`
  - `startTournament(T, now) -> readySets[]`: drops entrants not checked in (throws `HubError`-compatible `{code:'too_few'}` below 4), seeds by rating desc, builds sets.
  - Set shape: `{id:'W1-1'|'L2-3'|'GF'|'GF2', side:'W'|'L'|'GF', round, a, b, bestOf:3|5, wins:{[pid]:n}, voids:0, state:'waiting'|'called'|'playing'|'done', winner:null, toW:{set, slot:'a'|'b'}|null, toL:{set, slot}|null}`
  - `recordGame(T, setId, winnerId) -> readySets[]`, `voidGame(T, setId) -> readySets[]` (2nd void -> higher seed wins), `forfeitSet(T, setId, loserId) -> readySets[]`
  - `playerBusy(T, pid) -> boolean` (in a set that is `called` or `playing`)
  - `toJSON(T)` / `fromJSON(obj)` round-trip.

- [ ] **Step 1: Write failing tests** in `server/test/tournament.test.js`:
  - `bracket shape for 4, 5, 8, 13, 16`: W-side set count = `nextPow2(n) - 1`; simulating "higher seed always wins" through `recordGame` ends with `state:'done'`, `champion` = seed 1, and no set left `waiting`; simulating "lower seed always wins" also ends `done`.
  - `byes go to top seeds`: with 5 entrants seeded 1..5, seeds 1-3 have byes into W2.
  - `losers side`: loser of W1-1 lands in an L1 set; L-side elimination after a second loss (`T.entrants` loser not in any later set).
  - `grand final reset`: W-side champion loses GF -> GF2 becomes ready; wins GF -> `T.champion` set, `state:'done'`, GF2 never ready.
  - `bestOf`: a W set needs 2 wins; GF needs 3.
  - `void twice -> higher seed`: two `voidGame` on one set -> winner is the better seed.
  - `never called twice`: no `readySets` result contains a player already `playerBusy`.
  - `toJSON/fromJSON round-trip` equals deep.
- [ ] **Step 2: Run** `cd server && node --test test/tournament.test.js` -> FAIL (module missing).
- [ ] **Step 3: Implement** the functions above. Standard double-elim layout: W rounds `log2(P)`; L rounds `2*(log2(P)-1)`, alternating "drop-in" rounds (W losers enter) and "internal" rounds; drop-in order reversed each round to avoid instant rematches. Byes resolve at build time: a set with one side known and the other a confirmed bye auto-completes.
- [ ] **Step 4: Run** -> PASS.
- [ ] **Step 5: Commit** (when the user asks) `feat(server): tournament bracket logic`.

### Task 2: Hub wiring

**Files:**
- Modify: `server/src/hub.js` (constructor maps; `_finishMatch` ~685; `on_match_rematch` ~720; `_tickMatches` ~807; disconnect; queue/lobby guards)
- Test: `server/test/tournament.hub.test.js` (use the `setup()`/`player()` helpers from `hub.test.js`, copied)

**Interfaces:**
- Consumes: Task 1 exports.
- Produces (client messages; dispatch is `on_` + `t.replace('.', '_')`):
  - in: `tn.create {name, size}`, `tn.list`, `tn.join {id}`, `tn.leave {id}`, `tn.checkin {id}`, `tn.start {id}` (host only), `tn.ready {id, setId}`, `tn.chat {id, text}`, `tn.watch {id}`, `tn.unwatch {id}`
  - out: `tn.list {items:[{id,name,host,count,size,state}]}`, `tn.state {tournament: toJSON(T) + names, you:{setId, role}}` to entrants and watchers on every change, `tn.call {id, setId, opponent, secondsLeft}`, then the normal `mm.found` / `cs.state` / `match.start` with `mode:'tournament'`.
  - Match fields: `m.tournamentId`, `m.setId`.

- [ ] **Step 1: Write failing tests:**
  - `create, join, checkin, start` with 4 players -> two `tn.call`.
  - `two sets run at once`: both pairs `tn.ready` -> two matches in `hub.matches` with `mode:'tournament'`, both `select` at the same time.
  - `set chains games`: report winner on game 1 -> `match.result` carries `friendly:true`-style unrated (ratings unchanged); next game starts via rematch with no Rematch menu wait required beyond both `match.rematch`; after 2 wins `tn.state` shows set done and the next set called.
  - `call timeout`: one player never readies, `clock.advance(120000)` + tick -> set forfeited to the ready player; neither ready -> higher seed.
  - `disconnect mid-set`: `close()` a player while `playing`, advance `120000` -> set forfeited; reconnect before that -> nothing forfeited.
  - `busy guards`: a player in a running tournament gets `error` `busy` on `mm.queue` and on lobby match join.
  - `host leaves after start`: tournament continues to `done`.
  - `watch`: a non-entrant `tn.watch` receives `tn.state` and `cs.state` with `spectating:true` for running sets.
- [ ] **Step 2: Run** `cd server && node --test` -> new tests FAIL.
- [ ] **Step 3: Implement.** `_finishMatch`: if `m.mode==='tournament'` skip rating block, then `recordGame`/`voidGame` (reason `disputed`|`no_contest`) and push state; set `m.rematchDeadline` for tournament games when the set is undecided. `on_match_rematch` allowed for `tournament`; `match.rematch_cancel` on an undecided set = disconnect rules. `_tickMatches`: expire calls and reconnect windows. Busy guards in `mm.queue` and lobby join use `playerBusy` over running tournaments (any set not done that includes the player counts as busy for queueing).
- [ ] **Step 4: Run** all server tests -> PASS (existing tests unchanged).
- [ ] **Step 5: Commit** `feat(server): tournament lobby, concurrent sets, set chaining`.

### Task 3: Launcher Tournament mode

**Files:**
- Modify: `ui/index.html` (new `tournament` section + home tile), `ui/app.js` (renderers, `go('tournament')`, message handlers, gamepad focus lists), `ui/style.css`
- Test: `bridge/test/launcher.test.js` (extend, whatever it already checks about screens) or manual check with the dev server

**Interfaces:**
- Consumes: Task 2 messages.
- Produces: `renderTournamentList()`, `renderTournament()` (lobby + bracket), `renderTnCall()`.

- [ ] **Step 1:** Add the screens: list + Create (name, size 4/8/16 select); tournament lobby (entrants with check-in marks, chat, Check in, Start for host, Organizer panel with the seven options disabled and labelled `In development`); bracket view (W tree, L tree, GF/GF2, live scores, Watch on running sets); call popup with countdown and Ready.
- [ ] **Step 2:** Route `mode:'tournament'` through the same select/versus/post-battle paths as `casual` (`renderVersus`, back-target -> `tournament`).
- [ ] **Step 3:** Gamepad: every new control reachable; disabled organizer items skipped by focus.
- [ ] **Step 4: Verify** in the browser preview against a local server with 4 test accounts (`server/test/dev-accounts.json`): create, check in, start, bracket renders, call popup appears; no console errors. Screenshot.
- [ ] **Step 5: Commit** `feat(launcher): Tournament mode screens`.

### Task 4: Input relay (DLL -> bridge -> server -> spectators)

**Files:**
- Modify: `hook/ggposess.inc.c` (next to `gg_sums`), `bridge/src/agent.js` (dllSock handler ~383, new `spectate` path), `server/src/hub.js` + `server/src/index.js` (UDP `sp.*` packets)
- Test: `bridge/test/spectate.test.js` (new), `server/test/tournament.hub.test.js` (extend)

**Interfaces:**
- DLL -> bridge: new S6 message type 7 `INPUTS`: `0x53 0x36 1 7 | u32 frame | u8 count | count * (u16 in1, u16 in2) | u64 checksum-of-last-frame`, sent every 30 confirmed frames (`g_gg_F - 12`), reading both players' inputs from the input log ring. Only when `gspec=1` in the ctl line.
- bridge -> server UDP: `{t:'sp.in', matchId, playerId, key, from, inputs:[[i1,i2],...], sum}` (only side 1 sends; side 2 sends only if side 1 is silent for 2 s).
- server: `m.inputLog = []` appended by frame; `tn.watch` on a set + `sp.sub {matchId}` UDP -> server sends `sp.in` batches from frame 0 to the watcher endpoint.
- server -> spectator launcher: `sp.start {matchId, seed, stage, picks, players}` (WS) so the bridge can direct-start.

- [ ] **Step 1: Failing tests:** server: `sp.in` with a wrong key is dropped; a watcher subscribing at frame 300 gets frames 0..300 then live; players' sockets receive nothing from the spectator path. Bridge: a type-7 packet from a fake DLL becomes one `sp.in` to a fake server; with `gspec` absent nothing is sent.
- [ ] **Step 2: Run** server and bridge tests -> FAIL.
- [ ] **Step 3: Implement** the three pieces above. In the DLL, emission happens in the same place as `gg_sums` (post-confirmation), never inside `ggpo_synchronize_input`/`advance_frame` paths, and uses a non-blocking `sendto`.
- [ ] **Step 4: Run** tests -> PASS; build the DLL with `hook/build_ggpo.bat` -> no warnings added.
- [ ] **Step 5: Commit** `feat: spectator input relay off the players' path`.

### Task 5: DLL replay mode + spectator bridge

**Files:**
- Modify: `hook/sc6hook.c` (ctl parse ~691), new `hook/replay.inc.c`, `bridge/src/agent.js` (`spectate(matchId)`), `ui/app.js` (Watch -> `spectate`, overlay "Spectating" + leave)
- Test: `hook/test_replay.c` (new, like `test_ggpo.c`), `bridge/test/spectate.test.js` (extend)

**Interfaces:**
- ctl: `mode=replay rport=<local UDP port> rbuf=<frames, default 120>`; bridge sends `0x53 0x36 1 8 | u32 frame | u8 count | pairs` (same body as type 7).
- DLL replay: writes both sides' inputs from its buffer into the game each frame; if the next frame is not buffered it holds the frame (game paused), never predicts; compares the batch checksum against its own state checksum and sends WARN (type 6) `replay desync at F` on mismatch.
- Bridge `spectate(matchId)`: direct-start with `sp.start` data, `mode=replay`, forward `sp.in` batches to the DLL, start feeding when `rbuf` frames are buffered.

- [ ] **Step 1: Failing tests:** `test_replay.c`: a scripted input stream fed through replay reproduces the checksums of the same stream played by `test_ggpo`; a gap holds the frame counter. Bridge: `spectate` writes the `mode=replay` ctl and forwards batches in frame order, dropping duplicates.
- [ ] **Step 2: Run** -> FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** -> PASS; DLL builds.
- [ ] **Step 5: Commit** `feat: in-game spectating (replay mode)`.

### Task 6: Real-game check

- [ ] **Step 1:** Two players + one spectator on real PCs (user arranges): run a 4-entrant tournament with 2 sets at once; spectator watches one set in-game.
- [ ] **Step 2:** Pass = both sets finish and advance the bracket; players' ping/rollback numbers in the bridge log match a non-spectated match; spectator log has no `replay desync`.
- [ ] **Step 3:** Record results in the shared notes folder; fix what breaks (systematic-debugging).
