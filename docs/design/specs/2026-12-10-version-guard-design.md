# Version guard: no match, no crash on mismatched builds (design, 2026-12-10)

**Status: approved and built 2026-12-10** (see MODLOG "Version guard"). The user added one requirement: the launcher
must warn that an update from GitHub is required to matchmake. Decisions taken while building: the lobby server gates
on its own compiled-in NETCODE (server and launcher ship together) instead of tracking the newest netcode seen, so a
client sending a high number cannot lock others out; outdated players can still log in, chat and watch; the warning
banner has no Dismiss.

## Why
The user's idea, not yet seen in the wild: once testers install builds at different times, two players (or one player's
launcher and their own game files) will run different builds. Different hook/netcode builds in one GGPO match desync on
the first rollback or worse; an old DLL under a new launcher can misread new control files. A mismatch must end in a
clear message, never a desync, hang or crash. On 2026-12-09 the game ran a DLL from one branch under a launcher from
another and nothing noticed.

## Goals
- Two players are only ever linked when their netcode matches.
- The launcher knows when the game's mod files (sc6hook.dll, main.lua) are not the ones it shipped with, repairs them
  when the game is closed and blocks online play (with a clear message) when the game already loaded the wrong ones.
- A SOULCALIBUR VI update that moves the code the hook patches is reported as "the game was updated, Conventus needs an
  update", online blocked, offline play untouched.

## Non-goals
- Automatic download of new releases (the update check / lobby `outdated` already point to the download).
- Cross-version play (old and new netcode talking to each other).

## Anti-goals
- A false mismatch that blocks a correct install (the check must fail open only for unknown/old launchers' missing data
  on the server side, and fail closed for netcode differences between two known builds).
- Writing into the game folder while the game runs.

## Approaches
1. **Netcode number + build stamp everywhere (chosen).** One integer `NETCODE` (bumped by hand whenever the DLL's GGPO
   session, input format, control-file format or the bridge-bridge protocol changes) plus the release `VERSION`. Each
   component carries both; the lobby pairs on `NETCODE`, the launcher compares the mod files' stamp with its own.
   Cheap, explicit, testable.
2. Hash of the DLL/Lua files as the identity. Exact, but every rebuild (even a comment) splits players, and the server
   can't tell "newer" from "different".
3. Check only at the lobby (launcher version string). Misses the local mod-file mismatch, which is the case that already
   happened.

## Design
- **Stamp.** `bridge/src/config.js` exports `NETCODE` (start at 1). `hook/sc6hook.c` has `#define SC6_NETCODE 1` and
  `SC6_VERSION`, embedded as the marker string `SC6HOOK-BUILD version=<v> netcode=<n>` (readable from the file on disk)
  and written at DLL load into `sc6hook_info.txt` (`version=.. netcode=.. hooks=ok|failed:<which>`). `main.lua` has
  `MOD_VERSION`/`MOD_NETCODE` and writes `sc6probe_info.txt` at load. `installer/build.ps1` stamps all three from one
  place (the existing version stamp step) and a test fails if they differ in the repo.
- **Launcher self-check** (bridge): at start and before each match, read the marker in the mod folder's DLL and the
  `main.lua` header; if they differ from the launcher's own stamp and the game is not running, copy the bundled mod
  files over (the installer bundles them; the launcher keeps a copy under its install dir) and log it. If the game is
  running, compare the loaded stamps (`*_info.txt`); on mismatch the launcher shows "Restart SOULCALIBUR VI to finish
  updating Conventus" and refuses queue/challenge/tournament play until a restart shows matching stamps.
- **Game update:** `hooks=failed:<which>` in `sc6hook_info.txt` → the launcher shows "SOULCALIBUR VI was updated and
  Conventus does not support this game version yet" and blocks online play; offline untouched (the DLL already refuses
  to patch unknown code).
- **Lobby:** login/register/resume already send `version`; add `netcode`. The hub stores it per connection. Matchmaking
  only pairs equal netcode; a challenge / tournament set between different netcode is refused with
  `version_mismatch` ("<name> is on a different Conventus version"). A client that sends no netcode (older build) is
  treated as netcode 0 and only paired with netcode 0.
- **Backstop at link time:** `match.start` carries both players' netcode; the bridge refuses to write `mode=ggpo` when
  they differ (reports `link-lost version`), so nothing reaches the game.

## Left to the builder
File layout of the self-check module, exact UI placement of the messages (must fit the launcher theme and work with
mouse, keyboard and gamepad), where the launcher keeps its bundled copy of the mod files.
