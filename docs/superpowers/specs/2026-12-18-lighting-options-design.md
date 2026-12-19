# Lighting and shadows options - design (short)

Owner approved 2026-12-18. Values come from the live test in Practice (2026-12-18, two stages, 60 fps throughout).

## Intent
Stages look flat: grass floats and glows, fighters are not grounded. Players can switch on better shadows and light, one
effect at a time. Everything starts off: the default is the base game's own picture.

## Goals / non-goals / anti-goals
- Goal: five switches, each saved on this PC, each applied at once and after every stage load, no restart.
- Goal: switching one off gives back exactly what the stage had.
- Non-goal: live light bounce (Light Propagation Volumes: no visible change), screen-space reflections (no visible
  change), capsule shadows (they remove the fighters' ground shadows), real shadows from grass (tried with the mesh
  shadow flags on and no size limit: the grass models cast none, contact shadows are all they get), blurring the contact
  shadows (the engine has no setting for it).
- Anti-goals: any change to game state or netplay; a hitch during a fight; a changed picture for someone who never
  opened these options.

## Approaches
1. One switch, Original / Enhanced: simple, all or nothing on slow PCs.
2. Levels (Original / Enhanced / Enhanced Light): needs tuning on a weaker PC.
3. A switch per effect: most control, more rows. **Owner's pick**, default = base game.

## What the player sees
A new Options tab "Lighting" after "Screen" (the Game tab has no room on one screen), with the existing toggle rows:

| Switch (all off by default) | Small text | What it sets |
|---|---|---|
| Soft shadows | Sharp at the feet, softer further away. | `r.Shadow.FilterMethod 1`; `LightSourceAngle` 1.5 (the game: 1; 4 blurred too early) |
| Contact shadows | Grounds feet and grass. | `r.ContactShadows 1`; `ContactShadowLength` 0.0105 (0.03 and more flickers on grass; 0.006 leaves grass without a shadow) |
| Distant shadows | Far grass and small objects keep their shadows. | `DynamicShadowDistanceStationaryLight` 20000; `DynamicShadowCascades` 4; `r.Shadow.RadiusThreshold` 0.005; 4096 shadow maps (`r.Shadow.MaxResolution`, `r.Shadow.MaxCSMResolution`) |
| Deeper ambient shading | Darker creases and corners. | `AmbientOcclusionIntensity` x1.43 (max 1.0); `AmbientOcclusionRadius` x1.33 |
| Brighter bounce light | A little more light in the shade. | post-process `IndirectLightingIntensity` x1.25 |

Mouse, keyboard and gamepad like every row, legend entries, B / Esc back to the tab. Hint line: the switches apply at
once; turn them off one by one if the frame rate drops.

## How it fits the project
- Launcher: one localStorage key per switch, sent on change and on connect, like `game-blur` / `game-aa`.
- Bridge: five more `key 0|1` lines in `<mod>/sc6probe_gfx.txt` (`gfxWrite`). A switch never touched writes 0.
- Mod: light values go on the directional lights that cast shadows, followed by a SetVisibility off/on (without it the
  engine ignores the change). Shading and bounce go on the post-process volumes and cameras, as a multiple of each
  one's own value, never of an already changed one.
- The mod remembers each object's own values, and reads the console values (`GetConsoleVariableFloatValue`) before it
  first changes them; off writes them back. With all five off it touches nothing.
- Searching for lights and volumes happens only after a stage load and when a switch changes, never repeatedly in a fight.

## Checks
- Tests: bridge message -> file lines; defaults all 0; launcher tab in the browser preview (fit, pad focus, legend).
- Real game (owner): each switch on and off in Practice; a night or indoor stage and two more; stage change; game
  restart; 60 fps; with all off the picture is the base game's. MODLOG entry.

## Left to the builder
Key names, log wording, how soon after a stage load the lights are ready. `r.Shadow.CSM.MaxCascades` was 4 in the test;
read it first and raise it only if it is lower.

## Addition: real shadows for the snow stage's grass (owner approved 2026-12-18)
- Part of Distant shadows, no new switch. Finding: STG009's grass material fades by distance to the camera, so the light
  does not see it. With the game's plain masked material and the same texture the grass casts real shadows and looks the
  same (owner, switched back and forth four times).
- With it, contact shadows on this stage are 0.006 long instead of 0.0105: grass and feet steady and grounded, no flicker.
- Changed 2026-12-19: the plain material has no glow, so blades in shadow turned black. The stage's own material is used
  instead with its camera fade setting `CamOpacity` at 1 (own 400): same look as the base game, and it casts shadows.
- Only STG009. The forest stage STG011_R was tried: grass black and no shadow with the plain material (its own one is
  partly self-lit; it probably stands in the trees' shade). Other grass stages not tried yet.
- Never keep a replaced material in Lua and put it back: the engine may have freed it (crashed the game on STG011_R).
- Windswept Plains (STG003) needs no material change: the game ships an invisible shadow copy of the ring's grass
  (`STG003_BA_grasses_S`, hidden-shadow on). Only the contact shadows are shorter there too (0.006), with or without
  Distant shadows (owner, 2026-12-19: steady and grounded).
