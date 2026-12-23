# Post-battle overlay + in-fight connection HUD - design

Date: 2026-11-26. Replaces the "in-game rematch via the game's own menu" design (2026-11-25), which failed: the game's
after-battle menu can't be intercepted, three of its five options leave broken stage state, and it locked up once.

## Why
The mod exists to get people playing SOULCALIBUR VI together again and rebuild the community. Every feature has to be
seamless, easy, and work as expected; the mod must never make something worse than the game itself does. Rematch in
the game is near-instant (about 3 s), so ours must be too.

## Goals
1. After every launcher match, on the win/lose screen, our overlay appears immediately instead of the game's menu:
   **Rematch, Stage Select, Character Select, Return to Search, OK**, with a **30-second countdown**.
2. **Rematch** starts the same fight again at once (the game's in-place restart, about 3 s).
3. **Stage Select**: a quick stage list. Either player can open it; the first to open it chooses; the other sees
   "Opponent is choosing the stage".
4. **Character Select**: a character list; each player picks their own fighter.
5. **OK**: confirms the choices made. The next fight starts once both players have pressed OK.
6. **Return to Search**, or the countdown reaching zero: both players go back to the launcher's match search.
7. **In-fight HUD**, bottom centre: ping (ms), each player's connection type (Wired / Wi-Fi), signal bars, rollback frames.
8. Ranked: the first 3 matches of a series are rated, later ones friendly (server rule, already built).

## Non-goals
- Spectators, chat, random-stage button, stat history.
- Making stage/character changes near-instant (follow-up: preload research, see Approaches).

## Anti-goals (a failure even if it "works")
- The game's own after-battle menu ever appearing, or reacting to a button press, in a launcher match.
- A Rematch slower or less reliable than the game's own.
- Any desync, lockup or wrong stage/collision/names after an overlay choice.
- One player stuck in the overlay while the other has left.

## Facts this design rests on (measured 2026-11-26, throwaway tests)
- Calling the battle scene's `RequestRestartBattle` from the mod restarts the fight in place: 9/9 runs, about 2.75 s to
  `OnRestart`, no crash; 3 of them with GGPO re-armed against the scripted peer: clean (no stalls, verify bad=0).
- Changing `StageSetup.StageIndex` before the restart does nothing (map not reloaded).
- Changing the two fighters' profiles before the restart works only for fighters already loaded (side swap worked,
  name labels stayed stale); a fighter not loaded spawns invisible (models not loaded).
- The launcher's direct start (main menu -> Setup JSON with stage + characters) gives the right stage, collision and
  names, about 23 s.
- The DLL already reads ping, kbps and rollback counts/depth from GGPO (`hook/ggposess.inc.c`).
- The round-2 lockup seen with the game's menu (opponent picked first) is unexplained; it did not occur in the tests.

## Approaches considered
| | Rematch | Stage / character change |
|---|---|---|
| A. Game's own menu (old design) | 3.5 s | broken stage state - rejected |
| **B. Our overlay; fast restart for Rematch, reload for changes (chosen)** | about 3 s | about 23 s, correct |
| C. Our overlay; preload new fighters/stage, then fast restart | about 3 s | about 3 s if possible - unproven, deep research |

B was picked (user, 2026-11-26): Rematch, the most used choice, is near-instant; changes are correct; C can later speed
up changes without changing the overlay.

Overlay placement: drawn **inside the game by our DLL** (my call), not the launcher window on top: works in full screen,
never takes focus, and the DLL can read the controller for the overlay while hiding those presses from the game - which
is also what keeps the game's own result menu from ever opening. The HUD needs the same in-game drawing layer.

## Design

### Parts and who owns what
- **Bridge (agent.js)** owns the post-battle state machine for both players: overlay phase, choices, OK states, the
  timer, the peer messages and the server calls. It already has the series, peer link and server rematch messages.
- **DLL** draws the overlay and HUD and reads the controller while the overlay is up; it reports button actions to the
  bridge and draws whatever state the bridge sends (it decides nothing itself). Channel: the existing local
  bridge<->DLL link (builder picks the transport already used there).
- **Mod (main.lua)** detects the result screen (already does: result.txt) and runs the fast restart on request.
- **Server (hub.js)**: keeps the rematch rules already built (both must agree, 170 s window, 3 rated then friendly,
  cancel/void, offline/busy). A changed stage/characters is a new match in the same series.

### Flow
1. Fight ends -> result screen -> the mod reports the result -> the bridge opens the overlay on both PCs (both see the
   same countdown, started from the bridge's own clock when its result arrives; the peers share the deadline).
2. While the overlay is up, the game gets no controller input from either player.
3. Choices:
   - **Rematch**: shows "Waiting for opponent" until both picked Rematch (my call: a rematch needs both players, as in
     the game). Then the server confirms (`match.rematched`), the bridge re-arms GGPO (frame-0 wait), the mod calls the
     fast restart with the agreed seed. Overlay closes.
   - **Stage Select**: first to open it owns it (peer message decides ties by the earlier timestamp, then side 1). List of
     the 24 regular stage codes; picking one returns to the main overlay showing the new stage to both.
   - **Character Select**: each player picks their own fighter from a list; both see each other's pick.
   - **OK**: lights "Ready" for that player. When both are ready: no change -> same as Rematch; any change -> reload.
     Changing a choice after OK clears both players' OK.
   - **Return to Search** (either player) or **countdown zero**: series ends for both, both launchers go to their
     match search screen (casual/ranked, the mode they came from), the other player sees why (toast).
4. Reload (changed stage/characters): game hidden behind the launcher's loading cover, back to main menu, direct start
   with the new stage + characters, GGPO linked as for a new match, about 23 s. Before any reload, the overlay shows
   "Loading next fight...".
5. Countdown: one 30 s countdown from the overlay opening, covering the pickers too (my call; it does not restart on
   each choice). The last 10 s are highlighted.

### Overlay look (sketch)
```
            YOU WIN                                   0:24
   [ Rematch ] [ Stage Select ] [ Character Select ] [ Return to Search ] [ OK ]
   Stage: Ostrheinsburg Castle        You: Sophitia  (Ready)   Opponent: Astaroth
```
Lists are a simple vertical list, d-pad/stick to move, A to pick, B to go back. Mouse optional (builder's call).

### HUD (during fights)
Bottom centre, small, always readable:
```
   ▂▄▆█  84 ms   Wired / Wi-Fi   Rollback 2.1
```
- Ping: GGPO ping. Connection type: each bridge reads its own active adapter type and sends it over the peer link.
- Bars (my call): 4 bars < 60 ms, 3 < 100, 2 < 150, else 1; one bar less while packet loss is seen.
- Rollback: average frames rolled back over the last second (raw count flickers).

### Reused vs dropped from the uncommitted 2026-11-25 rematch work
Reused: server rules and tests (hub.js), bridge series phases / peer leave / seriesEnd / back-to-mode-screen, DLL
frame-0 wait release on mode=off, UI series handling. Dropped: game-menu pick detection (OnRequestInputCommand hooks,
pick file), "random"/"setup" restart paths. Kept as a safety net: the stage "dirty" flag + game restart if the game's
own setup scene ever runs. The throwaway spike code (main.lua spike block, LoadAsset fallback in findProfileFor,
tools/spike_*.py) is removed before building.

## Constraints
- Offline Versus scenes only; never touch Bandai Namco's official online.
- No new downloads without the user's OK (e.g. a UI library for in-game drawing must be asked for first).
- The game must never be left with stale stage state (existing dirty-flag rule).

## Left to the builder
- How the DLL draws (Present hook + own minimal renderer, or a UI library if the user OKs the download).
- Font, colours, exact layout; character names/portraits source (names via the game's own name lookup).
- Character list: only fighters available on both PCs (exchange lists over the peer link).
- Fixing stale name labels is not needed in this design (side swaps are not offered).

## Verification
- Bridge/server unit tests for the state machine (both Rematch, stage ownership race, OK clearing, timer expiry, leave,
  peer loss in every phase).
- Live: 5 Rematches each pick order (find or rule out the round-2 lockup); one stage change; one character change; timer
  expiry; Return to Search from each side; HUD readable over a fight; the game's own menu never opens.
