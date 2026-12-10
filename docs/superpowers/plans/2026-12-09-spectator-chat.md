# Spectator chat in the game — Implementation Plan

> Executed inline (superpowers:executing-plans, no subagents). Steps are RED → GREEN.

**Goal:** the tournament chat shows on the right of the game window while watching a set in the game; Shown /
Minimized / Off; Tab, Back/View and a launcher selector.
**Spec:** `docs/superpowers/specs/2026-12-09-tournament-views-design.md`, "Project 1".

## Global constraints
- Bridge owns the chat state; the DLL only draws and reports TOGGLE. No new network traffic.
- Every control works by keyboard, gamepad and mouse; launcher look kept.
- `hook/sc6hook.c` keeps CRLF; MODLOG keeps its endings; never touch Bandai Namco online scenes.

## Review focus
1. Chat sent while not spectating (players must never get it). 2. Hostile chat text (long words, control chars,
quotes, emoji) in the DLL parser. 3. Toggle while Off (must stay Off). 4. Spectate ends → chat hidden at once.
5. GDI leaks when the chat redraws every second.

### Task 1: bridge (`bridge/src/agent.js`, test `bridge/test/spectate.test.js`)
- Tests: `spec-chat while spectating sends type 10 with the last 8 lines and the state`;
  `no type 10 when not spectating`; `Off sends an empty type 10`; `type 11 flips shown/min, counts unread, tells the UI`;
  `spectate-end hides the chat (empty type 10)`.
- Code: `Agent.specChat(msg)`, `Agent.sendChat()`, `chatPacket(obj|null)` export; DLL type 11 → `toggleChat()`;
  1 s resend timer in `sp.timers`; `endSpectate` sends the empty packet.

### Task 2: DLL (`hook/overlay.inc.c`, test `hook/test_overlay_safety.c`)
- Tests: `ov_parse_chat` normal message (state, unread, 3 lines with tag/name/text); 20 lines → 8 kept (the last 8);
  hostile input (unterminated string, stray `]`, 10 KB text) returns without hanging and caps lengths; drawing the chat
  300 times leaks no GDI objects.
- Code: `OvChat` struct, `ov_parse_chat`, `ov_draw_chat`, type 10 in the packet loop, 3 s staleness, Tab in
  `ov_game_proc` and Back/View (0x0020) edge read while the chat is up → type 11; overlay shows when the chat is up.
- `test_overlay.c` saves `out\test_overlay_chat.bmp` (screenshot check by eye).

### Task 3: launcher (`ui/tournament-view.js`, `ui/tournament.js`, `ui/index.html`, test `bridge/test/tournament-view.test.js`)
- Test: `specChatLines` keeps the last 8 `{tag,name,text}`.
- Code: send `spec-chat` on `tn.line`, on `sp.start` and on selector change while `S.tnWatch`; handle
  `spec-chat-state`; "Chat in game" selector (Shown / Minimized / Off) shown while watching; localStorage `sc6.specChat`.

### Finish
- MODLOG entry; bridge, server and hook builds/tests green; commit on `tournament-spectate`. Live check only with the
  user's go-ahead.
