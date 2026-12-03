# Rust lobby server: design

## Intent
Replace the Node lobby server (`server/`) with a single Rust binary that anyone can download and run to host Conventus lobbies. The protocol and behaviour stay identical, so every existing launcher works against it unchanged. User's standing rule: no master commit may regress existing functionality.

## Decisions (user's)
- **Node server is retired** once parity is proven. Rust is the only server, so future server changes land in one place. The existing JS tests stay as the behavioural spec.
- **Account data: the same `accounts.json`** (same shape, same scrypt N=16384 r=8 p=1 base64 salt/hash, same sessions map). No migration; existing logins keep working, and the file can move between the two servers in either direction.
- **Parity proof: the existing JS tests run against the Rust core** through a test-only Node add-on. Extra checks: an over-the-wire smoke test against the real binary, and `node tools/two_launchers.js --overlay --mode ranked`.
- **Install rustup (stable, MSVC)**. Releases: a Windows `.exe` zip and a Linux tarball, each with a sample config and the hosting README, plus a Dockerfile.

## Approaches considered
1. **Rust core + napi test add-on (chosen).** The 130 unmodified JS tests check the Rust logic. Cost: a small JS facade and a napi crate that exist only for tests.
2. Port all the tests to cargo tests. No Node, but the translation could drift from the original.
3. Drive the tests over the wire. The tests are synchronous and use a fake clock, so this means an async rewrite of all of them plus a debug clock in the binary.

## Goals / non-goals / anti-goals
- Goals: all features of `server/src` (accounts, profile, leaderboard, lobbies + chat + challenges, casual/ranked/lobby/tournament matchmaking, filters/probes/offers, char-select, UDP rendezvous on 7461, `match.*` incl. rematch `same`/`change`, ratings/ranked rules, spectating relays, tournaments, version gate, `/health`, `/report`, static UI + optional `/portraits/`); ping/pong liveness; 16 KiB WS payload cap; 1 KiB UDP cap; 1 s matchmaking tick; save on SIGINT/SIGTERM (Ctrl+C on Windows).
- Non-goals: new features; protocol changes; a database.
- Anti-goals: any message or field differing from Node in a way a launcher could notice. Breaking `accounts.json` compatibility. A binary that needs a runtime, DLLs or a `ui/` folder beside it to start.

## Architecture
```
rust-server/            (Cargo workspace, repo root)
  core/   sc6-core      pure logic, no I/O: Hub, AccountStore, filters, rating, ranked, roster, tournament.
                        Clock + RNG injected; all output goes to an outbox (Vec of (conn, json) / (udp ep, json)).
  server/ sc6-server    the binary: tokio + axum (HTTP, /ws, /health, /report, static files), UDP socket,
                        1 s tick, timers, debounced save, config, logging. Wraps core in a Mutex.
  node/   sc6-node      napi-rs cdylib, test only: exposes core to Node.
server/                 becomes the JS facade (src/*.js re-export a Hub/AccountStore/etc. backed by sc6-node)
                        plus the unchanged test/*.test.js. The old JS logic is deleted.
```
- **Timers**: Node uses setTimeout for offers, probes and tournament calls. Core instead keeps deadlines and checks them in `tick(now)` and on each call. To match Node's timing exactly, the binary also wakes up at the next deadline, not only on the 1 s tick. Builder: check each timer in `hub.js` / `tournament-hub.js` and copy its semantics.
- **Facade**: the facade passes `now()` from the test's clock into each native call and a fixed `random` value when the test gives one. After each call it drains the outbox to the registered `send` callbacks and `hub.udpSend`. `hub.matches`, `hub.queues`, `hub.accounts`, `hub.tournaments` and `store.players` come back as live views. A few tests write into them (`rating = 1800`, `cooldownUntil`, `queues.ranked.push(...)`), so those views are Proxies that write back to native setters. *Builder's call:* if a Proxy gets ugly, change those ≤6 test lines to a test-only setter and list the change in the commit.
- **Pure-function tests** (filters, rating, ranked, tournament) call exports of the add-on directly. `reports.test.js` uses Node `http` objects, so the facade's `handleReport` forwards req/res to a native `handle_report(headers, body, now)` and writes the result back.
- **Crypto**: `scrypt`, `rand`, base64 crates. IDs keep the same alphabet and format (`SC6-XXXX-XXXX`). Tokens, seeds and keys keep the same lengths and encodings as Node (builder: read them in source).
- **JSON**: serde_json with `preserve_order`, so field order matches Node where it is visible. Unknown or extra fields in incoming messages are ignored, as in Node.

## Config
Order of precedence: CLI flags, then env vars (same names as today: `SC6_PORT`, `SC6_UDP_PORT`, `SC6_DATA`, `SC6_REPORTS`, `SC6_UI`, `SC6_PORTRAITS`, `SC6_MIN_VERSION`, `SC6_DOWNLOAD_URL`, `SC6_OFFER_MS`), then an optional `conventus-server.toml` beside the binary, then defaults. Defaults: 7460/7461, `./data/accounts.json`, bind `0.0.0.0`. The `ui/` folder is embedded in the binary (`include_dir`), and `SC6_UI` overrides it. No built-in TLS: the README shows Caddy/nginx in front for `wss://` and notes that UDP 7461 must be forwarded directly.

## Packaging
- `rust-server/release.ps1` builds `x86_64-pc-windows-msvc` and `x86_64-unknown-linux-musl` (via `cargo zigbuild` or the Docker build; builder picks whichever works on this PC and notes it). Output: `dist/conventus-server-<ver>-windows-x64.zip` and `...-linux-x64.tar.gz`, each holding the binary, `conventus-server.example.toml` and `HOSTING.md`.
- `rust-server/Dockerfile` (multi-stage, static musl binary, exposes 7460/tcp and 7461/udp, volume `/data`).
- README gets a "Hosting a server" section that links HOSTING.md.

## Migration of repo tooling
`tools/two_launchers.js`, `npm start` in `server/`, and any other script that runs `server/src/index.js` switch to the Rust binary (`rust-server/target/release/conventus-server`). The installer's baked lobby URL is unchanged. Builder: grep for `server/src/index.js` and `src/index.js` across the repo.

## Done
- `cargo build --release` gives one binary that runs with no `ui/` folder beside it.
- `npm test` in `server/`: all 130 pass against sc6-node. `npm test` in `bridge/`: 130 still pass.
- An over-the-wire smoke test (register, login, `/health`, queue two clients, UDP rendezvous, report) passes against the binary.
- `node tools/two_launchers.js --overlay --mode ranked` passes against the binary.
- Release zips build; README hosting section written.
- Nothing committed until the user asks; never pushed.
