# Tournament roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> User rule for this project: no subagents. Execute inline (superpowers:executing-plans).

**Goal:** Per-tournament roles (Creator, Mod, Stream Tech, Stream, Commentator, Player, Spectator) enforced by the lobby
server, with Mod tools, invite codes / Go public, acting Creator, chat tags and a disk backup with paused restore.

**Architecture:** All rules in the Rust core: a new `rust-server/core/src/hub/tn_roles.rs` (permissions, roles, invites,
Mod tools, snapshot/restore) next to `tourney.rs`; bracket edits in `tournament.rs`. Views are built per recipient so
staff data never leaves the server for others. The server binary writes `tournaments.json`; the add-on exposes
snapshot/restore to the JS tests. Launcher gets tabs in `ui/tournament.js` with pure helpers in `ui/tournament-view.js`.

**Tech Stack:** Rust (serde_json Values, as `tourney.rs`), napi add-on, node:test, vanilla JS launcher.

**Spec:** `docs/superpowers/specs/2026-12-09-tournament-roles-design.md`

## Global Constraints

- Every role-gated message is checked in the core; refusals are `not_allowed` and change nothing.
- Role limits: 8 Mods, 4 Stream Techs, 4 Streams, 8 Commentators. Stream / Commentator may not be entrants.
- Tag order: Creator > Mod > Stream Tech > Stream > Commentator > Player > Spectator; tags `creator mod tech stream commentator player spectator`.
- Invite code `CNV-XXXX-XXXX`, alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` minus `O`/`0`/`1`/`I` (31 letters), OS RNG.
- Code redeem limit: 5 tries per minute per player, then 5 minutes locked.
- Acting Creator after 5 minutes without a Creator connection; action log keeps last 200; chat keeps 50.
- Backup written at most once a second when dirty, temp file + rename; restored running tournaments are paused.
- Launcher look (crimson moon, gold-outlined white text, `.frame`, `--bronze/--gilt/--vellum`), mouse + keyboard + gamepad.
- CRLF kept in `MODLOG.md`, `hook/sc6hook.c`, `server/test/hub.test.js`; never commit `.env` or `branding/`.
- Build the Rust core with `--target-dir ../_lab/rust-target` (from `rust-server`); copy the add-on to `server/src/sc6.node`.

## Review Focus

- A launcher sending a staff message for a tournament it has no role in, or naming a player from another tournament: refused, no broadcast. (Task 1 test `tampered staff messages`.)
- Creator also playing and leaving/dropping mid-bracket: bracket keeps running, acting Creator appears, never two acting Creators. (Task 4 test `acting creator once`.)
- Restore of a file written by an older build (no `roles` / `private` fields): loads with defaults, not rejected. (Task 5 test `restore old shape`.)
- Changing a finished set's winner after its next set started: refused with a message. (Task 3 test `winner locked downstream`.)
- Today's public flow (create unticked private, join from list, check in, start, watch) unchanged: existing `tournament.hub.test.js` passes untouched.

---

### Task 1: Roles, permissions, chat tags, per-recipient views

**Files:**
- Create: `rust-server/core/src/hub/tn_roles.rs`
- Modify: `rust-server/core/src/hub/mod.rs` (mod decl, routes), `rust-server/core/src/hub/tourney.rs` (`on_tn_create` hub fields, `tn_view`, `tn_push`, `on_tn_chat`, `on_tn_join` refuses Stream/Commentator), `server/src/tournament-hub.js` (constants)
- Test: `server/test/tournament.roles.test.js`

**Interfaces:**
- Produces: `pub fn can_organize(tv: &Value, pid: &str) -> bool` (Creator, acting, Mod); `pub(crate) fn can(tv: &Value, pid: &str, action: Act) -> bool` with `enum Act { NameMod, NameTech, NameCrew, Visibility, Staff, StreamPick }`; `pub(crate) fn tag_of(tv: &Value, pid: &str) -> &'static str`; `pub(crate) fn roles_of(tv: &Value, pid: &str) -> Vec<&'static str>`; `Hub::tn_view_for(&self, tv: &Value, pid: &str) -> Value`; `Hub::tn_log(&mut self, tid, by, action, target, detail)`.
- Message `tn.role {id, player, role: 'mod'|'tech'|'stream'|'commentator', on: bool}`; chat out `{t:'tn.line', id, line:{from,name,text,ts,tag}}`.
- `tn.state.tournament` adds `roles`, `private`, `paused`, `streamSet`, `dq`, `acting`, `me:{roles}`; `staff:{log,invites,muted}` for can_organize; `crew:{}` for Creator/acting/Stream Tech.

- [ ] Step 1: tests: `creator names a mod; mod cannot name a mod`, `tech names stream and commentator; mod cannot`, `role limits (9th mod refused)`, `stream cannot be an entrant (both orders)`, `chat line carries tag and goes as tn.line`, `staff block only for creator/mods`, `tampered staff messages` (spectator sends tn.role; mod of tournament A names player in B -> not_allowed / bad_target, no tn.state to others).
- [ ] Step 2: run `node --test test/tournament.roles.test.js` in `server` after the add-on build: FAIL.
- [ ] Step 3: implement; `tn_push` sends `tn_view_for` per recipient; `tn.chat` stores `tag` and sends `tn.line` instead of `tn.state`.
- [ ] Step 4: build add-on, run `node --test test/*.test.js`: all pass.
- [ ] Step 5: commit.

### Task 2: Private tournaments, invite codes, Go public

**Files:** Modify `tn_roles.rs`, `tourney.rs` (`on_tn_create` `private` flag, default true when the field is absent? **No**: absent = false so old clients and tests stay public; the launcher sends `private:true` by default), `on_tn_list` filter, `on_tn_join`/`on_tn_watch` gate, `mod.rs` routes. Test: `tournament.roles.test.js`.

**Interfaces:**
- `tn.public {id, on}`; `tn.invite {id, uses: 1..16}` -> `tn.state` staff.invites `[{code,uses,used,at}]`; `tn.invite.revoke {id, code}`; `tn.code {code}` -> joins (open, not full) else watches; error `bad_code`, `slow_down`.
- Hub field `pass: [pid]` (players allowed into a private tournament by code), kept per tournament.

- [ ] Step 1: tests: `private not listed until go public`, `join private without code refused`, `code joins then is used up`, `revoked code refused`, `6th wrong code in a minute -> slow_down, locked 5 min`, `mod can make codes, spectator cannot`, `go public is creator-only (mod refused)`.
- [ ] Step 2: run: FAIL. Step 3: implement. Step 4: run all: pass. Step 5: commit.

### Task 3: Mod tools, action log, stream pick

**Files:** Modify `rust-server/core/src/tournament.rs`, `tn_roles.rs`, `tourney.rs` (`tick_tournaments` pause, `on_tn_ready` refuses while paused, `tn_call` skips/forfeits DQ, `on_tn_chat` muted), `mod.rs`. Test: `tournament.roles.test.js`, and `server/test/tournament.test.js` for bracket functions if it tests `tournament.js` (else Rust unit tests in `tournament.rs`).

**Interfaces (tournament.rs):**
- `pub fn set_score(&mut self, set_id: &str, a: i64, b: i64) -> R<Vec<String>>` (running set; finishes when a side reaches `ceil(bestOf/2)`).
- `pub fn change_winner(&mut self, set_id: &str, winner: &str) -> R<()>` (done set; `locked` error when a set it fed has wins or is playing; swaps the players in the fed sets).
- `pub fn disqualify(&mut self, pid: &str) -> R<Vec<String>>` (adds to `extra.dq`; a running set with them is forfeited; a set settling with a DQ player finishes for the other, both DQ -> higher seed).
- `start()` uses `extra.manualSeeds` (ids, all checked-in) as the seed order when present.

**Messages:** `tn.mod {id, tool, ...}` tools `kick dq score winner recall extend pause resume seeds mute` (spec fields); `tn.stream {id, setId}` moves every Stream and Commentator to watch that set (`on_tn_watch` logic). Every success appends a log entry `{at, by, action, target, detail}`.

- [ ] Step 1: tests: one per tool (state after), `mod cannot score own set; creator can`, `winner locked downstream`, `pause freezes call deadline (tick past it: no forfeit), resume restores remaining time`, `ready refused while paused`, `muted chat refused`, `dq forfeits later calls`, `seeds order used at start`, `stream pick sends tn.state with streamSet and watches crew`, `log has entries, not in non-staff view`.
- [ ] Step 2: run: FAIL. Step 3: implement. Step 4: run all + `cargo test` (target-dir): pass. Step 5: commit.

### Task 4: Creator gone, acting Creator, pre-start hand-off

**Files:** Modify `tn_roles.rs`, `tourney.rs` (`on_tn_leave` hand-off to first Mod), `mod.rs` (`go_offline` / login call `tn_presence`), tick. Test: `tournament.roles.test.js`.

**Interfaces:** `Hub::tn_presence(&mut self, pid: &str, online: bool)`; tick promotes after `TN_ACTING_MS = 300_000`.

- [ ] Step 1: tests: `creator offline 5 min -> earliest connected mod acting (chat notice, log)`, `creator back clears acting`, `acting creator once` (second tick no change; acting mod goes offline -> next mod), `acting cannot name mods`, `creator leaves before start -> first mod becomes creator`.
- [ ] Step 2-5: FAIL, implement, pass, commit.

### Task 5: Backup and restore

**Files:** Modify `tn_roles.rs` (`pub fn tn_snapshot(&self) -> Value`, `pub fn tn_restore(&mut self, v: Value)`, `pub tn_dirty: bool` on Hub, set by `tn_push` and every change), `rust-server/node/src/hub_bind.rs` (`tnSnapshot()`, `tnRestore(v)`), `server/src/hub.js` (facade methods), `rust-server/server/src/main.rs` (read `<data dir>/tournaments.json` at start, write when dirty in the 1 s tick and on parent exit; bad file -> `tournaments.json.bad`), `rust-server/server/src/config.rs` (help text). Test: `tournament.roles.test.js`.

- [ ] Step 1: tests: `snapshot then restore into a new hub: roles, invites, log, chat kept; running -> paused; playing set -> called, no game counted; no calls sent until resume`, `restore old shape` (snapshot with `roles`/`private` removed loads), `watchers and matches not in snapshot`.
- [ ] Step 2-4: FAIL, implement, pass. Build the server binary with `cargo build -p conventus-server --release --target-dir ../_lab/rust-target`, run it on a scratch data dir and port, create a tournament with a script, stop, start, see it listed after login (private ones need code). Step 5: commit.

### Task 6: Launcher tabs, tags, organizer and crew tabs, codes

**Files:** Modify `ui/tournament-view.js` (`tagLabel(tag)`, `visibleTabs(t)` -> `['bracket','players','chat', ...('organizer' if t.staff), ...('crew' if t.crew)]`, `roleMenu(t, meRoles, targetId)` -> roles the viewer may give/take), `ui/tournament.js`, `ui/index.html`, `ui/style.css`; test `bridge/test/tournament-view.test.js`.

- [ ] Step 1: tests for the three helpers (creator sees mod/tech items, tech sees stream/commentator, mod sees none; spectator has no organizer tab).
- [ ] Step 2: run `node --test test/tournament-view.test.js` in `bridge`: FAIL. Step 3: implement helpers, then UI: tab bar, Players list with tags + role menu, Organizer tab (Go public, codes make/copy/revoke, tools on selected player/set, Pause/Resume, seeds before Start, log), Stream crew tab (Put on stream), chat tag pills, paused/private banner, Create dialog "Private (invite only)" checked, Join with code box on the list; `tn.line` handler appends a line.
- [ ] Step 4: bridge tests pass; browser check on a local server (scratch port) with scripted players: tabs, tags, gamepad/keyboard reachability, no new console errors.
- [ ] Step 5: commit.

### Task 7: README, MODLOG, final suite

- [ ] README "Tournaments" section (roles table, codes, Go public, backup, data-cost table from the spec).
- [ ] MODLOG entry (CRLF kept).
- [ ] Run server, bridge, `cargo test`; commit. No merge, no push.
