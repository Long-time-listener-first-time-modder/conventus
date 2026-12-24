# Game sound: build plan

> Built in this session, task by task (no subagents: the owner's rule). Every step is test first: write the test, see it fail, build, see it pass.

**Goal:** the Sound tab: levels, presets, sound delay, headphone 3D sound and the ear test, as in the design.
**Design:** `docs/design/specs/2026-12-24-game-sound-design.md`. **Lab code to take from:** branch `audio-delay`, `hook/hrtflab.inc.c`, `hook/audlat.inc.c`, MODLOG.
**Branch:** `game-sound`, from `controllers`. Nothing is pushed or released without the owner's OK.

**How it fits together:** the launcher keeps the settings and sends them to the bridge; the bridge checks them, writes one line and copies the chosen
profile into the mod folder; the DLL reads both and changes the sound; it writes back what it could do.

## Rules for every task

- With default settings the DLL changes nothing: no hook, no writes into the game's memory.
- Nothing in the sound thread waits, allocates, logs or touches a file.
- Real-game runs: offline Practice only, render scale 100 %, HDR off, files put back. Say beforehand that the game opens.
- New screens: the launcher's look, all three inputs, a legend entry per control, no page scrolling, first option focused, back goes one level up.
- Keep each file's line endings. All tests stay green; `tools/layout_check.js` passes at all 11 sizes.

## The values everything shares

Settings object (launcher, `localStorage` key `sc6.sound`) and defaults:
`{ preset: 'game', music: 100, effects: 100, voices: 100, announcer: 100, delay: 'normal', hrtf: false, profile: null, spread: 100, distance: 30 }`

- Levels 0-150, spread 0-200, distance 0-100: whole numbers, step 5. Delay `normal` = 0, `low` = 33, `lowest` = 25 (ms). `profile`: `irc_` + 4 digits, in the list.
- Presets (music / effects / voices / announcer): game 100/100/100/100, competitive 50/120/110/80, music 130/85/100/100, custom = the player's own.
- `sc6hook_sound.txt`: `delay=33 hrtf=1 spread=100 distance=30 music=100 effects=100 voices=100 announcer=100 profile=1002` (profile 0 = none).
- `sc6hook_ears.mhr`: the chosen profile, copied by the bridge before the line above is written.
- `sc6hook_soundstate.txt`, written by the DLL: `state=off|ok|unsupported|surround delay=<ms in use> slower=0|1`.

## Task 1: settings and presets

Files: new `ui/sound.js`, `bridge/src/sound.js`, `bridge/test/sound.test.js`; change `bridge/src/agent.js`.

- `ui/sound.js`: `SOUND_DEFAULTS`, `PRESETS`, `normalizeSound(v) -> settings`, `withPreset(s, name) -> settings`, `withLevel(s, key, value) -> settings`
  (preset becomes `custom`), `soundLine(s) -> string`.
- `bridge/src/sound.js`: `writeSoundFile(modDir, earsDir, settings) -> line`, `readSoundState(modDir) -> { state, delay, slower } | null`.
- `agent.js`: `{ t: 'sound', sound }` from the launcher writes the file; a changed state file sends `{ t: 'sound-state', state, delay, slower }`.

Tests: bad and missing values fall back to the defaults; `hrtf` is written as 0 without a valid profile; a preset sets exactly its four levels; moving one
level gives `custom`; the exact line for the defaults; a profile name with a path in it is refused; the profile file is in place before the line changes.

## Task 2: the profiles

Files: new `ui/ears/irc_*.mhr` (50, 48 kHz), `ui/ears/index.json`, `ui/ears/CREDITS.txt`, `tools/ears_index.py`, `ui/ears.js`, `bridge/test/ears.test.js`.

- `index.json`: `{ profiles: [id], starters: [6 ids], near: { id: [ids, most alike first] } }`, made by `tools/ears_index.py` (24 directions, 36 frequencies).
- `ui/ears.js`: `parseMhr(ArrayBuffer) -> { ear(angle) -> { left, right, delayLeft, delayRight }, level }`, the same maths as the DLL.

Tests: 50 profiles, no 1034, no CIAIR; every file parses, is 48 kHz, and is louder in the near ear at +-90 degrees; every `near` list has 49 others;
`near.irc_1002` starts with 1005 and 1015; a cut-off file is refused; the credits name IRCAM, kcat, IDrinkLava and Kittaywoman.

## Task 3: the DLL, sound maths

Files: new `hook/sound.inc.c` (no Windows calls in this part), `hook/test_sound.c`; change `hook/build.bat`.

- `SoundCfg sound_parse(const char *line)`; `int ears_load(Ears *, const uint8_t *, size_t)`; `float sound_angle(float left, float right, int spread)`;
  `int sound_group(const uint8_t *router)` (music, effects, voices, announcer, none);
  `void sound_voice(SoundVoice *, const SoundCfg *, const Ears *, const float *in, int n, float *left, float *right)`.
- Distance: 4 echoes at 7, 13, 19 and 29 ms from 40, -55, 110 and -125 degrees, each -12 dB to -20 dB at 100 %, scaled by the setting.

Tests: the line parses, bad lines give the defaults; the maths equals the reference within -80 dB at 0, 14, -42 and 90 degrees; angles 4 / 14 / 34 / 90
for pans 0.012 / 0.04 / 0.124 / 1; blocks of 1 to 256 samples give the same sound as one long block; distance 0 adds nothing; silence stays silence;
switching on, off or to another profile never jumps more than the sound itself does; every bus number maps to its group.

## Task 4: the DLL, in the game

Files: `hook/sound.inc.c` (second part), `hook/sc6hook.c`.

- `sound_poll()` in the worker loop: reads the line and the profile when they change, loads the profile into the spare slot, then switches.
- First setting that is not a default: check the code bytes at `exe+0x9C52C`, `exe+0x69FE3` and `exe+0x698FC` and the mixer pointers, then place the call
  hook. Any difference: `state=unsupported`, nothing changed.
- Levels: a private copy of the router with its current and next gain scaled; the game's own router gets silence so its ramps go on.
- Delay: write the buffer length, then the game's own "device changed" flag. Back to Normal writes 0.
- More than 2 output channels: `state=surround`, 3D off, levels and delay on.
- Gap between two mixer passes longer than the buffer, more than 5 times in 10 s: one step slower, `slower=1`, one log line.

Tests: `test_sound.c` with a stand-in game image: wrong bytes change nothing; defaults change nothing; levels scale both gains; the counter steps down after
the sixth gap and not after the fifth. Then one real-game run: all settings changed while fighting, queue never empty at 33 ms, delay measured, log clean.

## Task 5: the Sound tab

Files: `ui/index.html`, `ui/app.js`, `ui/style.css`, `tools/layout_check.js`, `bridge/test/sound-ui.test.js`.

- The tab after Lighting, two columns: levels and presets left; Game volume, delay and 3D sound right. `#gfx-vol` moves here with its id and stored value.
- 3D sound switched on without a profile opens the ear test (a list only, until task 6). Texts for `surround`, `unsupported` and `slower`.

Tests: tab order; Game volume keeps its saved value; each control sends the whole settings; preset and levels follow each other; keyboard and gamepad reach
every control in screen order; layout check with the new tab, at all sizes.

## Task 6: the ear test

Files: new `ui/eartest.js`, `bridge/test/eartest.test.js`; change `ui/index.html`, `ui/app.js`, `ui/style.css`, `bridge/src/gameaudio/extract.js`, `tools/layout_check.js`.

- `createEarTest(index) -> { pair() -> [a, b] | null, pick('a' | 'b' | 'none'), step(), total(), winner() }`.
- `renderPath(profile, sound) -> { left, right }`: behind the head from ear to ear, then across the front.
- The clash: a guard sound from the player's game files, cached beside the menu sounds; if missing, a hit made by the launcher.
- Screen: headphone and left / right check, A / B compare, result against no 3D sound, Save / Try again / Cancel. Back returns to Options > Sound.

Tests: a listener who always prefers one profile gets it if it is a starter or among the six nearest to the best starter; at most 11 pairs; `none` never brings a
dropped profile back; all dropped starts the next six; no pair repeats; Cancel changes nothing; every step works with keyboard and gamepad.

## Task 7: finish

- README: why sound matters, from the owner's sources, each checked first and worded no stronger than it is: reaction to sound about 40-50 ms (2-3 frames)
  faster than to light (BioNumbers 110800, 110801; Shelton, SDSU), and better placing of sounds in a shooter with HRTF made for the player's own ears than
  with a generic one (TU Delft, 22 players). Ours is the closest of 50 profiles, not a measured ear. No claim that it wins matches.
  Also from the owner: a hit, guard impact or startup sound can be noticed up to 2-3 frames before seeing it, and sound delay eats that lead (wireless headsets most of all);
  with 3D sound, sounds at the same moment sit in different places, so a move is not buried under the music; a tournament can agree on one low-delay
  setup. Say "up to", and that headphones and sound card add their own delay.
- README (Sound tab, credits), pictures, MODLOG, all tests, layout check, installer with the Defender check.
- The owner sets the default distance and the preset levels by ear, on a test installer.
- **Two PCs, online with rollback**, 3D sound and Low delay on: no desync, no doubled or missing sounds, no crackling. No release before this passes.

## What to watch

1. Headphones unplugged or the output changed during a fight: the new stream must keep the chosen buffer and re-check the channel count.
2. The launcher closed or restarted while the game runs: settings stay as they were.
3. Replayed frames in rollback: no doubled sounds.
4. A profile file that is missing or damaged: 3D off with a message, the game's sound untouched.
5. The game hidden by the launcher and shown again: fades still work, no burst of sound.
