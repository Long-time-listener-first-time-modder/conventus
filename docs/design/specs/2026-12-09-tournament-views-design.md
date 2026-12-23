# Tournament views (part 2) — design

Date: 2026-12-09. Part 2 of 2 after `2026-12-09-tournament-roles-design.md` (part 1, merged as 1be21b5).
Status: the user asked (relayed by the main session) to go straight through design, plan and build at a steady pace
and to be asked only about live game tests or decisions that change what gets built. Every choice below not quoted
from the user is marked **(my call)**.

## Why

Tournaments should be watchable and broadcastable from the launcher, so the project can make videos of it in use and
draw testers. The user's words (part 1 brainstorm):
- Spectators "just watch the game as normal with a chat window to the right side that can be minimized."
- The Stream "can remove HUD elements (like chat overlay and connection overlay)".
- A Commentator "can see whatever is pushed to the Stream role."
- The Stream Tech controls the Stream, may watch through the Stream role on one PC, and is the only role with OBS
  tools, plugins (player cards, home country flags) and the local asset folders.

## Facts that shape it

- In-game watching exists: the server relays the players' confirmed inputs, the watcher's bridge feeds them to its
  DLL (`S6` type 8), and the game replays the fight about 2 s behind (`mode=replay`).
- The in-game overlay (`hook/overlay.inc.c`) is a click-through, never-activated, topmost layered window over the game.
  The bridge decides what it shows; the DLL only draws. OBS *game capture* records the game's own frames, not this
  window, so a game-capture feed is already free of our overlay.
- One PC runs one copy of SOULCALIBUR VI. The Stream Tech cannot watch four live games in the launcher.

## Split (my call), built in order

1. **Spectator chat in the game** (this document in full).
2. **Stream clean feed and Commentators**: Stream PCs show no chat and pick which HUD pieces stay (connection HUD,
   player names); Commentators' launchers follow the set on stream automatically; Stream Techs can switch a Stream's
   HUD pieces from the Stream crew tab. Own section below, detailed before it is built.
3. **Stream Tech tools**: the multiview board, an OBS-ready overlay page, plugin and asset folders. Own section below.

## Project 1 — spectator chat in the game

### Goals
- While someone watches a tournament set in the game, the tournament chat shows on the right side of the game window.
- It can be minimized to a small tab showing how many new lines arrived, and brought back.
- Works with keyboard, gamepad and mouse, in the launcher's look (see-through dark-gold panel, gold-outlined white text).

### Non-goals / anti-goals
- No typing in the game **(my call)**: the overlay never takes focus, so typing would need a keyboard hook while the
  game owns the window. Spectators type in the launcher's tournament chat as today.
- Players in a match never see the chat **(my call)**: no distraction, and nothing new on the players' screens.
- Nothing new on the network: the launcher already receives every chat line (`tn.line`); it hands them to its own
  bridge over the local link.

### Behaviour
- Shown only while the bridge is spectating a tournament set (`spectate` running) and the chat is not set to Off.
- Panel on the right edge, about 26% of the window wide, vertically centred over the lower two thirds; the newest
  line at the bottom; at most the last 8 lines, each wrapped to at most 2 rows, long words cut with "…".
  Role tags as in the launcher (Creator, Mod, Stream Tech, …), system lines (Conventus) dimmed.
- Minimized: a small tab at the right edge, "Chat" plus "(N new)" when lines came in since minimizing.
- Three states: **Shown**, **Minimized**, **Off**. Default Shown.
- Controls:
  - Keyboard: **Tab** in the game window switches Shown ↔ Minimized (the replayed fight ignores the watcher's keys).
  - Gamepad: **Back / View** button switches Shown ↔ Minimized.
  - Mouse and all three states: a "Chat in game" selector (Shown / Minimized / Off) in the launcher's tournament
    screen, visible while watching in the game.
- The state is remembered in the launcher (localStorage) for the next watch **(my call)**.

### How it works
- Launcher → bridge (local WebSocket): `{t:'spec-chat', lines:[{tag,name,text}], state:'shown'|'min'|'off'}`, sent on
  every new line and every state change while watching (last 8 lines only).
- Bridge → DLL: new `S6` type 10, JSON `{state, unread, lines:[{tag,name,text}]}`; empty body hides. Re-sent every
  second while spectating; the DLL drops a chat not refreshed for 3 s (same rule as the after-battle view).
- DLL → bridge: new `S6` type 11 `TOGGLE` (no body) from Tab or Back/View; the bridge flips Shown ↔ Minimized, tells
  the launcher (`{t:'spec-chat-state', state}`) and re-sends type 10. The bridge owns the state and the unread count.
- DLL drawing: the chat is drawn whenever no after-battle view is up, together with the connection HUD if that is on.
  The overlay window shows over a visible, focused game when a view, the HUD or the chat is up.
- Parser safety: type 10 is parsed by the same bounded JSON reader as type 4; at most 8 lines, fixed buffers
  (name 20, tag 12, text 160 characters); malformed input hides the chat. A C test feeds hostile input.

### Tests
- Bridge (node:test): `spec-chat` while spectating sends type 10 with the last 8 lines and the state; nothing is sent
  when not spectating or when Off sends an empty body; a type-11 packet flips the state, counts unread lines while
  minimized, tells the launcher; ending the spectate hides the chat.
- Launcher view helper (pure): `specChatLines(chat)` → last 8 `{tag,name,text}`, system tag kept.
- Hook C test: `ov_parse_chat` reads a normal message, caps lines and lengths, survives hostile input.
- Live check (ask the user first): watch a set with a second launcher and see the chat, Tab and Back/View.

## Project 2 — Stream clean feed and Commentators

Found while building: watchers never get the connection HUD (it only runs in a live GGPO match) and the player-names
HUD is not on master yet, so on master the only piece of our HUD on a watcher's game is the new chat. Part 1 also left
a gap: the server sends Streams and Commentators to the set on stream, but the launcher dropped that `sp.start`
unless the person had picked the set themself.

- **Follow**: a launcher whose player is a Stream or Commentator follows the set on stream in the game
  (`followSet(t)` sets the watched set from `tn.state`).
- **Clean feed**: a Stream's in-game chat is Off unless the Stream Tech turns it on for that Stream
  (`specChatFor`); a Commentator keeps their own chat choice **(my call: they read the room)**.
- **Switch**: `tn.streamChat {id, player, on}` on the server, allowed for Creator, acting Creator and Stream Techs
  (the crew's rule), only for Stream holders, logged, dropped when the Stream role goes; stored as `streamChat` (ids)
  on the tournament and so kept by the backup. Stream crew tab: "Chat in game: on/off" per Stream.
- Later, when the names HUD reaches master: the same per-Stream switch pattern for names (not built now).

## Project 3 — Stream Tech tools

- **Multiview board** (Stream crew tab, Creator / acting Creator / Stream Tech): one card per called or playing set:
  both players with seeds, round, score, state, a **Close** flag (both players at match point) and an **Upset** flag
  (the lower seed leads), "Put on stream" on each card **(my call, as the main session proposed)** — `setCards(t)`.
- **OBS overlay page**: `ui/obs.html`, served by the Stream Tech's own launcher (bridge) at
  `http://127.0.0.1:7462/obs.html` for an OBS Browser source (1920 × 1080, transparent): the set on stream's names,
  seeds, score, round and best-of, in the launcher look. Its launcher sends `{t:'obs', state: obsState(t)}` with
  every tournament update; the page polls `/obs/state.json` twice a second. Only a Stream Tech sees the OBS section
  (the user: "Only Stream Tech can access the OBS tools ... and local folders").
- **Assets folder**: `%LOCALAPPDATA%\SC6Netplay\stream\assets`; "Open assets folder" (Stream Tech) makes and opens it.
  `Name.png` (or .jpg / .webp) shows next to that player on the overlay. Served at `/obs/assets/<file>` by file name
  only (letters, digits, space, `_`, `-`; no paths), with the bridge's own-host check.
- **Plugins**: later, as the user said ("plugins we add later"); the overlay page and assets folder are where they
  will plug in.
