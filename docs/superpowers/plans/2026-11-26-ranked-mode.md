# Ranked Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ranked search with mutual hard filters (quality, type, ping, rank), wait-in-Training, an accept/decline match
offer overlay with the measured connection, 21 Elo ranks, escalating disconnect penalties, titles and badges.

**Architecture:** Pure rule modules on the server (`ranks`, `ranked` record/penalties/rewards, `filters`) are unit
tested, then wired into `hub.js`. The hub runs pair → test link → offer → match. The launcher UI relays hub messages
to the bridge as today; the bridge runs the UDP test link and shows the offer through the existing DLL overlay view
('S6' 1 type 4) over Training.

**Tech Stack:** Node (ESM, `node --test`), ws, existing C DLL overlay (no DLL change expected), plain HTML/JS launcher.

**Spec:** `docs/superpowers/specs/2026-11-26-ranked-mode-design.md`

## Global Constraints
- Offline Versus scenes only; never touch Bandai Namco's official online.
- Filters are hard rules, never loosened by waiting; a pair matches only if each passes the other's filters.
- Bars: 4 < 60 ms, 3 < 100, 2 < 150, else 1; one bar less (min 1) when stalls were seen.
- Ranked series: first `RANKED_RATED_ROUNDS = 3` matches rated, later rematches friendly (unchanged).
- Elo unchanged: K 40 for first 20 ranked games, then 20; start 1500.
- Constants: `OFFER_MS = 15000`, `PROBE_MS = 2000`, `PROBE_LINK_MS = 5000`, `PAIR_CACHE_MS = 600000`,
  `DECLINE_BLOCK_MS = 600000`, `PLACEMENT_GAMES = 5`, `RECENT_WINDOW = 20`, `DC_EXTRA = 10`,
  `COOLDOWN_MIN = [5, 15, 60]`, `COOLDOWN_RESET_CLEAN = 10`, `PROTECT_GAMES = 3`.
- Commit only when the user asks; never push. Commit steps below run only after that OK.
- Record every finished task in `MODLOG.md` (what was built, what was measured).

## Review Focus
1. Offer answered by one player while the other disconnects → the remaining player returns to searching, never stuck
   in the overlay (test in Task 5).
2. A player cancels search or closes the launcher during a probe or offer → probe/offer dropped, opponent back to
   searching keeping its `since` (test in Task 5).
3. Old account files without the new fields load and get defaults; nothing crashes on `undefined` (test in Task 2).
4. Demotion protection never blocks a rating drop, only a rank drop below the new floor; rating still changes
   (test in Task 2).
5. A stale test result (older than `PAIR_CACHE_MS`) is not reused to skip a probe (test in Task 4).

---

### Task 0: Spike - leave Training straight into a ranked match (real game)

**Files:** Create: `tools/training_to_match_test.js` (throwaway OK); notes in `MODLOG.md`.

- [ ] **Step 1:** With the game running, open Training via the bridge (`openTraining()`), then try leaving it the way
  the post-battle path leaves a scene (mod `ChangeScene("mainmenu")` via a new `sc6probe_training.txt` value
  `menu`, then the existing direct-start Setup JSON). Run 5 times against the scripted peer (`tools/fakepeer.js`).
- [ ] **Step 2:** Record per run: time Training → VersusBattleScene, crash/hang, right stage/characters/names.
  Expected to pass: 5/5 clean. If not, try the alternatives in this order and record: game's own Training exit
  (pause menu → Exit) by virtual pad; restart game. Write the chosen path and numbers in `MODLOG.md`.
- [ ] **Step 3:** Stop and report to the user before Task 7 if no path is 5/5 clean.

### Task 1: Ranks

**Files:** Modify: `server/src/rating.js`; Test: `server/test/ranks.test.js`

**Interfaces:**
- Produces: `RANKS` (21 entries `{ index, min, tier, division: 'III'|'II'|'I', name: 'Knight II' }`, mins from the spec
  table, Initiate III min 0); `rankFor(rating): rank`; keep `TIERS`/`tierFor` as is.

- [ ] **Step 1: Failing test** `ranks.test.js`:
  `rankFor(1500).name === 'Knight II'`, `.index === 7`; `rankFor(1099).name === 'Initiate III'`;
  `rankFor(1100).name === 'Initiate II'`; `rankFor(1965).name === 'Warlord II'`; `rankFor(2300).name === 'Soul Sovereign I'`,
  `.index === 20`; `RANKS.length === 21`; mins strictly increasing.
- [ ] **Step 2:** `cd server && node --test test/ranks.test.js` → FAIL (`rankFor` not exported).
- [ ] **Step 3:** Implement `RANKS` and `rankFor` in `rating.js`.
- [ ] **Step 4:** Run → PASS; `npm test` all PASS.
- [ ] **Step 5:** Commit `feat(server): 21 ranks (7 tiers x 3 divisions)`.

### Task 2: Ranked record - placement, penalties, protection, rewards

**Files:** Create: `server/src/ranked.js`; Modify: `server/src/accounts.js` (defaults on load/register,
`publicProfile` additions); Test: `server/test/ranked.test.js`

**Interfaces:**
- Consumes: `rateMatch`, `rankFor` (Task 1).
- Produces:
  - `withRankedDefaults(rec): rec` - adds missing `placementLeft: 5, protectLeft: 0, protectFloor: 0, peakRank: rankFor(rating).index,
    titles: [], badges: [], shownTitle: null, shownBadges: [], recent: [], cooldownUntil: 0, cooldownStep: 0,
    cleanSinceCooldown: 0, cleanStreak: 0, winStreak: 0, filters: DEFAULT_FILTERS` (import from `filters.js`, Task 3 -
    or define `DEFAULT_FILTERS` here and re-export from `filters.js`; builder's choice, one definition).
  - `applyRankedResult(winRec, loseRec, { forfeit: boolean, now: number, top10: (id)=>boolean }): { deltaWin, deltaLose,
    changes: { [id]: { from: rank, to: rank, promoted: bool, demoted: bool, unlocked: string[], cooldownUntil?: number } } }`
    - mutates both records: rating via `rateMatch`, `rankedGames++`, `placementLeft--` (min 0), wins/losses, streaks,
    `recent` (push `'clean'` / `'dc'` for the leaver when `forfeit`, keep last 20).
    - Leaver penalty: if the leaver's `recent` (after push) has ≥ 2 `'dc'`: rating −`DC_EXTRA` more,
    `cooldownUntil = now + COOLDOWN_MIN[min(cooldownStep, 2)] min`, `cooldownStep++`, `cleanSinceCooldown = 0`.
    Each clean match: `cleanSinceCooldown++`; at `COOLDOWN_RESET_CLEAN`, `cooldownStep = 0`.
    - Protection: on promotion (rank index up) set `protectLeft = 3`, `protectFloor = newRank.min`; while
      `protectLeft > 0` a loss can't take rating below `protectFloor`; every rated game decrements `protectLeft`.
    - Unlocks (ids, kept forever): `tier:<Tier>` title+badge when a tier is first reached (`peakRank` tier);
      `wins100`, `streak10` (winStreak), `clean50` (cleanStreak), `top10` (from `top10(id)`).
  - `reliability(rec): number|null` - `round(100 * clean / recent.length)`, null when `recent` empty.
  - `publicProfile` adds `rank` (`'Unranked (placement)'` while `placementLeft > 0`, else `rankFor(rating).name`),
    `rankIndex`, `peakRank` name, `shownTitle`, `shownBadges`, `reliability`.

- [ ] **Step 1: Failing tests** in `ranked.test.js` (records built with `withRankedDefaults({rating, rankedGames, ...})`):
  - `old account record without new fields gets defaults` - `withRankedDefaults({ rating: 1500, rankedGames: 30 })`
    has `recent: []`, `placementLeft: 5`; and `new AccountStore` loading a file written without the fields serves
    `publicProfile` with `reliability: null`, no throw.
  - `placement`: after 4 results `publicProfile.rank === 'Unranked (placement)'`, after 5 it is a rank name.
  - `one disconnect costs only the Elo loss`: leaver at 1500 vs 1500, forfeit → `deltaLose === -10`
    (K 20 player, `rankedGames: 30`), no `cooldownUntil`.
  - `second disconnect in 20 adds -10 and a 5 min cooldown`, third → 15 min, fourth → 60, fifth → 60.
  - `10 clean matches reset the cooldown step`.
  - `protection holds the floor, not the rating`: promoted to Knight I (1550) then lose 3 games at K 20 → rating
    never < 1550; 4th loss can go below.
  - `tier title unlocks once and stays after demotion`; `wins100`, `streak10`, `clean50` unlock at the exact count.
  - `reliability`: 19 clean + 1 dc → 95.
- [ ] **Step 2:** `node --test test/ranked.test.js` → FAIL.
- [ ] **Step 3:** Implement `ranked.js`; call `withRankedDefaults` on every record in `AccountStore` load and register.
- [ ] **Step 4:** Run → PASS; `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(server): ranked record - placement, dc penalties, protection, titles`.

### Task 3: Filters

**Files:** Create: `server/src/filters.js`; Test: `server/test/filters.test.js`

**Interfaces:**
- Produces:
  - `DEFAULT_FILTERS = { minBars: 0, ctype: 'any', maxPing: 0, rankUp: 5 }` (`minBars` 0 = any, 1–4; `ctype` `'any'|'wired'|'wifi'`
    = the opponent's; `maxPing` 0 = any, else 40–300 step 20; `rankUp` 0–5, 0 = my rank and below).
  - `normalizeFilters(raw): filters` - clamps / snaps bad input to defaults.
  - `barsFor(pingMs, stalls: boolean): 1..4`.
  - `staticPass(a, b): boolean` - mutual rank + ctype check; `a`/`b` = `{ rankIndex, ctype, filters }`.
  - `linkPass(a, b, { ping, bars }): boolean` - mutual maxPing + minBars.
  - `pingLowerBound(a, b): number` - `|a.hubRtt - b.hubRtt|`.

- [ ] **Step 1: Failing tests**: `barsFor(59,false)===4`, `barsFor(60,false)===3`, `barsFor(149,false)===2`,
  `barsFor(150,false)===1`, `barsFor(59,true)===3`, `barsFor(200,true)===1`; `rankUp: 0` rejects an opponent 1 rank
  above, accepts any below; `rankUp: 2` accepts +2, rejects +3; mutual: A `rankUp 5` vs B 3 ranks below with
  `rankUp 0` → fail (A is above B's allowance); `ctype 'wired'` rejects a Wi-Fi opponent; `maxPing 100` rejects
  ping 120; `minBars 3` rejects bars 2; `normalizeFilters({ maxPing: 55, rankUp: 9, ctype: 'x' })` →
  `{ maxPing: 60, rankUp: 5, ctype: 'any', minBars: 0 }`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(server): ranked search filters`.

### Task 4: Hub - ranked queue, pairing order, probe

**Files:** Modify: `server/src/hub.js` (`on_mm_queue`, `tickMatchmaking` ranked part, new handlers); Test:
`server/test/hub.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Protocol (client ↔ hub):
  - `mm.queue { mode: 'ranked', filters, ctype, hubRtt }` → filters normalized and saved on the account;
    rejected with `error { code: 'cooldown', until }` while `cooldownUntil > now`.
  - hub → both: `mm.probe { probeId, peerId }`; the bridges link through the existing UDP rendezvous keyed by
    `probeId` (same path as a match id), ping for `PROBE_MS`, then each client sends
    `mm.probe_result { probeId, ping, lost, jitter }` (or `{ probeId, failed: true }`).
- Queue entry becomes `{ playerId, since, ctype, hubRtt, filters, busy: null|probeId|offerId }`.
- Pair state on hub: `this.pairInfo: Map<'idA|idB' (sorted), { ping, bars, at }>`,
  `this.blocks: Map<'idA|idB', until>`.
- Pairing (replaces the window matcher): oldest free entry A; candidates B free, `staticPass` both ways, not blocked,
  `pingLowerBound ≤ min(nonzero maxPing)`; sort by cached ping (fresh `< PAIR_CACHE_MS`) else lower bound, then
  rating diff; first candidate: cached+`linkPass` → offer (Task 5), cached+fail → skip, else probe. Probe result:
  `bars = barsFor(median ping, lost > 0 || jitter > 30)` (stall rule: my call), cache, then offer or skip.
  No result in `PROBE_LINK_MS + PROBE_MS` → treat as failed: block pair `DECLINE_BLOCK_MS`.

- [ ] **Step 1: Failing tests** (existing `setup()`; ranked queue with `hubRtt`, `ctype`, filters):
  - `ranked queue sends a probe to the closest candidate first` - A (rtt 40), B (rtt 200), C (rtt 50) → A's probe
    goes with C.
  - `lower bound skips the probe` - A maxPing 60, rtt 20 vs B rtt 150 → no `mm.probe`.
  - `static filters are mutual` - A wired-only, B Wi-Fi → no probe ever; rank case likewise.
  - `probe result over maxPing: no offer, next candidate probed`.
  - `fresh cached result skips a new probe; stale cache (PAIR_CACHE_MS + 1) probes again` (Review Focus 5).
  - `probe timeout blocks the pair for 10 min`.
  - `cooldown rejects mm.queue with until`.
  - existing casual and lobby tests still pass.
- [ ] **Step 2:** `npm test` → new tests FAIL.
- [ ] **Step 3:** Implement in `hub.js` (keep casual FIFO untouched).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(server): ranked pairing with filters and test link`.

### Task 5: Hub - offer, answer, timeout; results through ranked.js

**Files:** Modify: `server/src/hub.js` (`_finishMatch`, `_profile`, leaderboard, disconnect), Test: `hub.test.js`

**Interfaces:**
- hub → both: `mm.offer { offerId, opponent: profile, ping, bars, ctypes: { me, opp }, deadline }`.
- client → hub: `mm.answer { offerId, accept: boolean }`.
- hub → both: `mm.offer_end { offerId, result: 'accepted'|'declined'|'timeout'|'gone' }`; on `accepted` the existing
  `_startMatch([a, b], 'ranked')`.
- Decline: both stay queued (keep `since`), pair blocked `DECLINE_BLOCK_MS`. Timeout (`OFFER_MS`): non-answerers
  leave the queue with `mm.status { searching: false, reason: 'timeout' }`; an accepter stays queued with its `since`.
  Disconnect / `mm.cancel` during probe or offer: `result: 'gone'`, other side back to searching.
- `_finishMatch` ranked rated: `applyRankedResult` (forfeit when reason `'forfeit'`); `match.result` adds
  `rankChange: changes[pid]`; leaderboard rows add `rank`, `shownTitle`, `shownBadges`.
- `profile.set { shownTitle, shownBadges }` - only unlocked ids, ≤ 3 badges.

- [ ] **Step 1: Failing tests**:
  - `both accept starts the ranked match`; `decline returns both to search and blocks the pair`.
  - `timeout drops the silent player, keeps the accepter queued with its since`.
  - `opponent disconnects during the offer: the other gets offer_end gone and is still searching` (Review Focus 1).
  - `mm.cancel during a probe: the other is free for a new probe` (Review Focus 2).
  - `ranked forfeit records dc; second dc in 20 gives cooldown in match.result rankChange`.
  - `profile.set rejects a locked title`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(server): ranked match offer and ranked results`.

### Task 6: Bridge - test link

**Files:** Create: `bridge/src/probe.js`; Modify: `bridge/src/agent.js` (handle UI `{ t: 'probe', probeId, peerId }`,
reply to UI `{ t: 'probe_result', ... }`); Test: `bridge/test/probe.test.js`

**Interfaces:**
- Produces: `probeStats(samples: number[] /* rtt ms, NaN = lost */, sent: number): { ping, lost, jitter }` (median of
  received, lost = sent − received, jitter = mean abs deviation from the median, rounded).
- `Agent.probe(msg)`: rendezvous via the lobby UDP like a match (key `probeId`), 20 pings over `PROBE_MS`,
  sends result; never touches an active match (refuse with `failed` if `this.match`). Reports `ctype` with the result.

- [ ] **Step 1: Failing tests**: `probeStats([40,42,44,NaN], 4)` → `{ ping: 42, lost: 1, jitter: 1 }`; all lost →
  `{ ping: null, lost: 4 }`; a bridge-to-bridge probe in `bridge.e2e.test.js` style over localhost (two Agents + hub)
  reports a ping under 20 ms and `lost: 0`.
- [ ] **Step 2:** `cd bridge && node --test test/probe.test.js` → FAIL. **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; `npm test` in bridge → PASS.
- [ ] **Step 5:** Commit `feat(bridge): ranked test link`.

### Task 7: Bridge - wait in Training, offer overlay, leave Training into the match

**Files:** Create: `bridge/src/offer.js`; Modify: `bridge/src/agent.js` (`onUi` cases `ranked-search`, `offer`,
`offer-end`; `overlayPad` routes to the offer while one is open; Training exit per Task 0); Test:
`bridge/test/offer.test.js`

**Interfaces:**
- Produces: `class Offer({ now, deadline, opponent, ping, bars, ctypes })` with `input(btn): { answer?: boolean }`,
  `view(): { title: 'MATCH FOUND', timer, items: ['Accept', 'Decline'], cursor, lines }` (same view shape
  `PostBattle.view()` returns, so the DLL draws it unchanged), `end(result)`.
- `lines`: `['<name>  <rank>  <badges>', 'Reliability <n>%', 'Ping <ms> ms  <bars as |>  You: Wired  Them: Wi-Fi']`.
- Agent: on `ranked-search` open Training (visible). On `offer` show the view; `a` on Accept/Decline sends UI
  `{ t: 'offer-answer', offerId, accept }`; timer 0 hides. On `offer-end` hide; `accepted` → leave Training via the
  Task 0 path, then the normal `match.start` flow. A search cancel leaves Training open.

- [ ] **Step 1: Failing tests**: `view` at start shows timer 15 and cursor on Accept; `down`,`a` → `{ answer: false }`;
  `a` → `{ answer: true }`; after an answer, input does nothing and lines show `Waiting for opponent...`;
  bars 3 renders `|||`; `ctypes { me: 'wired', opp: 'wifi' }` renders `You: Wired  Them: Wi-Fi`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `offer.js` and agent wiring.
- [ ] **Step 4:** `npm test` in bridge → PASS.
- [ ] **Step 5:** Real game (Task 0 harness + `tools/fakepeer.js`): ranked search opens Training; a fake offer shows
  the overlay; Accept leaves Training into the match. Screenshot to `_lab/ranked_offer.png`; note in `MODLOG.md`.
- [ ] **Step 6:** Commit `feat(bridge): wait in Training and match offer overlay`.

### Task 8: Launcher UI - filters, search, relay, profile, rewards

**Files:** Modify: `ui/index.html` (Ranked screen: Search filters panel; profile: title/badges/reliability/peak;
title & badge picker), `ui/app.js`, `ui/style.css` (if present)

**Interfaces:**
- Consumes: Tasks 4–7 messages. UI relays: hub `mm.probe` → bridge `probe`; bridge `probe_result` → hub
  `mm.probe_result`; hub `mm.offer`/`mm.offer_end` → bridge `offer`/`offer-end`; bridge `offer-answer` → hub
  `mm.answer`. Ranked queue sends `{ t: 'mm.queue', mode: 'ranked', filters, ctype, hubRtt }` (hubRtt from the
  existing `ping`/`pong`, median of 3) and tells the bridge `ranked-search`.
- Filter controls: Quality (Any, 1–4 bars and up), Opponent connection (Any, Wired, Wi-Fi), Max ping (Any,
  40–300 ms), Rank (My rank and below, +1 … +5); gamepad navigable like other menu items; loaded from the profile.
- Search status: "Searching for a ranked match (in Training)" + Cancel; `reason: 'timeout'` → "Search stopped: the match
  offer timed out."; cooldown error → "Ranked search locked until HH:MM (disconnects)".
- Profile and plates show rank, shown title, up to 3 badges (simple CSS shapes with tier letter / milestone icon),
  reliability, highest rank. Picker sends `profile.set`.

- [ ] **Step 1:** Implement; `node --test` in `bridge/test/launcher.test.js` still PASS (add a test there if it
  covers UI message relays: `mm.offer` relayed as bridge `offer`).
- [ ] **Step 2:** Manual check in the launcher with two accounts on a local hub (`server npm start`): filters save and
  reload, offer appears on both, decline returns both to search. Screenshot `_lab/ranked_filters.png`.
- [ ] **Step 3:** Commit `feat(ui): ranked filters, offer relay, titles and badges`.

### Task 9: Promotion banner in the after-battle overlay

**Files:** Modify: `bridge/src/postbattle.js` (optional `rankChange` in constructor → extra line), `ui/app.js` (pass
`rankChange` from `match.result` to the bridge), Test: `bridge/test/postbattle.test.js`

- [ ] **Step 1: Failing test**: `PostBattle({ ..., rankChange: { promoted: true, to: { name: 'Knight I' } } }).view().lines`
  includes `Promoted to Knight I`; demoted → `Down to Knight III`; `unlocked: ['tier:Champion']` → `New title: Champion`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** bridge `npm test` → PASS.
- [ ] **Step 5:** Commit `feat: promotion banner after ranked battles`.

### Task 10: End-to-end check and MODLOG

- [ ] **Step 1:** `npm test` in `server` and `bridge` → all PASS.
- [ ] **Step 2:** Real game, two accounts (second via `tools/fakepeer.js` or second PC): ranked search → Training →
  offer → accept → rated match → result with rank change → after-battle overlay banner. One forfeit run: the leaver's
  `recent` shows `dc`.
- [ ] **Step 3:** Write the run in `MODLOG.md` (times, screenshots). Commit `docs: ranked mode verified`.
