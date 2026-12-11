# After-battle flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every launcher match ends with the game's win animation and then a clear after-battle overlay (vertical
menu, countdown bar, no OK); lobby matches get it too, with rematches only when nobody waits and a host First-to-N set.

**Architecture:** The pure `PostBattle` state machine (bridge) gets the new menu and options; the DLL draws the new view
and supports a capture-only "hold" view; the bridge holds during a win-animation delay; the Rust hub allows lobby
rematches and runs lobby sets; the launcher adds the host setting; the bots answer the overlay.

**Tech Stack:** Node ES modules (node:test), C (MSVC, GDI), Rust (sc6-core hub, cargo test), N-API addon.

**Spec:** `docs/superpowers/specs/2026-12-11-after-battle-flow-design.md`

## Global Constraints
- Launcher and overlay: crimson moon look, gold-outlined white text; mouse, keyboard **and** gamepad.
- master keeps every existing feature working (casual/ranked/tournament overlay, ranked first-3-rated rule, commit handshake).
- C hook: MSVC `/W4` clean; `hook/sc6hook.c` is CRLF (binary-safe edits); `bridge/src/agent.js` contains byte 0x85 (binary-safe).
- New server logic in the Rust core; JS stays a facade.
- JS/MD files are LF.
- Win-animation delay default `WIN_ANIM_MS = 6000`; input guard `GUARD_MS = 500`; overlay window `OVERLAY_MS = 30000` (unchanged).
- Lobby `firstTo` integer 1..5, default 1.

## Review Focus
1. Opponent changes fighter after I picked mine (my "ready" is cleared): the menu must say so and let me confirm again.
2. Lobby queue changes while the overlay is open (someone joins/leaves the queue): the server decides at `match.rematch`, the client offer may be stale -> refusal must end cleanly ("Back to lobby"), never hang.
3. Leave mid-set: the set ends as a forfeit, lobby rotation resumes, both players back in the lobby.
4. Hold view during the delay and the bridge dies: the DLL's 3 s stale-view release still gives the pad back.
5. Held button from the fight: no action until released and the guard elapsed.

---

### Task 1: PostBattle menu (bridge)

**Files:** Modify `bridge/src/postbattle.js`; Test `bridge/test/postbattle.test.js`

**Interfaces:**
- Produces: `new PostBattle({ ...existing, canRematch = true, set = null /* {me, opp, ft} */, leaveLabel = 'Back to search' })`;
  `view()` -> `{ title, timer, total, timerHot, list, score, items:[{label, hint, sel, dim, mark, sep}], lines }`.
  Menu entries (main mode): `Rematch` (label `Ready` + hint `fight with the changes` when `changed()`), `Change character`,
  `Change stage`, `Leave` (`sep:true`, label = `leaveLabel`). When `!canRematch`: only `Leave`.
  `done.result` values unchanged (`rematch` | `change` | `search`).

- [ ] Step 1: tests (write first, watch fail):
  - `main menu is vertical: down moves the cursor, left/right do nothing`
  - `no OK entry; picking a fighter makes me ready on the changed setup` (after `a` on Change character, `a` on another fighter: `ready.me === key()` and a `ready` peer message sent)
  - `picking a stage makes me ready on the changed setup`
  - `b in main mode takes back my ready (unready sent) before a proposal; ignored after`
  - `opponent changes fighter after I picked: my ready cleared, first entry reads Ready, line "Opponent changed fighter"`
  - `input guard: inputs within 500 ms of construction are ignored`
  - `canRematch false: only Leave shown, a -> done search reason self`
  - `set score shown: score "Set 1-0 (first to 3)"`
  - `view total is 30 and hint text present on each entry`
  - Update existing tests that use `right`/`OK` to the new navigation.
- [ ] Step 2: `cd bridge; node --test test/postbattle.test.js` -> new tests FAIL.
- [ ] Step 3: implement. Peer message `unready` already handled on receive; send it on `b`. Guard: `this.openedAt = o.now`, ignore `input` while `this.now - this.openedAt < GUARD_MS` (`now` updated by `tick`, and `input(btn, now)` takes an optional `now`).
- [ ] Step 4: tests PASS; `cd bridge; npm test` green.

### Task 2: DLL draws the new view + hold view (hook)

**Files:** Modify `hook/overlay.inc.c`, `hook/test_overlay.c`

**Interfaces:** Consumes Task 1's view JSON. `OvItem` gains `hint[64]`, `sep`; `OvView` gains `total`, `hold`, `score[64]`.
`{"hold":true}` -> capture on, nothing drawn.

- [ ] Step 1: `test_overlay.c`: send the new main view (4 entries, hints, sep before Leave, timer 24/30, score) and save
  `out\test_overlay_view.bmp`; send a hot view (timer 7) to `out\test_overlay_hot.bmp`; send `{"hold":true}` and check
  the capture flag is set and the window shows no panel (`out\test_overlay_hold.bmp`). Build -> fails (fields unknown / old layout).
- [ ] Step 2: implement parsing and `ov_draw_view` main-menu layout: centred panel, title left + score right, countdown
  bar (gold, `OV_HOT` when hot) with seconds, vertical rows (selected row gold), dim right-aligned hints, a thin
  separator line before `sep` rows. Lists (stage/fighter) keep today's layout.
- [ ] Step 3: `hook\build.bat` clean at /W4; run `hook\out\test_overlay.exe` -> exit 0; convert BMPs to PNG and show
  the user (**look checkpoint**: adjust until approved).
- [ ] Step 4: `python hook/run_ggpo_test.py` still passes.

### Task 3: Bridge opens the overlay for every match, after the win animation

**Files:** Modify `bridge/src/agent.js`, `bridge/src/launcher.js` (if the UI message is relayed there); Test `bridge/test/launcher.test.js`

**Interfaces:** Consumes Task 1. UI -> bridge `{t:'pb-opts', matchId, canRematch, set, leaveLabel}` (from `match.result`).
`m.series` true for `mode === 'lobby'` as well.

- [ ] Step 1: tests:
  - `lobby match result opens the after-battle overlay (not end)`
  - `result -> hold view sent, overlay view only after WIN_ANIM_MS` (inject `winAnimMs` small)
  - `pb-opts canRematch false reaches PostBattle (view shows only Leave)`
- [ ] Step 2: FAIL. Step 3: implement (`toMenu` sends `{hold:true}` every tick until the delay, then creates the view;
  `pb-opts` arriving before or after the delay is applied). Step 4: `cd bridge; npm test` green.

### Task 4: Server - lobby rematches and First-to-N sets

**Files:** Modify `rust-server/core/src/hub/{lobby.rs,matches.rs,mod.rs}`; Tests in `rust-server/core` and `server/test/hub.test.js`

**Interfaces:** `lobby.create` / new `lobby.settings {firstTo}` (host only); lobby state carries `firstTo`; lobby match
carries `set: {wins:{pid:n}, firstTo}`; `match.result` adds `canRematch: bool`, `set` (or null).

- [ ] Step 1: tests:
  - `lobby match, nobody else queued: rematch allowed, new match keeps lobbyId`
  - `lobby match, a third member queued, first to 1: canRematch false, match.rematch refused`
  - `first to 3: set continues with someone queued; result carries set wins`
  - `first to 3 decided at 3 wins: chat "A defeats B 3-1", rotation resumes`
  - `leave (match.rematch_cancel) mid-set: set forfeited, rotation resumes`
  - `lobby.settings by non-host refused; firstTo clamped 1..5`
- [ ] Step 2: FAIL. Step 3: implement (`release_lobby` deferred while a set continues; series match keeps `lobbyId`;
  lobby `matchId` points at the running set game). Step 4: `cargo test -p sc6-core`, `cd server; npm test` green.

### Task 5: Launcher - First to N setting and overlay options

**Files:** Modify `ui/index.html`, `ui/app.js`

- [ ] Step 1: Lobby create form and the lobby screen (host) get a "First to" select (1-5); pad/keyboard/mouse.
- [ ] Step 2: `match.result` -> `S.bridge.send({t:'pb-opts', ...})`; lobby series end -> back to the lobby (existing `goMode`).
- [ ] Step 3: Browser check against the dev server: select visible for host, sends `lobby.settings`.

### Task 6: Bots answer the overlay

**Files:** Modify `tools/bots.js`

- [ ] Step 1: Bot's bridge gets overlay input: after `pb-open`, wait 2-5 s, press `a` on Rematch (80%) or move to Leave (20%).
  Keep a bot's lobby queue behaviour.
- [ ] Step 2: Restart bots; bot-vs-bot lobby set runs to completion in the server log.

### Task 7: Real game

- [ ] Tune `WIN_ANIM_MS` (time from result to the game's result menu, measured).
- [ ] Lobby match vs bot (nobody waiting): overlay after the animation; Rematch; Change character; Leave.
- [ ] Lobby with a waiting bot: only Back to lobby; rotation continues.
- [ ] First to 3 set to completion.
- [ ] Casual matchmade still works. Screenshots to `_lab/afterbattle/`, MODLOG entry.
