# HDR output - design

Date: 2026-12-18. Status: draft for the owner's approval. Evidence: MODLOG.md, "2026-12-18 - HDR output" (spike in the
real game; spike code in `_lab/hdr-spike/`, not in git).

## Intent

The "graphics overhaul" starts with real HDR output: SOULCALIBUR VI's fights shown in HDR on HDR TVs and monitors,
using the engine's own HDR (no ReShade, no picture faked from SDR). The owner plays on three HDR screens: an LG 27GL850
(~400 nits), a 1200-nit TV and a 5000-nit TV, so the look must be tunable per screen. The lighting look of the
reference picture (`_lab/reference/graphics-overhaul-ref.webp`: light shafts, haze, reflections) is a later, separate
project.

## What the spike proved (facts the design rests on)

- UE 4.17's HDR output is in the game: `r.HDR.EnableHDROutput`, `r.HDR.Display.OutputDevice`, `r.HDR.Display.ColorGamut`,
  `r.HDR.UI.CompositeMode`, `r.HDR.UI.Level`.
- With HDR on, the game's swap chain is FP16 (blt model, windowed). Windows reads FP16 as linear scRGB, so only the scRGB
  output devices give a right picture in borderless: **OutputDevice 5 (ACES 1000-nit scRGB) or 6 (2000-nit), ColorGamut 0**,
  with Windows HDR on for that screen. PQ devices (3/4) look grey. Exclusive fullscreen is ruled out (the launcher does
  not work with it, and it was pale too).
- Quirk: the OutputDevice value from Engine.ini does not take at startup; it must be set again at runtime (another
  value, then the wanted one). EnableHDROutput from Engine.ini does take (and must be there before the swap chain exists).
- The HDR path uses the fixed ACES curve and ignores the game's own SDR film tuning, so a colour grade is needed. A grade
  on every PostProcessVolume and CameraComponent (saturation, contrast, gamma, gain, highlight gain, shadow gain, scaled
  from each object's own values) plus `r.HDR.UI.Level` got the owner's approval on the 27GL850:
  sat 1.24, contrast 0.89, gamma 0.99, gain 1.26, highlights 0.97, shadows 1.02, HUD level 2.05.
  On the LG TV (1200 nits, Windows HDR calibrated) the owner chose the **2000-nit curve (OutputDevice 6)** and
  sat 1.00, contrast 1.02, gamma 1.04, gain 1.79, highlights 1.12, shadows 0.99, HUD level 2.45.
- The game renders on whichever screen its borderless window is on (moved by SetWindowPos, then `r.SetRes WxHwf`).
- ReShade's SDR effects distort the HDR picture.

## Goals

1. An HDR switch in the launcher (Options > Game), off by default. Off = the game's files exactly as without the
   feature.
2. Per-screen HDR profiles: each HDR screen keeps its own curve (1000 / 2000 nits), six grade sliders and HUD level.
3. Tuning with the game visible: the sliders change the running game live.
4. Works in borderless with the launcher, overlay, watch view and netplay exactly as today.

## Non-goals

- Exclusive fullscreen HDR. HDR10 metadata (not used by the scRGB path; Windows maps to the screen).
- The DLL route (SDR picture expanded to HDR in a Present hook): built and compared in the spike, not chosen.
- The lighting/look overhaul of the reference picture; HDR in the launcher's own window.
- Changing anything in netplay: HDR is local picture only, never sent, never affects the simulation or rollback.

## Anti-goals (a failure even if HDR shows)

- Any change to the game, launcher or overlay when HDR is off; any leftover HDR keys in the game's Engine.ini.
- A grade that hurts readability of moves (the grade only scales the game's own values; limits on the sliders).
- Frame drops: the feature adds no render pass; 60 fps must hold (checked with NVIDIA FrameView).

## Approaches considered

| Approach | Trade-off | Outcome |
|---|---|---|
| A. Engine HDR (scRGB) + colour grade from the mod | Real engine HDR, no extra pass; the look needs tuning per screen | **Chosen** by the owner after a side-by-side test |
| B. DLL: game's SDR picture expanded to HDR in Present | Keeps the artists' look exactly; extra pass, HUD needs care, not native | Built in the spike, not chosen |
| C. Exclusive fullscreen + NvAPI HDR | Engine-switched HDR mode | Ruled out: launcher needs a window; still pale |
| D. Windows Auto HDR / ReShade | No work | Not native, no control |

## Design

### Where it lives
- **Bridge** (`bridge/src/hdr.js`, new, with the pattern of `gamesettings.js`): detects HDR screens, stores profiles,
  writes/removes the HDR keys in Engine.ini, writes the live grade file for the mod.
- **Mod** (`game/ue4ss/SC6NetplayProbe`): applies the runtime part (output device re-set, grade, HUD level) and re-applies
  it after each level load.
- **Launcher UI** (`ui/`): the HDR section in Options > Game and the tuning panel.

### Screen detection (bridge)
- For the screen the game runs on: Windows HDR on/off and the friendly name (DisplayConfig, GET_ADVANCED_COLOR_INFO_2 =
  type 15, activeColorMode; the spike's `hdr.ps1` shows the calls), and the screen's peak brightness (DXGI
  `IDXGIOutput6::GetDesc1().MaxLuminance`). Builder's call how (PowerShell helper like `crop-portraits.ps1`, or a small
  native helper).
- Profile key: the screen's friendly name plus its EDID manufacturer/product id (so two different TVs never share one).

### Profiles
- Fields: `on`, `curve` (1000 | 2000), `sat`, `contrast`, `gamma`, `gain`, `highlights`, `shadows`, `hud`.
- New screen defaults by the screen's reported peak (two tuned points):
  - below 800 nits: the 27GL850 set (curve 1000, sat 1.24, contrast 0.89, gamma 0.99, gain 1.26, hi 0.97, sh 1.02, HUD 2.05);
  - 800 nits and above: the LG TV set (curve 2000, sat 1.00, contrast 1.02, gamma 1.04, gain 1.79, hi 1.12, sh 0.99, HUD 2.45).
  The 800-nit split is my call between the two tuned screens; the 5000-nit TV starts from the TV set until tuned.
- Stored with the launcher's other per-PC settings (same place and format as the existing options).

### Which screen the game uses
- The game opens on the Windows main screen; the owner's TVs are not the main screen. Options > Game gets a "Screen"
  choice (default: the main screen). The game's borderless window is placed on the chosen screen and its resolution set
  to that screen's (the spike did this with SetWindowPos + `r.SetRes WxHwf`). The HDR profile shown is the chosen
  screen's. My call: this is part of this feature, since per-screen HDR is useless without it.

### Starting the game with HDR (bridge)
- HDR on for the current screen and Windows HDR on: add a `[SystemSettings]` block with only
  `r.HDR.EnableHDROutput=1`, `r.HDR.Display.ColorGamut=0`, `r.HDR.UI.CompositeMode=1` to the game's Engine.ini before
  launch; remove exactly those keys (and the block if it becomes empty) when HDR is off. A change needs a game restart,
  done the way `gamesettings.js` restarts the parked game.
- Windows HDR off for that screen: the switch is disabled with the hint "Turn on Use HDR in Windows display settings
  for this screen". Never touch Windows settings.
- Write the live file `<mod>/sc6probe_hdr.txt`: `<on> <outputDevice 5|6> <sat> <con> <gamma> <gain> <hi> <sh> <hud>`.

### Runtime (mod)
- Poll `sc6probe_hdr.txt` (same polling loop as the other trigger files); work on the game thread.
- On start and whenever the file changes: set OutputDevice to another value and then the wanted one (the quirk),
  set `r.HDR.UI.Level`, apply the grade.
- Grade: every PostProcessVolume and CameraComponent that is not a default object; remember each object's own values
  the first time and set `value = own value (or 1 when not overridden) x slider`, override flag on. Re-apply when a new
  level loads (stage change, menu to battle).
- HDR off in the file: restore each object's own values and flags.

### Tuning panel (launcher)
- Options > Game > HDR: switch, curve choice, the seven sliders, "Reset to defaults", and "Adjust in Practice".
- "Adjust in Practice" opens Practice and shows a compact HDR panel beside the game (like the watch column), so the
  sliders move the live picture. Mouse, keyboard and gamepad (`value-edit.js` rules); the launcher's look.
- Slider ranges as in the spike: sat 0.5-1.6, contrast 0.5-1.5, gamma 0.6-1.6, gain 0.5-2, highlights 0.5-2.5,
  shadows 0.5-2, HUD 0.5-4.
- Hint: "HDR needs ReShade's SDR effects off." Shown when a ReShade dxgi.dll is in the game folder (builder's call to
  detect it; no change to ReShade).

### Things the builder must check in the real game (then MODLOG)
- Portrait capture (`shot showui`) with HDR on: if the screenshot is wrong, switch HDR off for the capture or skip it.
- Overlay, watch view and launcher column over the HDR game (separate SDR windows; expected fine).
- 60 fps with HDR on (FrameView), in Practice and a netplay match.
- The re-apply after stage changes and after rematches; the HUD and menus with UI.CompositeMode 1.

## Left to the builder
How the screen info is read; the exact UI layout within the launcher's style; file and test names; how the mod finds
the objects efficiently. Tests: bridge unit tests for the Engine.ini edit (add/remove, nothing else touched) and the
profile defaults; a Lua-side pure function for the grade maths if practical.

## Open for the owner
- The 5000-nit TV has not been tuned yet; it starts from the LG TV set.
