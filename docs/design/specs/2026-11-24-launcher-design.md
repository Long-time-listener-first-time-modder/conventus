# SC6 Netplay launcher: design (projects 1 + 2)

## Intent
One program that is the front end of SOULCALIBUR VI netplay. You open it, press Start, you're logged in (once, remembered),
pick Casual or Ranked, pick a fighter, see the VS screen, and you're fighting within seconds. The game itself never shows a
menu. It is preloaded and parked in the background. Created characters (project 4) and the creation-mode entry
(project 3) come later; this design leaves room for them.

## Goals
- Launcher window: title screen ("Press Start", keyboard or gamepad) → login / create account (remembered on this PC) →
  main menu **Casual · Ranked · Character creator · Options**.
- The game starts when the launcher starts, goes to its main menu by itself, and waits there out of sight.
- Matchup: launcher character select → launcher **VS screen** while the game sets up the battle → the game window comes
  forward at the battle intro → after the result the launcher comes back (result, rematch or back to menu).
- Playable on one PC now: a built-in test opponent (scripted GGPO peer) so a match can be started without a second player.

## Non-goals (this round)
- Created characters in matches (project 4), the creation-mode menu item (project 3: shown, marked "coming soon").
- Installer, auto-update, signing.

## Anti-goals
- Never use Bandai Namco's official online (offline Versus scenes only; never NETWORK / rank_* / player_match scenes).
- No visible game menus or "Press START on the controller" prompts during a launcher match.
- Nothing new downloaded or installed without asking.

## Approaches
1. **Edge app window + bridge as the local server (picked).** The bridge (Node, already runs next to the game) serves the
   launcher UI on 127.0.0.1 and opens it with `msedge --app=… --user-data-dir=<launcher profile>`: its own window, no
   browser chrome, storage kept across sessions. The game window is hidden/shown by sc6hook.dll (it runs inside the game)
   through the control file. No downloads: Edge ships with Windows 11, Node is installed.
2. Electron app: a real desktop app, packaging later is easier; needs an Electron download (~100 MB) and the same
   game-window control. Can be adopted later because the UI is the same web code.
3. Native (.NET/WinForms): needs an SDK and a rewrite of the existing UI. No advantage here.

## How it works
**Pieces:** lobby server (`server/`, unchanged protocol + login), bridge (`bridge/`, becomes the launcher host), launcher
UI (the existing `ui/` grows title + main menu + VS screens), mod + sc6hook.dll (preload/park, window control).

**Start-up:** `npm run launcher` in `bridge/` (later a shortcut): bridge starts, serves UI, opens the Edge app window,
starts the game through Steam (if not running) with a `park` trigger. The mod presses START at the title and stops at
the main menu (the existing direct flow, minus the versus step). sc6hook.dll hides the game window from the moment it
loads (`window=hide` in its control file) so the player only sees the launcher.

**Login:** the existing account system (30-day sessions). The token sits in the launcher profile's storage, so it
survives restarts. Title screen → resume session if valid, else login / create account.

**Match:** Casual/Ranked → server matchmaking → existing live character select → server `match.start` →
launcher shows the **VS screen** (both fighters, names, stage) and the bridge starts the match: override + direct files,
trigger; on the UDP link `mode=ggpo`. The UI gets bridge progress ("game loading", "linked", "battle"). When the mod
reports the battle scene, the bridge tells the DLL `window=show` (bring to front, focus) and the launcher steps aside.
After the result: DLL `window=hide`, launcher shows the result; "Rematch" re-queues the same opponent through the server,
"Menu" goes back. The next match leaves the battle via the mod's rematch path.

**Test opponent:** Options → "Practice vs test opponent" (dev): the bridge runs a local scripted peer (hook/out/test_ggpo
via netrelay) instead of a real player and skips the server. Proves the whole player-facing flow on one PC.

**Options (first cut):** lobby server address, input delay (auto/fixed), netcode (GGPO/lockstep), show-game-during-load
(debug), game folder (auto-detected), log out.

## Constraints and known facts
- Direct match from the parked main menu reaches the battle in ~20 s; cold boot to main menu ~50 s (2026-11-24 tests).
- Game display mode: hiding/showing only works cleanly in windowed or borderless mode. If the game is in exclusive
  fullscreen, the launcher asks the player to switch once (or the DLL forces borderless — left to the builder).
- Both players' launchers must use the same lobby server.

## Left to the builder
- Exact visual style of title/menu/VS screens (dark SC-like theme, consistent with current `ui/style.css`).
- How the mod reports "parked" / "battle" / "result" to the bridge (state file is fine).
- Gamepad support in the launcher (Gamepad API: d-pad/stick to move, A to confirm, B to go back).
