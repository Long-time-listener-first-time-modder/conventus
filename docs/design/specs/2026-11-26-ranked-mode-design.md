# Ranked mode: search filters, match offer, ranks and rewards - design

Date: 2026-11-26. Builds on the launcher (2026-11-24) and post-battle overlay (2026-11-26) designs.

## Why
The mod exists to get people playing SOULCALIBUR VI together again. Ranked must give fair, smooth fights: a player
should only ever be put in a match whose connection and opponent strength they chose, should never sit idle while
waiting, and should feel progress (ranks, titles, badges). Quitters must not ruin it for everyone else.

## Goals
1. **One worldwide ranked queue**, limited only by each player's **search filters** (hard rules, never loosened by
   waiting):
   - **Connection quality:** Any / 1 bar and up / 2 / 3 / 4 bars only.
   - **Connection type (the opponent's):** Any / Wired / Wi-Fi.
   - **Max ping (ms):** Any, or a limit (slider, e.g. 40-300 ms in 20 ms steps - builder's call on exact steps).
   - **Rank:** My rank and below only / up to +1 / +2 / +3 / +4 / +5 ranks above mine.
   Filters are **mutual**: a pair only matches if each player passes the other's filters (my call).
2. **Wait in Training.** Starting a ranked search opens the game's own Training mode (existing launcher Practice path).
3. **Match offer overlay.** When a candidate is found, both players see an in-game overlay (over Training) with the
   opponent's name, rank + badges, reliability, and the measured connection: **ping, bars, both connection types**.
   Each presses **Accept** or **Decline**. Countdown **15 s** (my call).
   - Both accept: leave Training, the match starts (existing ranked match flow: character select -> connect -> play).
   - Either declines, or the countdown ends: the offer is dropped and searching goes on for a new opponent.
4. **Favor close players:** among opponents passing all filters, try the lowest ping first, then closest rating.
5. **Ranks:** Elo points, **21 ranks** = 7 tiers x 3 divisions (III -> II -> I).
6. **Disconnect penalties** that escalate for repeat leavers, without punishing a one-off drop beyond the loss.
7. **Rewards:** titles, badges, promotion banner, demotion protection, highest rank, reliability shown on profile.

## Non-goals
- Casual matchmaking changes (casual stays FIFO, no filters).
- Seasons / rating resets, region-locked queues, party queue.
- Changing the in-game menus beyond our overlays.

## Anti-goals (a failure even if it "works")
- A match starting that breaks a filter of either player.
- A player pulled out of Training into a match they did not accept.
- Being stuck in Training or the offer overlay after the opponent declined / vanished.
- An innocent single disconnect costing more than a normal loss.

## Constraints / facts
- Ping and bars between two PCs are only known after the bridges link (bridge `agent.js` hole punch + ping). The hub
  does not know them at search time today.
- The bridge knows Wired / Wi-Fi (`connectionType()`).
- Training opens via `sc6probe_training.txt` -> mod `ChangeScene("training")` (MODLOG ~1053). **Leaving Training
  straight into a ranked match is untested**: first task of the plan is a real-game spike (likely ChangeScene back to
  the main menu, then the existing direct-start path).
- The DLL already draws in-game overlays and reads the pad while one is up (post-battle overlay design); the match
  offer overlay reuses that.
- Signal bars (HUD definition): 4 bars < 60 ms, 3 < 100, 2 < 150, else 1; one bar less if stalls were seen.
- Ranked series: first 3 matches rated, then friendly (`RANKED_RATED_ROUNDS`), unchanged.

## Approaches (how pair ping is known before matching)
| Approach | Trade-off |
|---|---|
| **A. Test link before the offer (chosen)** | Accurate ping + bars; a few seconds per attempt, hidden because the player is in Training. Needed anyway: the offer overlay shows the real connection. |
| B. Estimate from each player's ping to the server | Instant, but badly wrong for players near each other and far from the server. |
| C. IP geolocation | Needs a location database, still a guess, knows nothing about Wi-Fi quality. |

B is used only as a cheap pre-check inside A (below). The user chose A implicitly by asking for connection info on the
offer overlay.

## Design

### Search
- Ranked screen gets a **Search filters** panel (gamepad navigable, like the rest of the launcher). Filters are saved
  per account on the server (my call: they follow the player between PCs) and sent with `mm.queue`.
- On queue, the bridge sends its connection type and the client's ping to the hub (`ping`/`pong` already exist) is
  measured: `hubRtt`.
- The bridge opens Training (hidden flow as Practice, but visible). Launcher shows "Searching... (in Training)" with
  a Cancel button; cancelling leaves the queue and leaves Training open (my call: the player is already there).

### Pairing (hub, every tick)
For each waiting player A (oldest first), candidates B are those that:
1. pass rank filters both ways (rank index from rating; placement players count as their current rating's rank),
2. pass connection type filters both ways,
3. are not in a test or offer right now, are not on A's **recent-decline list** (10 min, my call), are not cooling down,
4. pass the cheap ping pre-check: `|hubRtt(A) - hubRtt(B)| <= min(maxPing A, maxPing B)`
   (direct ping can't be less than that difference).
Order candidates by **known pair ping** (cached test result) or, unknown, by `max(|hubRtt diff|, 0)` estimate, ascending;
ties by rating difference. Take the first.

### Test link
- Hub sends both bridges `mm.probe {peer, token}`; bridges reuse the rendezvous + hole punch and send ~20 pings over
  2 s. Each reports `{ping (median), lost, jitter}`. Lost or very late packets count as stalls -> one bar less.
- Result cached per pair for 10 min. One test per player at a time. Test fails to link in 5 s -> treated as "no link",
  pair skipped for 10 min.
- If ping/bars break either filter: no offer, next candidate.

### Offer
- Hub sends both `mm.offer {opponent, ping, bars, types, deadline}`; the bridge tells the DLL to show the overlay.
- Sketch:
  ```
   MATCH FOUND                          12
   Kilik_Main   Knight II  [badge][badge]
   Reliability 98%
   Ping 48 ms   ||||   You: Wired   Them: Wi-Fi
        [ Accept ]      [ Decline ]
  ```
- Both accept -> hub starts the ranked match; bridge leaves Training into it.
- Decline -> both back to searching; the pair goes on each other's recent-decline list. No penalty for declining
  (my call).
- Timeout: the one who did not answer is taken out of the queue (likely away) and their launcher shows "Search stopped";
  the one who accepted goes back to searching, keeping their place (`since`) in the queue (my call). Neither answered:
  both stop searching.
- A player who closes Training or the game while searching stays in the queue; on Accept the bridge starts the match
  from the main menu as today (my call).

### Ranks
| Tier | III | II | I |
|---|---|---|---|
| Initiate | <1100 | 1100 | 1200 |
| Squire | 1300 | 1350 | 1400 |
| Knight | 1450 | 1500 | 1550 |
| Champion | 1600 | 1650 | 1700 |
| Paladin | 1750 | 1800 | 1850 |
| Warlord | 1900 | 1965 | 2030 |
| Soul Sovereign | 2100 | 2200 | 2300 |
- Elo stays as in `rating.js` (K 40 for first 20 games, then 20). Start 1500 = Knight II; existing accounts keep rating.
- First 5 ranked games: shown as "Unranked (placement)"; rank filters still use the hidden rating.
- Rank index 0..20 drives the rank filter ("+2 above" = rank index up to mine + 2).

### Disconnect penalties
- Any disconnect / leave in a rated ranked match: forfeit loss (as today), opponent gets a normal win.
- Recent record: last 20 ranked matches. With 2+ disconnects in that window, each new disconnect also costs
  **-10 extra points** and a **ranked search cooldown: 5 min, then 15, then 60** (step resets after 10 clean matches).
- Who counts as the leaver follows the existing hub rules (`self` loss, silent side, leaving mid-match). No contest /
  disagreement voids don't count.
- **Reliability** = clean matches / last 20 ranked matches, shown as "Reliability 95%" on the profile and offer overlay.

### Rewards
- **Tier titles:** first time a tier is reached, its title unlocks for good (no loss on demotion).
- **Milestone titles:** 100 ranked wins, 10-win streak, 50 clean ranked matches in a row, top 10 on the leaderboard
  (kept once earned).
- **Badges:** one icon per tier + one per milestone. Player picks **one title** and **up to 3 badges** to show; they
  appear in the launcher plate, character select, VS screen, leaderboard and offer overlay.
- **Promotion banner** in the after-battle overlay ("Promoted to Knight I"); demotion shown plainly.
- **Demotion protection:** the first 3 rated games after a promotion can't drop the player below the new rank's floor.
- **Highest rank reached** on the profile.

## Data (server account additions)
`filters`, `placementLeft`, `rankFloorGames` (protection), `peakRank`, `titles[]`, `badges[]`, `shownTitle`,
`shownBadges[]`, `recent[]` (last 20: `'clean'|'dc'`), `cooldownUntil`, `cooldownStep`, `cleanStreak`, `winStreak`.
Missing fields default on load (old accounts).

## Left to the builder
- Exact protocol message names/shapes, ping slider steps, badge art (simple drawn shapes/letters are fine for a first
  version), where filter UI sits on the Ranked screen, test-link packet format.
- How to leave Training into the match (spike first, then pick the reliable path).
