# Pre-alpha review: findings (2026-12-05)

Branch `prealpha-review`, based on `master` at `88aac6a`. Scope: `bridge/`, `server/`, `rust-server/`, `ui/`, `hook/`,
`game/ue4ss/`, `installer/`, `tools/`. Line numbers refer to `88aac6a`, the code before any fix.

**Status**
- **Fixed** means there is a test that failed before the fix and passes after it.
- **Open** means the item is left for human review, with the reason given.
- **Not confirmed** means a suspected issue that a test or a reading of the code disproved.

**Server parity.** The Node and Rust servers cannot drift apart. `server/src/*.js` are thin facades over the Rust core
(`rust-server/core`), loaded as a Node add-on. `npm start` runs the Rust binary. The JS test suite in `server/test`
therefore tests the same hub code that `conventus-server` runs. The only JS logic left on the server side is
`server/src/roster.js`, and `test/roster-parity.test.js` guards it.

## Critical / High

### H1. GGPO trusts the opponent's Input packets: out-of-bounds read and write, and a hang. **Fixed** (`9763dfc`)
`hook/ggpo/network/udp_proto.cpp:516-623` (`OnInput`) and `:302` (`OnMsg`).

Every GGPO datagram comes from the opponent's PC, relayed by the bridge. The vendored GGPO has a patched, non-fatal
`ASSERT`, so it read the packet without any checks:
- **Length.** Nothing compared the datagram length to the size the packet claims.
- **`num_bits`.** A value of up to 65535 was read past the 4 KB receive buffer.
- **Button numbers.** A button number of up to 255 was written past the 18-byte `GameInput.bits`, into the protocol object.
- **`input_size`.** Unchecked.
- **`start_frame`.** A first packet with `start_frame = 0x7FFFFFF0` made the input queue pad two billion frames.

Failure scenario: an opponent sends one crafted Input packet, and the victim's game crashes (access violation) or hangs.
Test `hook/test_ggpo_hostile.c` crashed with 0xC0000005 before the fix.

Fix: `OnMsg` drops datagrams shorter than their header plus payload. `OnInput` dry-runs the bit decoder and drops the
packet on any out-of-range value. The offline two-PC rollback test (`hook/run_ggpo_test.py`: 50 ms latency, jitter,
5% loss) still passes, with every checksum equal and `asserts=0`.

### H2. Any lobby member could force a match on any other member. **Fixed** (`23b4d70`)
`rust-server/core/src/hub/lobby.rs:171-200`.

`lobby.answer {playerId: X, accept: true}` started a match between X and the sender, although X never sent a challenge.
Nothing recorded challenges at all. The victim could also be busy in a tournament set or a ranked match, which
double-booked them.

Fix: challenges are stored per lobby (challenger -> target). Only the challenged player can accept, and only once. Both
players must be free.

Tests: `server/test/prealpha.test.js` (three F1 tests).

### H3. Login and register had no limit, and scrypt runs under the global hub lock. **Fixed** (`23b4d70`)
`rust-server/core/src/accounts.rs:35-55` and `hub/mod.rs:170-172`. The server's `with_hub` holds one mutex for all hub
work.

Each `login` costs one scrypt hash (N=16384, about 16 MB and tens of ms) inside that lock. Failure scenarios:
- One client sending `login` in a loop stalls every other player's lobby traffic.
- Passwords could be brute-forced without limit.

Fix:
- 5 login or register attempts per connection per 30 s (`slow_down`).
- 10 wrong passwords per account within 10 min lock that account until the window passes (`locked`).
- The limits are per connection and per account, not per IP. Behind Caddy every WebSocket comes from 127.0.0.1, so a
  per-IP limit would throttle everyone at once.

Tests: `server/test/prealpha.test.js` (F2). See O1 for the remaining part.

### H4. Opponent-controlled packets reached the local DLL and the after-battle overlay. **Fixed** (`ffa6661`)
`bridge/src/agent.js:1329-1334` and `hook/overlay.inc.c:461-473`.

The bridge relayed every `S6` packet from the linked peer to the game DLL, whatever its type. Failure scenario: the
opponent sends type 4, a view with capture. The victim's overlay grabs their controller and shows whatever the
opponent drew; refreshed every 3 s, it holds the controller indefinitely. Type 8 would feed the replay ring.

Fix: only lockstep inputs (type 2) cross the link.

Test: `bridge/test/prealpha.test.js` (B2).

### H5. The peer link accepted control packets from anyone who knew the match id. **Fixed** (`ffa6661`)
`bridge/src/agent.js:1336-1366` (`onUdp`).

`punch-ack`, `leave`, `ka` and `pb` were accepted from any source address if `matchId` and `from` matched, and a UDP
`match.peer` was accepted from anyone. The match id is sent to lobby spectators in `cs.state`, and player ids are public.

Failure scenario: a third party sprays the bridge's UDP port range with `punch-ack` and takes over the link (the real
opponent can no longer connect), or sends a spoofed `leave` and ends the victim's series.

Fix:
- A `punch-ack` before the link is accepted only from the peer's public or LAN IP. The port may differ, because of NAT.
- After the link, control packets are accepted only from the exact peer address.
- A UDP `match.peer` is accepted only from the resolved rendezvous server. The WebSocket path is unchanged.

Tests: `bridge/test/prealpha.test.js` (B1, four tests). The real-server e2e test (`bridge.e2e.test.js`, lockstep and
GGPO) still links.

Needs a live two-PC check: a peer whose `punch-ack` arrives from a different public IP than the one the rendezvous saw
would no longer link. This happens with some carrier-grade NATs that pool addresses.

## Medium

### M1. Logout did not end the session. **Fixed** (`23b4d70`)
`hub/mod.rs:173`. `logout` only went offline, and the token stayed valid for 30 days. Failure scenario: on a shared PC,
"Log out" leaves a token in the old browser profile that still resumes.

Fix: the connection remembers its token, and logout revokes it.

Test: F3.

### M2. Sessions grew without bound. **Fixed** (`23b4d70`)
`accounts.rs:198-204`. Every login added a session, and expired ones were pruned only when the server started. Failure
scenario: login loops grow `accounts.json`, which is rewritten in full on every save, without end.

Fix: expired sessions are dropped at each login, and each player keeps at most 10.

Test: F6.

### M3. Tournament chat and lobby challenges had no flood limit. **Fixed** (`23b4d70`)
- `hub/tourney.rs:250-261`: any logged-in player could post to any tournament's chat with no rate limit. Each message
  re-sent the full bracket state to every entrant and watcher, so one message produced N full broadcasts.
- `lobby.rs:171-184`: `lobby.challenge` bypassed the lobby chat limit, yet posted a system chat line to every member.

Fix: both share the lobby chat limit (8 per 10 s).

Tests: F4, F5.

### M4. A WebSocket client that stops reading was buffered without end. **Fixed** (`355cc81`)
`rust-server/server/src/main.rs:225` used an unbounded channel per client. Failure scenario: a client that never reads
its socket while lobby traffic flows makes the server's memory grow until the process dies.

Fix: a bounded queue of 1024 messages. A client that falls that far behind is dropped.

Test: the unit test in `main.rs`.

### M5. Matchmaking pair memory was never pruned. **Fixed** (`355cc81`)
`hub/mm.rs:171, 192, 239`. `blocks` (decline and failed-probe blocks) and `pair_info` (cached link results) only ever
grew, by O(pairs) over a server's lifetime.

Fix: both are pruned each tick, once expired or past their 10 min cache.

Test: `rust-server/core/tests/hub_memory.rs`.

### M6. The theme POST check could be bypassed with DNS rebinding. **Fixed** (`ffa6661`)
`bridge/src/agent.js:455` compared `Origin` to `http://${Host}`. A rebound page at `http://evil.example:7462` sends a
matching Host and Origin.

Fix: only the launcher's own origins are accepted, the same list as the WebSocket check.

Test: B3. Impact was limited: themes cannot carry code, but such a page could install or delete themes.

### M7. The overlay's view parser could spin forever. **Fixed** (`9763dfc`)
`hook/overlay.inc.c:76-83` (`js_skip`). A stray `}` or `]` where an item or line belongs made no progress, which hung
the overlay thread: no HUD, no pad forwarding, no replay feed. H4 made it unreachable from the opponent, but the
parser is fixed anyway.

Test: `hook/test_overlay_safety.c`.

### M8. Bridge after-battle hold could grow without bound. **Fixed** (`ffa6661`)
`agent.js:1012` (`recvPb`) stored every out-of-order overlay message, whatever its sequence number.

Fix: only messages up to 64 ahead are held.

Test: B4.

### O1. Fixed (third pass): scrypt ran inside the hub lock.
H3 limits how often it runs. A burst of logins from many connections still serialises the lobby behind scrypt.
Proper fix: verify the password outside the lock. Read the hash record under the lock, run `verify_password` in
`spawn_blocking`, then re-enter the hub with the result. This restructures the server, so it is left for review.

Related: `deploy/sc6netplay.service` binds `0.0.0.0:7460` while Caddy proxies `127.0.0.1:7460`. Unless the firewall
closes 7460, clients can bypass Caddy and TLS. `SC6_BIND=127.0.0.1` would fix it, but UDP 7461 must stay public and
both share one `bind` setting today.

### O2. Partly fixed (decided 2026-12-05, option a): ranked results trust the clients.
`hub/matches.rs:267-284, 524-526`.
- **One-sided "lost link".** A player can send `match.disconnect` (not `self`) while the opponent is still connected.
  If the opponent does not also report a lost link within 20 s, the reporter wins by forfeit. An honest opponent's
  bridge never reports it, because its link is fine.
- **Dodging a loss.** A loser can withhold their result (`no_contest` after 90 s) or dispute it (void) to avoid a
  rating loss.

These are design questions for P2P ranked, for example asking the accused bridge to confirm, or counting dodges toward
the reliability score. They were not changed.

### O3. Fixed (third pass): the CLI bridge (`node bridge/src/agent.js`) had no WebSocket origin check.
`agent.js:536`. Any website can drive it. It can start matches against an attacker's rendezvous, write game settings,
or upload the player's logs to a server it names (`report` takes the lobby URL from the message). The shipped launcher
(`launcher.js`, `uiDir` set) checks the origin. The CLI path is dev-only, and its UI is served by the lobby server
from any origin. Suggested fix: allow localhost plus the configured lobby origin, or drop the CLI UI path.

### O4. Fixed (third pass): a GGPO UDP bind failure was silent.
`hook/ggpo/network/udp.cpp:54-64`. `Udp::Init` ignores `INVALID_SOCKET`, so `ggpo_start_session` reports success.
Failure scenario: port 7472 is still held by a stale process. The battle waits 30-150 s, then reports
`lost never-connected`.

The socket also uses `SO_REUSEADDR` and binds `INADDR_ANY`. Suggested fix: bind loopback, drop `SO_REUSEADDR`, and
return an error. This changes vendored GGPO's socket setup, so it needs the live test.

### O5. Fixed (third pass, not run in the game): periodic `FindFirstOf` in the Lua mod.
`game/ue4ss/SC6NetplayProbe/Scripts/main.lua:1044-1046`. On the main menu, the charcodes loop calls `codeForStyle` for
81 styles every second. Each uncached style runs `FindFirstOf("LuxUIGameContent")`. This is the object-table walk
pattern that the file's own header (lines 15-18) records as a crash cause. Suggested fix: resolve `gameContent()` once
per tick. It needs the game to test.

## Low

- **L1. Fixed (third pass, no unit test: covered by run_ggpo_test only).** `hook/ggposess.inc.c:486-489`: the round barrier waits the full 5 s even when the session is already
  dead. Fix: add `&& !g_gg_dead`.
- **L2. Fixed (third pass, `hook/test_ctl.c`).** `hook/sc6hook.c:715`: `strstr(buf, "delay=")` also matches `gdelay=`. This is harmless today, since in
  GGPO mode `g_delay` takes `gdelay`.
- **L3. Fixed (third pass, not run in the game).** `main.lua:158, 161`: `GetFullName()` can return nil for an object under construction, and the
  concatenation then throws inside `NotifyOnNewObject`.
- **L4. Fixed (third pass, not run in the game).** `main.lua:474-475`: `tick.InputRound` is not guarded. A nil `BattleTickInfo` would make `poll` throw
  every 250 ms.
- **L5. Open (left on purpose).** `main.lua:879`: any error in `directMatch` sets `directDone = true` until a new request arrives.
- **L6. Fixed (third pass, `core/tests/mm_scale.rs`: 800 searchers 48 s -> under 1 s a tick).** `rust-server/core/src/hub/mm.rs:106-138`: `pair_ranked` is O(n³) per second, because of a linear
  `ranked_entry` lookup inside the O(n²) pair loop, and it clones each entry. This is fine for tens of searchers, not
  for hundreds.
- **L7. Fixed (third pass, `mm_scale.rs`: 20,000 packets 31 s -> under 1 s).** `tourney.rs:384`: `sp_flush` clones a match's whole input log on every spectator packet, which is
  O(n²) per game. This is fine for game lengths seen so far.
- **L8. Fixed (third pass, `mm_scale.rs`: stats go out once per tick, only when changed).** `hub/mod.rs:316`: `broadcast_stats` goes to every online player on every login, queue, match and lobby
  change, which is O(n²) traffic at scale. A 1 s debounce would bound it.
- **L9. Fixed (third pass, `core/tests/reports_race.rs`).** `reports.rs:40-66`: two concurrent reports can both pass the 10-per-day check. The window is tiny and
  the global byte cap still holds.
- **L10. Fixed (third pass, server test L10).** `lobby.rs:50, 70`: a lobby password longer than 32 characters is stored cut to 32 but compared in
  full, so nobody can join.
- **L11. Fixed (third pass): build.bat always rebuilds ggpo.lib.** `hook/build.bat:6` builds `ggpo.lib` only when it is missing. After a GGPO source change, a stale
  library is linked unless `out\ggpo.lib` is deleted first.

## Second pass: review of this branch's own fixes

A high-effort code review of `master...prealpha-review` found these issues in the fixes above.
- **R1. Fixed.** Stale lobby challenges (`lobby.rs` leave_lobby and on_lobby_answer).
  - A challenge used to outlive the challenger's stay in the lobby, and also outlive a match that either player started
    with someone else. An old notice could then start a match.
  - Challenges by or to a player now end when that player leaves. Starting a lobby match ends both players' other
    challenges.
  - An accept refused as `busy` no longer uses up the challenge.
  - Tests: three new F1 tests in `server/test/prealpha.test.js`.
- **R2. Fixed.** A stalled client was never disconnected (`main.rs` ws_conn).
  - M4 dropped the client's queue, but the connection task stayed blocked in `sink.send` on the full TCP socket. The hub
    never ran `disconnect`, so the player stayed "online" (matchable, challengeable) and everything sent to them was
    lost.
  - Every WebSocket send now gives up after 10 s, which ends the loop.
  - Test: `a_send_to_a_stuck_socket_gives_up`.
- **R3. Fixed (third pass): wrong passwords now count per name and client address (IPv6: per /64). Was:** The H3 account lock can be used to lock any player out.
  - Ten wrong passwords for a public username, sent from any connections, lock that name for 10 min. Repeating this
    keeps the player out; a saved token (resume) still works.
  - Behind Caddy every client is 127.0.0.1, so the lock cannot be scoped per IP.
  - Options:
    1. Pass `X-Forwarded-For` from Caddy and count failures per (name, IP).
    2. Replace the hard lock with a per-name delay that grows with each failure.
    3. Accept the trade-off for pre-alpha.
- **R4. Fixed (third pass).** `bridge/src/agent.js` openUdp: the rendezvous address used to filter UDP `match.peer` comes from a
  DNS lookup that is not awaited. If the lookup fails, or the server answers from another IP, only the WebSocket copy of
  `match.peer` is used. This is still fine, because the UI forwards it.
- **R5. Fixed (third pass): challenges have their own limit, 4 per 10 s. Was:** `lobby.challenge` shares the 8-per-10 s chat budget, and the error says "sending messages too fast".
- **R6. Fixed (third pass): punches are answered only to the peer's known IPs. Was:** A `punch` is still answered to any source address: a roughly 1:1 reflector, and only for someone who
  knows the match id and player id.

## Third pass (2026-12-05): the open items

Each fix had a failing test first, except where the item says otherwise.
- **O1.** The lobby server (`HubOpts::defer_auth`) runs every cheap check under the lock: version, rate limit, account
  lock, name and password rules. It then hands the scrypt work to at most 4 blocking threads (`Out::Auth`,
  `main.rs` run_auth) and finishes the login in `Hub::auth_done`. A full queue (256) answers "busy". The JS facade
  still hashes inline.
  - Tests: `core/tests/auth_deferred.rs`.
- **R3.**
  - Behind Caddy the client address comes from the last X-Forwarded-For entry, trusted only from loopback
    (`client_ip`).
  - Login failures count per (name, address), and per /64 for IPv6. A guesser now only locks itself out.
  - Tests: R3 (two tests) and `the_client_address_behind_the_proxy_comes_from_x_forwarded_for`.
- **Deploy.** New `--udp-bind` / `SC6_UDP_BIND`. The service now runs with `SC6_BIND=127.0.0.1` (WebSocket only through
  Caddy) and `SC6_UDP_BIND=0.0.0.0`.
  - Test: `udp_bind_defaults_to_bind_and_can_differ`.
  - Re-check the firewall when deploying.
- **O3, R4, R6.** Fixed in the bridge.
  - The CLI bridge accepts pages from localhost or the lobby server's host only.
  - The rendezvous address is resolved before the hello is sent, and a lookup failure is logged.
  - Punches are answered only to the peer's IPs.
  - Tests: bridge O3, R4, R6.
- **O4 (GGPO).**
  - The socket binds 127.0.0.1 with SO_EXCLUSIVEADDRUSE, and `ggpo_start_session` fails if the port is taken.
  - Tests: `hook/test_ggpo_bind.c` and the offline two-instance run (`run_ggpo_test.py`, all 1488 checksums equal).
- **O5, L3, L4 (Lua).** There is no Lua interpreter on this PC: only `tools/luacheck_strings.py` was run. These need a
  game run.
- **L5 left on purpose.** Retrying `directMatch` after an error could ask the game for a scene change twice. Without a
  game run, the old stop-on-first-error stays.
- **O2, decided: option (a).**
  - A one-sided lost-link claim counts as a forfeit only if the accused player's lobby connection is gone. Otherwise the
    match is a no contest, with no rating change.
  - A dropped lobby connection already forfeits at once (go_offline).
  - Test: `hub.test.js` "one side loses the opponent, the other stays connected but silent 20 s".
  - Still as before: a loser who withholds their result gets a no contest after 90 s, and disputes are void. Counting
    dodges toward the reliability score is a possible follow-up.

## Not confirmed

- **GDI font leak per overlay redraw** (`overlay.inc.c:269, 288, 327`). Reported because fonts are deleted while still
  selected into the DC. `hook/test_overlay_safety.c` draws the view (with a marked item) and the HUD 300 times each:
  the GDI object count stays at 7. Windows frees a selected font lazily, when it is deselected or the DC is deleted.
  The test stays in as a regression guard.
- **UI XSS.** Every server string reaches the DOM through `esc()` or `textContent`. Usernames are restricted to
  `[A-Za-z0-9_-]`, and lobby, chat and tournament text is escaped where it is rendered.
- **Protocol mismatches.** The DLL/bridge layouts match: INPUTS type 7/8, NEED type 9, PAD type 3, WARN type 6, the
  ctl-file keys and the battle file. The UI and server message names are covered by the e2e and hub tests.

## Plugin audit pass (2026-12-05, branch `prealpha-audit`)

Branch `prealpha-audit`, based on `prealpha-review` at `fbbff4b`. Line numbers refer to `fbbff4b`. Nothing above is
reported again. O2 and L5 were not touched.

**Plugins and how each was used**
- **OWASP Security Audit** (`owasp-security-audit:security-audit`): static review of `rust-server/`, `server/` and the
  bridge's local HTTP and WebSocket endpoints against the OWASP Top 10:2025. CWE labels below come from it.
- **finecomb** (`finecomb:finecomb`): the per-object questions and the 47 root-cause facets over `rust-server/`,
  `server/`, `bridge/src/` and `hook/` (lockstep receive, overlay socket, spectator replay feed). The facets that found
  something: "Cost asymmetry", "Authenticity of identities and addresses", "What a limit is bound to".
- **Claude Security** (`claude-security`): a whole-repository scan at medium effort, with the threat model of a public
  lobby test and the repo's design docs as context. **Incomplete:** the account's 5-hour usage limit stopped 20 of its
  23 researchers. Only the game-asset parsers, the UE4SS Lua mod and the loose files were read, and no candidate was
  found there. The other components were not read by this plugin. Its run directory is
  `G:\17 Claude Code\CLAUDE-SECURITY-20261205-175611` (no report was rendered from it). A fresh scan of this branch is
  still to do.
- **rust-analyzer-lsp**: installed for this pass (`rustup component add rust-analyzer clippy`, with the user's OK). It
  was used for symbols and references in the hub. `cargo clippy` found no dead code. It found 95 `unwrap`/`expect` call sites in
  the server crates' non-test code. Each was checked: none takes network input unchecked (see "Rejected").

### Medium

#### PA-1. The spectator relay was a UDP amplifier. **Fixed**
`rust-server/core/src/hub/tourney.rs:368-381` (`sp.sub`) and `:383-404` (`sp_flush`). Found by: OWASP (A06, CWE-799),
finecomb ("Cost asymmetry", "Authenticity of identities and addresses").

An `sp.sub` sets the subscription's address to the UDP source address and resets `sent` to `have`. `sp_flush` then
sent the whole input log from there, at once. A UDP source address can be forged.

Failure scenario: any player watches a tournament set (`tn.watch` gives every logged-in player a spectator key). The
attacker sends one 120-byte `sp.sub` with `have: 0` and a forged source address. The server sends the game's whole
input log to that address: about 430 KB for a 10-minute game, over 3,000 times the request. Repeating the packet makes
the lobby server a reflector for flooding a third party.

Fix: each subscription has a send budget of 600 frames a second, at most 600 at once. A chunk goes out only when it
fits the budget. A forged rewind now gets at most one burst of about 4 KB, then about 600 frames a second. A real
spectator joins at most 600 frames behind (`SP_LATE_FRAMES`), so it still catches up at once.

Tests: `core/tests/plugin_audit.rs` `a_spectator_subscription_is_not_a_traffic_amplifier` (failed before),
`a_real_spectator_still_catches_up_and_follows` (no-regression guard).

Remaining risk: with forged addresses, an attacker can still aim about 8 KB a second per spectator key at a victim.
Getting more keys needs more accounts, which PA-4 limits.

#### PA-2. A match player could grow the spectator input log without limit. **Fixed**
`tourney.rs:337-366` (`sp.in`). Found by: finecomb ("Cost asymmetry"), OWASP (A06).

`sp.in` was accepted for every match, in every phase, also for 10 minutes after the match ended. The log had no
length limit. `inputSums` stored a checksum for any frame number the packet named.

Failure scenario: two accounts start a casual lobby match. One player sends `sp.in` packets of about 150 frames each,
as fast as UDP allows. The log grows by megabytes a second until the server runs out of memory. Packets with
`from: 1e9 + k` and a `sum` add one map entry each.

Fix:
- Spectator inputs are kept only for tournament games, the only games that have spectators.
- The log holds at most 120,000 frames (a 30-minute game is about 108,000).
- A checksum is kept only for a frame near the log's end, and only up to 16 characters.

Tests: `the_spectator_input_log_is_bounded`, `spectator_inputs_are_kept_only_for_tournament_games`. The fixture of the
L7 test `mm_scale.rs` now has a `tournamentId`, as every spectated game has.

#### PA-3. `POST /report` unzipped every upload before any per-player limit, with no limit on concurrent uploads. **Fixed**
`rust-server/server/src/main.rs:271-284` and `core/src/reports.rs:306-311`. Found by: OWASP (A06, CWE-799), finecomb
("Cost asymmetry").

Failure scenario: the attacker registers a free account. They send 200 concurrent uploads, each a 2 MB gzip that
unzips to 32 MB. Every request holds about 34 MB on a blocking thread before the daily limit is checked, and a bad
report (400) is never counted. About 6.8 GB of memory is in use at once, and the server is killed.

Fix: at most 2 reports are handled at once. Later uploads get 503 "The server is busy. Try again in a minute." The
launcher already shows the server's error text.

Test: `only_a_few_reports_are_handled_at_once` (`main.rs`).

#### PA-4. Accounts could be created without limit. **Fixed**
`rust-server/core/src/hub/mod.rs:209-216` and `accounts.rs:164-180`. Found by: OWASP (A06.2, CWE-799), finecomb ("What a
limit is bound to").

H3's limit is 5 attempts per connection, and a new connection resets it. `register_hashed` writes the whole accounts
file (`save_now`) under the hub lock.

Failure scenario: a script opens connections in a loop and registers about 80 accounts a second (4 scrypt workers).
After 10 minutes there are about 50,000 accounts. Each new one rewrites a file of tens of MB under the lock, and the
lobby stalls for every player.

Fix: at most 5 new accounts per client address per hour (per /64 for IPv6; behind Caddy the address comes from
X-Forwarded-For). A connection with no address or a loopback one is not limited: a local server without the proxy, and
the tests.

Test: `one_address_registers_only_a_few_accounts_an_hour`.

#### PA-5. Reconnecting reset the chat and challenge flood limits. **Fixed**
`mod.rs:50-58` (`Conn.chat_times`, `challenge_times`) and `:352-370`. Found by: finecomb ("What a limit is bound to"),
OWASP (A06).

The limits from M3 and R5 were kept per connection. `resume` with a saved token costs no scrypt.

Failure scenario: a flooder reconnects, resumes, rejoins the lobby and sends 8 lines, over and over. Each round takes
milliseconds. The 8 per 10 s limit does not hold, and every lobby member gets every line.

Fix: the times move to the player when they go offline and come back on their next login. They are dropped once they
are out of the window.

Test: `reconnecting_does_not_reset_the_chat_limit`.

#### PA-12. Cheap requests made the server send updates to many players, with no limit. **Fixed**
Found by: a manual single-reviewer pass over `rust-server/` (2026-12-06), after the Claude Security scan hit the usage
limit. Confirmed with a test before the fix: 100 `mm.queue` sent 100 `stats` messages to a player who was not involved,
and 100 repeated `tn.checkin` sent 100 copies of the tournament state (66 KB) to one watcher.

- `hub/mm.rs:8-55`: each `mm.queue` ran the whole once-a-second tick. That sent `stats` to every online player and the
  select countdown to every match in character select, although `broadcast_stats` says the counts go out at most once a
  second.
- `hub/tourney.rs:181`, `:208`: repeating `tn.join` or `tn.checkin` changes nothing but sent the whole tournament to the
  host, every entrant and every watcher.
- `hub/lobby.rs:64`, `:164`, `hub/matches.rs:96`: rejoining a lobby you are in, toggling `lobby.queue` and `cs.hover` each
  sent a state update to every lobby member, both players and every tournament watcher.

Failure scenario: one logged-in player sends these requests as fast as the socket allows. The server sends one message
per receiver for each one, so every player's queue fills up. A client whose queue reaches 1,024 messages is dropped
(`main.rs:131`), and a player dropped during a ranked game loses it by forfeit (`go_offline`).

Fix (`hub/mod.rs:403-415`, `mm.rs:90`):
- `mm.queue` only pairs players (`pair_now`). The counts, select timers and tournaments wait for the tick.
- A repeated `tn.join` or `tn.checkin`, or a `lobby.join` for a lobby you are already in, sends the state to the sender
  only.
- Requests that do send updates to others share one limit per player: 8 a second. Over the limit, `lobby.queue`,
  `lobby.join`, `mm.queue`, `tn.join`, `tn.leave` and `tn.checkin` get `slow_down`. An over-limit `cs.hover` is still kept,
  because it becomes the pick if the timer runs out, and the next tick shows it. Like PA-5, the limit stays with the
  player across reconnects.

Tests: `queueing_does_not_send_stats_to_everyone`, `queueing_still_pairs_at_once`,
`repeated_tournament_requests_do_not_fan_out`, `broadcasting_requests_are_rate_limited`, `a_hover_over_the_limit_is_kept`.

### Low (fixed 2026-12-06, branch prealpha-lows)

- **PA-6. No limit on WebSocket connections per address.** **Fixed** `main.rs`. Found by: OWASP (A06). Each connection
  costs a `Conn` and a hello with the roster. Fix: at most 16 WebSocket connections per client address (`CONNS_PER_IP`,
  the address from `client_ip`, so behind Caddy the real client); the 17th gets HTTP 429; loopback is exempt. Plain
  volumetric load is still for Caddy or the firewall. Test: `one_address_holds_only_a_few_connections` (`main.rs`).
- **PA-7. No limit on lobby password guesses.** **Fixed** `lobby.rs` `on_lobby_join`. Found by: OWASP (A07, CWE-307).
  Fix: one guess a second per connection; a wrong password starts the wait, and any guess within it gets `slow_down`.
  Test: `lobby_password_guesses_are_rate_limited` (`core/tests/plugin_audit.rs`).
- **PA-8. The launcher's HTTP server answered GETs for any Host.** **Fixed** `bridge/src/agent.js` `serveUi`. Found by:
  OWASP (A01), finecomb ("Where trust comes from"). A DNS-rebinding page could read `/config.json` (the mod folder
  path, which holds the Windows user name), `/themes/index.json` and the art cache. Fix: only `Host: 127.0.0.1:<port>`
  or `localhost:<port>` (`ownOrigins`) is answered, anything else gets 403. Test: `PA-8 the launcher's HTTP server
  answers only its own Host` (`bridge/test/prealpha.test.js`).
- **PA-9. The bridge's spectator socket took `sp.in` from any source.** **Fixed** `agent.js` `spectate`. Found by:
  finecomb ("Authenticity of identities and addresses"). Fix: the rendezvous host is resolved once, and `sp.in` is taken
  only from that address and port, as R4 does for `match.peer`. Test: `PA-9 the spectator takes sp.in only from the
  rendezvous server`.
- **PA-10. The ranked test link (probe.js) lacked H5 and R6's source checks.** **Fixed** `bridge/src/probe.js`. Found
  by: finecomb (consistency across similar entry points). Fix: `probe.peer` only from the resolved rendezvous address
  and port; `pp` / `pa` only from the peer's known IPs (public or LAN), as R6. Test: `PA-10 the ranked test link takes
  probe.peer only from the rendezvous, and answers pings only from the peer`.
- **PA-11. The rendezvous relayed the `local` field as sent.** **Fixed** `matches.rs` `on_udp` (matches and probes).
  Found by: finecomb ("Where trust comes from"). Fix: a player's LAN address goes to the opponent only when both are
  behind the same public address (the only case where it helps); otherwise `local` is null, so the opponent can no
  longer make the victim's bridge punch an address of its choosing. Test:
  `the_lan_address_goes_only_to_a_peer_on_the_same_network`.

- **PA-13. Two requests did more work than they need, with no limit.** **Fixed** `hub/mod.rs`. Found by: the manual
  pass. Fix: `profile_set` keeps owned badges first and stops at three, so repeats are looked for among at most three
  (was every item against every other on a 16 KB list). `leaderboard` keeps its top 50 per ladder (`Hub::boards`),
  cleared when a match result, `profile_set` or the Node test hooks change an account. Tests:
  `shown_badges_are_filtered_before_deduplication`, `the_leaderboard_is_cached_and_follows_changes`.

### Informational

- `login` for a name that does not exist skips scrypt, so it answers faster (`accounts.rs:183`, OWASP A07). Names are
  public (leaderboard, lobbies), so this reveals nothing new.
- Session tokens are stored in plain text in `accounts.json` (`accounts.rs:230`, OWASP A04). Anyone who can read that
  file can already read everything else in it. Storing a SHA-256 of each token would remove the gap.
- OWASP A03 (supply chain) was not assessed. `cargo audit` and `npm audit` need network lookups and a tool install,
  which this pass did not do. Both lockfiles are committed.
- OWASP A09 (logging): failed logins and lockouts are not logged. That makes an attack hard to see during the public
  test. Suggested: one log line per lock (`locked`, `slow_down`), with the address.

### Rejected (checked, not a problem)

- **Unwraps on network input (rust-analyzer, clippy).** The 95 `unwrap`/`expect` sites in the server crates are on
  state the server built itself, or come after a type check (for example `tourney.rs:344`, `from` after
  `is_integer`). Every entry point runs under `catch_unwind` (`main.rs:94`, `hub/mod.rs:195`). serde_json caps nesting
  at 128. No unwrap is a remote crash.
- **Path traversal in static files** (`static_files.rs:362-389`). Paths are not URL-decoded, `..` is clamped at the
  root, and `\` and `:` are refused.
- **Zip slip in theme install** (`themes.js:47`, `ui/themes.js:68-70`). Entry and file names allow no separators and
  no `..`, and only names a theme value uses are written.
- **Cross-site WebSocket hijacking of the lobby `/ws`.** The session token travels in a message, not in a cookie, so a
  foreign page has nothing to ride on.
- **Lockstep receive `first + i` overflow** (`hook/sc6hook.c:373`). The slot index is `(uint32_t)gt % RING`, and the
  tag comparison drops a wrapped frame. There is no out-of-bounds access.
- **Spectator replay feed with a far frame number** (`hook/replay.inc.c:30-45`). A far frame would end the buffering
  wait early (`g_rp_max`). But the feed comes only from the local bridge, which forwards whole runs of frames from its
  own counter, never a far one. Not reachable.
- **Spectator relay sums with cut chunks.** A budget-cut chunk can end on a frame without a checksum. The old 120-frame
  chunks had the same property, and the
  spectator's DLL does not read the checksum (`replay.inc.c` `rp_feed` stores only the inputs).

### Checks run
- `cargo test --workspace`: all green, including `core/tests/plugin_audit.rs` (11 tests, 5 for PA-12) and the `main.rs` test.
- `npm test` in `server/`: 167/167 pass. In `bridge/`: 222/222 pass, including the real-server e2e for lockstep and
  GGPO.
- `hook\build.bat`: BUILD OK, with all hook tests. No hook source changed, so the DLL is not rebuilt in this branch.
- 2026-12-06, Lows (branch prealpha-lows): `cargo test --workspace` green (`plugin_audit.rs` 15 tests, `main.rs` 6);
  `npm test` in `server/` 167/167 (`password lobby and chat rate limit` now waits the PA-7 second before the right
  password); in `bridge/` 225/225 with e2e. Live two-launcher test not run.
- Not run: the live two-launcher test. The Claude Security scan was run again on 2026-12-06 and stopped at the
  usage limit too (7 of 30 researchers returned, no candidate verified, no report); PA-12 and PA-13 came from a manual
  pass over `rust-server/` instead.
