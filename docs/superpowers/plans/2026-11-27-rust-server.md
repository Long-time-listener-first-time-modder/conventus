# Rust Lobby Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace `server/` (Node) with a single Rust binary that behaves the same, proven by the existing 130 JS tests running against the Rust core.

**Architecture:** Cargo workspace `rust-server/` with three crates. `core` holds the pure logic (clock and RNG injected, output through an outbox). `server` is the tokio/axum binary. `node` is a test-only napi-rs add-on. JS facades in `server/native/*.js` mirror the old `server/src/*.js` exports. During development, a Node loader redirects the tests' `../src/X.js` imports to the facades, so both implementations stay testable until Node is retired (Task 8).

**Tech Stack:** Rust stable (MSVC), tokio, axum (ws), serde/serde_json (`preserve_order`), scrypt, rand, base64, include_dir, toml, napi-rs 2, flate2 (if reports need it; check `reports.js`).

**Spec:** `docs/superpowers/specs/2026-11-27-rust-server-design.md`

## Global Constraints
- The protocol is byte-for-byte the same in message types and field names. JSON field order follows Node's object-literal order (`preserve_order`).
- `accounts.json` stays the same shape; scrypt N=16384 r=8 p=1, keylen 64, salt 16 bytes, base64. Ids are `SC6-XXXX-XXXX` using the alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- Ports 7460 (tcp: http + `/ws`) and 7461 (udp). WS max payload 16 KiB; UDP packets over 1024 bytes are dropped; ping every 15 s; matchmaking tick 1 s.
- Env var names stay the same: `SC6_PORT SC6_UDP_PORT SC6_DATA SC6_REPORTS SC6_UI SC6_PORTRAITS SC6_MIN_VERSION SC6_DOWNLOAD_URL SC6_OFFER_MS`.
- Binary name `conventus-server`. `ui/` is embedded, and `SC6_UI` overrides it.
- Port each module by reading its JS source line by line. Don't write from memory. Node at commit `5055dd3` is the reference.
- No commits unless the user asks; never push. Commit steps below mean "checkpoint: report status and wait".

## Review Focus
1. **Messages from a client that isn't logged in, or that are malformed** (missing fields, wrong types, unknown `t`). These must give the same `error` code as Node, never a panic. Add `core` cargo test `malformed_messages_never_panic` (fuzz every handler with `{}` and with wrong types) in Task 4.
2. **The same account logged in on two connections, or a resume after a disconnect during a match.** This must match Node's `_authed` and `_goOffline` paths. Covered by `hub.test.js`; add a wire-smoke case in Task 7.
3. **An `accounts.json` written by Node with real players, sessions and ranked fields.** It must load, and passwords must verify. Fixture test in Task 2.
4. **The process killed mid-save.** Saves are atomic: write a temp file, then rename. Add test `save_is_atomic_rename` in Task 2.
5. **A timer deadline between ticks** (an offer timing out at `SC6_OFFER_MS`). The binary must fire it on time, not up to 1 s late. Task 7 smoke case `offer_timeout_on_time`.

---

### Task 0: Toolchain + scaffold + pure modules
**Files:** Create `rust-server/Cargo.toml` (workspace), `rust-server/core/{Cargo.toml,src/lib.rs,src/roster.rs,src/rating.rs,src/filters.rs,src/ranked.rs}`, `rust-server/node/{Cargo.toml,build.rs,src/lib.rs}`, `server/native/{roster,rating,filters,ranked}.js`, `server/native/addon.js` (loads the built `.node`), `server/native/redirect.mjs` (Node `module.register` resolve hook: `../src/<name>.js` imported from `server/test/` → `../native/<name>.js`), and a `server/package.json` script `"test:rust": "node --import ./native/redirect.mjs --test test/*.test.js"`. Also `rust-server/build-addon.ps1`: `cargo build -p sc6-node --release`, then copy `sc6_node.dll` to `server/native/sc6.node`.

**Interfaces — produces:** add-on exports in JS naming, one per JS export: `tierFor, rankFor, expectedScore, kFactor, rateMatch, TIERS, RANKS, ROSTER, STAGES, DEFAULT_FILTERS, normalizeFilters, barsFor, staticPass, linkPass, pingLowerBound, withRankedDefaults, reliability, applyRankedResult` plus the ranked constants. Values cross the boundary as `serde_json::Value`. `ROSTER_IDS` is rebuilt as a `Set` in the facade.

- [ ] Confirm `cargo --version` works and that `rustup target list --installed` includes musl.
- [ ] Run `npm run test:rust -- test/ranks.test.js test/filters.test.js test/ranked.test.js` before the add-on exists. Expected: FAIL (module missing).
- [ ] Port `roster.js`, `rating.js`, `filters.js`, `ranked.js` to `core`, and expose them through `node`.
- [ ] Build the add-on and rerun. Expected: 21 pass. `npm test` (Node) still 130 pass.

### Task 1: Tournament bracket logic
**Files:** `core/src/tournament.rs`, `server/native/tournament.js`.
**Produces:** `createTournament, joinTournament, checkIn, startTournament, recordGame, voidGame, forfeitSet, playerBusy, higherSeed, toJSON, fromJSON`, each operating on a JSON-serialisable tournament value. The facade keeps the JS object, and each call does a round trip `fromJSON → op → toJSON` and writes the result back into the caller's object in place, because the JS tests mutate it and keep references to it.
- [ ] Run `test:rust -- test/tournament.test.js`. Expected: FAIL. Port, then rerun. Expected: 12 pass.

### Task 2: AccountStore
**Files:** `core/src/accounts.rs`, `server/native/accounts.js`, fixture `rust-server/core/tests/fixtures/node-accounts.json`. Generate the fixture now with the Node `AccountStore`: 3 players, one with ranked history, plus a live session; record each player's plaintext password in the test.
**Produces:** `struct AccountStore { players: IndexMap<String, Value>, by_name, sessions }` with `register(&mut self, u, p, now, rng) -> Result<(Value, String), AccountError{code}>`, `login`, `resume`, `player_for_token`, `public_profile(id)`, `get(id) -> Option<&mut Value>`, `to_file_json()`, `load(path)`, `save(path)` (atomic write of a temp file, then rename). The facade's `AccountStore(null)` is memory-only. Its `get(id)` and `players.get(id)` return a Proxy over a snapshot whose `set` calls `addon.accountPatch(storeHandle, id, key, value)`.
- [ ] Cargo tests: `loads_node_written_file_and_verifies_passwords` and `save_is_atomic_rename`. Run them to see them fail, implement, then rerun. Expected: pass.

### Task 3: Hub skeleton: connect/auth/profile/leaderboard/lobbies/chat
**Files:** `core/src/hub/{mod.rs,auth.rs,lobby.rs}`, `server/native/hub.js`.
**Produces (core):** `Hub::new(opts: HubOpts{min_version, download_url, offer_ms, fixed_random: Option<f64>})`, `connect(conn: u64, remote_addr: Option<String>, now)`, `disconnect(conn, now)`, `handle(conn, msg: Value, now)`, `on_udp(pkt: Value, ep: (String,u16), now)`, `tick(now)`, `next_deadline() -> Option<i64>`, `drain() -> Vec<Out>` where `enum Out { Ws(u64, Value), Udp(String, u16, Value), Log(String), SaveSoon }`, and `compare_versions`.
**Facade:** `new Hub(store, {now, random, minVersion, downloadUrl, offerMs, log})`. `connect(id, send, remote)` registers `send`. Every method passes `now()` through and then drains the outbox (Ws → send, Udp → `this.udpSend(ep,obj)`). Whenever native timers might be due, the facade calls `tick` as `addon.hubPoll(now)` before each call, which stands in for Node's setTimeout. It also exposes `matches`, `queues`, `accounts`, `tournaments` as live Proxy views (getters re-read from native; writes such as `queues.ranked.push` and field sets call native setters) and `_startMatch(players, mode)`.
- [ ] Run `test:rust -- test/hub.test.js`. Record the baseline (most fail). Port `hub.js:34-330` and rerun. The register/login/profile/lobby tests pass.

### Task 4: Hub matchmaking, select, rendezvous, matches, rematch, spectating
**Files:** `core/src/hub/{mm.rs,select.rs,udp.rs,matches.rs}`.
- [ ] Port `hub.js:338-856`. Copy each setTimeout as a deadline entry `(at, Timer)`, keeping the same fire order as Node (FIFO when deadlines tie).
- [ ] Add cargo test `malformed_messages_never_panic`.
- [ ] Run `test:rust -- test/hub.test.js`. Expected: 54 pass.

### Task 5: Tournament hub
**Files:** `core/src/hub/tournament.rs` (port of `tournament-hub.js`, using `TN_CALL_MS`/`TN_RECONNECT_MS` = 120000).
- [ ] Run `test:rust -- test/tournament.hub.test.js`. Expected: 22 pass. Then the full `npm run test:rust`. Expected: 123 pass (all except reports).

### Task 6: Reports
**Files:** `core/src/reports.rs` providing `handle_report(headers: &HashMap<String,String>, body: &[u8], accounts: &AccountStore, dir: &Path, now, max_day_bytes) -> (u16, Value)`, plus `server/native/reports.js` (collects `req` body, calls native, writes `res`).
- [ ] Run `test:rust -- test/reports.test.js`. Expected: 7 pass. Then `npm run test:rust`. Expected: **130 pass**.

### Task 7: Binary + wire smoke test
**Files:** `rust-server/server/src/{main.rs,config.rs,net.rs,static_files.rs}`, `rust-server/conventus-server.example.toml`, `server/wire/smoke.mjs`.
- [ ] Config: CLI `--port --udp-port --data --reports --ui --portraits --config --bind`, overridden as flags > env > toml > defaults.
- [ ] Runtime: one `Mutex<Hub>`. Each WS conn gets an mpsc writer task. The tick loop sleeps until `min(1s, next_deadline)`. `SaveSoon` debounces the save (copy the delay from `accounts.js` `saveSoon`). On Ctrl+C or SIGTERM: save, then exit. `/health` returns `{"ok":true,"online":N}`. Static files are served with the same MIME table and `Cache-Control: no-cache`, and path traversal gets 403.
- [ ] `smoke.mjs <wsUrl>` drives real sockets: register, login, a two-session same-account login, `/health`, a casual queue for two clients through to `mm.found`, the UDP rendezvous handshake, `/report` POST, a malformed frame, and `offer_timeout_on_time` (start the server with `SC6_OFFER_MS=1500`, expect the timeout within 1.5–1.8 s).
- [ ] Run smoke against Node (`node server/src/index.js`) to prove the script itself is right. Expected: all pass. Run it against `cargo run --release -p conventus-server`. Expected: the same output.

### Task 8: Retire Node; switch tooling; harness
- [ ] Move `server/native/*.js` into `server/src/` (replacing the logic files), delete `redirect.mjs`, and point `test` at the facades directly. Rewrite `index.js` as a launcher that spawns `../rust-server/target/release/conventus-server[.exe]` with the env passed through, so `npm start` keeps working.
- [ ] Grep the repo for `server/src/index.js` and `src/index.js`, then update `tools/two_launchers.js` and every other hit to run the binary.
- [ ] Run `npm test` in `server/`. Expected: 130 pass. Run `npm test` in `bridge/`. Expected: 130 pass.
- [ ] Run `node tools/two_launchers.js --overlay --mode ranked` with no server already running. Expected: PASS summary.

### Task 9: Packaging + docs
**Files:** `rust-server/release.ps1`, `rust-server/Dockerfile`, `rust-server/HOSTING.md`, README section "Hosting a server".
- [ ] `release.ps1` builds windows-msvc and linux-musl (`cargo zigbuild`, falling back to `docker build`) into `dist/` zip and tar.gz, each with the binary, `conventus-server.example.toml` and `HOSTING.md`. Note which Linux path worked.
- [ ] HOSTING.md covers: download, run, the ports to forward (7460 tcp, 7461 udp), config keys, data backup, Caddy/nginx `wss://` example, systemd unit, Windows service note (nssm), Docker run line, and moving an existing `accounts.json` across.
- [ ] Run the Windows zip's exe from an empty temp folder and check that `/health` answers.
