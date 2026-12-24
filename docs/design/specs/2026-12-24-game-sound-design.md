# Game sound: headphone 3D sound, levels and lower delay

Status: waiting for the owner's approval. Nothing here is in a release. Lab results are in MODLOG on the local branch `audio-delay`.

## Why

The game pans nearly every fight sound to the middle and holds about 57 ms of finished sound in a queue. The owner uses DSOAL (HRTF, an ear profile per
person) in other games and wants that here, with a setup in the launcher that finds the right profile, plus sound presets and less delay.

## What the player gets

A new **Sound** tab in Options, between Lighting and Controls:

| Control | Choices | Default |
|---|---|---|
| Game volume (moves here from Game) | 0-100 % | as set now |
| Preset | Game default, Competitive, Music, Custom | Game default |
| Music, Effects, Voices, Announcer | 0-150 % each; changing one makes the preset Custom | 100 % |
| Sound delay | Normal (67 ms), Low (33 ms), Lowest (25 ms, may crackle) | Normal |
| Headphone 3D sound | on / off | off |
| Find my ear profile | opens the ear test | - |
| Ear profile | list of 50, for people who know theirs | none until chosen |
| Spread | 0-200 % | 100 % |
| Distance | 0-100 % | set by the owner in a listening test |

- **Competitive**: music 50, effects 120, voices 110, announcer 80. **Music**: music 130, effects 85, others 100. Starting values, tuned by ear.
- Everything applies at once, also in a fight, without restarting the game. Everything is only on this PC.
- 3D sound cannot be switched on before a profile is chosen; pressing it opens the ear test.
- If the game is given more than two channels (Windows spatial sound or real surround is on), 3D sound stays off and the tab says: "Turn off spatial
  sound in Windows to use this. Two at once sound smeared." Levels and delay still work.
- In fights, music, the announcer and the reverb are not placed in 3D. The quieter sound with a far camera is the game's own and stays.

## The ear test

A full-screen page in the launcher's style, about two minutes, with mouse, keyboard and gamepad. It runs in the launcher, with or without the game.

1. **Get ready.** "Put on headphones. Turn off spatial sound." Left and right check: a sound on each side; "Swap" if they are the wrong way round
   (that only shows a hint to turn the headphones round).
2. **Compare, two at a time.** A sword clash travels behind the head from ear to ear, then crosses in front. A and B switch between two profiles while it
   repeats; the player picks the better one. Question on screen: "Which one stays in front when it is in front, and passes behind your head, not
   through it?" The front counts because nearly all fight sounds come from there.
3. **Order.** Six very different profiles first (five comparisons), then the six most like the winner (six comparisons). How alike two profiles are is
   worked out once from their data and shipped as a list. "Neither is good" drops both.
4. **Result.** The winner against no 3D sound, on a short made-up fight. Save, Try again, or Cancel. The last three winners stay marked in the list.

The owner's own choice is the first check of step 3: irc_1002's nearest neighbours by this measure are 1005 and 1015, the ones they also liked.

The clash comes from the player's own game files, read like the menu sounds. If it cannot be read, the launcher makes a metallic hit itself.

## Approaches considered

1. **HRTF on the surround output.** Simple, but the side channels are about 29 dB down and the rear is silent. Rejected.
2. **HRTF on the 21 sound groups.** Possible without code patches, but both fighters' swings share a group. Rejected.
3. **HRTF on each single sound (chosen, proven in the lab).** Each sound has its own position; about 0.4 % of one core; no extra queue.
4. **Shipping OpenAL Soft / DSOAL.** The game does not use DirectSound or OpenAL, so there is nothing for them to replace. Rejected.

For delay: ASIO and WASAPI exclusive mode were rejected. A 25-33 ms shared buffer is as short, and other programs keep their sound.

## How it is built

- **DLL**, new `hook/sound.inc.c` from the lab's `hrtflab.inc.c` and the buffer switch of `audlat.inc.c`. One hook at the voice mix call does the group
  levels and the 3D placement. No recording code, keys or lab files ship.
- **Launcher to DLL**: `sc6hook_sound.txt` in the mod folder, written by the bridge and checked there, polled like the volume file:
  `delay=33 hrtf=1 profile=irc_1002 spread=100 distance=30 music=100 effects=100 voices=100 announcer=100`.
- **Groups**: music = bus 1; effects = 3-7, 10, 11; voices = 8, 9, 16-18, 20; announcer and 2D voices = 12-15, 19. Menu sounds (bus 0) are left alone.
- **Profiles**: 50 `.mhr` files at 48 kHz (about 2.2 MB) in the app folder. The DLL and the launcher read the same files.
- **Distance**: a few early echoes of the same sound, each from its own direction, 7-30 ms later and 12-20 dB down.
- **Angles**: the curve the owner approved: 4 degrees close up, 14 at normal distance, 34 for the widest swing, 90 at the edge.

## Safety

- Before anything is changed the DLL compares the game's code bytes and checks that the mixer looks as expected. If not: feature off, one log line, the
  tab says it is not available for this game version. The game itself keeps playing.
- With default settings nothing is hooked: the sound path is the game's own.
- The sound code never waits, allocates memory or writes files in the game's sound thread. Settings are swapped in whole.
- It reads and changes sound only: no fight state, inputs or network. Matches stay in step whatever each player sets.
- If the queue runs empty more than 5 times in 10 s at Low or Lowest, the DLL goes one step slower and the launcher says so once.

## Licences and credits

- The 50 IRC profiles: IRCAM Listen database, "public and available for any use", with a wish to be acknowledged (terms as recorded in Debian's libmysofa
  package; IRCAM's own page is offline). They are used as converted for OpenAL Soft.
- Left out: IRC_1034 (marked as possibly broken in IDrinkLava's video, and an outlier in our comparison) and CIAIR (own terms not found).
- README and the tab's help credit IRCAM, kcat (OpenAL Soft, DSOAL), IDrinkLava (the test method and guide) and Kittaywoman (configs).

## Tests before release

1. Automatic: the 3D maths against the reference; the settings file; the ear test's order; every window size with the extra tab; all inputs.
2. This PC, Practice: all settings while playing, no empty queue at Low over 10 minutes, delay measured again.
3. **Two PCs, online with rollback:** no desync, no doubled or missing sounds in replayed frames, Low delay without crackling. This decides whether
   Low can become the default later. It ships as Normal.
4. The owner sets the default distance and the preset values by ear.

## Not included

Night mode (softer loud moments), bass and treble, 7.1 speakers, height, head tracking, 3D sound for music. Each can be added later.

## Order of work

1. Sound tab with levels, presets and delay. 2. 3D sound with the profile list, spread and distance. 3. The ear test. 4. Two-PC test, README and
pictures, one release.
