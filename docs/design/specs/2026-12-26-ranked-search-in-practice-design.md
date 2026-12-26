# Ranked search in Practice

Approved by the owner on 2026-12-26.

## What the player gets
1. Ranked > Purist or No Holds Barred opens the **Search filters** window (connection quality, opponent connection, max
   ping, opponent rank).
2. Character select (colour and weapon too), then the stage, then Practice behind its usual splash. The dummy is the one
   used last.
3. The search starts when the Practice fight is on screen. A small turning compass with "Searching" sits at the bottom edge.
4. Opening the Practice menu pauses the search (out of the queue); closing it resumes. The row **Stop search / Start
   search** turns it off until it is started again.
5. A match found: Accept / Decline over Practice. Declined by either player: practice and search go on.
6. Both accepted: no character select again. The fighter and stage chosen before (or changed in the Practice menu) are used.
   The VS screen covers the loading, with the game's announcer calling both fighters.
7. Exit to launcher stops the search and returns to Ranked, on the item that opened it.
8. "Search again" after a match opens Practice with the same fighter and stage and searches again.

## Approaches
- **The launcher window keeps the search, the bridge says when it may run (chosen).** The queue, offers and filters stay
  where they are; the bridge only knows Practice, the menu and the row.
- The bridge talks to the lobby server itself: a second connection and login; no gain.
- The server knows a "paused" state: needs a new server before any player can use it; leaving the queue does the same.

## Messages
- UI to bridge: `training { ..., search: 'purist' | 'nhb' }` starts Practice with a search. `search-state { on, stopped? }`:
  the server's answer (the compass shows only while `on`); `stopped` = the server ended the search, so the row says Start search.
- Bridge to UI: `practice-search { run }` whenever the search should start or stop.
- Game DLL: packet 19 gets flag 8 = draw the compass.
- Server: `cs.lock` takes `stage` (a code or "random"). Such a player is not asked for a stage. The match stage is drawn
  evenly from the players' choices; an older launcher that locks first still picks in its own window, and that pick is one of
  the choices. A server without this ignores `stage`; the launcher then answers its stage question by itself.

## Announcer
`VO_CMN.acb` in the player's own game files, decoded with the menu sounds (nothing shipped): `NAR_CHANAME_<fighter code>`
and `NAR_STAGEINTRO_<stage number>`. The VS screen plays left fighter, right fighter, stage. Uses the interface sound
switch and volume. A missing recording is skipped.
