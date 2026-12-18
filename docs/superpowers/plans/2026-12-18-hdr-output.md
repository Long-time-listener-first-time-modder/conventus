# HDR Output Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The engine's own HDR in borderless, switched and tuned per screen from the launcher, plus a choice of the screen the game runs on.

**Architecture:** The hook DLL reports the PC's screens (`sc6hook_screens.txt`) and places the game window on the chosen
one (`sc6hook_screen.txt`). The bridge (`bridge/src/hdr.js`) keeps per-screen profiles, edits the game's Engine.ini
before a start, and writes the live file `sc6probe_hdr.txt`; the mod (`Scripts/hdr.lua`) applies output device, HUD
level, resolution and colour grade at runtime. The launcher shows the HDR section and a tuning panel beside the game.

**Tech Stack:** C (MSVC, `/W4`), Node ES modules + `node:test`, UE4SS Lua, plain ES-module UI.

**Spec:** `docs/superpowers/specs/2026-12-18-hdr-output-design.md` (evidence: MODLOG 2026-12-18 entries; spike code in
`_lab/hdr-spike/`, not in git: `main.lua` = the working grade code, `hdr.ps1` = the DisplayConfig calls).

## Global Constraints

- HDR off (default) = the game's Engine.ini, GameUserSettings.ini and every behaviour exactly as today. No regressions on master.
- Engine.ini keys, only these, in `[SystemSettings]`: `r.HDR.EnableHDROutput=1`, `r.HDR.Display.ColorGamut=0`, `r.HDR.UI.CompositeMode=1`.
- Runtime output device: 5 (curve 1000) or 6 (curve 2000), always set by first setting 3 and then the wanted value.
- Defaults by peak: below 800 nits `{curve:1000, sat:1.24, con:0.89, gamma:0.99, gain:1.26, hi:0.97, sh:1.02, hud:2.05}`;
  800 and above `{curve:2000, sat:1.00, con:1.02, gamma:1.04, gain:1.79, hi:1.12, sh:0.99, hud:2.45}`.
- Slider ranges: sat 0.5-1.6, con 0.5-1.5, gamma 0.6-1.6, gain 0.5-2, hi 0.5-2.5, sh 0.5-2, hud 0.5-4 (step 0.01, hud 0.05).
- Borderless only; never exclusive fullscreen; never touch Windows display settings or ReShade.
- Launcher UI: the launcher's look (crimson moon, gold-outlined white text); mouse, keyboard and gamepad (`value-edit.js`, `spatial-nav.js`).
- C: `/W4` clean, feature in an `*.inc.c` with its own `test_*.c` added to `hook/build.bat`. JS: header comment per file.
- The `training-room` branch also edits `hook/sc6hook.c`, `bridge/src/agent.js`, `ui/app.js`, `ui/index.html`: keep edits
  there small and in their own blocks; rebase on master after training-room is merged, before review.
- Real-game results go to MODLOG.md (append only). Ask the owner before restarting the launcher.

## Review Focus

1. The game's Engine.ini has no `[SystemSettings]` block, or already has one with the owner's own keys: HDR on adds only our three keys, HDR off removes only them (and an empty block it created). → Task 1 tests.
2. The chosen screen is unplugged or renamed: the game opens on the Windows main screen and the launcher shows that screen's profile, no error. → Task 2 test (`screen_pick` falls back) and Task 4 test.
3. Windows HDR is off on the chosen screen while the profile says on: Engine.ini gets no HDR keys (the picture would be grey). → Task 4 test.
4. Values from a hand-edited profile file out of range or not numbers: clamped to the ranges, defaults for missing fields. → Task 1 test.
5. Stage change / rematch / Practice → Versus: the grade is re-applied to the new level's objects, and the old level's remembered values are not applied to new objects. → Task 3 real-game step.

---

### Task 1: HDR profiles, Engine.ini edit and live file (bridge, pure)

**Files:**
- Create: `bridge/src/hdr.js`
- Test: `bridge/test/hdr.test.js`

**Interfaces:**
- Produces:
  - `SLIDERS: Array<{k:'sat'|'con'|'gamma'|'gain'|'hi'|'sh'|'hud', label:string, min:number, max:number, step:number}>` (labels: Saturation, Contrast, Mid-tones, Brightness, Highlights, Shadows, HUD and menus)
  - `defaultProfile(peakNits:number) -> Profile` where `Profile = {on:boolean, curve:1000|2000, sat, con, gamma, gain, hi, sh, hud}` (`on` false)
  - `cleanProfile(p:object, peakNits:number) -> Profile` (missing → default, out of range → clamped, curve not 1000/2000 → default)
  - `screenKey(s:Screen) -> string` = `${s.edid}|${s.name}`
  - `setEngineHdr(iniText:string, on:boolean) -> string`
  - `hdrLine(p:Profile, s:Screen) -> string` = `"<on 0|1> <device 5|6> <sat> <con> <gamma> <gain> <hi> <sh> <hud> <w> <h>\n"` (on is 1 only when `p.on && s.hdr`)
  - `parseScreens(text:string) -> Screen[]` where `Screen = {device, name, edid, hdr:boolean, peak:number, left, top, right, bottom, primary:boolean}`; line format from Task 2
  - `class HdrStore { constructor(file:string); get(key, peak) -> Profile; set(key, p) ; screen /* chosen device or '' */ }` JSON at `%LOCALAPPDATA%\SC6Netplay\hdr.json` (`{screen:'', profiles:{[key]:Profile}}`)
  - `reshadePresent(win64Dir:string) -> boolean` (dxgi.dll there and the file contains `ReShade`)

- [ ] **Step 1: Write the failing tests** in `bridge/test/hdr.test.js`:
  - `defaultProfile(400)` deep-equals the below-800 set with `on:false`; `defaultProfile(1200)` and `defaultProfile(800)` the 800+ set.
  - `cleanProfile({sat:9, con:'x', curve:1500}, 400)` → sat 1.6, con 0.89, curve 1000.
  - `setEngineHdr(INI_NO_BLOCK, true)` ends with `[SystemSettings]` + the three keys (CRLF kept when the input is CRLF); `setEngineHdr(that, false)` equals `INI_NO_BLOCK` byte for byte.
  - `setEngineHdr(INI_OWN_BLOCK, true)` (block with `r.Foo=1`) keeps `r.Foo=1` and adds our keys once; calling it twice adds nothing; `false` leaves `r.Foo=1` and the block.
  - `hdrLine({...defaultProfile(1200), on:true}, {hdr:true, left:0, top:0, right:3840, bottom:2160})` === `'1 6 1 1.02 1.04 1.79 1.12 0.99 2.45 3840 2160\n'`; with `hdr:false` the first field is `0`.
  - `parseScreens` of two lines from Task 2's format returns both screens; garbage lines are skipped.
  - `HdrStore` in a temp dir: `get` on an unknown key returns `defaultProfile(peak)`; `set` then a new store on the same file returns it.
- [ ] **Step 2: Run** `cd bridge; node --test test/hdr.test.js` — FAIL (module missing).
- [ ] **Step 3: Implement** `bridge/src/hdr.js` with the interfaces above (file I/O only in `HdrStore` and `reshadePresent`).
- [ ] **Step 4: Run** `cd bridge; node --test test/hdr.test.js` — PASS; `npm test` — all pass.
- [ ] **Step 5: Commit** `git add bridge/src/hdr.js bridge/test/hdr.test.js; git commit -m "HDR: profiles, Engine.ini edit, live file (bridge)"`

### Task 2: Screens list and game-window screen choice (hook)

**Files:**
- Create: `hook/screens.inc.c`, `hook/test_screens.c`
- Modify: `hook/sc6hook.c` (include; call `screens_poll()` from the worker loop next to `dlc_poll()`; `window_place` uses `screen_monitor()`), `hook/build.bat`

**Interfaces:**
- Produces: `<mod>\sc6hook_screens.txt`, UTF-8, one line per active output:
  `device\tname\tedid\thdr\tpeak\tleft\ttop\tright\tbottom\tprimary\n` — `device` = `\\.\DISPLAY1`, `name` = DisplayConfig friendly name,
  `edid` = `%04X:%04X` manufacturer:product, `hdr` 0|1 (DXGI output colour space is G2084_P2020), `peak` = `IDXGIOutput6::GetDesc1().MaxLuminance` rounded, rect in physical pixels.
  Rewritten at start, then every 5 s only when the text changed.
- Consumes: `<mod>\sc6hook_screen.txt` = one device name, or missing/empty = Windows main screen.
- Pure helpers (tested): `static int screens_line(char *out, size_t n, const ScreenInfo *s)`;
  `static int screen_pick(const ScreenInfo *list, int count, const char *device)` → index, or the primary's index when not found.

- [ ] **Step 1: Write the failing test** `hook/test_screens.c`: `screens_line` for `{L"\\\\.\\DISPLAY1","LG TV",0x1E6D,0x0001,1,1200,4480,-290,8320,1870,0}` gives `\\.\DISPLAY1\tLG TV\t1E6D:0001\t1\t1200\t4480\t-290\t8320\t1870\t0\n`; `screen_pick` finds `\\.\DISPLAY3`, and returns the primary for `\\.\DISPLAY9` and for `""`.
- [ ] **Step 2: Add** test_screens to `hook/build.bat` (compile + run, like test_dock) and run `hook\build.bat` — FAIL (no screens.inc.c).
- [ ] **Step 3: Implement** `screens.inc.c`: enumeration with DXGI 1.6 (`CreateDXGIFactory1`, `EnumAdapters1`/`EnumOutputs`, QI `IDXGIOutput6`) joined to DisplayConfig (`QueryDisplayConfig` + `DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME` / `GET_TARGET_NAME`) by GDI device name; `screen_monitor(HWND)` returns the chosen monitor's `MONITORINFO` via `screen_pick`. In `window_place`, use it instead of `MonitorFromWindow`; on mode `show`, place the window (whole monitor) when it is not on the chosen screen. Only when `g_inst == 0` (the first game instance), like `dlc_poll`.
- [ ] **Step 4: Run** `hook\build.bat` — all rigs pass, `/W4` clean; `python hook/run_lockstep_test.py; python hook/run_ggpo_test.py` — pass.
- [ ] **Step 5: Commit** `git add hook/screens.inc.c hook/test_screens.c hook/sc6hook.c hook/build.bat; git commit -m "Hook: list screens, place the game on the chosen screen"`

### Task 3: Runtime HDR in the mod (Lua)

**Files:**
- Create: `game/ue4ss/SC6NetplayProbe/Scripts/hdr.lua`
- Modify: `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (one `require("hdr")` + one call in the existing game-thread loop)

**Interfaces:**
- Consumes: `sc6probe_hdr.txt` (Task 1 `hdrLine` format), polled every 500 ms in the existing `gameLoop`.
- Produces: `hdr.poll(MOD_DIR, console)` where `console(cmd)` runs `KismetSystemLibrary:ExecuteConsoleCommand` as main.lua does for `shot showui`.

- [ ] **Step 1: Implement** `hdr.lua` from `_lab/hdr-spike/main.lua` (`targets`, `snap`, `setv`, `apply` — the working grade code), changed so that:
  - on a file change: if on, `r.HDR.Display.OutputDevice 3` then `5|6`, `r.HDR.UI.Level <hud>`, `r.SetRes <w>x<h>wf`, grade with the six values; if off, restore remembered values and nothing else;
  - remembered values are keyed by object address **and** cleared when the level changes (`NotifyOnNewObject` on `/Script/Engine.PostProcessVolume` and `CameraComponent` → re-apply the current grade to the new object);
  - no file = no action at all.
- [ ] **Step 2: Wire** `main.lua`: `local hdr = require("hdr")` near the top; `hdr.poll(MOD_DIR, console)` in the existing game-thread loop.
- [ ] **Step 3: Check strings** `python tools/luacheck_strings.py` — no new findings.
- [ ] **Step 4: Real game** (owner present, ReShade off, Windows HDR on, game in Practice): write `sc6probe_hdr.txt` by hand with the 27GL850 line → picture right (owner), log shows the objects graded; change stage via a rematch → grade still on; write a line with `0` first → picture back to plain SDR settings, values restored. MODLOG entry.
- [ ] **Step 5: Commit** `git add game/ue4ss/SC6NetplayProbe/Scripts/hdr.lua game/ue4ss/SC6NetplayProbe/Scripts/main.lua MODLOG.md; git commit -m "Mod: runtime HDR (output device, HUD level, grade)"`

### Task 4: Bridge wiring (agent)

**Files:**
- Modify: `bridge/src/agent.js` (one block, "HDR and screen")
- Test: `bridge/test/hdr-agent.test.js`

**Interfaces:**
- Consumes: Task 1 exports; Task 2 files; existing `applyGameSettings`-style restart (`closeGameFn`, `lastRelaunch = 0`), `launchGame`, `writeAtomic`, `this.modDir`, `this.gameSettingsFile`.
- Produces (UI messages):
  - bridge→UI `{t:'hdr-state', screens:Screen[], screen:string /* chosen device */, key:string, profile:Profile, winHdr:boolean, reshade:boolean, sliders:SLIDERS}` — sent on `hdr-get` and when `sc6hook_screens.txt` changes.
  - UI→bridge `hdr-get`; `hdr-set {profile}` (saved + live file rewritten at once, no restart unless `on` or `curve` changed); `hdr-screen {device}` (saved, `sc6hook_screen.txt` written, GameUserSettings resolution set to that screen's size, game restarted); `hdr-tune {on:boolean}` (Task 5).
  - Engine path: new option `engineIniFile` (default `%LOCALAPPDATA%\SoulcaliburVI\Saved\Config\WindowsNoEditor\Engine.ini`), so tests use a temp file.
- Before every game start (`launchGame` path) the Engine.ini is set with `setEngineHdr(text, profile.on && screen.hdr)` and the live file written.

- [ ] **Step 1: Write the failing tests** (Agent with temp modDir, temp Engine.ini, fake screens file, `closeGameFn` stub — the pattern of `launcher.test.js`):
  - `hdr-get` with the screens file answers `hdr-state` with the main screen chosen and `defaultProfile(peak)`.
  - `hdr-set` with `on:true` on a screen with `hdr:1` restarts once, Engine.ini has the three keys, `sc6probe_hdr.txt` starts with `1 5 `.
  - same on a screen with `hdr:0`: Engine.ini has no HDR keys, live file starts with `0 `.
  - `hdr-set` changing only `sat` does not restart and rewrites the live file.
  - `hdr-screen` to a device not in the list → stored as chosen, but state reports the main screen's profile (Review Focus 2).
- [ ] **Step 2: Run** `cd bridge; node --test test/hdr-agent.test.js` — FAIL.
- [ ] **Step 3: Implement** the block in agent.js and the message routing next to `game-volume` / `game-settings-set`.
- [ ] **Step 4: Run** `cd bridge; npm test` — all pass.
- [ ] **Step 5: Commit** `git add bridge/src/agent.js bridge/test/hdr-agent.test.js; git commit -m "Bridge: HDR profiles and screen choice"`

### Task 5: Launcher UI — Options > Game > Screen and HDR, tuning beside the game

**Files:**
- Create: `ui/hdr-ui.js` (pure: `hdrView(state) -> {disabled:boolean, hint:string, rows:[{k,label,min,max,step,value,text}]}`)
- Modify: `ui/index.html` (in `#game-gfx`: a "Screen" `select`, an HDR toggle-row, curve `select` (1000 / 2000 nits), the seven sliders, "Reset to defaults", "Adjust in Practice"; a compact HDR column for tuning), `ui/app.js` (render `hdr-state`, send `hdr-set` on input, `hdr-screen`, `hdr-tune`), `ui/style.css`
- Modify: `bridge/src/agent.js` (`hdr-tune`: start Practice as the launcher's Practice does and set the window mode `side`, the watch view's dock layout; `hdr-tune {on:false}` = back to the normal Practice/menu flow)
- Test: `bridge/test/hdr-ui.test.js`

**Interfaces:**
- Consumes: Task 4 messages; `value-edit.js` stepping rules; `spatial-nav.js`; window mode `side` (`hook/dock.inc.c`).
- Hint texts (exact): Windows HDR off → `Turn on "Use HDR" in Windows display settings for this screen.`; ReShade found → `ReShade's SDR effects distort HDR: turn them off while HDR is on.`; restart → `Saved. The game is restarting with the new settings.` (existing copy).

- [ ] **Step 1: Write the failing tests** for `hdrView`: `winHdr:false` → `disabled:true` and the Windows hint; `reshade:true` adds the ReShade hint; rows carry SLIDERS ranges and `text` with two decimals (`'1.24'`), HUD with two decimals.
- [ ] **Step 2: Run** `cd bridge; node --test test/hdr-ui.test.js` — FAIL.
- [ ] **Step 3: Implement** `ui/hdr-ui.js`, the markup, app.js handlers and the `hdr-tune` path; every control reachable and changeable with keyboard and pad (A/Enter edit, left/right step, B back).
- [ ] **Step 4: Run** `cd bridge; npm test` — PASS. Launcher in the browser pane with `SC6_NO_GAME=1`: section renders, keyboard-only and pad (tools/keys.py or the pad rig) can change every slider; screenshot.
- [ ] **Step 5: Commit** `git add ui/hdr-ui.js ui/index.html ui/app.js ui/style.css bridge/src/agent.js bridge/test/hdr-ui.test.js; git commit -m "Launcher: Screen and HDR options, tuning beside the game"`

### Task 6: Real-game acceptance and docs

**Files:**
- Modify: `MODLOG.md`, `docs/developer-notes.md` (HDR: files, quirk, ReShade), `README.md` (one line in features, if the owner wants it there)

- [ ] **Step 1: Build and deploy** the DLL and mod to the game (as the other features do); ask the owner before restarting the launcher.
- [ ] **Step 2: Owner checks, each one a MODLOG line:** HDR off = no Engine.ini keys and the normal picture; HDR on on the 27GL850 and on the LG TV (Screen = LG TV) = right picture at the screen's resolution; Adjust in Practice with mouse, keyboard and pad; overlay, watch view and launcher column over the HDR game; portrait capture (`shot showui`) with HDR on (if wrong: the bridge switches HDR off around the capture — add that and its test to Task 4's block); 60 fps with HDR on (NVIDIA FrameView) in Practice and one netplay match; screen unplugged → main screen.
- [ ] **Step 3: Docs**: developer-notes section "HDR output" (files `sc6hook_screens.txt`, `sc6hook_screen.txt`, `sc6probe_hdr.txt`, `hdr.json`; the OutputDevice re-set quirk; FP16 = scRGB reason; ReShade note).
- [ ] **Step 4: Run** `cd bridge; npm test`, `cd server; npm test`, `hook\build.bat` — all pass.
- [ ] **Step 5: Commit** `git add MODLOG.md docs/developer-notes.md README.md; git commit -m "HDR output: real-game checks and notes"`
