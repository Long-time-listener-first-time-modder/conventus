# Background Blur Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Background blur" toggle in Options > Game that turns the fight backgrounds' depth-of-field blur off or on, live, saved on this PC.

**Architecture:** Launcher toggle (localStorage `sc6.bgBlur`) -> bridge message `game-blur` -> `<mod>/sc6probe_gfx.txt` -> main.lua applies it in the running game (engine switch or far-blur size on the game's post-process/camera settings, picked by Task 1).

**Tech Stack:** launcher HTML/JS (ui/), Node bridge (bridge/src, node:test), UE4SS Lua mod (game/ue4ss/SC6NetplayProbe/Scripts/main.lua).

**Spec:** `docs/superpowers/specs/2026-12-18-background-blur-design.md`

## Global Constraints

- Branch `hdr-output` (worktree `G:\17 Claude Code\sc6-netplay-hdr`); nothing pushed or merged without the owner.
- Default on = the game's look today; no file = the game's own look.
- Live: no game restart, ever, for this toggle. Picture-only: never touches game state or netplay.
- Close-up blur (cutscenes, win poses) is not changed. `r.DepthOfFieldQuality 0` is not used.
- UI fits the launcher theme (CLAUDE.md): reuse the existing `toggle-row` style of "HDR output"; mouse, keyboard, pad.
- Keep each file's line endings (CRLF files stay CRLF: challenger line-endings test).
- Real-game results go to MODLOG.md (append only). Launcher restarts and DLL deploys only with the owner's OK.

## Review Focus

- Mod loads with the file missing or malformed (`blur`, `blur 2`, empty): the game's own look, no error spam.
- Toggle changed while no game runs: the file holds the value; the next game start applies it.
- Stage load after the toggle (approach 2): new post-process volumes/cameras also lose far blur.
- Toggle on again: far blur returns to each object's own value, not a guessed default.
- Launcher opened with the game already running: the saved value reaches the game without touching the toggle.

---

### Task 1: Pick the method in the real game

**Files:** none committed (throwaway Lua lines in the deployed main.lua only, restored after).

- [ ] **Step 1:** With the owner in Practice on a stage with visible background blur, run `r.DepthOfField.FarBlur 0` through the mod console (a temporary `sc6probe_spike.txt` reader calling `hdrConsole`), then `1`.
Expected: owner sees the background sharpen and blur again -> method **cvar**. No change -> Step 2.
- [ ] **Step 2 (only if Step 1 showed nothing):** temporary Lua sets `DepthOfFieldFarBlurSize = 0` and `bOverride_DepthOfFieldFarBlurSize = true` on every `PostProcessVolume.Settings` and `CameraComponent.PostProcessSettings` (same walk as the HDR grade), then restores the saved values.
Expected: owner sees the change -> method **settings**. Neither works -> stop and ask the owner.
- [ ] **Step 3:** Restore the branch main.lua in the game; ledger `Task 1: Ruling: method <cvar|settings> - <what the owner saw>`.

### Task 2: Bridge writes the blur file

**Files:** Modify `bridge/src/agent.js` (message dispatch next to `game-volume`, method next to `setGameVolume`). Test: `bridge/test/gamesettings.test.js`.

**Interfaces:** Produces `Agent.prototype.setGameBlur(on: boolean): void` writing `<modDir>/sc6probe_gfx.txt` = `"blur 1\n"` | `"blur 0\n"` (atomic); message `{ t: 'game-blur', on: boolean }`.

- [ ] **Step 1: failing test** `'Agent: background blur is written for the mod (blur 1 / blur 0, non-booleans refused)'`: `setGameBlur(false)` -> file `blur 0\n`; `setGameBlur(true)` -> `blur 1\n`; `setGameBlur('x')` -> unchanged `blur 1\n`; `handleMessage`-path: `{t:'game-blur', on:false}` dispatched -> `blur 0\n`.
- [ ] **Step 2:** `cd bridge && node --test test/gamesettings.test.js` - Expected: FAIL (setGameBlur not a function).
- [ ] **Step 3:** implement `setGameBlur` (refuse non-boolean; log on write error like `setGameVolume`) and the dispatch line.
- [ ] **Step 4:** same command - Expected: PASS; then `npm test` - Expected: all pass.
- [ ] **Step 5:** commit `Background blur: bridge writes sc6probe_gfx.txt`.

### Task 3: The mod applies it

**Files:** Modify `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (new block after the HDR block, its own `gameLoop(1000, ...)`).

**Interfaces:** Consumes `sc6probe_gfx.txt` from Task 2; `hdrConsole` (cvar method) or the HDR block's object walk pattern (settings method).

- [ ] **Step 1:** Parse: exactly `blur 0` or `blur 1` (trimmed); anything else or no file = do nothing (the game's own look); apply only when the text changes (cvar) or also on new PostProcessVolume/CameraComponent objects (settings, via `NotifyOnNewObject`, saving each object's own far-blur value to restore on `blur 1`). Log once per change: `gfx: background blur off (cvar)` / `on`.
- [ ] **Step 2:** `luac -p` is not available: check by deploying to the game (owner OK) and reading `UE4SS.log` for `gfx:` and no `error`.
Expected: `gfx: background blur off (<method>)` after writing `blur 0`; owner sees it.
- [ ] **Step 3:** commit `Background blur: the mod applies it live`.

### Task 4: Launcher toggle

**Files:** Modify `ui/index.html` (row after V-Sync, line ~199), `ui/app.js` (next to `gameVolume`, and the bridge `onopen` send at ~1416). Test: `bridge/test/launcherfix.test.js` (source-text checks, as that file does).

- [ ] **Step 1: failing test** `'Options > Game: Background blur toggle, saved in sc6.bgBlur, sent on change and on connect'`: index.html has `<label class="toggle-row"><input type="checkbox" class="toggle" id="gfx-blur">` with text `Background blur`; app.js reads `localStorage.getItem('sc6.bgBlur')` defaulting to on, and sends `{ t: 'game-blur'` both in the `ws.onopen` block and in the `#gfx-blur` change handler.
- [ ] **Step 2:** run that test file - Expected: FAIL.
- [ ] **Step 3:** row copy: `Background blur` + `<small>The soft focus behind the fighters. Off makes the stage sharp.</small>`; `const bgBlur = () => localStorage.getItem('sc6.bgBlur') !== '0'`; render with the other game options; `onchange` stores `'1'|'0'` and sends. The row joins the existing Options focus order (pad/keyboard) and pad-hints legend as the other toggle rows do.
- [ ] **Step 4:** same test - Expected: PASS; `npm test` - Expected: all pass.
- [ ] **Step 5:** commit `Background blur: Options > Game toggle`.

### Task 5: Real-game check

- [ ] **Step 1:** owner OK -> restart the launcher (and deploy main.lua with the game closed). In Practice: toggle off / on with mouse, keyboard and pad; change stage; restart the launcher with the game running.
Expected: background sharp when off, blurred when on, across stage loads; value kept after restart; close-ups unchanged.
- [ ] **Step 2:** MODLOG entry; commit `MODLOG: background blur toggle (real game)`.
