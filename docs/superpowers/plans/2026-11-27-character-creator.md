# Character creator menu item Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The launcher's **Character creator** menu item opens SOULCALIBUR VI's own Character Creation by a scene switch and comes back when the player returns to the game's main menu.

**Architecture:** Mirror the existing Practice → Training flow. UI sends `{t:'creation'}` → bridge `openCreation()` writes `sc6probe_creation.txt` → mod calls the existing generic `sc6hook_direct_scene` with tag `creation` (the DLL takes any tag via `directCallFile(tag)`, no DLL change) → bridge tracks scene state `creation`, shows the game window, sends `{t:'creation',state:'open'|'ended'}`.

**Tech Stack:** Node (bridge, `node --test`), plain JS/HTML/CSS (ui), UE4SS Lua (mod).

**Spec:** `docs/superpowers/specs/2026-11-27-character-creator-design.md`

## Global Constraints
- Base branch `master`. Commit only when the user asks; never push.
- Launcher theme: crimson moon, white lettering with gold outline/glow, gold-cornered panels (`.frame`), controller directions match the screen.
- Never touch official online scenes; only the `mainmenu --"creation"--> creation` transition.
- Button subtitle exactly: `Make and edit fighters in the game's own creator.`
- Panel text exactly: `Character Creation is open in the game. Go back to the game's main menu to return here.`

## Review Focus
- Creator's own test battle (`creation_battle` scene): must still count as `creation`, not end the mode or trigger the post-battle/"left the battle" logic. Test: scene `CreationBattleScene_C_0` keeps state `creation` and no `ended` is sent (Task 1).
- Game closed while in Creation: launcher must come back (`ended`), not hang. Test in Task 1.
- Pressing Character creator while a match search or Training is active: bridge refuses unless state is `ready` (existing `openTraining` check). Test in Task 1.
- Game never reaches Creation: timeout error toast, request file removed. Test in Task 1 with a short `startTimeoutMs`.
- Silent portrait capture / `trainingMode` must not treat `creation` state as `busy` (window flip). Covered by the state mapping test.

---

### Task 1: Bridge creation mode

**Files:**
- Modify: `bridge/src/agent.js` (`stateForScene` ~l.133; poll block ~l.276-294; message switch ~l.466; new method after `openTraining` ~l.490)
- Test: `bridge/test/launcher.test.js` (next to the Practice tests ~l.246)

**Interfaces:**
- Produces: UI message in `{t:'creation'}`; UI messages out `{t:'creation', state:'open'}`, `{t:'creation', state:'ended'}`, `{t:'game', state:'creation'}`; file `sc6probe_creation.txt` containing `creation\n`; `stateForScene(scene) -> 'creation'` for `/^Creation\w*Scene_C/`.

- [ ] **Step 1: Write the failing tests** (use the existing `setup()` helper, `s.scene`, `s.file`, `s.ui.until`, `s.proc`)

```js
test('character creator: trigger, window shown in Creation, test battle stays in Creation, back at the main menu', async () => {
  // MainMenuScene_C_0 -> ready; send {t:'creation'}; until s.file('sc6probe_creation.txt') === 'creation\n' (trimmed ok)
  // s.scene('CreationScene_C_0') -> until {t:'creation',state:'open'}; assert s.file('sc6hook_window.txt') === 'show'
  // s.scene('CreationBattleScene_C_0') -> until {t:'game',state:'creation'}; assert no {t:'creation',state:'ended'} in inbox
  // s.scene('MainMenuScene_C_1') -> until {t:'creation',state:'ended'}; assert window file === 'hide'
});
test('character creator needs the game on its main menu', ...)   // proc null -> error /not running|main menu/, no request file
test('character creator: game closed while open ends the mode', ...) // open, then s.proc.value = null -> {t:'creation',state:'ended'}
test('character creator: timeout when the game never opens Creation', ...) // short startTimeoutMs; error text /Character Creation/; request file removed
test('stateForScene maps creation scenes', () => {
  assert.equal(stateForScene('CreationScene_C_0'), 'creation');
  assert.equal(stateForScene('CreationBattleScene_C_2'), 'creation');
});
```

- [ ] **Step 2: Run** `cd bridge && npm test` — Expected: the new tests FAIL (unknown message / state `busy`).

- [ ] **Step 3: Implement**
  - `stateForScene`: add `if (/^Creation\w*Scene_C/.test(scene)) return 'creation';` before the `busy` fallback.
  - `this.creationMode` alongside `this.trainingMode`, with `openCreation()` a copy of `openTraining()` (same `ready` check and messages adapted; file `sc6probe_creation.txt`; timeout error `The game did not open Character Creation. Check that SOULCALIBUR VI is on its main menu, then try again.`; log `bridge: opening the game's Character Creation`). No `capturePortraits()` call.
  - Poll: `creationMode && state==='creation' && !open` → open, `setWindow('show')`, send open; `open && state==='ready'` → null, `setWindow('hide')`, send ended, log `bridge: Character Creation closed - back to the launcher`; `open && state==='missing'` → null, send ended.
  - Add `!this.creationMode` to the hide-at-ready condition (~l.273) and the restart condition (~l.302).
  - Message switch: `if (msg.t === 'creation') return this.openCreation();`

- [ ] **Step 4: Run** `cd bridge && npm test` — Expected: all PASS (old tests included).

- [ ] **Step 5: Commit** (only if the user asked) `feat(bridge): Character creator opens the game's Character Creation`

### Task 2: Mod scene switch to `creation`

**Files:**
- Modify: `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (~l.605-607 comment/local; ~l.699-710 request read; ~l.783-787 ChangeScene call; ~l.790-795 done check)

**Interfaces:**
- Consumes: `sc6probe_creation.txt` (Task 1); existing `directCall("sc6hook_direct_scene", tag)`.

- [ ] **Step 1:** Replace `directTraining` (boolean) with `directMode` = `"training"` | `"creation"` | nil. Read `sc6probe_creation.txt` like the training file (remove it, set `directMode = "creation"`); log `direct: creation request on <scene> - opening Character Creation`.
- [ ] **Step 2:** ChangeScene call and its log use `directMode or "versus"` as the tag.
- [ ] **Step 3:** Done check: `directMode == "creation" and name:find("^CreationScene_C")` → `directMode, directDone = nil, true`, log `direct: Character Creation open`. Training check becomes `directMode == "training"`.
- [ ] **Step 4: Verify** No Lua test harness exists: `luac -p` if available, else covered by Task 4. Grep that no `directTraining` remains.
- [ ] **Step 5: Commit** (only if asked) `feat(mod): open Character Creation on request`

### Task 3: Launcher UI

**Files:**
- Modify: `ui/index.html` (l.91 button; new screen section after `screen-casual`), `ui/app.js` (next to `openTraining` ~l.862; message handler ~l.668; labels ~l.770; `gameProblem` ~l.778)

**Interfaces:**
- Consumes: Task 1 messages.

- [ ] **Step 1:** Button: remove `is-soon`, `disabled`, `aria-disabled`; add `id="creator-btn"`; subtitle per Global Constraints.
- [ ] **Step 2:** Screen `<section class="screen" id="screen-creation" hidden>` with a `.frame` panel holding `<h2>Character creator</h2>` and the panel text; no buttons (the player is in the game).
- [ ] **Step 3:** `openCreator()` mirrors `openTraining()` (same guards; sends `{t:'creation'}`; toast `Opening Character Creation in the game…`); `$('#creator-btn').onclick = openCreator`.
- [ ] **Step 4:** Message handler: `creation` open → `go('creation')`; ended → `go('home')`, toast `Back from Character Creation.` Labels: `creation: 'Game: Character Creation'`; `gameProblem` for `S.game === 'creation'`: `Character Creation is open in the game. Go back to the game's main menu first.`
- [ ] **Step 5: Verify** Open the launcher UI against the fake game (`npm run launcher` per the project's dev setup) and screenshot the home menu: button active, theme intact; with a fake `{t:'creation',state:'open'}` the panel shows in the gold-cornered frame; controller up/down still reaches the button.
- [ ] **Step 6: Commit** (only if asked) `feat(launcher): Character creator menu item`

### Task 4: Real-game check

- [ ] **Step 1:** Deploy the mod script to the game's UE4SS mod folder as the project normally does; start the launcher.
- [ ] **Step 2:** Main menu → Character creator. Expected: game window forward in Character Creation; mod log `direct: Character Creation open`; bridge log `opening the game's Character Creation`.
- [ ] **Step 3:** In Creation, start its test battle once; note the real scene name in MODLOG.md; confirm the launcher stays on the Creation panel.
- [ ] **Step 4:** Back to the game's main menu. Expected: game hides, launcher home + toast; then Casual → Practice still opens Training (regression).
- [ ] **Step 5:** Add a dated MODLOG.md entry with what was measured.
