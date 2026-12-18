# Anti-aliasing, Screen tab and one-screen Options Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Anti-aliasing choice and a per-screen render scale that apply live; a new Screen tab; Options fits one screen; every launcher dropdown shows ‹ value ›.

**Architecture:** The bridge keeps the graphics state (blur, aa, scale) and writes all of it to `sc6probe_gfx.txt`, one `key value` line each; the mod applies each line when it changes. Render scale is a field of the per-screen HDR profile (`hdr.json`), so it follows the screen like the HDR values. UI: tab move + CSS grid; chevrons by CSS on every `select`, mouse stepping by one delegated handler.

**Tech Stack:** Node bridge (node:test), UE4SS Lua mod, launcher HTML/CSS/JS.

**Spec:** `docs/superpowers/specs/2026-12-18-aa-options-design.md`

## Global Constraints
- Steady TAA = `r.TemporalAASamples 16` + `r.TemporalAACurrentFrameWeight 0.02`; Game default = `8` + `0.04` (sent only to undo our own change). Measured by the owner 2026-12-18 on the 27GL850: less shimmer, no ghosting, 60 fps.
- Render scales: 100 / 125 / 150 / 175 / 200, labels `100%` ... `175%`, `Overkill (200%)` (owner's name). Default 100. `r.ScreenPercentage <n>`.
- Launcher theme, mouse + keyboard + pad, one level back on leave, no regressions. CRLF files stay CRLF (byte-preserving edits).

## Review Focus
- An old `sc6probe_gfx.txt` holding only `blur 0` (written by the previous build) still works.
- `hdr.json` profiles saved before this change (no `scale`) load as 100.
- A screen change during a match must not change the render scale (same rule as HDR: `hdrLive` is skipped in a match).
- Adjust in Practice still lays out the HDR panel beside the game after the panel moved tabs, and Done lands on the Screen tab.
- A dropdown inside other screens (lobby browser, theme editor) still opens, steps and closes with A/B as before.

---

### Task 1: Bridge graphics state and file
**Files:** Modify `bridge/src/agent.js` (`setGameBlur`, new `setGameAa`, new `gfxWrite`, dispatch `game-aa`), `bridge/src/hdr.js` (`cleanProfile` gets `scale`), `bridge/src/hdr-agent.js` (`hdrLive` calls `gfxWrite`). Tests: `bridge/test/gamesettings.test.js`, `bridge/test/hdr.test.js`.
**Interfaces:** Produces `Agent.prototype.setGameAa(mode: 'default'|'steady')`, `Agent.prototype.gfxWrite()` writing `blur <0|1>\naa <default|steady>\nscale <n>\n` with only the keys known so far (blur/aa from launcher messages, scale from `hdrCurrent().profile.scale` when a screen is known); message `{t:'game-aa', mode}`; profile field `scale` (one of the five, else 100).
- [ ] **Step 1: failing tests** - blur test reads lines (`blur 0` present); `'Agent: anti-aliasing is written for the mod (default/steady, others refused)'`; `'cleanProfile: scale kept when one of 100-200, else 100'`; `'Agent: render scale of the chosen screen goes into the graphics file'` (hdrLive with profile scale 150 -> `scale 150`).
- [ ] **Step 2:** `cd bridge && node --test test/gamesettings.test.js test/hdr.test.js` - Expected: FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** same - Expected: PASS; `npm test` all pass.
- [ ] **Step 5:** commit `Graphics: anti-aliasing and render scale in the bridge`.

### Task 2: The mod applies aa and scale
**Files:** Modify `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (the background-blur block becomes a per-line graphics block).
- [ ] **Step 1:** parse lines `blur 0|1`, `aa default|steady`, `scale 100|125|150|175|200`; unknown lines ignored; each key applied only when its value changes; blur and aa "back" values sent only after we changed them; scale always sent on change. Log `gfx: <key> <value>`.
- [ ] **Step 2:** deploy (owner OK), write `aa steady` + `scale 150` - Expected: log lines, no `gfx: error`.
- [ ] **Step 3:** commit `Graphics: the mod applies anti-aliasing and render scale`.

### Task 3: Options layout - Screen tab, Game tab rows, one screen
**Files:** `ui/index.html`, `ui/app.js`, `ui/style.css`. Test: `bridge/test/launcherfix.test.js` (source checks).
- [ ] **Step 1: failing test** `'Options: Screen tab holds screen, resolution, display, v-sync and HDR; Game tab holds anti-aliasing and render scale'`: tab button `data-tab="screen"` after game; panel `data-panel="screen"` contains `#hdr-screen`, `#gfx-res`, `#gfx-mode`, `#gfx-vsync`, `#hdr-opts`; game panel contains `#gfx-aa`, `#gfx-scale` (option text `Overkill (200%)`), `#gfx-quality`; `.options` max-width >= 1000px.
- [ ] **Step 2:** run - Expected: FAIL.
- [ ] **Step 3:** move rows; Apply on both tabs (`#gfx-apply`, `#gfx-apply-screen`, one handler); `#gfx-aa` (`sc6.aa`, sent on change and on connect as `game-aa`); `#gfx-scale` shows/sets `S.hdr.profile.scale` via `hdr-set`; Screen tab hidden when not the launcher; CSS: panel ~1100 px, two-column panels, Screen: settings left, `#hdr-sliders` right; tuning-mode selectors follow the move; Done shows the Screen tab and focuses `#hdr-tune`.
- [ ] **Step 4:** run - Expected: PASS; `npm test`; preview at 1920x1080 and 2560x1440: no scrollbar on each tab.
- [ ] **Step 5:** commit `Options: Screen tab, anti-aliasing and render scale, one screen`.

### Task 4: ‹ value › dropdowns everywhere
**Files:** `ui/style.css`, `ui/app.js` (or `ui/value-edit.js` for the pure step helper). Test: `bridge/test/launcherfix.test.js`.
- [ ] **Step 1: failing test** `'Dropdowns show left and right chevrons and step with a click on a chevron'`: style.css `select` rule has two chevron background images (left and right) and no down arrow (`appearance: none`); value-edit.js exports `stepSelect(sel, dir)` (wraps? no: stops at the ends, returns changed) unit-tested on a fake select; app.js has a `mousedown` handler on `select` that steps when the click is within the chevron zone.
- [ ] **Step 2:** run - Expected: FAIL.
- [ ] **Step 3:** implement; editing state brightens chevrons (`select.editing`).
- [ ] **Step 4:** PASS; `npm test`; preview check of Options and the lobby browser.
- [ ] **Step 5:** commit `Launcher: dropdowns show ‹ value › and step by click`.

### Task 5: Real-game check
- [ ] Launcher restart (owner OK); owner checks Game tab AA + render scale live in Training, Screen tab, Adjust in Practice and Done, pad/keyboard/mouse on the choosers. MODLOG entry.
