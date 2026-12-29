# Fix checks, 2026-12-11

Branch `fixes-2026-12-11` (local, not pushed, not merged into master). One commit per batch, oldest first.
Every commit was tested on its own in a separate worktree: Rust core (`cargo test -p sc6-core`), `server` and
`bridge` suites, plus a syntax check of every launcher script. All pass. The hook DLL compiles; its overlay rig
fails the same 2 window-focus checks as master does. Nothing here has been tried in the game yet.

For a two-player check, run the test server with bots (`node tools/bots.js`) and one launcher, as before.

| # | Commit | What changed |
|---|---|---|
| 0 | `48689f6` | Bridge end-to-end test sends the launcher version on register (it failed on master too; no game change) |
| 1 | `69e4a17` | Tournaments: an open cup restored after a server restart keeps its entrants but everyone checks in again |
| 2 | `56f16fa` | Hook overlay: the new after-battle menu drawing (score, countdown bar, row hints), launcher-style panel corners |
| 3 | `9015e98` | Server lobbies: challenges only, Looking to fight, many fights at once, First-to-N sets, watch one fight, ping, stage choice |
| 4 | `9966567` | Bridge: after-battle menu reworked, win animation first, lobby fights streamed to watchers, one launcher window, log lines |
| 5 | `e3abb52` | Launcher scales down as well as up (16:10, 16:9, small windows) |
| 6 | `6891b5f` | On-screen keyboard: hold LT for Shift, L3 caps lock |
| 7 | `8551216` | Options: A / Enter to start changing a value, A or B to finish |
| 8 | `438db2d` | Home: Send report under the profile card |
| 9 | `c5ea73a` | Same corner marks on every frame; uniform borders, sizes, spacing |
| 10 | `2122573` | Character select: your fighter in the centre, first to lock in picks the stage, VS screen |
| 11 | `ca3fca9` | Lobby screen: Looking to fight toggle, two lists, Watch per fight, set length, ping |
| 12 | `7e4c209` | Test bots follow the new lobby rules |
| 13 | `b8effee` | Tournaments: Drop out of a running cup |

## 1. `69e4a17` Tournament check-in after a restart
1. Create a tournament (Bot Cup or your own), join it, then stop and restart the server while it is still open.
2. Open the tournament again. You should see the same entrants, each marked as not checked in.
3. Check in. You should be marked as here again; the cup can start once everyone has checked in.

## 2. `56f16fa` After-battle menu drawing in the game
1. Win or lose a Casual match against a bot.
2. After the win animation, a panel appears at the bottom centre: title, set score (in a lobby set), a countdown bar, and rows Rematch / Change character / Change stage / Leave, each with a short grey hint on the right.
3. The panel corners should look like the launcher's gold corner marks.

## 3. `9015e98` Server lobby rules
1. In the Bot Lounge, with Looking to fight Off, ask a bot to challenge you (`!challenge`). Nothing should reach you; with it On, the challenge arrives.
2. Start a fight with one bot while two other players fight: both fights should run at the same time.
3. In a lobby with First to 3, the set score carries over each rematch, and a new set starts after one player reaches 3.

## 4. `9966567` After-battle flow, one launcher window, log
1. After a match, press buttons straight away: nothing should happen for the first half second, then the menu answers.
2. Pick Change character, choose a fighter: that counts as ready. When the opponent is ready too, the next fight loads with the new fighter.
3. Open the launcher a second time while it runs: no second window opens; the running launcher's window comes to the front. (The "replaced" cover only shows on a window left over from a launcher that was closed, if it reconnects.)

## 5. `e3abb52` Launcher scaling
1. Set Windows to 1366x768 or 1280x800 (or make the launcher window small).
2. Open Home, Options and a lobby. Nothing should need a page scrollbar; everything shrinks to fit.
3. At 1920x1080 and above, the page should look as before (scaled up, not stretched).

## 6. `6891b5f` On-screen keyboard Shift and caps lock
1. Open the keyboard on a text field with a pad (e.g. lobby chat).
2. Hold LT and press A on a letter: a capital is typed; release LT and the next one is small.
3. Click L3: the Shift key shows Caps and letters stay capital until you click L3 again. The hint bar shows "Hold: Shift" and "Caps lock".

## 7. `8551216` Options edit mode
1. In Options, move to a dropdown or slider with the pad and press A: it gets a bright gold ring.
2. Left / right now change the value; up / down do not leave the control.
3. Press A or B: the ring goes, the value stays, and up / down move between options again.

## 8. `438db2d` Send report placement
1. Open Home.
2. Send report should sit directly under the profile card, not in the menu list.
3. Reach and press it with mouse, keyboard and pad; it opens the Send report dialog.

## 9. `c5ea73a` Frame corners and uniform look
1. Compare a plain panel (Home profile) with a scrolling one (lobby member list, Ranked table, tournament bracket) in both looks (Dark and game look).
2. The corner studs and brackets should sit the same way on all of them (dots on the same side).
3. Lists that fit should not scroll a few pixels; the tournament tab buttons should all be the same size.

## 10. `2122573` Character select, stage choice, VS screen
1. Start a Casual match: only your fighter shows, in the centre of the select screen.
2. Lock in first: you get "Choose the stage" with the stage grid; the other player sees "Your opponent chooses the stage". If nobody picks for 15 s after both lock in, a random stage is used.
3. After both are in, the view pulls back to a VS screen: both fighters' art, a big VS, fighter names under each side and player names at the bottom.

## 11. `ca3fca9` Lobby screen
1. Join the Bot Lounge: the left column says "In the lobby" with each free player's status (Looking to fight / Just chatting) and ping; the Challenge button stays inside the border.
2. Turn Looking to fight On and Off with mouse, keyboard and pad; the button text follows.
3. Type `!fight` in the lounge chat (or wait a couple of minutes): two bots fight, and "Fighting now" shows "A vs B" with a Watch button beneath. Watch plays it in your game; Stop watching ends it.

## 12. `7e4c209` Test bots
1. Start `node tools/bots.js`, join the Bot Lounge.
2. The bots show as Looking to fight while free and Fighting while in a match.
3. With your toggle On, type `!challenge` in chat: one free bot challenges you.

## 13. `b8effee` Drop out of a running tournament
1. Join the Bot Cup (4 of 4: it starts). Under Check in / Ready a Drop out button shows.
2. Press Drop out once: it says "Press again to drop out" (for 4 s). Press again: you're back on the tournament list with a toast, and your set goes to your opponent.
3. Queue Casual or challenge in the lounge: it works (before, a running cup blocked everything until you lost twice).
