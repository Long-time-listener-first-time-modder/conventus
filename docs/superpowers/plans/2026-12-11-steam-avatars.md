# Steam Profile Pictures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each player's Steam picture shows beside their name across the launcher and the in-game overlay, in frames that follow the active launcher theme, and the whole overlay follows that theme.

**Architecture:** The bridge finds the signed-in Steam user's cached picture; the launcher window shrinks it to a 96x96 WebP and the bridge uploads it to the lobby (`POST /avatar`, like `POST /report`). The lobby stores it in `<data dir>/avatars/` and puts its hash on every member record; launchers show `GET /avatar/<id>?v=<hash>`. For the game, the window decodes the two fighters' pictures to 40x40 BGRA and the bridge sends them, and the theme palette, to the DLL on the overlay's UDP channel.

**Tech Stack:** Rust (axum, sc6-core), Node ES modules (bridge, node:test), plain ES-module UI, C (MSVC, GDI) hook.

**Spec:** `docs/superpowers/specs/2026-12-11-steam-avatars-design.md`

## Global Constraints
- Only the picture comes from Steam: the Steam name and Steam ID are never sent to the lobby or shown.
- No Steam web request, login or API key; no new npm or cargo dependencies.
- Picture: WebP or PNG signature, at most 32 KB, 20 uploads a player per UTC day; stored as `<avatars dir>/<playerId>.webp`.
- Account field: `avatar` = first 16 hex chars of SHA-256 of the stored bytes, or absent/null.
- Removal by the server owner without a restart: `<avatars dir>/blocked.txt` (one player id a line).
- Options toggle "Show my Steam picture", localStorage `sc6.steamPicture`, default on; off deletes the server copy.
- DLL messages: `'S' '6' 1 13 <slot u8><40*40*4 BGRA>` (empty after the slot = clear), `'S' '6' 1 14 <JSON palette>`.
- Every frame uses theme variables (`--t-border`, `--t-selected`, `--t-panel`); every launcher feature works with mouse, keyboard and gamepad; fits the crimson-moon / gilt look.
- Commits on `fixes-2026-12-11` only, never master, no push; commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `hook/*.c` are CRLF; `bridge/src/agent.js` contains byte 0x85 (edit with Python `surrogateescape`); don't rebuild `hook/out` while the game runs.

## Review Focus
1. A player with no Steam picture, or with Steam not installed (registry key missing): no upload, crest shown, no error toast. -> Task 4 test `no Steam -> null`.
2. A picture removed by the owner (blocked or file gone) while launchers have the old hash: GET answers 404, the UI falls back to the crest (img `onerror`). -> Task 2 test `blocked -> 404`, Task 5 crest fallback.
3. Two accounts on one PC switching Steam users: the picture follows the Steam user signed in now (read at each login, not cached by account). -> Task 4 test reads the registry each call.
4. A picture changed in Steam: re-uploaded only when its hash differs from `S.me.avatar` (no upload every login). -> Task 5 test `same hash -> no upload`.
5. Old DLL with a new bridge (types 13/14 unknown): ignored, overlay keeps defaults. New DLL with no palette: today's colours. -> Task 6 rig case.

---

### Task 1: Lobby core - avatar store and member records

**Files:**
- Create: `rust-server/core/src/avatars.rs` (register in `lib.rs`)
- Modify: `rust-server/core/src/hub/mod.rs:625` (`member_view_on` adds `"avatar"`)

**Interfaces:**
- Produces: `avatars::store(dir: &Path, pid: &str, bytes: &[u8], now_ms: f64) -> Result<String, (u16, &'static str)>` (hash or status+message), `avatars::remove(dir, pid)`, `avatars::is_blocked(dir, pid) -> bool`, `avatars::hash(bytes) -> String`, `MAX_AVATAR_BYTES = 32 * 1024`, `MAX_UPLOADS_PER_DAY = 20`.
- Member records and `public_profile` carry `avatar` (hash string or null).

- [ ] **Step 1: Failing tests** in `avatars.rs` `#[cfg(test)]`: `stores_webp` (RIFF....WEBP bytes -> file exists, returns 16-hex hash), `rejects_other_formats` (GIF -> 415), `rejects_big` (32 KB + 1 -> 413), `day_limit` (21st upload same day -> 429, next UTC day ok), `blocked_refused` (id in blocked.txt -> 403), `member_view_has_avatar` (account with `avatar:"ab"` -> member_view `avatar == "ab"`; none -> null).
- [ ] **Step 2:** `cd rust-server; cargo test -p sc6-core avatars` -> FAIL (module missing).
- [ ] **Step 3:** Implement. Day counts in a `static Mutex<HashMap<(String, u32), u32>>` (process memory is enough: a restart resetting them is acceptable). PNG signature `89 50 4E 47`; WebP `RIFF????WEBP`. Write to `<pid>.tmp` then rename.
- [ ] **Step 4:** `cargo test -p sc6-core` -> all pass; `cd server; npm test` -> pass (the JS facade sees the new field).
- [ ] **Step 5:** Commit "Lobby: avatar store and avatar on member records".

### Task 2: Lobby HTTP - POST / DELETE / GET /avatar

**Files:**
- Modify: `rust-server/server/src/main.rs` (route `/avatar` and `/avatar/:id`, `cfg.avatars` dir = `<data dir parent>/avatars`, `--avatars` / `SC6_AVATARS` in `config.rs`)

**Interfaces:**
- Consumes: Task 1 functions; `reports::auth_player` for the bearer token.
- Produces: `POST /avatar` body = image bytes, `Authorization: Bearer <token>` -> `200 {"avatar":hash}`; sets the account's `avatar`, `accounts.save_soon`, sends the player a fresh `profile`. `DELETE /avatar` -> `200 {"avatar":null}`, file removed, field cleared. `GET /avatar/<id>` -> `image/webp`, `Cache-Control: public, max-age=31536000, immutable`, `Access-Control-Allow-Origin: *`; 404 if missing or blocked.

- [ ] **Step 1: Failing test** (`rust-server/server` unit test or a `tools/` node script against `npm start`, matching how `/report` is tested): upload -> GET returns the same bytes with the CORS header; no token -> 401; blocked -> GET 404 and POST 403.
- [ ] **Step 2:** Run -> FAIL.
- [ ] **Step 3:** Implement the handlers (spawn_blocking for disk work, 64 KB body limit at the router).
- [ ] **Step 4:** Run -> PASS; `cargo build -p conventus-server` clean.
- [ ] **Step 5:** Commit "Lobby: /avatar upload, delete and serve".

### Task 3: Owner removal tool

**Files:**
- Create: `tools/avatar.js` (`--remove <id>`, `--allow <id>`, `--list`; `--dir` default `lobby-data/avatars`)
- Test: `bridge/test/avatartool.test.js` (or `tools/` test beside `bots.js`'s)

- [ ] **Step 1: Failing test:** `--remove p1` deletes `p1.webp` and adds `p1` to blocked.txt once (twice -> still one line); `--allow p1` removes the line.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement (works while the server runs: the server reads blocked.txt per request). **Step 4:** PASS. **Step 5:** Commit.

### Task 4: Bridge - find the Steam picture and upload it

**Files:**
- Create: `bridge/src/steampic.js`: `steamPicturePath({ readActiveUser, steamDir }) -> string|null` (Steam ID = 76561197960265728n + account id; `<steamDir>\config\avatarcache\<id>.png`; registry read with `reg query HKCU\Software\Valve\Steam\ActiveProcess /v ActiveUser`, Steam dir from `HKCU\Software\Valve\Steam /v SteamPath`)
- Modify: `bridge/src/agent.js`: local route `GET /steam-picture` (the PNG or 404); UI messages `avatar-upload {data(base64), token, lobby}` and `avatar-delete {token, lobby}` -> `POST`/`DELETE <lobby origin>/avatar` (same origin logic as `sendReport`), reply `{t:'avatar-result', ok, avatar|error}`.
- Test: `bridge/test/steampic.test.js`

- [ ] **Step 1: Failing tests:** account id `0x6BC1390` -> path ends `76561198073254800.png`; `readActiveUser` returns 0 or throws (Steam not installed / signed out) -> null; file missing -> null; reads the user each call (two calls, two users -> two paths); upload posts the bytes with the bearer token to `http://host/avatar` for `ws://host/ws` (fake fetch).
- [ ] **Step 2:** `cd bridge; node --test test/steampic.test.js` -> FAIL. **Step 3:** Implement. **Step 4:** `npm test` in bridge -> all pass. **Step 5:** Commit.

### Task 5: Launcher UI - pictures beside names, upload, toggle

**Files:**
- Create: `ui/avatar.js`: `avatarHtml(p, size)` (img of `<lobby origin>/avatar/<id>?v=<hash>` with `onerror` -> crest, or the crest: first letter in a gilt-outlined square), `noteAvatars(list)` (id -> hash cache from any member/profile record), `avatarOf(id)`, `syncMyPicture(S)` (fetch `/steam-picture`, 96x96 canvas, `toBlob('image/webp', 0.85)`, SHA-256 first 16 hex; same as `S.me.avatar` -> nothing; else send `avatar-upload`; toggle off and `S.me.avatar` set -> `avatar-delete`).
- Modify: `ui/app.js` (profile card: picture left of `.pid`; lobby member rows; `chatLine` uses `avatarOf(m.from)`; VS name plates; `#me-plate`; call `syncMyPicture` after login and on toggle), `ui/tournament.js` (bracket slots, tournament chat), `ui/watch.js` (VS screen plates), `ui/index.html` (`#opt-steam-picture` toggle under the chat-filter toggle, same markup so gamepad/keyboard focus works), `ui/style.css` (`.av` frame: `border:1px solid var(--t-border)`, `outline:1px solid var(--t-border); outline-offset:-3px`, background `var(--t-panel)`, crest letter `var(--t-selected)`; sizes 20 px in lists/chat, 56 px on the profile, 48 px on VS plates).
- Test: `bridge/test/avatarui.test.js` (pure functions of `ui/avatar.js`, the way `chatfilter.test.js` imports UI modules)

- [ ] **Step 1: Failing tests:** `avatarHtml({id:'a',username:'bob'})` -> crest with `B`, no img; with `avatar:'h'` -> img src ends `/avatar/a?v=h`; usernames are escaped; `syncMyPicture` with the same hash sends nothing, with a new hash sends `avatar-upload`, toggle off sends `avatar-delete`.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement. **Step 4:** Tests pass; preview the lobby, profile, chat and VS in the `sc6-ui-check` preview at 1280x800 with the default and one other theme (frame colours change with the theme); the toggle works by mouse, keyboard and pad. **Step 5:** Commit.

### Task 6: DLL - theme palette and fighter pictures

**Files:**
- Modify: `hook/overlay.inc.c` (CRLF): the `OV_*` colour macros become reads of `g_ovc` (a struct initialised to today's values: `#define OV_GOLD (g_ovc.gold)` etc., `OV_A_PANEL` too); `ov_parse_palette` for type 14 (keys `selected, border, panel, panelAlpha, button, text, muted, dim` as `#rrggbb` / 0-255); type 13 stores `g_ov_pic[2][40*40]` + `g_ov_pic_on[2]`; `ov_draw_pic(dc, x, y, sz, slot, letter)` draws the picture scaled into a `OV_LINE` hairline frame with the inner rule, or the crest; drawn before the name in `ov_draw_hud` name tags and the watch view's names/score bar.
- Modify: `hook/sc6hook.c` packet dispatch for types 13/14.
- Test: `hook/test_overlay.c` rig: palette changes the panel pixel colour; a 40x40 red picture appears at the HUD tag position; slot cleared -> crest; unknown keys ignored; GDI object count unchanged after 300 redraws.

- [ ] **Step 1:** Add the rig cases -> build the rig -> FAIL. **Step 2:** Implement. **Step 3:** `hook\build.bat`, rig PASS, `python hook/run_lockstep_test.py` PASS. **Step 4:** Commit (DLL deployed by hand with the game closed).

### Task 7: Bridge/UI - feed the DLL

**Files:**
- Modify: `bridge/src/agent.js`: `sendPalette(p)` (type 14) on UI message `ov-palette` and again on each DLL HELLO after a (re)connect; `sendPic(slot, bgra|null)` (type 13) on UI message `ov-pics {left, right}` (base64 BGRA or null).
- Modify: `ui/app.js` / `ui/themes.js` caller: after the active theme is applied, send `ov-palette` from `fullValues(theme)`; at match start / watch start, decode both fighters' pictures to 40x40 BGRA (canvas `getImageData`, CORS ok from Task 2) and send `ov-pics`.
- Test: `bridge/test/launcherfix.test.js`: `ov-palette` -> a UDP packet `53 36 01 0e` + JSON; `ov-pics` -> two type-13 packets of 1 + 6400 bytes; null -> 1-byte body.

- [ ] Steps: failing tests -> implement -> `npm test` in bridge -> commit.

### Task 8: Live check and record

- [ ] Ask the user before restarting the launcher. Restart (exit marker, kill by PID), log in, confirm: your picture on the profile beside the ID, in the lobby list, chat and VS; a bot shows the crest; a theme change restyles frames in the launcher and in game; a match shows both pictures on the name tags.
- [ ] `MODLOG.md` entry (what ran, what was seen), commit.
