# After-battle flow: overlay for every match, after the win animation, clearer choices - design

Date: 2026-12-11. Issue list items 4, 5, 6 (local test with bots). Builds on
`2026-11-26-post-battle-overlay-design.md`; that overlay, its peer handshake and the server rematch rules stay.

## Why
Testing showed three problems with the end of a match:
- **Lobby matches end abruptly.** The KO is decided, the bridge ends the match and you are back in the launcher. You
  never see the win animation or any overlay. The server excludes lobby matches from rematches (`matches.rs:377`,
  `:435`), so the bridge never opens the overlay (`agent.js:1216` needs a series).
- **The overlay opens too early.** It opens on the KO frame, over the win animation. A button still held or mashed
  from the fight can land on it. The cursor starts on Rematch, so you rematch by accident.
- **The overlay is confusing.** Five buttons sit in one row (Rematch, Stage Select, Character Select, Return to Search,
  OK). Rematch and OK both mean "ready", and the countdown is a small "0:24" in the corner.

## Goals
1. **Every launcher match gets the after-battle overlay**: casual, ranked, tournament and lobby.
2. **The game's win animation plays out.** The overlay opens when it ends. While waiting, the controller is held
   from the game, so the game's own result menu still never reacts.
3. **New layout**: a vertical list, a big countdown with a bar, and no OK button.
   ```
               YOU WIN                          Set 2-1  (first to 3)
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  0:24
      ▸ Rematch             same fighters, same stage
        Change character    pick a new fighter
        Change stage        same fighters, pick a stage
        ───────────
        Leave               back to the lobby / search
      Opponent: wants a rematch
   ```
   - Up/down moves the cursor. Confirm picks an entry.
   - **Rematch** means ready on the same setup. Picking a fighter or a stage from the sub-lists means ready on that
     changed setup.
   - **B** takes back your ready, until both sides have confirmed (the commit handshake).
   - The countdown bar turns red in the last 10 s.
   - The status line names the opponent's state: wants a rematch / is picking a character / is choosing the stage /
     ready / left.
4. **Lobby rematches only when nobody is waiting.** If another lobby member is in the queue, the overlay offers only
   **Back to lobby** and shows "Next: A vs B". When it ends, the rotation runs as today.
5. **Lobby set length.** The host picks **First to 1-5** for the lobby (default First to 1, today's behaviour).
   - Within a set the next game follows through the overlay. Rematch, Change character and Change stage stay
     available whether or not anyone is waiting.
   - **Leave** forfeits the rest of the set.
   - When the set is decided, the result goes to the lobby chat ("A defeats B 3-1") and goal 4 applies.
   - The overlay title row shows the score.

## Non-goals
- Pre-match stage select (item 9), the VS screen (item 1) and Fightcade-style lobby rows (item 2). These are separate
  designs.
- Faster stage or character changes. They still reload (about 23 s).

## Anti-goals
- An accidental rematch from a button held over from the fight.
- The game's own result menu reacting to anything.
- A lobby pair rematching while someone waits (outside a set).
- One player stuck in the overlay while the other has left.

## Approach
Only one sensible way: keep the existing overlay pipeline (the bridge's pure `PostBattle` state machine, then the
view JSON, then the DLL drawing it) and change it in place.
- **End of the win animation.** The game gives no reliable hook for it: its result menu is the next thing, and the
  DLL keeps that menu from opening. So the overlay opens after a fixed **win-animation delay** (my call: 6 s,
  measured and tuned in the real game). During the delay the bridge sends a **hold** view: the DLL takes the pads
  but draws nothing.
- **Input guard (my call).** For 0.5 s after the overlay appears, inputs are ignored. A button held when it appears
  still counts only after it is released (as today).
- **Sets in the server.** Lobby sets live in the Rust hub, modelled on the tournament set count (`tn_game_over`). The
  next game of a set is a rematch with `kind` same/change, exactly as today.

## Parts
- `bridge/src/postbattle.js`:
  - New menu: Rematch / Change character / Change stage / Leave.
  - No OK button, B to un-ready, an input guard.
  - Options `{ canRematch, set: {me, opp, ft} | null, leaveLabel }`.
  - The view gains `total` (seconds the window lasts), per-item `hint` and `sep`, and a right-side `score` line.
- `bridge/src/agent.js`:
  - Every match with a result opens the overlay: series for `lobby` too.
  - The hold view during the win-animation delay, then the overlay.
- `hook/overlay.inc.c`:
  - Draws the new menu: vertical rows, right-aligned dim hints, a separator, a countdown bar, a score text.
  - `hold:true` means capture without drawing.
  - `test_overlay.c` saves preview images of the new view.
- `rust-server/core/src/hub`:
  - Lobby `firstTo` (1-5, host setting via `lobby.create` / `lobby.settings`).
  - Rematches for lobby matches when the set is running or nobody else waits. The new match keeps `lobbyId`.
  - `match.result` carries `canRematch` and `set` {wins, firstTo}.
  - The set result goes to lobby chat; `release_lobby` waits for the set.
- `ui/app.js`, `ui/index.html`:
  - First to 1-5 select in lobby create and lobby settings (host only; mouse, keyboard and pad).
  - `match.result` is passed to the bridge for the overlay options.
- `tools/bots.js`: bots answer the overlay (pick Rematch after 2-5 s, sometimes Leave) instead of cancelling after 3 s.

## Testing
- Unit tests:
  - `PostBattle`: menu, un-ready, input guard, no-rematch mode, set score.
  - Hub: lobby rematch allowed or refused (queue), First to N set, forfeit by leave, chat result.
  - Bridge: lobby match opens the overlay; hold, then overlay after the delay.
- `test_overlay.exe` preview images go to the user for look approval before the real game.
- Real game against bots: lobby match (with and without someone waiting), First to 3 set, casual matchmade.
  Screenshots and a MODLOG entry.
