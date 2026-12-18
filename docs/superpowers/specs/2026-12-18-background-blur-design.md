# Background blur toggle - design (short)

Owner approved 2026-12-18. First of three graphics items (then anti-aliasing, then upscaled textures).

## Intent
Players can turn off the depth-of-field blur on fight backgrounds: SOULCALIBUR VI blurs the stage behind the fighters,
which many find soft or muddy, especially on big HDR TVs.

## Goals / non-goals / anti-goals
- Goal: one "Background blur" toggle under Options > Game, on by default (the game's look today), saved on this PC.
- Goal: applies at once, also to a running game, no restart; holds across stage loads and game restarts.
- Non-goal: close-up blur in cutscenes and win poses stays as the game made it.
- Anti-goal: any effect on netplay (it is picture-only, no game-state change), any themed-UI drift, a restart.

## Approaches
1. Engine switch `r.DepthOfField.FarBlur 0` through the mod's console (like HDR). Cheapest, live. Risk: in UE 4.17 the
   switch is documented for the "circle" DoF method only; if the game uses another method it does nothing.
2. Far-blur size to 0 on the game's own post-process and camera settings, through the same hook the HDR grade already
   uses (`DepthOfFieldFarBlurSize` / far transition with their override flags). Works for every DoF method; only
   touches far blur.
3. `r.DepthOfFieldQuality 0`: all depth of field off, close-ups too. Rejected: breaks the non-goal.
Picked: 1, with 2 as the fallback, chosen by a first real-game check in Practice (owner looks, before/after).

## How it fits the project
- Launcher: a `toggle-row` in the Options > Game list next to V-Sync, same style as "HDR output"; mouse, keyboard
  and pad like every row; value in localStorage `sc6.bgBlur` (like `sc6.gameVolume`), sent as `{t:'game-blur', on}`
  on change and when the launcher connects to the bridge.
- Bridge: `setGameBlur(on)` writes `<mod>/sc6probe_gfx.txt` = `blur 1` or `blur 0` (atomic), like the volume file.
- Mod (main.lua): reads the file every second; on a new value (and after each stage load for approach 2) applies it;
  logs `gfx: background blur on|off (method)`. No file = the game's own look.
- Real-game check + MODLOG entry; tests for the bridge message and the file.

## Left to the builder
Exact log wording; whether the mod re-applies after scene changes (needed for approach 2 only).
