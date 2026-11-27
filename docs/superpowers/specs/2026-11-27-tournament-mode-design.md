# Tournament mode - design

Date: 2026-11-27. Status: draft for approval.

## Intent

A new launcher mode, **Tournament**: any player can host a public double-elimination bracket that runs in one sitting, with
several bracket sets played at once (one per pair of players, each on their own PCs) and spectators who never add latency
to the players. Start with general public use; advanced organizer controls are shown now but greyed out ("In development")
so the design leaves room for them.

## Goals

- Tournament lobby: create, list, join, check in, chat, start.
- Double elimination: winners and losers bracket, grand final with bracket reset.
- Several sets running at the same time; the bracket advances on its own from reported results.
- Spectating that adds nothing to the players' link, in two stages:
  1. Live bracket in the launcher (scores, round wins, characters).
  2. In-game spectating: the spectator's own game replays the match from relayed inputs, a second or two behind.

## Non-goals (now)

- Organizer controls: manual seeding, kick, edit results, private/invite-only, custom rules, rated tournaments,
  multi-day tournaments. All shown greyed out with "In development".
- Surviving a server restart (state is in memory only; a restart ends running tournaments).
- Any use of Bandai Namco's official online (offline Versus scenes only, as everywhere in this project).

## Constraints

- All launcher work must fit the launcher's visual and design theme (standing rule from the user, all branches):
  crimson moon background, white lettering with gold outline and glow, gold-cornered panels (`.frame`), theme colours
  from `ui/style.css` variables (`--bronze`, `--gilt`, `--vellum`), and gamepad navigation that matches the on-screen
  directions. This covers the tournament list, lobby, bracket, match call and spectator screens.

## Anti-goals

- A spectator (or the spectator relay) that slows, stalls or desyncs the players' match.
- A tournament that hangs: every wait has a timer that resolves it.

## Rules (decided)

| Item | Rule |
|---|---|
| Who creates | Any logged-in player; becomes host; may also play |
| Visibility | Public list; anyone joins until Start |
| Size | 4-16 entrants; byes fill an uneven bracket (my call) |
| Seeding | By rating, byes to top seeds (my call) |
| Format | Double elimination; sets best-of-3, grand final best-of-5; reset set if the losers-side player wins GF (my call) |
| Length | One sitting |
| Check-in | Entrants press Check in; host presses Start; anyone not checked in is dropped (my call) |
| Match call | 2-minute ready timer; one no-show forfeits the set; both no-show -> higher seed advances (my call) |
| Disconnect | 2 minutes to come back, then the set is forfeited (my call) |
| Ratings | Tournament games are unrated (my call); "Rated tournaments" greyed out |
| Spectators | Anyone, any running set, any number (my call) |

## Approaches

1. **Lobby server runs the bracket (picked).** Authoritative, survives the host leaving, results come from both players
   as today, state lives in one place (so it can be saved later for multi-day).
2. Host's launcher runs the bracket. Rejected: host drop kills the tournament; one PC is trusted for results.
3. Separate tournament server. Rejected: second deploy, duplicated login/match code, no gain now.

Spectator transport: relay through the server (picked) vs GGPO's built-in spectator backend, which makes a player's
DLL serve spectators (upload and CPU on a player's machine). Rejected for that reason.

## Design

### Server: `server/src/tournament.js` (new, pure logic, no I/O)

- `createBracket(entrants)` -> seeded double-elimination tree with byes; each set: `{id, side:'W'|'L'|'GF'|'GF2',
  round, a, b, bestOf, wins:{}, state:'waiting'|'called'|'playing'|'done', winner, feedsWinner, feedsLoser}`.
- `reportGame(t, setId, winner)` / `forfeitSet(t, setId, loser)` -> updates wins, finishes the set, places winner/loser
  into the next sets, returns the sets that became ready.
- Whole tournament is one plain JSON-serialisable object (`toJSON` / `fromJSON`) so multi-day save/export can come later.

### Server: `hub.js` wiring

- New messages: `tn.create`, `tn.list`, `tn.join`, `tn.leave`, `tn.checkin`, `tn.start`, `tn.ready`, `tn.chat`,
  `tn.watch` / `tn.unwatch`; pushes `tn.state` (whole bracket) to entrants and watchers.
- `this.tournaments = new Map()`. A ready set sends a match call; when both press Ready (inside 2 min) the hub calls
  `_startMatch([a,b], 'tournament')` with `m.tournamentId`, `m.setId`. Many sets run at once: each is just another entry
  in `this.matches`.
- One hub match = one game. After a game, if the set isn't decided, the next game starts through the existing rematch
  path, required rather than optional (leaving the game's menu = disconnect rules). `_finishMatch` reports the game to
  `tournament.js`; mode `tournament` skips rating updates.
- Disputed / no-contest game: replayed; a second void in the same set goes to the higher seed (my call).
- A player in an active tournament can't queue casual/ranked or join a lobby match.
- Stage 1 spectating: reuse the existing `cs.state ... spectating:true` push for watchers, plus round wins/characters in
  `tn.state`.

### Stage 2: in-game spectating

- Each player's bridge, after GGPO has confirmed a frame, sends `{matchId, frame, side, input}` batches to the server on
  a separate UDP socket. Confirmed inputs have already been sent to the opponent, so this sits on no critical path.
  A few hundred bytes/s.
- The server keeps a per-match input log and fans it out to watchers (late joiners get the log from frame 0).
- The spectator's bridge starts the battle by direct start with the match's seed, stage and characters, and feeds the
  DLL both sides' inputs from a buffer ~2 s behind. The DLL needs a new **playback mode**: no local input, no GGPO
  session, advance only when the frame's inputs are buffered (pause, never guess). This is the largest and riskiest part
  and needs a multi-PC test.
- Determinism check: the players' bridges already exchange checksums (`gsums`); the relay also carries the periodic
  checksum so a spectator can detect and report its own desync.

### Launcher: `ui/app.js`

- New top-level **Tournament** mode, gamepad-navigable like the others:
  - List: open tournaments (name, host, entrants/size, state) + Create.
  - Tournament lobby: entrants with check-in marks, chat, Start (host), Organizer section with greyed options
    labelled "In development".
  - Bracket view: winners and losers trees, live set scores; select a running set -> Watch.
  - Match call popup with the 2-minute timer and Ready.

```
 TOURNAMENT: Friday Brawl        [Organizer v]  (Seeding, Kick, Edit result, Private, Rated, Multi-day - In development)
 WINNERS                      LOSERS
 Kilik  2 ─┐                  Ivy   0 ─┐
 Mitsu  1 ─┴─ Kilik  1 ▶LIVE  Taki  1 ─┴─ ...
 ...                                         [Watch] [Ready]
```

## Left to the builder

- Exact message field names, timer constants, bracket-tree layout on screen.
- How playback mode is signalled to the DLL (new `writeCtl` mode is the obvious fit).
- Test split: `tournament.js` unit tests (bracket shapes 4-16, byes, reset, forfeits), hub tests for concurrent sets,
  bridge e2e for the relay; stage 2 needs a real two-PC + spectator run.

## Build order

1. `tournament.js` + tests. 2. Hub wiring + tests. 3. Launcher screens. 4. Stage 2 relay (bridge + server).
5. DLL playback mode. 6. Real-game test with two players and a spectator.

Before building: the user picks the base branch (`master` vs `ranked-mode`, which has one commit not on `master`).
