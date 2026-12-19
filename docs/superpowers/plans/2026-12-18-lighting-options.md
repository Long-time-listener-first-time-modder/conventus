# Lighting and shadows options - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five lighting switches on a new Options > Lighting tab, all off by default, applied live by the mod and undone exactly.

**Architecture:** The launcher stores each switch and sends it to the bridge; the bridge adds five `key 0|1` lines to `sc6probe_gfx.txt`; a new `light` block in main.lua applies them to the stage's lights and post-process settings, remembering each object's own values (same pattern as the `hdr` module: remembered originals, `NotifyOnNewObject`, one delayed pass).

**Tech Stack:** HTML/CSS/JS launcher, Node bridge (`node --test`), UE4SS Lua.

**Spec:** `docs/superpowers/specs/2026-12-18-lighting-options-design.md`

## Global Constraints
- Every switch is off by default; with all five off the mod changes nothing.
- Off restores the exact earlier values; multiples are always taken from an object's own original value.
- Picture only: no game-state change, nothing in netplay. No repeating object searches during a fight.
- Launcher rows reuse `toggle-row` / `tab` styles; mouse, keyboard, gamepad; each tab fits one screen.
- main.lua is CRLF and `agent.js` has non-UTF-8 bytes: byte-preserving edits only.
- Nothing is pushed or merged. Ask the owner before restarting the game or the launcher.

Keys (file, message, storage): `soft`, `contact`, `distant`, `ambient`, `bounce`.

## Review Focus
1. Turning a switch off in the middle of a fight: the stage looks as it did before (Task 3 step 4).
2. A second stage in the same game run: values come from the new stage's originals, not the last stage's (Task 3 step 4).
3. `soft` off while `contact` stays on (shared light refresh): the other effect survives (Task 3 step 4).
4. Corrupt or unknown saved value in localStorage: counts as off (Task 2 test).
5. A light or volume destroyed by a stage change while remembered: no error, no crash (Task 3: `valid()` before every use).

---

### Task 1: Bridge writes the lighting switches
**Files:** Modify `bridge/src/agent.js` (next to `setGameAa`, `gfxWrite`, `onUi`). Test: `bridge/test/gamesettings.test.js`.

**Interfaces:** Produces UI message `{ t: 'game-light', key, on }`; `Agent.setGameLight(key, on)`; file lines `soft 0|1` ... `bounce 0|1`.

- [ ] **Step 1: failing test** `'Agent: lighting switches are written for the mod (five known keys, booleans only)'`, set up like the anti-aliasing test:
```js
a.setGameAa('steady');
for (const k of ['soft', 'contact', 'distant', 'ambient', 'bounce']) { a.setGameLight(k, true); assert.match(read(), new RegExp(`^${k} 1$`, 'm')); }
assert.match(read(), /^aa steady$/m, 'the other settings stay');
a.setGameLight('soft', 'x'); assert.match(read(), /^soft 1$/m, 'not a boolean: unchanged');
const before = read(); a.setGameLight('constructor', true); a.setGameLight('scale', true); assert.equal(read(), before, 'unknown key: unchanged');
await a.onUi({ t: 'game-light', key: 'soft', on: false }); assert.match(read(), /^soft 0$/m, 'sent from the launcher');
```
- [ ] **Step 2:** `cd bridge && node --test test/gamesettings.test.js` - Expected: FAIL, `setGameLight is not a function`.
- [ ] **Step 3:** implement with an exported `LIGHT_KEYS` array (`includes` check); values live in `this.gfx`; `gfxWrite` adds a line per key that is set.
- [ ] **Step 4:** same command - Expected: PASS.
- [ ] **Step 5:** commit `Lighting: the bridge writes the five switches`.

### Task 2: Options > Lighting tab
**Files:** Modify `ui/index.html`, `ui/app.js`, `ui/style.css`. Test: `bridge/test/launcherfix.test.js`.

**Interfaces:** Consumes `{ t: 'game-light', key, on }`. Produces checkboxes `#lit-soft` ... `#lit-bounce`; storage `sc6.light.<key>` = `'1'` when on.

- [ ] **Step 1: failing test** `'Options > Lighting: five switches, all off by default, sent on change and on connect'`:
  - first four tabs are `game, screen, lighting, launcher` (update the existing Screen-tab test from its three-tab check);
  - the `data-panel="lighting"` panel has the five ids, each a `toggle-row` with a `<small>`, and none has `checked`;
  - app.js has `const gameLight = k => localStorage.getItem('sc6.light.' + k) === '1'` (anything else is off);
  - the on-connect block (slice as in the blur test) sends `t: 'game-light'` for every key;
  - the Lighting tab button is hidden when not the launcher, like the Screen tab.
- [ ] **Step 2:** `node --test test/launcherfix.test.js` - Expected: FAIL.
- [ ] **Step 3:** implement. Names and small text exactly as in the spec table. Hint: `Every switch is off in the original game. They apply at once; if the frame rate drops, turn them off one by one.` Panel uses the Game tab's layout rules.
- [ ] **Step 4:** test PASS; `npm test` all pass; browser preview at 1920x1080 and 2560x1440: no scrollbar, up/down moves through the rows, left/right between tabs, Space / A toggles, B / Esc goes to the tab then the menu, legend matches.
- [ ] **Step 5:** commit `Options: Lighting tab`.

### Task 3: The mod applies and undoes them
**Files:** Modify `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (new block after the `GFX` block; the GFX reader ignores the new keys).

**Interfaces:** Consumes the file lines of Task 1, `hdrConsole`, `readAll`, `gameLoop`, `valid`, `log`.

| Key | Console (set / read first, put back when off) | Object values |
|---|---|---|
| soft | `r.Shadow.FilterMethod 1` | light `LightSourceAngle` = 1.5 |
| contact | `r.ContactShadows 1` | light `ContactShadowLength` = 0.0105 |
| distant | `r.Shadow.RadiusThreshold 0.005`; `r.Shadow.CSM.MaxCascades 4`, `r.Shadow.MaxResolution 4096` and `r.Shadow.MaxCSMResolution 4096`, each only if lower | light `DynamicShadowDistanceStationaryLight` = 20000, `DynamicShadowCascades` = 4 (neither ever lowered) |
| ambient | - | post-process `AmbientOcclusionIntensity` = min(1, own x 1.43), `AmbientOcclusionRadius` = own x 1.33 |
| bounce | - | post-process `IndirectLightingIntensity` = own x 1.25 |

- [ ] **Step 1:** write the block:
  - lights = live `DirectionalLightComponent` with `CastShadows`; post-process = live `PostProcessVolume.Settings` and `CameraComponent.PostProcessSettings`; `Default__` objects skipped;
  - originals kept per object full name: each property and, for post-process, its `bOverride_` flag; recorded once, before the first write; dropped for objects that are no longer valid;
  - a pass computes every property from the original plus the switches that are on, writes only what differs, and calls `SetVisibility(false, false)` then `(true, false)` on a light only when one of its values changed and it was visible;
  - a post-process object whose own flag is off and whose key is on uses its current value as "own" and sets the flag; off puts value and flag back;
  - console values read with `GetConsoleVariableFloatValue` / `GetConsoleVariableIntValue` before the first change;
  - the file is read every second; a pass runs when a key changes, and once 2 s after a new `DirectionalLightComponent` or `PostProcessVolume` appears while a switch is on (`NotifyOnNewObject`, as in the hdr module). No other searches;
  - log `light: soft on contact off ... - N lights, M post-process` per pass, `light: error ...` on failure; everything in `pcall`.
- [ ] **Step 2:** review the block against Review Focus 1-5; check `local` count (Lua allows 200 per function: wrap the block in `do ... end`).
- [ ] **Step 3:** ask the owner, then close the game, deploy main.lua without the test hooks, and check `Engine.ini` has no `r.LightPropagationVolume` line. Expected in UE4SS.log: `probe loaded`, no `light: error`.
- [ ] **Step 4:** Practice, a temporary log line printing each written value: each key on and off by editing the file; `soft` off with `contact` on; a second stage. Expected: after off, the logged values equal the originals; the second stage's originals are its own. Remove the temporary line.
- [ ] **Step 5:** commit `Lighting: the mod applies and undoes the five switches`.

### Task 4: Real-game check with the owner
- [ ] **Step 1:** ask the owner, restart the launcher.
- [ ] **Step 2:** owner checks: all off = the base game's picture; each switch on and off; all on at 60 fps; a night or indoor stage and two more; game restart keeps the choice; mouse, keyboard and pad on the tab.
- [ ] **Step 3:** sc6hook.log `devices:` lines since the filter went in: pointless notices kept, real changes passed. Ask whether the idle stutter came back.
- [ ] **Step 4:** MODLOG entries: lighting options; pad warm-up and device filter. Commit `MODLOG: lighting options, pad warm-up, device filter (real game)`.
