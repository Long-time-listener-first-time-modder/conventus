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
