# Post-battle overlay + connection HUD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After each launcher match, our in-game overlay (Rematch / Stage Select / Character Select / Return to Search / OK, 30 s countdown) replaces the game's after-battle menu; during fights a bottom-centre HUD shows ping, connection types, bars and rollback frames.

**Architecture:** The bridge owns all post-battle logic as a pure, unit-tested state machine (`PostBattle`) and sends the DLL a ready-to-draw *view* (JSON) over the existing bridge<->DLL UDP socket. The DLL draws views and the HUD in a click-through, never-focused layered window over the game, reads the real controller for the overlay and blanks the game's XInput while the overlay is up. Rematch = the mod calls the battle scene's own in-place restart; stage/character changes = the server starts a new series match and the bridge reloads via the proven direct start.

**Tech Stack:** Node (bridge, server, `node --test`), Lua (UE4SS mod), C/MSVC (sc6hook.dll, Win32 GDI layered window), vanilla JS UI.

**Spec:** `docs/superpowers/specs/2026-11-26-post-battle-overlay-design.md`

## Global Constraints
- Offline Versus scenes only; never touch Bandai Namco official online.
- No downloads (no UI libraries) without the user's OK: the overlay uses Win32 GDI only.
- Countdown: 30 s from overlay open, one countdown for everything, last 10 s highlighted.
- Bars: 4 if ping < 60 ms, 3 < 100, 2 < 150, else 1; minus one (min 1) while packet loss was seen in the last 2 s.
- Rollback shown = average frames rolled back per second over the last 1 s.
- Ranked: series rounds 0-2 rated, later friendly (existing `RANKED_RATED_ROUNDS = 3`).
- The game's own result menu must never open in a launcher match.
- Commit only when the user asks; no push. Deploy main.lua by copying to the mod folder (`DEFAULT_MOD_DIR` in agent.js).

## Review Focus
1. Both players act at the same instant (both open Stage Select; both press OK while one changes a pick) -> one agreed outcome on both PCs.
2. Peer link lost or the opponent's game closes while the overlay or a picker is open -> both end at match search, nobody stuck.
3. Countdown expiry racing a both-Rematch -> exactly one outcome (rematch or search), same on both PCs.
4. Exclusive-fullscreen game (`FullscreenMode=0`) -> the layered window cannot show: launcher must warn, not silently fail.
5. Controller presses during the overlay never reach the game (its result menu stays closed), and the game gets input back the moment a fight starts.

---

### Task 1: Clean out the spike and the game-menu rematch path; real restart trigger in the mod

**Files:**
- Modify: `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (spike block after the rematch hooks; LoadAsset fallback in `findProfileFor`; NotifyOnNewObject spike logger; `onResultCommand` + `OnRequestInputCommand`/`OpenResultMenu`/`CloseResultMenu` hooks)
- Delete: `tools/spike_chars.py`
- Rename + trim: `tools/spike_restart.py` -> `tools/restart_check.py` (writes `seed=…` to the new trigger, 3 restarts netplay off + 2 with GGPO re-armed, exits 0 only if every restart logs `restart: OnRestart` and no crash)

**Interfaces:**
- Produces: mod trigger file `sc6probe_restart.txt` containing `seed=<int32>`; the mod sets `BattleRule.RandomSeed` to it, keeps it applied until the new battle (existing `rematchPending` loop, kind `same`), calls `VersusBattleScene_C:RequestRestartBattle()`, and logs `restart: OnRestart` from the existing hook. The bridge no longer reads `sc6probe_rematch_pick.txt`.

- [ ] Step 1: Remove the spike code and the menu-pick code listed above; keep `readRematch`, `applyRematchSeed`, the 100 ms seed loop, the dirty flag, and the `RequestRestartBattle/OnReadyToRematchStart/OnRestart` seed hooks.
- [ ] Step 2: Add the `sc6probe_restart.txt` loop (250 ms, delete file first, only in `VersusBattleScene*`, log `restart: requested seed=N` / `restart: FAILED <err>`).
- [ ] Step 3: Run `python tools/luacheck_strings.py game/ue4ss/SC6NetplayProbe/Scripts/main.lua`. Expected: no unterminated strings.
- [ ] Step 4: Deploy main.lua; run `python tools/restart_check.py`. Expected: exit 0, each restart `OnRestart` within 5 s.

### Task 2: Server - rematch with a changed setup

**Files:** Modify `server/src/hub.js` (`on_match_rematch`, `_rematchedMsg`); Test `server/test/hub.test.js`

**Interfaces:**
- Consumes: existing `match.rematch {matchId, kind}`.
- Produces: `match.rematch {matchId, kind:'same'|'change', setup?:{stage:string, picks:{[playerId]:charId}}}`. Both players must send the same kind and (for change) deep-equal setups, else `_rematchOff(m,'mismatch')`. New match: `stage`/`picks` from setup for `change`. `match.rematched` gains `kind`, `stage`, `picks`, `seed`, `side` per player (enough for the launcher to build a bridge `start` message, same fields as `match.start`).

- [ ] Step 1: Tests: `rematch change: new match uses the agreed stage and picks`; `rematch change: different setups -> rematch_off mismatch`; `rematch same vs change -> mismatch`; `rematched carries kind, stage, picks, seed, side`.
- [ ] Step 2: `cd server && npm test` -> the 4 new tests FAIL.
- [ ] Step 3: Implement. Validate `setup.stage` against `/^STG\d{3}(_[A-Z])*$/` and picks against the existing character id check used by `on_match_pick`.
- [ ] Step 4: `cd server && npm test` -> all pass.

### Task 3: Bridge - `PostBattle` state machine (pure)

**Files:** Create `bridge/src/postbattle.js`, `bridge/src/roster.js`; Test `bridge/test/postbattle.test.js`

`roster.js` exports `STAGES` (the 24 regular codes from `GetStageCodes()`: STG001 STG002 STG003 STG004 STG005 STG006 STG008 STG009 STG010 STG011 STG012 STG013 STG014 STG011_R STG006_R STG015 STG015_R STG016 STG017 STG018 STG001_V STG011_R_V STG006_V STG017_V, each with its English stage name) and `FIGHTERS` (the server's character ids with display names, the same list the launcher's character picker uses). Fighters "on both PCs": each bridge sends its `FIGHTERS` ids in the link hello; the picker shows the intersection (DLC ownership beyond what the launcher already knows is out of scope - ruling if it matters).

**Interfaces:**
- Produces:
  ```js
  export class PostBattle {
    constructor({ side, now, stage, chars:{me, opp}, stages:[{code,name}], fighters:[{id,name}], won:bool, rated:bool })
    input(btn)        // 'up'|'down'|'left'|'right'|'a'|'b' from the local controller
    peer(msg)         // {t:'pb', a:'rematch'|'stage-open'|'stage'|'char'|'ready'|'unready'|'search', v?, ts}
    tick(now)
    // each returns { toPeer:[msg], view:object|null, done:null|{result:'rematch'|'change'|'search', setup?, reason?} }
  }
  ```
  Rules (from the spec): Rematch needs both; OK = ready, both ready -> `rematch` if nothing changed else `change`; any stage/char change clears both readies; Stage Select owner = first `stage-open` by `ts`, tie -> side 1, the other sees "Opponent is choosing the stage" and cannot open it; deadline = open + 30 000 ms, expiry -> `search` reason `timeout`; local or peer `search` -> `search`; outcome decided once (later events ignored). `view` = `{title, timer, timerHot, items:[{label, sel, dim, mark}], lines:[string]}` for the DLL to draw verbatim.

- [ ] Step 1: Tests, one per rule above plus Review Focus 1 and 3: `both rematch -> rematch`, `ok with no change -> rematch`, `change clears ready`, `stage open race by ts`, `stage open tie -> side 1`, `opponent picker blocks local open`, `timeout -> search`, `peer search -> search`, `timeout after both rematch decided -> stays rematch`, `view shows timer 30..0 and hot under 10`.
- [ ] Step 2: `cd bridge && node --test test/postbattle.test.js` -> FAIL (module missing).
- [ ] Step 3: Implement.
- [ ] Step 4: Same command -> all pass.

### Task 4: Bridge wiring - DLL packets, peer messages, outcomes; connection type

**Files:** Modify `bridge/src/agent.js`; Test `bridge/test/launcher.test.js`

**Interfaces:**
- Consumes: `PostBattle` (Task 3); restart trigger (Task 1); server fields (Task 2, via UI messages).
- Produces (DLL protocol, `'S' '6' 1 type`):
  - type 3 PAD (DLL->bridge): `u8 btn` (1 up, 2 down, 3 left, 4 right, 5 A, 6 B).
  - type 4 VIEW (bridge->DLL): UTF-8 JSON view, empty body = hide overlay. Re-sent every 250 ms while open (UDP loss).
  - type 5 HUD (bridge->DLL): UTF-8 JSON `{me:'Wired'|'Wi-Fi'|'?', opp:...}`; sent at link and every 2 s while linked.
- Produces (UI): `{t:'pb-done', result, setup?, reason?}` and `{t:'pb-open'}`.
- Consumes (UI): `{t:'start', ...}` for `change` (reload) as for a fresh match.
- Behaviour: `toMenu(m)` now creates `PostBattle` instead of waiting for a game-menu pick; `rematch` -> UI sends `match.rematch same`, on `rematch-go` the bridge arms GGPO (existing `localPick` arming, frame-0 wait) and writes `sc6probe_restart.txt seed=…`; `change` -> UI sends `match.rematch change`; on `match.rematched kind:'change'` UI sends `start` -> bridge writes the back-to-menu file then runs the normal direct start; `search` -> `seriesEnd(who, reason)`, peer told. Connection type: once at startup via PowerShell `Get-NetAdapter -Physical | ? Status -eq 'Up'` (Wi-Fi if `PhysicalMediaType` matches `802.11|Wireless`), sent to the peer in the link hello as `ctype`.

- [ ] Step 1: Tests: `result opens the overlay (VIEW sent to the DLL)`, `PAD a on Rematch + peer rematch -> pb-done rematch`, `rematch-go writes restart trigger with the agreed seed`, `search sends leave to peer and series-end to UI`, `peer link lost while overlay open -> series-end`, `game closed while overlay open -> series-end`, `HUD packet carries both connection types`.
- [ ] Step 2: `cd bridge && npm test` -> new tests FAIL.
- [ ] Step 3: Implement; remove the pick-file poller and `random`/`setup` handling.
- [ ] Step 4: `cd bridge && npm test` -> all pass.

### Task 5: UI - follow the overlay outcomes

**Files:** Modify `ui/app.js`

**Interfaces:** Consumes `pb-open`, `pb-done` (Task 4), `match.rematched` fields (Task 2).

- [ ] Step 1: On `pb-open`: status "Choose in the game: Rematch, Stage, Characters, or Return to Search."; no launcher buttons.
- [ ] Step 2: On `pb-done`: `rematch` -> `send match.rematch same`; `change` -> `send match.rematch change` with the setup; `search` -> `endSeries` -> match search screen of the same mode (queue screen, not the mode menu), toast with reason (`timeout`: "Time ran out", opponent: "Your opponent returned to search").
- [ ] Step 3: On `match.rematched` `kind:'change'`: send the bridge a `start` built from the message (same shape as for `match.start`).
- [ ] Step 4: Remove texts that point at the game's menu. Run `cd bridge && npm test` (UI served by bridge tests) -> pass.

### Task 6: DLL - overlay window, controller capture, HUD

**Files:** Create `hook/overlay.inc.c`; Modify `hook/sc6hook.c` (include, packet types 3-5 receive/send), `hook/autopad.inc.c` (`xget_hook` blanks pads 0-1 while `g_ov_capture`), `hook/ggposess.inc.c` (expose ping, rollback-frames/s, loss flag to overlay); Create `hook/test_overlay.c`; Modify `hook/build.bat`.

**Interfaces:**
- Consumes: VIEW / HUD packets (Task 4).
- Produces: PAD packets; `g_ov_capture` (1 while a view is shown).
- Window: own thread; `WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_TOPMOST|WS_EX_NOACTIVATE|WS_EX_TOOLWINDOW`, popup, tracks the game window's client rect every 100 ms, `UpdateLayeredWindow` from a 32-bit DIB drawn with GDI (text via `DrawTextW`, panels via `FillRect` + alpha fix-up). Hidden whenever the game window is hidden (launcher `sc6hook_window.txt hide`).
- Controller: overlay thread polls the real `XInputGetState(0)` at 60 Hz, edge-detects d-pad/left stick (repeat 180 ms) and A/B, sends PAD. While `g_ov_capture`, `xget_hook` returns zeroed state for pads 0-1 to the game.
- HUD: drawn bottom-centre while a GGPO session is running and no view is shown: bars, `NN ms`, `Wired / Wi-Fi`, `Rollback x.x` (Global Constraints values).
- At DLL start: read `GameUserSettings.ini` `FullscreenMode`; if 0, log `overlay: exclusive fullscreen - overlay cannot show` and send a type 6 WARN packet (bridge logs it and the UI shows it).

- [ ] Step 1: `test_overlay.c`: stand-alone exe that creates a dummy 1280x720 "game" window, feeds a fixed VIEW and HUD, and saves a screenshot of the layered window to `hook/out/test_overlay.png` after 1 s; exits 0.
- [ ] Step 2: `hook\build.bat` -> builds; `hook\out\test_overlay.exe` -> FAIL (overlay.inc.c missing) before Step 3.
- [ ] Step 3: Implement overlay.inc.c and the packet/xinput/ggpo hooks.
- [ ] Step 4: `hook\build.bat` -> `BUILD OK`; `hook\out\test_overlay.exe` -> exit 0; open the PNG: title, timer, five items, HUD bars visible.

### Task 7: Live verification, cleanup, docs

**Files:** Modify `tools/two_launchers.js` (`--overlay` mode replacing `--rematch`: the harness plays B's choices by sending its bridge peer `pb` messages and A's by PAD packets), `MODLOG.md`, the spec (status), delete `docs/superpowers/specs/2026-11-25-in-game-rematch-design.md` content -> one line "superseded by 2026-11-26-post-battle-overlay-design.md".

- [ ] Step 1: Deploy DLL + main.lua. Run `node tools/two_launchers.js --overlay --mode ranked`. Expected in its summary: 5 rematches with A first and 5 with B first all `OnRestart` + new GGPO session, no lockup; round 4+ `friendly`; one stage change lands on the picked stage (screenshot); one character change shows both new fighters and names (screenshot); timer expiry -> both at match search; Return to Search from B -> both at search; game's result menu never logged open; HUD visible in fight screenshots.
- [ ] Step 2: On a lockup, stop and use superpowers:systematic-debugging (hook log + UE4SS log of both rounds) before any fix.
- [ ] Step 3: `cd server && npm test`, `cd bridge && npm test` -> all pass. MODLOG entry; ask the user before committing.
