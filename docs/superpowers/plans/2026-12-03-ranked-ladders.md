# Two Ranked Ladders (Purist / No Holds Barred) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split ranked into Purist Ranked (no Inferno, no created fighters) and No Holds Barred Ranked, each with its own ladder and leaderboard, with random drawing only from fighters the player owns.

**Architecture:** Each account record gets `ladders.purist` and `ladders.nhb` (same shape) in the Rust core. The ranked logic, matchmaking, match results and leaderboard take a ladder name. A one-time load migration moves today's flat fields into `purist`. The hook DLL asks Steam which DLC the player owns. The bridge maps that to roster ids, the launcher sends them with the queue and picks, and the server uses them for random and pick checks.

**Tech Stack:** Rust core (`rust-server/core`, serde_json `Value` records) behind the N-API addon and JS facades (`server/src`); `node --test` suites in `server/test` and `bridge/test`; launcher `ui/` (vanilla JS/CSS); hook DLL C (`hook/`, MSVC `hook\build.bat`).

**Spec:** `docs/superpowers/specs/2026-12-03-ranked-ladders-design.md`

## Global Constraints
- Ladder keys: `purist`, `nhb`. Display names: **Purist Ranked**, **No Holds Barred Ranked**; leaderboard tabs **Purist** / **No Holds Barred**.
- Per-ladder block: `{ rating, wins, losses, rankedGames, placementLeft, protectLeft, protectFloor, peakRank, winStreak }`. New ladder defaults: rating 1500, wins/losses/rankedGames 0, placementLeft 5 (`PLACEMENT_GAMES`), protectLeft 0, protectFloor 0, peakRank = rank index of 1500, winStreak 0.
- Account keeps (shared): `titles, badges, shownTitle, shownBadges, recent, cooldownUntil, cooldownStep, cleanSinceCooldown, cleanStreak, filters, casualGames, title`, and all-games `wins`/`losses`.
- A missing or unknown `ladder` anywhere means `purist`.
- Purist pick refusal text: "Inferno is not allowed in Purist Ranked." (code `bad_char`). Unowned DLC refusal: "You don't own that fighter." (code `bad_char`).
- Descriptor copy (exact):
  - Purist Ranked: "The standard cast, DLC included. No Inferno, no created fighters. Its own leaderboard."
  - No Holds Barred Ranked: "Anything goes: Inferno and every fighter you own (created fighters coming soon). Its own leaderboard."
- Backup file: `accounts.json.pre-ladders.bak` next to the accounts file, written once, before the first save of a migrated store; log line `accounts: migrated N records to ladders (backup: <path>)`.
- Launcher theme rule: crimson moon, white lettering with gold outline/glow, gold-cornered panels, themed controls, pad directions match the screen, button hints bottom right.
- Master no-regressions: casual, lobbies, tournaments, overlay rematch, Practice/Test match and `tools/two_launchers.js` keep working. Work on branch `ranked-ladders` in worktree `G:\17 Claude Code\sc6-netplay-ladders`; commit only when the user says so.

## Review Focus
- An account file already partly migrated (has `ladders.purist` but also stale flat `rating`): ladders win, flat copies are dropped, nothing reset. Test in Task 1.
- Older launcher (no `ladder`, no `owned` in messages) queues and plays: goes to Purist, random uses the base cast, explicit DLC picks are allowed (no list = no ownership check). Test in Task 4.
- In-place rematch (`match.rematch` setup picks) in a Purist match tries Inferno: refused like a select-screen pick. Test in Task 4.
- Haohmaru (`gameId: null`) can never be loaded by the mod: never in a random pool, and locked in character select even if owned. Test in Task 4 (random) and Task 7 (UI lock).
- A player queued in one ladder re-queues in the other: they leave the first queue (one queue at a time), and no pending offer pairs across ladders. Test in Task 3.

---

### Task 0: Worktree

- [ ] **Step 1:** Create the worktree with superpowers:using-git-worktrees: `git worktree add -b ranked-ladders "G:\17 Claude Code\sc6-netplay-ladders" master`. Copy the spec and this plan (both still uncommitted in `G:\17 Claude Code\sc6-netplay\docs\superpowers\`) into the same paths there.
- [ ] **Step 2:** Build the baseline: `cd rust-server && cargo build --release -p conventus-server`, `hook\build.bat`. Run `cd server && npm test` and `cd bridge && npm test`. Expected: all pass (server 131, bridge 132).

### Task 1: Ladder data and migration

**Files:**
- Modify: `rust-server/core/src/ranked.rs` (defaults), `rust-server/core/src/accounts.rs` (load, register, `public_profile`)
- Create: `rust-server/core/src/ladders.rs` (registered in `lib.rs`)
- Modify: `server/src/ranked.js`, `server/src/accounts.js` (facade surface, if the native export list needs the new helpers)
- Test: `server/test/ladders.test.js` (new); update `server/test/ranked.test.js`, `server/test/ranks.test.js` field paths

**Interfaces:**
- Produces (Rust, `ladders.rs`):
  - `pub const LADDERS: [&str; 2] = ["purist", "nhb"];`
  - `pub fn ladder_name(v: Option<&Value>) -> &'static str` (missing/unknown means `"purist"`)
  - `pub fn default_ladder() -> Value`
  - `pub fn migrate_record(rec: &mut Value) -> bool` (true when it changed the record)
  - `pub fn ladder<'a>(rec: &'a Value, name: &str) -> &'a Value` and `pub fn ladder_mut<'a>(rec: &'a mut Value, name: &str) -> &'a mut Map<String, Value>` (creates a missing ladder from defaults)
- Produces (JS facade): `withRankedDefaults(rec)` now returns a record with `ladders`; `AccountStore.publicProfile(id)` returns `ladders.{purist,nhb}.{rating, rank, rankIndex, peakRankName, rankedGames, wins, losses, placement}` plus the top-level mirror `rating`, `rank`, `rankIndex`, `peakRankName` from `purist`.

- [ ] **Step 1: Write failing tests** in `server/test/ladders.test.js`:
  - `old flat record migrates into ladders.purist`: write an accounts file with `{ id, username, rating: 1600, wins: 7, losses: 3, rankedGames: 9, placementLeft: 0, peakRank: 12, winStreak: 2 }`; load `new AccountStore(file)`. Assert `rec.ladders.purist` has `rating 1600, rankedGames 9, placementLeft 0, peakRank 12, winStreak 2, wins 0, losses 0`; `rec.ladders.nhb` deep-equals the defaults; `rec.wins === 7 && rec.losses === 3`; `rec.rating === undefined`.
  - `backup written once`: after the migrating load and `store.save()`, `accounts.json.pre-ladders.bak` exists and its JSON equals the original file. A second load+save doesn't change the `.bak` mtime.
  - `already-migrated record is left alone, stale flat fields dropped`: a record with `ladders.purist.rating 1700` and flat `rating 1500` loads with `ladders.purist.rating === 1700` and no flat `rating`.
  - `new account has both ladders`: `store.register(...)`: both ladders equal the defaults.
  - `public profile shows both ladders and mirrors purist at top level`.
- [ ] **Step 2: Run** `cd server && node --test test/ladders.test.js`. Expected: FAIL (no `ladders`).
- [ ] **Step 3: Implement** `ladders.rs` per the Interfaces. Call `migrate_record` from `with_ranked_defaults` (so every path that fills defaults migrates). `with_ranked_defaults` stops adding the flat per-ladder fields. The account-level defaults stay. `AccountStore::load` counts migrated records. If more than 0, it copies the original file to the backup path (only if the backup doesn't already exist) and logs the Global Constraints line. `register` creates `ladders`. `public_profile` builds the per-ladder views with `rank_for`, the placement flag and the peak-rank name exactly as today, once per ladder.
- [ ] **Step 4: Update** existing `ranked.test.js` and `ranks.test.js` assertions and fixtures that read or set flat `rating/rankedGames/placementLeft/peakRank/protect*/winStreak` to `ladders.purist.*` (the flat fixture in "old account record..." stays flat: it now also proves migration).
- [ ] **Step 5: Run** `cd server && npm test`. Expected: the ladders tests pass. Ranked/hub tests that still read flat fields fail only in places Tasks 2-5 own. Note them, then move on.
- [ ] **Step 6: Commit** (when the user allows commits): `feat(server): per-ladder ranked records (purist/nhb) with one-time migration`.

### Task 2: Ranked result per ladder

**Files:**
- Modify: `rust-server/core/src/ranked.rs` (`apply_ranked_result`, `step`, `finish_step`), the addon binding for `applyRankedResult`, `server/src/ranked.js`, `rust-server/core/src/hub/mod.rs` (`top10`)
- Test: `server/test/ranked.test.js`

**Interfaces:**
- Consumes: `ladder_mut`, `ladder` (Task 1).
- Produces: `pub fn apply_ranked_result(win: &mut Value, lose: &mut Value, ladder: &str, forfeit: bool, now: f64, top10: &dyn Fn(&str, &Value, &Value) -> bool) -> RankedResult`; JS `applyRankedResult(w, l, { ladder = 'purist', forfeit, now, top10 })`; `Hub::top10(&self, ladder: &str, over: &[&Value]) -> Vec<String>`.

- [ ] **Step 1: Write failing tests** in `ranked.test.js`:
  - `nhb result leaves purist untouched`: play one nhb game. `ladders.nhb.rating` changes, `ladders.purist` deep-equals before.
  - `penalties shared across ladders`: two forfeits as loser, one in each ladder. `cooldownUntil > now` and `recent` holds both `dc` entries.
  - `account all-games wins count ranked wins too`: the winner's `rec.wins` goes up by 1, and so does `ladders.<l>.wins`.
  - `wins100 reads the account total`: `rec.wins = 99` with `ladders.nhb.wins = 0`, win one nhb game, `titles` includes `wins100`.
- [ ] **Step 2: Run** `node --test test/ranked.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** `step` reads and writes `rating, rankedGames, placementLeft, protectLeft, protectFloor, peakRank, winStreak` and the ladder's `wins`/`losses` on the ladder block. It writes `recent`, cooldown/clean fields and unlocks on the account, and adds 1 to the account `wins`/`losses`. `streak10` reads the ladder `winStreak`. `top10` filters and sorts by the given ladder's block. `finish_matches` passes the match's ladder (Task 3 stores it; until then use `ladder_name(m.get("ladder"))`).
- [ ] **Step 4: Run** `cd server && npm test`. Expected: ranked tests pass.
- [ ] **Step 5: Commit**: `feat(server): ranked results update only the match's ladder`.

### Task 3: Matchmaking and matches per ladder

**Files:**
- Modify: `rust-server/core/src/hub/mm.rs`, `rust-server/core/src/hub/matches.rs`, `rust-server/core/src/hub/mod.rs` (`rank_index`, `profile`, `member_view`, `broadcast_stats`), `rust-server/core/src/hub/tourney.rs` (seeding reads)
- Test: `server/test/hub.test.js`, `server/test/tournament.hub.test.js`

**Interfaces:**
- Consumes: `ladder_name`, `ladder` (Task 1); `apply_ranked_result(.., ladder, ..)` (Task 2).
- Produces: queue entry field `ladder`; `mm.status`, `mm.probe`, `mm.offer`, `mm.found`, `match.select`/`match.connect`/`match.result` include `ladder` for ranked; `Hub::rank_index(&self, pid: &str, ladder: &str) -> (Value, usize)`; match record field `ladder` (via `start_match` extra `{ "ladder": l }`); `stats.queued` gains `purist` and `nhb` counts (keeps `ranked` = their sum).

- [ ] **Step 1: Write failing tests** in `hub.test.js`:
  - `ranked queues never cross ladders`: A queues `{mode:'ranked', ladder:'purist'}` and B `{..., ladder:'nhb'}`. After `clock.advance(600_000)` and `tickMatchmaking()`, neither gets `mm.probe`/`mm.found`.
  - `same ladder pairs and the result rates that ladder`: both `nhb`. Play through. `res.ladder === 'nhb'`, `accounts.get(a).ladders.nhb.rating !== 1500`, `ladders.purist.rating === 1500`.
  - `no ladder means purist`: `mm.queue {mode:'ranked'}` gives `mm.status.ladder === 'purist'`.
  - `re-queue in the other ladder leaves the first`: A queues purist, then nhb. B queues purist. No pairing.
  - Update `ranked never pairs players more than 5 ranks apart...` to set `ladders.purist.rating = 1800`, and `ranked matchmaking: ...` to read `res.player.ladders.purist.rating`.
- [ ] **Step 2: Run** `node --test test/hub.test.js`. Expected: FAIL on the new tests.
- [ ] **Step 3: Implement.** `on_mm_queue` stores `ladder_name(m.get("ladder"))` on ranked entries. `pair_ranked` skips candidates whose `ladder` differs. `ranked_view` uses `rank_index(pid, ladder)`. `offer` and `on_mm_answer` carry the ladder into `start_match(.., "ranked", None, Some(json!({"ladder": l})))`. `finish_match` passes `m.ladder`. `profile` tier, `member_view` and tournament seeding read `ladders.purist.rating` via `ladder(rec, "purist")`.
- [ ] **Step 4: Run** `cd server && npm test`. Expected: all server tests pass.
- [ ] **Step 5: Commit**: `feat(server): separate purist and nhb ranked queues`.

### Task 4: Pick rules, owned fighters and random

**Files:**
- Modify: `rust-server/core/src/hub/matches.rs` (`on_cs_hover`, `on_cs_lock`, rematch setup check near line 343, `resolve_random`, `to_connect`), `rust-server/core/src/hub/mm.rs` (`owned` on queue entries), `rust-server/core/src/roster.rs` (helper)
- Test: `server/test/hub.test.js`

**Interfaces:**
- Produces: messages `mm.queue` and `cs.lock` accept `owned: string[]` (roster ids of owned DLC fighters). Match record `owned: { [pid]: string[] | null }` (null = old client, no list). `fn pick_allowed(id: &str, mode: &str, ladder: &str, owned: Option<&Vec<String>>) -> Result<(), HubErr>`. `fn random_pool(mode: &str, ladder: &str, owned: Option<&Vec<String>>) -> Vec<&'static str>`.
- Rules: Purist ranked refuses `inferno`. A DLC fighter is refused only when the player sent a list that lacks it. Random pool, ranked: non-DLC roster with `gameId` set, plus owned DLC with `gameId` set, plus `inferno` only in nhb. Random pool, other modes: today's (non-DLC, no Inferno). `haohmaru` (gameId null) is never in a pool.

- [ ] **Step 1: Write failing tests** in `hub.test.js` (use the hub's fixed random to force each pool edge):
  - `purist refuses Inferno on lock and on rematch setup`: error `bad_char` with the exact Global Constraints text in both places.
  - `nhb allows Inferno`.
  - `unowned DLC refused when a list was sent; allowed for old clients`: owned `[]` + lock `2b` gives the "You don't own that fighter." error; no `owned` + lock `2b` is accepted.
  - `random draws owned DLC in ranked, never Inferno in purist, never Haohmaru`: with owned `['2b','haohmaru']`, `random_pool('ranked','purist',…)` (exposed to the test through a native export `randomPool`) contains `2b`, lacks `inferno` and `haohmaru`; the nhb pool contains `inferno`.
  - `casual random unchanged`: the pool equals the non-DLC roster minus Inferno.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces. The `owned` list sent with `mm.queue` is copied onto the match at `start_match` (from each player's queue entry). A list sent with `cs.lock` replaces it. Hover ignores disallowed ids, as it does for unknown ones today.
- [ ] **Step 4: Run** `cd server && npm test`. Expected: all pass.
- [ ] **Step 5: Commit**: `feat(server): Purist pick rules and owned-fighter random`.

### Task 5: Leaderboard per ladder

**Files:**
- Modify: `rust-server/core/src/hub/mod.rs` (`on_leaderboard`, route passes the message)
- Test: `server/test/hub.test.js`

**Interfaces:**
- Produces: `{t:'leaderboard', ladder}` gives `{t:'leaderboard', ladder, top:[{rank,id,username,rating,tier,wins,losses,rankName,shownTitle,shownBadges}]}` from that ladder's block. It excludes players with `rankedGames 0` or `placementLeft > 0` in that ladder. `wins`/`losses` are the ladder's.

- [ ] **Step 1: Write failing test** `leaderboard per ladder`: a player with games only in nhb (placement done) appears in `ladder:'nhb'` and not in `purist`. With no ladder, `purist` is used.
- [ ] **Step 2: Run**. Expected: FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** `cd server && npm test`. Expected: all pass.
- [ ] **Step 5: Commit**: `feat(server): leaderboard per ladder`.

### Task 6: DLC ownership detection (hook + bridge)

**Files:**
- Modify: `hook/sc6hook.c` (new `dlc.inc.c` included there)
- Create: `hook/dlc.inc.c`, `bridge/src/dlc.js`
- Modify: `bridge/src/agent.js` (read the file and send it to the UI)
- Test: `bridge/test/dlc.test.js`

**Interfaces:**
- Produces: the DLL writes `sc6hook_dlc.txt` in the mod folder once Steam is up. It's UTF-8, one line per DLC: `<appid>\t<0|1 owned>\t<name>`, written with the atomic tmp+rename pattern the DLL already uses. Bridge: `export function parseDlc(text: string, roster: {id,name,dlc}[]): string[]` (owned roster ids, matched case-insensitively by the roster `name` appearing in the DLC name). Bridge message to the UI: `{ t: 'owned', ids: string[], known: boolean }` (`known:false` when the file is missing or empty).
- Method: in-process Steam flat API from `steam_api64.dll` (already loaded by the game), via `GetModuleHandleW` + `GetProcAddress`: `SteamAPI_SteamApps_v008`, `SteamAPI_ISteamApps_GetDLCCount`, `SteamAPI_ISteamApps_BGetDLCDataByIndex`, `SteamAPI_ISteamApps_BIsDlcInstalled` (owned = BIsDlcInstalled, or the index's `bAvailable`). If any export is missing (wrong interface version), the DLL writes nothing and logs one line. The launcher then treats ownership as unknown.

- [ ] **Step 1: Write failing tests** in `bridge/test/dlc.test.js`:
  - `parseDlc maps owned character DLC to roster ids`: lines for "SOULCALIBUR VI - DLC1: 2B" owned, "SOULCALIBUR VI - DLC3: Cassandra" not owned, "Season Pass" owned. Result `['2b']`.
  - `empty or missing file gives known:false`.
- [ ] **Step 2: Run** `cd bridge && node --test test/dlc.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `dlc.js` and the agent hookup. The agent reads the file when the game reaches the main menu and on each UI connect, and sends `owned`. Implement `dlc.inc.c` per the Method. Build with `hook\build.bat`.
- [ ] **Step 4: Run** `cd bridge && npm test`. Expected: all pass.
- [ ] **Step 5: Real-game check**: start the launcher (game hidden), wait for main menu, read `sc6hook_dlc.txt` in the mod folder. Expected: one line per SC6 DLC with this PC's real ownership. Record the result in `.superpowers/sdd/ranked-ladders/progress.md`.
- [ ] **Step 6: Commit**: `feat: detect owned DLC fighters through Steam (hook) and report them to the launcher`.

### Task 7: Launcher screens

**Files:**
- Modify: `ui/index.html` (Ranked menu, leaderboard tabs, profile), `ui/app.js`, `ui/style.css`
- Test: `bridge/test/launcher.test.js` (if it covers UI wiring), plus the real-launcher check below

**Interfaces:**
- Consumes: `{t:'owned', ids, known}` (Task 6); server messages with `ladder` (Tasks 3-5); profile `ladders` (Task 1).
- Produces: `mm.queue {mode:'ranked', ladder, owned, filters, ctype, hubRtt}`; `cs.lock {…, owned}`; `{t:'leaderboard', ladder}`.

- [ ] **Step 1: Ranked screen.** Replace "Find ranked match" (`ui/index.html:121`) with two `menu-item`s, `data-queue="ranked" data-ladder="purist"` (**Purist Ranked**) and `data-ladder="nhb"` (**No Holds Barred Ranked**). Each `<span>` holds its descriptor copy from Global Constraints and is shown only while that item is highlighted (hover/focus); unhighlighted items show just the title. Reuse the existing `.menu-item` focus styles. The descriptors sit on the Ranked screen, next to the shared filters, instead of the home screen. This keeps one Ranked home item and one filter set. The searching banner reads "Searching: Purist Ranked" / "Searching: No Holds Barred Ranked".
- [ ] **Step 2: Character select.** Locked tiles: Inferno in a Purist ranked match; unowned DLC when `known` is true (any mode); Haohmaru always. Locked = dimmed with a small gold padlock, in theme. Cursor movement skips locked tiles in the on-screen direction. `bad_char` errors show as a toast.
- [ ] **Step 3: Leaderboard.** Two tabs **Purist** / **No Holds Barred**, styled and wired like the Options tabs (LB/RB and click). Each tab sends `{t:'leaderboard', ladder}`. Hints bottom right include LB/RB.
- [ ] **Step 4: Profile and result line.** Profile shows both ladders (rating, rank, peak, ranked games, W-L) side by side in the existing `dl` style. The post-match line names the ladder: "Purist Ranked: +12 → 1512 (Knight II)".
- [ ] **Step 5: Run** `cd bridge && npm test`. Expected: all pass.
- [ ] **Step 6: Real-launcher check** with the preview tools against a local Rust server: the Ranked screen shows both items, and each descriptor appears only while that item is highlighted. Pad directions match. Leaderboard tabs switch with LB/RB. Screenshot for the user.
- [ ] **Step 7: Commit**: `feat(launcher): Purist and No Holds Barred ranked, ladder leaderboards, locked fighters`.

### Task 8: End-to-end simulation and installer

**Files:**
- Modify: `tools/two_launchers.js` (`--ladder purist|nhb`, default `purist`, passed into the ranked queue messages)

- [ ] **Step 1:** Add `--ladder`. The simulated client sends `ladder` and `owned: []`.
- [ ] **Step 2: Run** `node tools/two_launchers.js --auto --mode ranked --ladder purist`, then `--ladder nhb`, then `--overlay --mode ranked`, then `--auto --mode casual`. Expected: each PASS, both sides report the same winner, and the nhb run changes only `ladders.nhb` in the test accounts file.
- [ ] **Step 3: Run** all suites: `cd server && npm test`, `cd bridge && npm test`. Expected: all pass.
- [ ] **Step 4:** Rebuild the installer: `installer\build.ps1 -Lobby ws://<LAN-IP>:7460/ws`. Expected: "Successful compile".
- [ ] **Step 5: Commit**: `test(tools): two-launcher ladder runs`. Then superpowers:finishing-a-development-branch (merge to master only on the user's yes; never push).
