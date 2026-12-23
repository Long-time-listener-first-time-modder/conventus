# Two ranked ladders (Purist / No Holds Barred): design

Status: draft for the user's review, 2026-12-03.

## Intent and why
Created characters (and Inferno) often break the competitive meta, but creation is a feature players love. Ranked splits
into two queues with **separate leaderboards** so both kinds of player are happy:

- **Purist Ranked** - the standard cast only. Inferno and created characters are not allowed. DLC fighters are
  allowed (the user's call, 2026-12-03).
- **No Holds Barred Ranked** - anything goes: every roster fighter including Inferno, and created characters once they work online.

## Goals
- Two ranked queues; players are only paired with someone in the same queue.
- Each queue has its own ladder: Elo rating, rank (21 ranks), placement games, demotion protection, peak rank, ranked
  games, wins/losses, win streak. A result in one never changes the other.
- Two leaderboards, one per ladder.
- The Purist rule is enforced by the server (a bad pick is refused), not only hidden in the launcher.
- Today's ranked data becomes the Purist ladder. (Today's server does not block Inferno, so a few pre-alpha
  ratings may include Inferno games; they still move to Purist unchanged - my call, these are test accounts.) No Holds Barred starts
  fresh for everyone (1500, placement games).
- Data model: both ladders stored the same way, under `ladders.purist` and `ladders.nhb` (approach 2, picked by the user).

## Non-goals
- Created characters in online matches. That is its own project ("project 4" in the Character creator design). No Holds Barred
  ranked launches now without them; its pick rule is where created-character picks will be accepted later.
- Changing Elo, ranks, penalties, titles or matchmaking filters themselves.

## Anti-goals
- Any existing account losing its rating, rank, peak rank, titles or badges in the migration.
- A player using one queue to dodge a penalty earned in the other.
- Launcher screens that break the theme (crimson moon, white lettering with gold outline/glow, gold-cornered panels,
  pad directions match the screen).
- Regressions on master: casual, lobbies, tournaments, the overlay rematch flow and the two-launcher simulation keep
  working.

## Constraints
- Server is the Rust core (`rust-server/core`), with `server/src/*.js` as facades over it. Base branch `master`; build on
  a worktree branch.
- Older launchers that send `mm.queue {mode:'ranked'}` with no ladder must still work (they go to Purist).

## Approaches
1. Keep today's flat fields as Base, and add an `open` block (rejected). Smallest change, but the two ladders look different
   in the data.
2. **Both ladders under `ladders.purist` / `ladders.nhb` (picked by the user).** Cleanest model. Costs a one-time
   migration and touching every reader of `rating`.
3. Prefixed copies (`openRating`, ...). Rejected: duplicates every ranked function.

## Design

### Data (accounts.json)
Per-ladder block, same shape for both:
`{ rating, wins, losses, rankedGames, placementLeft, protectLeft, protectFloor, peakRank, winStreak }`

Stays on the account, shared by both ladders (my call; see "Calls made"):
`titles, badges, shownTitle, shownBadges, recent` (connection reliability), `cooldownUntil, cooldownStep,
cleanSinceCooldown, cleanStreak` (disconnect penalties), `filters, casualGames, title`, and the account's
**all-games** `wins`/`losses` (today's meaning: casual and ranked together; `hub/matches.rs` keeps adding casual and
ranked results to them, and the `wins100` title keeps reading them).

The ladder's own `wins`/`losses` count only that ladder's ranked games, starting at 0 at migration (today's totals mix
casual and ranked, so a ranked-only split cannot be recovered). The leaderboard W-L column shows the ladder's numbers.

**Migration** at load, once per record: a record without `ladders` moves its flat `rating, rankedGames,
placementLeft, protectLeft, protectFloor, peakRank, winStreak` into `ladders.purist` (ladder `wins`/`losses` start at 0,
the account totals stay), creates `ladders.nhb` from defaults (1500, `placementLeft` 5, peak = rank of 1500) and deletes the
flat copies. Before the first migrating save, the server copies the accounts file to `accounts.json.pre-ladders.bak`.
New accounts are created with both ladders. Rolling the server back after migration is not supported automatically:
an older server would reset ratings on load. The way back is to stop the server and restore
`accounts.json.pre-ladders.bak` by hand (my call; fine for pre-alpha). The server logs one line when it migrates. `with_ranked_defaults` fills in missing ladder fields the same way it does
today for missing account fields.

### Ranked logic
`apply_ranked_result` (and `step`/`finish_step`) work on the account plus a ladder name. Rating, placement,
protection and peak come from that ladder. Penalties, `recent`, and title/badge unlocks stay on the account. Titles
and badges earned in either ladder belong to the account. "Top 10" titles check the leaderboard of the ladder the
match was played in.

### Matchmaking and matches
- `mm.queue {mode:'ranked', ladder:'purist'|'nhb', filters, ...}`; a missing or unknown ladder means `purist`.
- Ranked queue entries carry their ladder. Pairing only matches entries with the same ladder. The rank-range and
  rating-gap rules use that ladder's rating.
- A ranked match records `ladder`; select, connect, result and rematch messages include it. The result
  (`player.rating`, rank, delta) is that ladder's.
- Character pick (`on_cs_pick`/hover, rematch setup picks): in a `purist` ranked match, `inferno` (and any non-roster id)
  is refused with `bad_char` / "Inferno is not allowed in Purist Ranked."
- **Random** draws from the fighters the player owns. Purist: the base cast plus the player's owned DLC fighters, never
  Inferno. No Holds Barred: the same plus Inferno. (Casual, lobbies and tournaments keep today's pool.)
- **DLC ownership**: the bridge detects which DLC fighters are installed in the player's game and tells the launcher.
  The launcher sends that list (`owned: [ids]`) with `mm.queue` and with each pick. The server keeps it per player for
  the match and uses it only for that player's random. It also refuses an explicit pick of a DLC fighter the player's
  list says they don't own. The detection method (Steam app manifest DLC entries or the game's DLC content files) is
  left to the builder, confirmed against this PC's real install. If detection fails, the list is empty, so random uses
  the base cast only.
- `mm.status` and `mm.offer` include the ladder so the launcher can show which queue you are in.

### Everything else that reads rating
Casual, lobbies, tournaments (seeding and display) and the lobby member list use the **Purist** rating and rank
(my call: it is the "main" competitive number). The public profile returns
`ladders: { purist: {rating, rank, rankIndex, peakRankName, rankedGames, wins, losses, placement}, nhb: {...} }`
plus top-level `rating`/`rank`/`tier`, kept as a **read-only mirror of Purist** in the profile message only (never stored),
so places that only need "the player's number" keep working.

### Leaderboard
`{t:'leaderboard', ladder:'purist'|'nhb'}` (missing = purist) returns that ladder's top list: same columns as today,
from that ladder's block, excluding players still in placement there.

### Launcher (UI)
- Ranked screen: "Find ranked match" becomes two menu entries, **Purist Ranked** and **No Holds Barred Ranked**, in the same
  themed list as the other home items (pad directions match their on-screen order). The highlighted one shows a
  descriptor line under the menu, the way the other items show their subtitle:
  - Purist Ranked: "The standard cast, DLC included. No Inferno, no created fighters. Its own leaderboard."
  - No Holds Barred Ranked: "Anything goes: Inferno and every fighter you own (created fighters coming soon). Its own
    leaderboard."
  The search banner names the queue you are in.
- Character select: in Purist Ranked, Inferno's tile is dimmed and locked (theme-styled) and the cursor skips it. In
  every mode, DLC fighters the player doesn't own are locked the same way. A server refusal shows as a toast.
- Leaderboard screen: two tabs, **Purist** / **No Holds Barred**, switched with LB/RB and clickable, styled like the
  Options tabs; button hints bottom right.
- Profile: both ladders' rating, rank, peak and record side by side; post-match result line names the ladder.

## Calls made (for the user to check)
- Disconnect penalties and connection reliability are **shared** across both ladders, so leaving matches in one queue
  costs you in both.
- Titles and badges are shared on the account.
- Casual, lobbies and tournaments show and seed by the Purist rating.
- No Holds Barred random can also land on Inferno; casual/lobby/tournament random stays as today.
- Unowned DLC fighters are locked in character select in every mode, not only ranked.
- Internal ladder keys are `purist` and `nhb`.
- Ladder wins/losses start at 0; the account keeps its all-games wins/losses (and the wins100 title still uses them).
- Today's ratings move to Purist unchanged even though Inferno was not blocked before.
- Rollback after migration = restore the backup file by hand.

## Left to the builder
- Exact Rust shape of the ladder parameter (`&str` vs enum) and how `queues.ranked` stores the ladder.
- Exact launcher markup for the queue choice, as long as it follows the theme rules.

## Tests
- Rust: migration (flat record -> `ladders`, values kept, nhb defaults, backup written once); new account has both;
  ranked result changes only its ladder; penalties shared; pairing never crosses ladders; Inferno refused in purist and
  allowed in nhb; leaderboard per ladder; old `mm.queue` without ladder goes to purist.
- Bridge/launcher: existing suites stay green; facade tests updated for the new profile shape.
- `tools/two_launchers.js --auto --mode ranked` gains `--ladder purist|nhb`; both pass, and the overlay run still passes.
