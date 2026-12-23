# Tournament roles, organizer tools, invites and backup - design

Date: 2026-12-09. Status: approved by the user 2026-12-09. Part 1 of 2 (part 2: spectator, Stream and Commentator views).

## Intent

Tournament mode today has one role: `hostId`, the player who made the tournament. Nobody can fix a wrong result, remove
a troll or keep strangers from filling the slots while the event is being set up, and a lobby server restart wipes every
tournament. The user wants tournament-only roles handed out by the Creator, each shown as a tag in chat, Creator/Mod
tools that only they can see and that the **server** enforces ("no one could mess with the tournament"), invite-only
setup before going public, and a backup so a tournament survives the Creator or the lobby server going away.

## Roles (decided with the user)

| Role | Given by | What it is for |
|---|---|---|
| **Creator** | made the tournament (`hostId`) | everything; names Mods and Stream Techs; Go public |
| **Mod** | Creator | the Mod tools (below) |
| **Stream Tech** | Creator | names Streams and Commentators; picks the set on stream; the only role that will get the OBS tools, plugins and asset folders (part 2); may also be the Stream on the same PC |
| **Stream** | Stream Tech | the clean capture feed (part 2 draws it) |
| **Commentator** | Stream Tech (my call: stream crew) | follows whatever set the Stream shows |
| **Player** | joining / invite code | plays |
| **Spectator** | watching | watches and chats |

A person can hold more than one role. Rules (my calls): a Mod or Stream Tech may also be a Player; a Stream or
Commentator may not be a Player (their game is busy watching), the server refuses that combination.

Limits (my call): 8 Mods, 4 Stream Techs, 4 Streams, 8 Commentators per tournament.

## Goals

1. Roles stored per tournament on the lobby server; every role-gated message checked on the server.
2. Chat tags: each chat line carries the sender's highest role, decided by the server when the line is sent
   (order Creator > Mod > Stream Tech > Stream > Commentator > Player > Spectator).
3. Hidden tabs: **Organizer** (Creator, Mods) and **Stream crew** (Creator, Stream Techs). The server sends their data only
   to those roles, so other launchers never receive it.
4. Mod tools (below), each written to an action log.
5. Private tournaments with invite codes, and a Creator **Go public** button.
6. Backup to disk on the lobby server; restore at startup, paused.
7. Acting Creator when the Creator is gone.
8. `can_organize(tournament, player)` (Creator, acting Creator or Mod) for the custom-characters session's
   `allowCreations` switch.
9. Cheaper updates for many watchers: chat lines go out as a single line, not the whole tournament.
10. README section "Tournaments" with the data each watcher costs.

## Non-goals (part 1)

- Spectator chat panel in the game, Stream HUD toggles, Commentator auto-follow in the game, Stream Tech multiview,
  OBS control, plugins (player cards, flags), asset folders: **part 2**, own design. Part 1 only stores who holds those
  roles and which set is "on stream".
- The `allowCreations` switch itself (custom-chars session builds it).
- Clickable `https://` invite links (needs hosting; codes only for now).
- Custom rules, rated tournaments, multi-day tournaments: stay "In development".
- Bandai Namco official online: never touched.

## Anti-goals

- A role-gated action that works because a launcher was modified (the UI hiding a button is never the protection).
- Staff data (action log, invite codes, mute list) reaching a non-staff launcher.
- A server restart that forfeits anyone.
- Any regression of today's public tournaments (create, join, check in, play, watch).

## Constraints

- Server logic in the Rust core (`rust-server/core/src/hub/tourney.rs`, `rust-server/core/src/tournament.rs`); the Node
  server in `server/src` is a facade over it, tests in `server/test` run through the add-on.
- Launcher look: crimson moon, gold-outlined white text, `.frame` panels, theme variables (`--bronze`, `--gilt`,
  `--vellum`); every control works with mouse, keyboard and gamepad (spatial-nav).
- `MODLOG.md`, `hook/sc6hook.c`, `server/test/hub.test.js` keep CRLF line endings. Never commit `.env` or `branding/`.

## Approaches

1. **Roles and backup on the lobby server (picked).** Roles live in each tournament's server state, one permission
   function decides every action, per-recipient views keep staff data off other launchers, and the server writes each
   tournament to its data folder.
2. Roles on the server, backup kept by the Creator's launcher. Rejected: the server would have to trust an uploaded
   bracket (forgeable), and the backup is gone exactly when the Creator is the one who dropped.
3. Roles as account-wide flags. Rejected: the user wants roles made per tournament.

## Design

### Data (in the tournament JSON, `hub`-side fields)

```
roles:     { mods: [pid], streamTechs: [pid], streams: [pid], commentators: [pid] }   // order = when named
acting:    pid | null            // acting Creator while the Creator is gone
creatorGoneAt: ms | null
private:   bool
invites:   [{ code, uses, used, by, at }]   // staff only
muted:     [pid]                 // staff only
log:       [{ at, by, action, target, detail }]  // staff only, last 200
paused:    bool, pausedAt
streamSet: setId | null          // the set on stream
manualSeeds: [pid] | null        // set by a Mod before Start
dq:        [pid]                 // disqualified
```

`hostId` stays the Creator (the launcher already reads it).

### Permissions (`tourney.rs`)

One function `can(tv, pid, action) -> bool` and the public helper `can_organize(tv, pid)`:

| Action | Creator | acting Creator | Mod | Stream Tech |
|---|---|---|---|---|
| name / remove Mod | yes | no | no | no |
| name / remove Stream Tech | yes | yes | no | no |
| name / remove Stream, Commentator | yes | yes | no | yes |
| Go public / make private | yes | yes | no | no |
| invites, Mod tools | yes | yes | yes | no |
| pick the set on stream | yes | yes | no | yes |

- A Mod (or acting Creator) cannot use a result-changing tool on a set they play in (correct score, forfeit, DQ
  themselves, re-call); the real Creator is not limited (logged like everything else).
- Every staff message names a target that must be in the tournament; otherwise `bad_target`.
- Refusals return `not_allowed` with a plain message; nothing changes and nothing is broadcast.

### Messages (new, client -> server)

- `tn.role {id, player, role, on}` - give or take a role.
- `tn.public {id, on}` - Go public / back to private.
- `tn.invite {id, uses}` -> `tn.invites` (staff only, the list); `tn.invite.revoke {id, code}`.
- `tn.code {code}` - redeem: joins as Player while open and not full, else watches. Rate limit 5 tries a minute per
  player, then 5 minutes locked (codes are 8 characters from a 31-letter unambiguous alphabet, ~40 bits, from the OS
  random source; format `CNV-XXXX-XXXX`).
- `tn.mod {id, tool, ...}` - the Mod tools:
  - `kick {player}`: before Start, removes the entrant (they may not rejoin by code unless re-invited).
  - `dq {player}`: after Start, the player loses any running set and every later set is forfeited when it is called.
  - `score {setId, a, b}`: correct a running set's game score (a set that reaches the needed wins finishes).
  - `winner {setId, player}`: change a finished set's winner, allowed only while the sets it fed have no game played;
    the two players swap places downstream.
  - `recall {setId}`: re-call a set (a broken game); does not count as a void.
  - `extend {setId}`: +2 minutes on a match call.
  - `pause` / `resume`: while paused, call timers freeze, no new match starts (Ready is refused), games in progress
    finish; resume restarts the frozen timers.
  - `seeds {order}`: manual seed order before Start (otherwise by rating, as today).
  - `mute {player, on}`: tournament chat refused for that player.
- `tn.stream {id, setId}` - the set on stream; every Stream and Commentator is moved to watch it (the existing
  per-set watch).

All are added to the Node facade's message list and the action log.

### Views and updates

- `tn.state` is built per recipient: the public view as today plus `roles`, `private`, `paused`, `streamSet`, `dq`, and
  `me: {roles:[...]}`; staff recipients also get `staff: {log, invites, muted}`, crew recipients (Creator, Stream Tech)
  get `crew: {}` (part 2 fills it).
- Chat: `tn.chat` goes out as `{t:'tn.line', id, line}` to members and watchers (no whole-state push); a line holds
  `{from, name, text, ts, tag}`. `tn.state` keeps the last 50 lines for late arrivals.
- Private tournaments are not in `tn.list`; `tn.join` / `tn.watch` on a private one need a redeemed code or a role,
  else `private`.
- Organizer options list: Manual seeding, Kick player, Edit result, Private / invite only become live; Custom rules,
  Rated tournament, Multi-day tournament stay "In development".

### Creator gone

- Creator has no connection: `creatorGoneAt` set. After 5 minutes, the longest-named connected Mod becomes `acting`
  (logged, chat notice). If no Mod is connected, the next one to connect does. The Creator coming back clears `acting`.
- Before Start, a Creator who leaves passes Creator to the first Mod, else to the first entrant (today: first entrant).
- The bracket never waits on the Creator: it already runs on the server.

### Backup and restore

- The core keeps a dirty flag; the server binary writes `tournaments.json` next to the accounts file (`--data` folder)
  at most once a second when dirty, by temp file + rename (as the accounts store does). Open, running and recently done
  tournaments are saved with roles, invites, log and chat; connections, matches and input logs are not.
- At startup the file is read. Running tournaments come back **paused**: sets that were `playing` go back to `called`
  without counting the lost game, no calls go out until a Creator/Mod presses Resume, and a log entry says "restored
  after server restart". A missing or unreadable file starts empty and keeps the bad file as `tournaments.json.bad`.
- Core API for tests: `tn_snapshot() -> Value`, `tn_restore(Value)`, exposed through the add-on.

### Launcher (`ui/tournament.js`, `ui/tournament-view.js`, `ui/index.html`, `ui/style.css`)

- Tabs in the tournament screen: **Bracket**, **Players**, **Chat**, then **Organizer** and **Stream crew** shown only
  when the server sent `staff` / `crew`.
- Players tab: each person with role tags; Creator/Mods/Stream Techs get a role menu per person (only the roles they may
  give).
- Organizer tab: Go public, invite codes (make, copy, revoke, uses), Mod tools on the selected player or set, Pause /
  Resume, manual seeding (before Start), action log.
- Stream crew tab: Streams and Commentators, "Put on stream" for a live set; a note that OBS tools come in part 2.
- Chat: tag pill before the name, coloured from the theme; a paused/private banner on the lobby.
- Create dialog: Private (invite only) ticked by default (my call: matches the set-up-first flow; untick for an
  instant public tournament).
- Join with code: a box on the tournament list (works with the on-screen keyboard).
- Pure helpers (tags, which tabs, which role menu items) in `tournament-view.js`, tested from `bridge/test`.

### README

A "Tournaments" section: roles, invite codes, Go public, backup, and the data cost of watching:

| Watching | Lobby server upload per watcher |
|---|---|
| In the launcher only (bracket + chat) | a few kB per score change, ~0.2 kB per chat line |
| In the game (input relay) | about 7 kbit/s (~1 kB/s) while a game runs |

With 10 Mbit/s upload a lobby server carries roughly 1,000 in-game watchers in theory; a few hundred is comfortable.
Watchers never use the players' connection.

## Testing

- Server (`server/test`, through the add-on): permission table (each action allowed/refused per role, Mod on own set),
  tampered messages (wrong role, unknown target, other tournament), private list and join, invite redeem, rate limit
  and revoke, chat tags and `tn.line`, staff data absent from non-staff views, every Mod tool, pause freezing timers,
  acting Creator after 5 min and handing back, snapshot/restore (paused, playing -> called), and the existing tournament
  tests unchanged.
- Rust: `cargo test` in `rust-server` with `--target-dir ../_lab/rust-target`.
- Bridge: `tournament-view.js` helpers.
- Browser check of the tournament screens with scripted players on a local server (mouse, keyboard, gamepad).
- No live game test needed for part 1 (no DLL or game-side change); ask the user before any.

## Left to the builder

Exact message field names beyond those above, the file-write hook in the server binary, the CSS of tag pills within
the theme, and the order of the Organizer tab's controls.
