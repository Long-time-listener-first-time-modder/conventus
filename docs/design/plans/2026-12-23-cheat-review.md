# Match review: help tournament organizers judge a suspected cheater (plan, 2026-12-23)

**Status: plan only, nothing built.** Start after the two-PC test, once it shows how often honest games differ.

## Goal (the owner's words)
"The goal is for tournament organizer be able to run it over a match that has a suspected cheater to help make a decision
or to flag suspicion over a players inputs (shown only to the organizers)."

So an organizer can do two things, in the launcher, without any tools or server access:
1. **Review a game:** open a finished set, press **Review**, and read what the inputs and fight checks show.
2. **See flags:** games worth a look are marked in the Organizer tab by themselves.

## Non-goals
- No scanning of a player's PC, files or running programs.
- No automatic disqualification, score change or message to players. The organizer decides, with the tools they have
  today (score, Give set to, Disqualify).
- Ranked, casual and lobby games. The same parts could serve ranked later.
- Catching everything: a bot that imitates human timing will pass. The screen says so.

## Who sees what
- Only people who may organize **that** tournament: Creator, acting Creator, Mods (`can_organize`). Never Stream Techs,
  Streams, Commentators, players, watchers, the public bracket page, the live feed or the results download.
- **Nobody reviews a set they play in, or sees a flag about themself, the Creator included.** A Creator who plays names a
  Mod for it. (Today a Creator may change their own set; reviewing is stricter on purpose.)
- The server checks this on every request. The screen only follows.
- Words stay neutral: "Worth a look", never "cheater".

## What is already there
| Part | Where |
|---|---|
| In tournament games **both** players' launchers send the final inputs, with a fight checksum every 30 frames | DLL `gspec=1`; `bridge/src/agent.js` `specInputs()`, message `sp.in` |
| The server keeps one shared input log per game for spectators; the first sender of a frame wins | `rust-server/core/src/hub/tourney.rs` `sp_udp()` |
| Staff-only data in the tournament view, and the role check for staff tools | `tn_roles.rs` `tn_view_for()`, `tn_gate(.., Act::Staff)` |
| The set window with the organizer's tools | `ui/tournament.js` `openSet()`, `#tn-set-dialog` |
| Playing a game from its inputs in the watcher's own game | `mode=replay`: `hook/replay.inc.c`, `agent.js` `spectate()` |

Stages 1 and 2 should need no change to the players' game or netcode: the evidence already arrives and is thrown away.
**To measure first, in the two-PC test:** how many checksums can really be compared. The DLL (`gg_spec_flush`) sends one
only when it has a real snapshot of that batch's last frame, and a batch can end on another frame on the other PC. If too
few match up, the launcher also sends the once-a-second checks it already compares (`dllSum`, every 60th frame on both PCs).
The shared log is not evidence, because one player could fill in the other's inputs, so each sender needs a log of their own.

## What it can and cannot show
| Suspicion | What the organizer gets |
|---|---|
| Edited health, damage or meter | The two games' checks differ from a certain moment. Stage 3 shows whose game was wrong. |
| Macro | The same long input with identical timing, many times |
| Turbo | A button pressed at a perfectly even, very fast rate |
| Bot that blocks or punishes at once | Reaction times compared with the other players in this tournament. A guide only: good guesses look the same |
| Faked inputs sent to the server | The two players' records of the same fight differ |

## Rules for every task
- Test first; the full bridge and server suites pass after each task.
- Evidence is an extra: missing, late or too much of it never changes a game, its result or the spectator stream.
- A gap in the inputs is shown as "incomplete", never as suspicious by itself (they travel by UDP and can be lost).
- UI: launcher theme, mouse, keyboard and gamepad, no page scrolling, nothing under the button legend, first option
  highlighted, B / Esc back to the set it was opened from. `node tools/layout_check.js` after each change.

## Stage 1: keep both players' records

### Task 1: the server keeps one record per player
**Files:** new `rust-server/core/src/evidence.rs`; `hub/tourney.rs` (`sp_udp`), `hub/mod.rs`; new `rust-server/core/tests/evidence.rs`.
- `struct Record { inputs: Vec<u32>, have: gaps, sums: Vec<(u32, u64)> }`, one for each player of a tournament game: both
  sides' inputs packed in 4 bytes a frame, as **that** player's launcher sent them. Capped at `SP_LOG_MAX` frames.
- **Tests:** each player's frames land only in their own record; repeats and wrong order give the same record; a lost
  batch is a gap; player A cannot change player B's record; lobby games keep none; the spectator stream is unchanged; 250
  games at once stay within a set memory limit.

### Task 2: save it with the game
**Files:** `evidence.rs`, `rust-server/server/src/main.rs`, `config.rs`, `docs/server-setup.md`.
- When a game ends, for whatever reason: `<data>/evidence/<tournamentId>/<setId>-<game>.json.gz` with both records, both
  winner reports, the result and its reason, seed, stage, fighters, created fighters, round and netcode version. No IP
  addresses. Written off the main loop.
- Voided and replayed games count as games of the set too, so none is overwritten.
- Kept **14 days after the tournament ends**, then deleted. Daily size limit; `--no-evidence` turns it all off.
- **Tests:** a rematch and a voided game get their own files; a full disk or limit never affects the result; old files go;
  ids from players can never reach outside the folder.

### Task 3: tell the players
**Files:** `ui/tournament.js`, `ui/index.html`, `README.md`.
- On the tournament page, before joining: "Organizers can review the inputs of games in this tournament." README: what is
  kept, for how long and who can see it.

## Stage 2: the review

### Task 4: check the records
**Files:** new `rust-server/core/src/review.rs` and tests. It runs on the server, so every organizer sees the same.
`review(a: &Record, b: &Record) -> Review { complete, inputs_differ_at, sums_differ_at, players: [Stats; 2] }`
`Stats { repeats, longest_repeat, turbo_runs, reaction_median, reaction_fastest, samples }`
- **repeats:** the same sequence of 8 or more input changes with identical timing. Holding still never counts.
- **turbo:** 6 or more presses of one button at a perfectly even gap of 4 frames or less.
- **reactions:** frames from the opponent's attack press to this player's change to guard, step or guard impact.
- The DLL sends an input it no longer has as 0. One differing frame is therefore "incomplete"; `inputs_differ_at` needs a
  run of them that a lost value cannot explain.
- Checks are compared only where both records have the same frame, and only for the same netcode version.
- The limits above are starting values. **Set the final ones from at least 50 honest games**; until then flags stay off
  and the review shows only the numbers.
- **Tests:** made-up human, macro, turbo and instant-reaction inputs; one changed input (incomplete), a run of them (differs); one changed check; a gap; one
  record missing; empty records.

### Task 5: messages and flags
**Files:** `hub/tn_roles.rs`, `hub/tourney.rs`, new `server/test/tournament.review.test.js`.
- `tn.review {id, setId}` → `tn.review {setId, games: [{game, result, reason, review}]}`; behind `tn_gate(Act::Staff)`
  plus the own-set rule. At most one request a second per person; results are kept, not worked out again.
- `staff.flags: [{setId, game, player | null, why}]` in the organizers' view. `why`: `checks_differ`, `inputs_differ`,
  `repeats`, `turbo`, `reactions`. `player` is null when it cannot be said which player it is about.
- `tn.review.clear {id, setId, game}`: "Looked at it, fine". The mark goes and the organizers' log says who cleared it.
- **Tests:** a player, watcher, Stream Tech, Commentator, removed Mod, and a Mod of another tournament are all refused;
  an organizer never gets a flag about their own set; flags are in no public page, live feed, delta or results file.

### Task 6: the review window
**Files:** `ui/tournament.js`, `ui/tournament-view.js`, `ui/index.html`, `ui/style.css`, `bridge/test/tournament-view.test.js`.
- `openSet()` gets a **Review** button for sets with a saved game. The set list shows "Worth a look" beside flagged sets,
  and the Organizer tab shows how many there are.
- The review window: one tab per game; at the top one plain sentence ("Both games agree. Nothing unusual." / "The two games
  differ from round 2, 0:31."), then the two players side by side, each number beside **this tournament's usual range**.
- It always ends with: "This can't prove cheating. Watch the game and talk to the player before you decide."
- Buttons: **Watch again**, **Looks fine**, **Back to the set**.

### Task 7: watch the game again
**Files:** `hub/tourney.rs`, `bridge/src/agent.js`, `ui/watch.js`, `bridge/test/spectate.test.js`.
- `tn.review.watch {id, setId, game}` starts the normal watch from the saved inputs. The organizer picks whose record to
  play; the usual start, game window and way back to the same review stay as they are.
- Refused while the organizer has a game to play, and for a game from another netcode version.
- Real game check: offline, render scale 100 %, HDR off.

## Stage 3: whose game was wrong

### Task 8: first prove what the check notices
The checksum skips a list of cosmetic values (`RB_MASK`). In offline Practice, change health, soul gauge, guard gauge,
position and round wins one at a time and see whether the check changes. Write the result in `MODLOG.md`. If one is not
noticed, the review must not claim it, and the fix needs a netcode version change.

### Task 9: "Check in my game"
**Files:** `hook/replay.inc.c`, `bridge/src/agent.js`, `ui/tournament.js`.
- While a saved game plays again, the DLL works out the same checks and the launcher compares them with both records.
- Results: "Matches Anna's game, not Ben's" / "Matches both" / "Matches neither (probably our bug)" / "Can't tell: the
  two players sent different inputs".
- **Done when** two honest two-PC games give "matches both", and a game with health edited on one PC names that PC.
- The organizer's own game must be unmodified apart from Conventus. The window says so.

## Risks
- **Our own bugs look like cheating.** That is why the two-PC test comes first, and why "neither" blames us.
- **Accessibility controllers** can look like macros, and combo practice gives very even timing. Flags compare with the
  other players and the text asks the organizer to talk first.
- **An unfair organizer** could misuse a flag. It stays private, is logged, and proves nothing by itself.
- **Anyone may create a tournament,** so any Creator can review the games played in theirs. The notice before joining
  covers this.

## Order
Stage 1 first: evidence cannot be collected afterwards. Tasks 4 to 6 make it useful; 7 to 9 make it convincing.
