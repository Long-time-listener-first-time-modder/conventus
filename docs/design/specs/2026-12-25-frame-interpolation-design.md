# Frame interpolation - design

Date: 2026-12-25. Status: built, tested against a stand-in engine, attacked by separate reviewers in two rounds and corrected; **not yet run in the real game**. Every fact marked
[unproven] has a step in "In-game test order" that settles it.

## Intent
Owner: "It should allow frame rates to run at refresh rates with locked frametimes while allowing the games logic to stay
at 60fps", "with as little input lag as possible".

## Rules
- The fight runs exactly 60 steps a second, from the same inputs, with the same result. Rollback, snapshots, checksums and
  the network are not touched. Picture only.
- Off by default. Without `sc6hook_interp.txt` no hook is installed and no pointer of the game changes.
- Conventus matches (GGPO): pictures only, `lead` and the probe stay out. The game's own online modes, watching, replays and lockstep: untouched, at 60.

## What the repo already shows
| Fact | Where in MODLOG |
|---|---|
| One fight step per GameTime tick, GameTime 60 a second; steps = GameTime - InputTime | "Live verification", "Rollback research 1" |
| "The fight runs on its own frame clock, outside the engine's pause and time dilation". Whether that clock counts frames or time is open [unproven] | 2026-12-18 "the fight cannot be frozen" |
| `InputLog.InputDelay` (+0x390) is 1 offline | "Live verification" |
| A button changed at frame 200 first shows in the state at 202, three times out of three. Read at once it would be 201: one fight frame of wait after the input fetch. `InputDelay` is the likely place [unproven] | "Rollback checksum" ("two-frame input pipeline") |
| Save 0.04-0.07 ms; load + restores 0.8-0.9 ms; a replayed step 0.17-0.25 ms, a normal one 0.34 ms | "Rollback lab in game", "Re-sim cost" |
| "The camera updates once per rendered tick, not per sim step" | "Native re-simulation works" |
| UE 4.17, borderless; old blt-model swap chain (DISCARD) seen with HDR on | 2026-12-18 HDR |
| D3D11 ("the DX11 window") | the PrintWindow note |
| ProcessEvent = exe+0xF71540 | `hook/direct.inc.c` |

## How the picture is made faster (all variants)
`FEngineLoop::Tick` asks `GEngine->GetMaxTickRate`, waits, reads the controllers, then calls `GEngine->Tick`, which runs the
world and ends in `RedrawViewports`; Slate presents once per loop. The DLL swaps those three entries in the engine's vtable:
slots 78, 77 and 130, counted from ProcessEvent (slot 63 in stock 4.17), whose address is known. If ProcessEvent is not there, or the
three are not called once per frame, the DLL refuses.
- `GetMaxTickRate`: waits until the next refresh slot, then says "no limit". The controllers are read right after.
- `Tick`: passed on only when a fight frame is due (delta fixed at 1/60). Otherwise only `RedrawViewports` runs.
- `RedrawViewports`: sets camera and bones between the last two fight frames, draws, puts the true values back.

The world, the fight, effects, cloth, sound triggers, timers and the mod's Lua still get 60 ticks a second.

## Methods, lowest input lag first
Milliseconds against the game today (minus = sooner), mean at 120 / 144 / 240 Hz, from two simulations written
separately (`test_interp table` and a reviewer's). "First change" = from a button press to the first picture that differs.
"Whole step" = to the first picture with the whole first fight frame of the move. The screen's own delay is not included.

| # | Method | First change | Whole step | Wrong pictures | Cost | State |
|---|---|---|---|---|---|---|
| 1 | Look ahead again for every picture with the newest pad state, input wait gone | -20.8 / -21.5 / -22.9 | -16.7 / -11.1 / -16.7 | A small snap when a button changes between two pictures | About 1.2 ms CPU per picture, on top of 2 | Not built: the theoretical best |
| 2 | **Blend + the game's one-frame input wait taken out** (`lead=1`) | **-16.7 / -16.4 / -16.7** | **-8.3 / -1.3 / -4.2** | None made up: every picture lies between two real fight frames | One full render per picture; CPU small | **Built.** Offline only: a press counts one fight frame sooner, so it changes what the fight reads. [unproven] |
| 3 | Look ahead one step with the input that is already known, blend towards it, roll back | -16.7 / -16.4 / -16.7 | -8.3 / -1.3 / -4.2 | None with two human slots; CPU opponents, dummy playback, KO and round change [unproven]. Online a wrong remote guess is corrected as today | About 1.2-1.5 ms CPU per fight frame, plus copying the snapshot | Not built. Same picture as 2, but the fight's input timing stays as it is, so **it is the one for online**. Hard part: the Sc pose into the UE skeleton |
| 4 | 2 + guess ahead (`lead=1 style=ahead`) | -16.7 / -16.4 / -16.7 | -16.7 / -16.4 / -16.7 | Overshoot when a move stops | As 2 | Built, for comparison |
| 5 | Guess ahead only (`style=ahead`): carry the last movement on | 0 | 0 | A hand at 10 m/s goes 8, then 17 cm too far (120 Hz) until the next fight frame, worst on hits, blocks, hit stop; up to 25 cm for the fastest bones still guessed | As 2 | Built, for comparison |
| 6 | More pictures, no blending (`mode=gate`) | 0 | 0 | None, but no smoother | As 2 | Built, as a test step |
| 7 | **Blend only** (`mode=blend`) | 0 | +8.3 / +14.9 / +12.5 | None made up | As 2 | **Built.** Nothing the fight reads changes |
| 8 | Capture the D3D11 draw calls and replay them with blended matrices | as 7, or 2 to 5 combined with them | | Wrong matches between draws: effects, 2D layers | Weeks of work | Only if the engine route is closed |
| 9 | Frame generation from finished pictures (Lossless Scaling) | 0 | about +8.3 at 120, plus the tool's own time | Smeared limbs and weapons, HUD edges | Extra GPU work instead of a second render: the only one that helps when the card can't render 120 | Works without us (queue target 0, or 1 if it stutters; fixed x2); compare against it |

Not useful here: NVIDIA Smooth Motion (RTX 40/50 only; the RTX 30 ports are unofficial and their D3D11 support is
experimental or still being built). FSR 3 frame generation (needs D3D12 or Vulkan and motion vectors). Asynchronous reprojection (corrects the
camera only, and the pad doesn't drive this camera). Black frame insertion (clearer motion, no extra positions, darker). Running the fight
above 60 (changes frame data, replays and online play).

Small variants, if the last milliseconds matter: under variable refresh, two unevenly spaced pictures per step (hold-back 6.9 instead of
8.3 on a 144 Hz panel, against the wish for locked frame times); camera guessed ahead with the bodies held back.

**Why the rate matters.** Blending holds a moving body back by 16.7 ms minus one picture: 8.3 at 120, 11.1 at 180, 12.5 at 240. 144
and 165 have an uneven 2-3 pattern: a constant 15.3 and 15.2 behind an even 60 (12.5 and 12.9 on average behind the moment the fight frame really ran). **With blending, 120 has the lowest delay of the usual rates above 60**, also on a 144 Hz screen with G-SYNC. Higher
multiples are smoother but hold back more. The first visible change is the same at every rate within 0.4 ms, except for method 1.

**Pick:** 2 offline, 7 when nothing about the input may change, 3 online later.

## The display pipeline (adds to every method)
Not measured yet; FrameView or PresentMon on the PC gives it. Each to be tested alone:
1. Windows 11 "Optimizations for windowed games" moves borderless D3D10/11 games from the blt model to the flip model: less latency and
   variable refresh. A Windows setting: the owner's to switch.
2. Queue: `RHI.MaximumFrameLatency 1`, `r.OneFrameThreadLag 0`, `r.FinishCurrentFrame 1` [unproven that this exe has them; the last two can cost frame rate].
3. NVIDIA Low Latency Mode; v-sync off with variable refresh.

## Cuts and jumps
- Camera: over 60 cm, 12 degrees or 8 degrees of zoom in one fight frame = a cut, shown as it is.
- Fighter: more than half of the bones moving over 60 cm in one fight frame = put somewhere else (round reset, throw start), shown
  as it is. A blade or whip tip alone is not a jump.
- Hit stop: two equal poses blend to the same pose. Bone count or component changes restart the history.
- Rollback correction (online stage): only the newest pose is captured per picture tick, so a correction is a one-frame blend.
- All limits are first guesses, in `interp_core.h`.

- After the last move a component's true place is sent once more, so nothing stays a fraction off.
- A picture drawn inside an engine tick without the listed fight (loading) is never blended; every object is checked before use.

## Even frame times
- Slots lie on a fixed grid (`fi_sched_*`). Movement per picture is the same for every picture, also at 144 or 165.
- The wait is a sleep, then a spin for the last 2 ms. Rate 0 = the screen's own, from the compositor.
- Real screens run at 119.88 or 143.98. The clean 120 or 144 pattern is used with the real rate, so the fight runs at 59.94
  on a 119.88 screen and 59.99 on a 143.98 one. Without that the hold-back would drift between 8 and 17 ms.
- Variable refresh: the grid alone is enough. Fixed refresh: `sync=1 phase=<ms>` slides the grid onto the screen's refresh. Without it a
  picture is doubled or dropped now and then [unproven on the PC].
- "Locked" has to be judged on displayed frames (FrameView, PresentMon). The DLL's numbers are the game thread's.
- A late picture skips slots; the fight never runs two steps for one picture. Below 60 pictures a second it slows down as today.
- Every picture is a full render: 120 needs about twice the graphics power of 60. Far Away Meadows above 4K already drops frames at 60.

## Safety
- Works only while: the log is `LuxBattleFrameInputLog` (the game's own online modes use another class), Conventus is not in replay, watch or lockstep mode, the scene is Versus or
  Training, and manager and log are the listed ones on every tick. Two games in one folder: off.
- Blended values exist only inside `RedrawViewports`. Snapshots are taken in the input fetch, so they never see them.
- `lead` writes one value. It is put back before the first step after linking, and only switched while no button changes.
- A fault puts everything back and keeps blending off until the game restarts.

## Known limits of this version
- Effects, cloth, foliage and rigid stage parts still move at 60; hit sparks can appear up to 8-15 ms ahead of the blended body.
- Weapons that are plain meshes need `parts=1`; the probe shows whether they are skinned.
- To look at in the game: ghosting (TAA), motion blur about half as long, exposure adapting faster, HUD markers that follow the world, HUD counters that
  count pictures, a half-tilted stick reading too strong (polled twice per tick).
- `lead`: against the CPU the player gains one fight frame; offline and online feel one frame further apart; dummy recordings and replays made with
  it may shift by a frame [unproven].
- Spectating and replays: untouched, at 60. Launcher switch: Options > Game > Smoother motion (off at first; the screen's own rate, no `lead`).

## Online (owner's request, 2026-12-25; run in the real game on one PC, not yet on two PCs)
- Ranked: the two bridges each take the median of 7 pings after linking, exchange it until both have it, and use
  `ggpoDelayFor(higher)` on both sides, without `gadapt`, for the match and its rematches. `SC6_DELAY` is ignored there. Against
  a launcher without this the match starts as before. Casual, lobby and tournament matches are unchanged.
- Blending moves the picture, not the input: a player who uses it sees motion about 8 ms later at 120 and 15 ms at 144
  (simulated); a press counts at the same frame.
- GGPO's time sync asks the PC that is ahead to sleep up to 4 ms per tick. The schedule would make that up again, and the sync
  would never work. `fi_sched_lose` runs the fight 5 % slower until the time is lost; the pictures keep their slots.
- Time spent waiting for the other player's input is given up too (`fi_sched_stalled`).
- Before a tick whose input fetch would block (a round's first frame, the prediction limit) the schedule draws more pictures
  instead (`gg_hold`, `fi_sched_hold`), for at most a second.

## Files
`hook/interp_core.h` (sums), `hook/interp.inc.c` (hooks, blend, probe), `hook/test_interp.c`, `hook/test_interp_engine.c`,
`tools/interp_run.py`, a block at the end of `main.lua` (lists the fighters' components once per battle), two calls in
`hook/ticktime.inc.c`, small hooks in `hook/sc6hook.c` and `hook/autopad.inc.c`, `hook/build.bat`.

## In-game test order
See the hand-over brief. Results go to the end of MODLOG.md.

## Sources outside the repo
- UE 4.17 vtable layout: UE4SS, `assets/VTableLayoutTemplates/VTableLayout_4_17_Template.ini`.
- The same idea in another UE fighting game from the same publisher: tekken-overlay-rebuild (parsaes80, GPL-3.0),
  `docs/runtime-behaviour.md`: 60 steps a second kept, camera, actors and bones blended; no code was copied.
- Windows: Microsoft support, "Optimizations for windowed games in Windows 11".
- Frame generation delay: Tom's Hardware on LSFG 3: 28.5 ms without, 41.7 ms with it (40 to 80 fps): half a base frame plus about 1 ms.
