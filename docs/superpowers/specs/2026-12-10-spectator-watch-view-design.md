# Spectator watch view: chat on the right, fullscreen with a chat widget (2026-12-10)

## Intent
Watching a tournament set should feel like a live-stream site. The user's words: "I want to build the chat overlay for
spectators watching a match. The style should be like most live stream providers use. Chat on the right and the game
window resized with the ability to go fullscreen using overlay widgets." And: "I want chat to disappear in fullscreen
and a small widget in the bottom right corner brings it back up and resizes the gameplay to the left and vice versa."

## How spectating works today (what this builds on)
- A spectator's own game replays the players' inputs about 2 s behind (sp.start → bridge `spectate`, DLL mode=replay).
  There is no video: the picture is the spectator's real game window.
- Only tournament sets can be watched (`tn_watch` with a setId; the lobby server relays inputs for tournament games only).
- Tournament chat exists (`tn.chat` / `tn.line`); the launcher's tournament page has the log and a text box.
- The in-game overlay already draws a read-only chat panel on the right, or a "Chat (N new)" tab when minimized
  (`hook/overlay.inc.c`, S6 type 10/11, Tab and pad Back/View toggle; launcher "Chat in game: Shown / Minimized / Off").
- The bridge can only hide/show the game window (`sc6hook_window.txt`, applied by the DLL, heartbeat-refreshed).

## Spike (2026-12-10, throwaway, nothing kept)
Game started from Steam in Borderless (2560×1440). `SetWindowPos` from outside to 1920×1080 at (0,180): the picture
scaled cleanly, client area followed. With another window focused in the right strip, the title screen kept
animating (screen-grab hashes changed every second). Back to 2560×1440: clean. Not yet proven: a replayed battle while
the game is not focused (an old note says UE4 stopped presenting frames unfocused, seen in a different setup).

## Goals
- **Side by side** (the default while watching): the game sits on the left as the largest 16:9 picture that leaves a
  chat column on the right; the column holds the set's player names and score, the tournament chat with a text box,
  and buttons: Fullscreen, Stop watching.
- **Fullscreen**: the game fills the screen; chat is gone; one small widget in the bottom-right corner ("Chat", or
  "Chat (N new)" in gold when lines arrived) brings side by side back.
- Switching either way: the widget or button with the mouse, Tab on the keyboard, Back/View on the pad.
- Fits the launcher look (crimson moon, gold-outlined white text); mouse, keyboard and gamepad everywhere.

## Non-goals
- No video capture or streaming. No watching of lobby (non-tournament) matches. No change for players in a match.
- Streams keep their clean feed (fullscreen, no widget, no chat unless the Stream Tech turns it on, as today).

## Anti-goals
- The game window must never be left resized, topmost or hidden wrongly after watching ends, the launcher closes or crashes.
- No extra delay or frame drops in the replay.

## Approaches considered
1. **Launcher is the chat column; the DLL places the game window** — picked by the user. Real text input, launcher
   look and controls for free.
2. Everything drawn by the game mod — tidy, but chat read-only unless text input is built in C.
3. Capture the game picture into the launcher page — heavy, adds delay; ruled out.

## Design
**Window placement (DLL, `sc6hook.c`).** `sc6hook_window.txt` gains two states besides hide/show: `side` and `full`
(same heartbeat and stale rules: stale = shown normally at full size). The DLL places its own window on its monitor:
- `side`: chat column = max(26% of the monitor width, 360 px); game = largest 16:9 that fits the rest, left edge,
  vertically centred; window made topmost so the launcher (focused, full-screen behind it) never covers it.
- `full`: whole monitor, topmost.
- `show` / `hide` / stale: back to the whole monitor, not topmost (today's behaviour).
- Exclusive fullscreen (FullscreenMode=0) cannot be resized: the launcher stays on today's view and shows a note
  "Set Display to Borderless in Options for the side-by-side view".

**Launcher (Edge stays full screen behind the game).** While watching a set (not as a Stream), a new watch screen
fills the right strip at the same width the DLL uses (it reads the strip width from the bridge): names + score from the
tournament state, the tournament chat log and box, Fullscreen and Stop watching. The left part of the page is plain
dark (it sits under the game). In Fullscreen the launcher keeps focus (so pad and keys still reach it) and shows
nothing; Tab / Back / Esc there go back to side by side.

**Fullscreen widget (DLL overlay).** Reuses the minimized chat tab, moved to the bottom-right corner. The overlay
also shows while the launcher is the foreground window in `full` (today it shows only over a focused game). A mouse
click on the widget lands on the game window (topmost); the game's window procedure, already subclassed for Tab,
catches clicks inside the widget's rectangle and sends TOGGLE (type 11). No other click reaches anything new.

**Bridge.** `spec-view {view:'side'|'full'}` from the launcher → window file + chat state; TOGGLE from the DLL flips
the view and tells the launcher. Ending the watch (sp.end, Stop watching, new match, launcher closing) restores
`hide`. Streams never get `side`.

**Removed (user's decision, 2026-12-10: "Remove it").** The floating in-game chat panel (today's "Shown") and the
launcher's "Chat in game: Shown / Minimized / Off" selector go away; the panel drawing code and its tests go with
them, the minimized tab stays as the fullscreen widget. Streams keep their clean feed through the Stream Tech switch
(tn.streamChat on = the widget shows for that Stream).

**Names + score bar (user's decision, 2026-12-10: "Add the bar").** In Fullscreen the overlay also draws a small bar
at the top centre: left player's account name, set score (e.g. "2 – 1", first to N underneath in small text), right
player's name, sides as in the game. Launcher look in the overlay's own palette (see-through panel, gold frame, white
text). Data: the launcher sends `{left, right, scoreL, scoreR, firstTo}` with `spec-view`, from the tournament state
it already has (sp.start players + the set's score); the bridge passes it to the DLL in the chat packet (type 10
gains an optional `bar` object; caps like the chat lines). Not shown side by side (the chat column shows the same)
and not on a Stream unless its chat is on.

**Emoji picker (user's decision, 2026-12-10: "Add emoji picker").** A ☺ button beside the chat box (watch column
and the tournament page's chat) opens a grid of 24 emoji; mouse click, arrows + Enter, or d-pad + A inserts one at
the text cursor; Esc / B closes. Plain Unicode text: the server already passes it (it strips control characters
only), so nothing changes there. Custom picture emotes are a later, separate piece.

## Left to the builder
Exact column width and layout, wording, file split, test rigs (bridge node:test for view switching and cleanup, C rig
for placement maths and the widget hit test, launcher view helper tests), the live check with a second launcher
watching a real set (focus + frames during a replayed battle), MODLOG entry.
