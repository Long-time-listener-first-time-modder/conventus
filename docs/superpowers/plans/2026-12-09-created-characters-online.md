# Created Characters Online Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (the user's rule: no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players pick their own Character Creation fighters in the launcher and fight with them in casual, No Holds Barred ranked, Practice and tournaments that allow them, both PCs building the same fighter from relayed data.

**Architecture:** The hook DLL exports each creation as canonical UE text (UE4SS's exported `FProperty::ExportTextItem/ImportText`), the bridge compresses it and serves it to the UI, the UI sends it with the lock, the Rust core validates and relays it in `match.start`, and each bridge writes per-side files the mod builds with the game's profile factory before the battle loads.

**Tech Stack:** C (MSVC, hook DLL), UE4SS Lua, Node (bridge, UI, Node server facade, `node:test`), Rust (`rust-server/core`, serde_json, flate2, base64).

**Spec:** `docs/superpowers/specs/2026-12-09-created-characters-online-design.md`

## Global Constraints
- Purist ranked never allows creations; tournaments only with `allowCreations` true (default false); casual, NHB ranked, Practice allow them.
- DLC ownership is checked for the picker only, never the opponent.
- Never send `authorId`, `authorsName`, `lastModified`, `ID`, `thumbnailTextureParam` in sync text.
- Sync text limits: decompressed ≤ 96 KB (98304 bytes); `data` = base64 of raw deflate, ≤ 8192 base64 chars; `name` 1-32 chars, word-filtered; thumb PNG ≤ 12000 base64 chars, its own message `cs.thumb`. (Server WS incoming cap is 16 KB: `rust-server/server/src/main.rs` `WS_MAX_PAYLOAD`.)
- Creation `charId` is the string `"creation"`; the style comes from the decompressed text (`styleData=(STYLE=EFS_...`; absent = `EFS_MITSURUGI` 0), never from the client's claim.
- Weapon/colour: `CharaColor` stays 0 and `WeaponSetting` untouched for a creation side.
- Game-derived art (compass, thumbnails) only in the runtime art cache, never committed. Never write the pak key to disk.
- Launcher: mouse, keyboard and gamepad for every new control; launcher look. MODLOG.md, `hook/sc6hook.c`, `server/test/hub.test.js` keep CRLF.
- Build the hook from PowerShell: `cmd.exe /c "`"G:\17 Claude Code\sc6-netplay-custom\hook\build.bat`""`. Rust: `cargo test --target-dir ../_lab/rust-target` in `rust-server`.

## Review Focus
- A creation list that changes (player makes/deletes one in Character Creation, then returns): the launcher list and exports refresh, indices never point at the wrong creation. → Task 5 test `creations list refresh replaces stale files`.
- Receiver gets hostile data (bad path, oversize, wrong style claim, garbage base64): no game import, base fighter fallback, both players told. → Task 1 Rust tests + Task 5 `validateSyncText rejects ...`.
- The opponent lacks the creation's base DLC: still allowed to fight it. → Task 1 test `opponent without DLC still gets a match`.
- Rematch / character change after a creation match: the next `match.start` again carries the creation; spectators of a tournament creation match build it too. → Task 5 test `spectate writes creation files`.
- Creations with the same name as a preset (`MITSURUGI` defaults) and duplicate names: shown with base fighter under the name, picked by index, never confused with presets. → Task 6 test `creation tiles show base fighter`.

---

### Task 1: Rust core: creation picks, validation, relay

**Files:**
- Create: `rust-server/core/src/creation.rs` (with `#[cfg(test)] mod tests`)
- Modify: `rust-server/core/src/lib.rs` (add `pub mod creation;`), `rust-server/core/src/hub/matches.rs` (`on_cs_hover`, `on_cs_lock`, new `on_cs_thumb`, `pick_refusal`, `to_connect`, `push_select` views), `rust-server/core/src/hub/mod.rs` (dispatch `cs.thumb`)
- Test: `server/test/creations.test.js` (Node over the addon)

**Interfaces:**
- Produces: `pub struct Creation { pub name: String, pub style: i64, pub data: String }`; `pub fn parse_creation(v: &Value) -> Result<Creation, &'static str>` (base64 decode, raw inflate capped at 98304 bytes, printable ASCII, STYLE from text, name 1-32 after `crate::filters` cleaning); `pub fn style_from_text(t: &str) -> Option<i64>` (EFS_ names table 0..=34 as in the spec's enum list); `pub fn creation_refusal(mode: &str, ladder: &str, allow_tn: bool) -> Option<&'static str>`.
- Messages: `cs.lock {matchId, charId:"creation", creation:{name, data}, owned}`; `cs.thumb {matchId, png}` (base64, ≤ 12000, starts with PNG signature after decode); `push_select` player view adds `creation:{name, style, thumb?}` once picked; `match.start` player views add `creation:{name, style, data, thumb?}`.

- [ ] **Step 1: Failing Rust tests in `creation.rs`:** `style_from_text("...styleData=(STYLE=EFS_MINA,WEAPON=EWV_04)...") == Some(1)`; missing STYLE → `Some(0)`; `EFS_HWANG` → 34; unknown `EFS_STONE` → `None`; `parse_creation` rejects: non-base64, inflated > 98304, non-ASCII byte, `authorId=` present, `thumbnailTextureParam=` present, path not matching `^/Game/[A-Za-z0-9_/.]+$`, unbalanced parens, empty or 33-char name; accepts a 3 KB synthetic text; `creation_refusal("ranked","purist",false)` = `Some("Created fighters are not allowed in Purist Ranked.")`, `("tournament", _, false)` = `Some("This tournament does not allow created fighters.")`, casual/nhb/tournament-with-allow = None.
- [ ] **Step 2: Run** `cargo test --target-dir ../_lab/rust-target creation` in `rust-server` → FAIL (module missing).
- [ ] **Step 3: Implement `creation.rs`** (flate2 `DeflateDecoder` with `take(98305)`).
- [ ] **Step 4: Failing Node tests `server/test/creations.test.js`** (pattern of `server/test/hub.test.js` helpers): casual lock with creation → both get `match.start` with identical `creation.data` for that player; Purist ranked lock → `bad_char` with the Purist message; NHB lock with DLC-based creation (style 28) and `owned:[]` → `bad_char` "You don't own that fighter."; the opponent with `owned:[]` locking Mitsurugi against a style-28 creation → match starts (opponent without DLC still gets a match); hover `"creation"` shows no data; `cs.thumb` > 12000 chars or non-PNG ignored; thumb relayed in `match.start`; random never yields `"creation"`.
- [ ] **Step 5: Run** `npm test` in `server` (after `node rust-server/build-addon.mjs` if the addon needs a rebuild: check `server/src/addon.js`) → FAIL.
- [ ] **Step 6: Wire `matches.rs`:** `pick_refusal` handles `"creation"` (creation_refusal by mode/ladder/`m["allowCreations"]`, then the roster DLC rule for the parsed style's fighter); store `m["creations"][pid]` and `m["thumbs"][pid]`; clear the creation on unlock or a non-creation lock; resolve_random unchanged.
- [ ] **Step 7: Run** Rust and server tests → PASS (all existing tests too).
- [ ] **Step 8: Commit** `Server: created fighters in picks (validation, Purist/tournament rules, relay)`.

### Task 2: Rust core: tournament `allowCreations`

**Files:**
- Modify: `rust-server/core/src/hub/tourney.rs` (`on_tn_create`, new `on_tn_settings`, tournament view, `start_match` extra), `rust-server/core/src/hub/mod.rs` (dispatch `tn.settings`)
- Test: `server/test/tournament.hub.test.js`

**Interfaces:**
- Produces: `tn.create {name, size, allowCreations?: bool}` (default false); `tn.settings {tournamentId, allowCreations: bool}`, only the host, only while `state == "open"`, else `not_host` / `closed`; tournament view field `allowCreations`; tournament matches carry `"allowCreations"` in the match object (read by Task 1's `pick_refusal`). Helper `fn can_organize(&self, tid: &str, pid: &str) -> bool` (host for now; the tournament-roles branch will add Mods).

- [ ] **Step 1: Failing tests:** default false in view; host toggles on, entrant toggle → `not_host`; toggle after start → `closed`; creation lock in a tournament match refused when off, allowed when on.
- [ ] **Step 2: Run** `npm test` in `server` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** Rust + server tests → PASS.
- [ ] **Step 5: Commit** `Server: per-tournament created-fighter toggle (host only, default off)`.

### Task 3: Hook DLL: export and build

**Files:**
- Create: `hook/creation.inc.c` (included from `hook/sc6hook.c`), `hook/test_creation.c` (offline test of the pure text helpers; add to `hook/build.bat`)
- Modify: `hook/sc6hook.c` (one `#include "creation.inc.c"` line, CRLF kept), `hook/build.bat`

**Interfaces:**
- Consumes: `sc6hook_creation_call.txt` written by Lua: `obj gc|factory <hex>`, `fn getpd|kick|ship|getcur <hex> <props>`, `prop pdprop <hex>` (same format as the spike / `sc6hook_direct_call.txt`).
- Produces exports (Lua: `package.loadlib(dll, name)()`):
  - `sc6hook_creation_export`: reads `sc6hook_creation_req.txt` (`export <n>`), writes `creations\<i>.txt` (sync text, UTF-8, canonical) and `creations\<i>.thumb` (`W H\n` + raw BGRA) for i in 0..n-1, then `creations\done.txt`.
  - `sc6hook_creation_build`: reads `creation_left.txt` / `creation_right.txt` (absent side = none), imports each into an `InitializeValue`d struct with a logging error device (any error line = refused), builds via `kickStartByProfileData(4, side-1, data)` + `shipOut(0,false)`, sets the product's GUObjectArray RootSet flag (clears the previous build's), reads back with `GetCurrentProjectData`, exports and compares; writes `sc6hook_creation_built.txt`: `left <hexaddr|0> <ok|differs|refused> <reason>` and the same for right.
- Pure helpers (tested offline): `size_t cr_strip_field(wchar_t *w, const wchar_t *key)` (balanced parens), `size_t cr_strip_scalar(wchar_t *w, const wchar_t *key)` (until next top-level comma, quotes respected), `int cr_text_ok(const wchar_t *w)` (ASCII, balanced, paths `/Game/...`).

- [ ] **Step 1: Failing `test_creation.c`:** strips `,thumbnailTextureParam=(A=(1,2),B=3)` keeping neighbours; strips `,authorId="7656..."` and `,lastModified=2018.10.19-22.14.46`; `cr_text_ok` false for `/Script/Engine.X`, unbalanced, non-ASCII; true for a spike-shaped line.
- [ ] **Step 2: Build** → test fails / missing symbols.
- [ ] **Step 3: Implement** (spike code in `_lab/spike-creation/creation_spike.c` is the reference: resolve UE4SS exports, `ExportTextItem` with the initialised default, one import/export round for canonical text).
- [ ] **Step 4: Build + run** `hook\out\test_creation.exe` → `PASS`; existing hook tests still pass.
- [ ] **Step 5: Commit** `Hook: export created fighters as canonical text, build them with the game's factory`.

### Task 4: Mod Lua: list, export, build, use

**Files:**
- Modify: `game/ue4ss/SC6NetplayProbe/Scripts/main.lua`

**Interfaces:**
- Produces `sc6probe_creations.txt`: `index<TAB>style<TAB>name` lines (written on the main menu and after leaving Character Creation; rewritten only when the list text changes, then `export <n>` requested).
- Consumes `creation_left.txt` / `creation_right.txt` (bridge) and the DLL exports from Task 3; `applyToPlayerSetup` uses the built product for that side instead of `findProfileFor(style)`; HUD-name path uses the creation's name for that side.

- [ ] **Step 1:** Add the list + call-file writer (`GetCreationProfileByCharaCode("UNIQUE", i)` until invalid; UFunction props via `ForEachProperty`).
- [ ] **Step 2:** On a match/practice request with creation files, call `sc6hook_creation_build` once before the loading override runs; keep `creationProfile[side]` by matching the built address in `FindAllOf("LuxCreationProfile")` once; refuse (log, use base style) when the DLL says `refused`/`differs` with a style change.
- [ ] **Step 3:** `luacheck_strings.py`-style check: `python -I tools/luacheck_strings.py game/ue4ss/SC6NetplayProbe/Scripts/main.lua` → no errors.
- [ ] **Step 4: Commit** `Mod: list created fighters for the launcher and build them for matches`.

### Task 5: Bridge: creations module, art, match files

**Files:**
- Create: `bridge/src/creations.js`, `bridge/test/creations.test.js`
- Modify: `bridge/src/agent.js` (`overrideText`, `start`, `spectate`, `openTraining`, HTTP routes `/creations.json`, `/creations/<i>.json`, `/art/creation/<i>.png`), `bridge/src/gameart/extract.js` (compass tile `CreationStyleIcon/Creation` → `manifest.creationTile`, `UI_Chara_2D_creation` → `manifest.creation`; `ART_VERSION` 3)

**Interfaces:**
- Produces: `readCreations(modDir) -> [{index, name, style, charId, dlc}]` (charId = roster id with that gameId); `validateSyncText(text) -> {ok:true, style, name} | {ok:false, why}`; `packText(text) -> string` (raw deflate, base64); `unpackText(b64) -> string` (cap 98304); `thumbTile(thumbBuf) -> Buffer` (PNG 160x160 face crop) and `thumbSmall(thumbBuf) -> string` (base64 PNG ≤ 12000, 72x108, shrinking until it fits); `writeMatchCreations(modDir, players) -> {left?, right?, fallback: [side]}`.
- `overrideText(start)` uses `p.creation.style` when `p.char === 'creation'` (fallback style when invalid).

- [ ] **Step 1: Failing tests:** `readCreations` parses the list and ignores a stale `creations/7.txt` when the list has 3 entries (`creations list refresh replaces stale files`); `validateSyncText` accepts a spike-shaped text and rejects `authorId`, `/Script/` path, oversize, unbalanced, non-ASCII; pack/unpack round trip; `unpackText` of a 200 KB inflate bomb throws; `overrideText` with a creation player uses its style; `start` writes `creation_left.txt` for side 1 creation and removes stale ones; invalid data → no file, base style, UI gets `{t:'error'}` text "The opponent's created fighter could not be loaded; they fight as <base> instead."; `spectate writes creation files`; manifest gets `creationTile` when the icon exists (gameart test fixture).
- [ ] **Step 2: Run** `npm test` in `bridge` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` in `bridge` → PASS (all).
- [ ] **Step 5: Commit** `Bridge: created fighters (list, validation, art, per-side match files)`.

### Task 6: Launcher UI: compass tile, creations window, tournament toggle

**Files:**
- Modify: `ui/app.js` (`gridItems`, `lockReason`, `tileHtml`, `lock`, `renderSelect`, `renderSideArt`, Practice/Training picks), `ui/index.html` (`#cc-dialog`), `ui/style.css`, `ui/tournament.js` + `ui/tournament-view.js` (create-form checkbox, host toggle)
- Test: `bridge/test/creations-ui.test.js` (pattern of `bridge/test/select-layout.test.js` / `launcherfix.test.js`), `bridge/test/tournament-view.test.js`

**Interfaces:**
- Consumes Task 5 routes; sends `cs.thumb` then `cs.lock {charId:'creation', creation:{name, data}, owned}`.
- Grid item `{id:'creation', name:'Created fighters'}` before Random, only when `creationsAllowed(S.match)` (casual, ranked nhb, practice, training, tournament with `allowCreations`) and the list is non-empty.

- [ ] **Step 1: Failing tests:** compass tile present in casual/NHB/Practice, absent in Purist and in a tournament without the toggle; `creation tiles show base fighter` (window tile label = name, sub-label = base fighter name); unowned-DLC creation tile locked with buy behaviour; keyboard/pad: Enter on compass opens the window, arrows move, Esc closes back to the compass; lock payload shape; opponent panel shows creation name + thumb data URL after lock; tournament create sends `allowCreations`, host-only toggle sends `tn.settings`, entrants see a read-only line.
- [ ] **Step 2: Run** `npm test` in `bridge` → FAIL.
- [ ] **Step 3: Implement** (dialog reuses the DLC pop-up's themed `<dialog>` styling and `spatial-nav.js`).
- [ ] **Step 4: Run** `npm test` in `bridge` → PASS.
- [ ] **Step 5: Commit** `Launcher: Character Creation compass tile and created-fighter picker; tournament toggle`.

### Task 7: Live two-launcher run, MODLOG

**Files:**
- Modify: `tools/two_launchers.js` (`--creation <i>[,<j>]`: A picks creation i via the UI protocol; B's simulated bridge locks with creation j read from A's export cache at run time), `bridge/src/fakegame.js` if B must accept creation files, `MODLOG.md` (CRLF)

- [ ] **Step 1:** Implement `--creation`; `node --check tools/two_launchers.js`.
- [ ] **Step 2:** Build the hook, deploy (installer stage or the usual dev deploy), **ask the user before the live run**.
- [ ] **Step 3:** Run `node tools/two_launchers.js --auto --lobby-port 7480 --creation 4,12` → PASS lines: both creations built (`sc6hook_creation_built.txt` ok/ok), screenshot shows both creations, HUD names right, GGPO 0 desyncs.
- [ ] **Step 4:** MODLOG entry (spike + build + live result), commit `MODLOG: created fighters online`.
