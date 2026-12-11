# Spectator Watch View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While watching a tournament set, the game sits on the left with the launcher's chat column on the right; Fullscreen hides chat and shows a bottom-right chat widget plus a names/score bar; an emoji picker in chat.

**Architecture:** The DLL places its own game window (`sc6hook_window.txt` gains `side` / `full`) using one layout formula that the launcher mirrors in JS. The launcher (Edge, full screen behind the topmost game) draws the chat column in the strip the game leaves. The overlay's spectator-chat packet (S6 type 10) is repurposed as the watch packet: view, unread count, names/score bar; the floating chat panel is removed.

**Tech Stack:** C (MSVC /W4, `hook/`), Node ES modules + node:test (`bridge/`), plain ES-module launcher (`ui/`). No server change.

**Spec:** `docs/superpowers/specs/2026-12-10-spectator-watch-view-design.md`

## Global Constraints
- Launcher look: crimson moon, gold-outlined white text; every control works with mouse, keyboard and gamepad.
- master keeps every existing feature (except the floating chat panel and its "Chat in game" selector, removed by the user's decision).
- `hook/sc6hook.c` and `main.lua` are CRLF: edit with binary-safe I/O. New `*.inc.c` files: CRLF too, to match.
- Chat column width = max(floor(W × 26 / 100), 360) physical px; game = largest 16:9 in the rest, left edge, vertically centred.
- Streams: no `side`, no widget/bar unless the Stream Tech turned that Stream's chat on (`tn.streamChat`).
- Exclusive fullscreen (game setting `mode === 'fullscreen'`): no side/full; today's `show`, plus the note "Set Display to Borderless in Options for the side-by-side view".
- Back up the game's deployed `sc6hook.dll` before deploying a new one. One live game run at a time. No browser tab on 127.0.0.1:7460/7462 during live tests.
- Commit only when the user asks (the commit steps below are local checkpoints: skip them until then).

## Review Focus
1. Launcher closes or crashes mid-watch: the game must come back to full size, not topmost (stale rule covers `side`/`full`, 8 s). → Task 2 test `window_mode: stale side/full restores`.
2. A set ends / sp.end / new match starts while in `full`: game window hidden again, overlay widget gone. → Task 4 test `spectate-end restores hide and sends an empty type 10`.
3. Pad Back toggles twice (DLL reads XInput regardless of focus, launcher page also sees the pad). → Task 5: launcher ignores pad button 8 while the watch view is up; test `watchKeys: pad Back is ignored`.
4. Odd monitors (1280×720, 21:9, 32:9) give a column narrower than 360 px or a game taller than the screen. → Task 1 table.
5. Hostile/oversized watch packet (long names, scores out of range, missing bar). → Task 3 `test_overlay_safety` cases.

---

### Task 1: Shared dock layout (C + JS, same table)

**Files:**
- Create: `hook/dock.inc.c`, `hook/test_dock.c`, `ui/watch-view.js`, `bridge/test/watch-view.test.js`
- Modify: `hook/build.bat` (build + run `test_dock.exe` like `test_creation.exe`)

**Interfaces:**
- Produces (C): `static void dock_rect(int W, int H, RECT *game)` — game rect relative to the monitor's top-left; column = `[game.right, W)`.
- Produces (JS): `export function dockLayout(W, H) -> { game: {x, y, w, h}, col: {x, w} }` in physical px.

- [ ] **Step 1: Write the failing tests** — the same table in both rigs:

| W×H | game x,y,w,h | col x,w |
|---|---|---|
| 2560×1440 | 0,187,1895,1065 | 1895,665 |
| 1920×1080 | 0,140,1421,799 | 1421,499 |
| 1280×720 | 0,101,920,517 | 920,360 |
| 3440×1440 | 0,4,2546,1432 | 2546,894 |
| 5120×1440 | 0,0,2560,1440 | 2560,2560 |

Rule: `col = max(floor(W*26/100), 360)`, `gw = W - col`, `gh = floor(gw*9/16)`; if `gh > H` then `gh = H`, `gw = floor(H*16/9)`; `y = floor((H-gh)/2)`; column fills `W - gw`.
- [ ] **Step 2:** `hook\build.bat` fails on missing `dock.inc.c`; `cd bridge; node --test test/watch-view.test.js` fails on the missing module.
- [ ] **Step 3:** Implement both.
- [ ] **Step 4:** Both pass.
- [ ] **Step 5: Commit** `Watch view: shared dock layout (DLL + launcher)`.

### Task 2: DLL window states `side` / `full`

**Files:**
- Modify: `hook/sc6hook.c` (`window_poll`, comment above `window_enum`), `hook/dock.inc.c`, `hook/test_dock.c`

**Interfaces:**
- Consumes: `dock_rect` (Task 1).
- Produces: `static int window_mode(const char *s)` → `WM_HIDE 1, WM_SHOW 2, WM_SIDE 3, WM_FULL 4`, 0 = unknown (in `dock.inc.c`). File values the bridge writes: `hide | show | side | full`.

- [ ] **Step 1: Failing tests in `test_dock.c`:** `window_mode("side") == WM_SIDE`, `"full"`, `"show"`, `"hide"`, `"sidex" == 0`, `"" == 0`; `dock_apply_plan(prev, next, stale)` returns `{topmost, rect: DOCK_SIDE|DOCK_MONITOR}`: side → topmost + side rect; full → topmost + monitor; show/hide → not topmost + monitor; **stale side/full restores** (stale → not topmost, monitor, shown).
- [ ] **Step 2:** Run `hook\build.bat` → FAIL.
- [ ] **Step 3:** Implement `window_mode`, `dock_apply_plan` (pure) and use them in `window_poll`: stale check now applies to hide/side/full; on `side`/`full` (on change and when the window drifted): un-cloak, `ShowWindow` (no `SetForegroundWindow`: the launcher keeps focus), `SetWindowPos(h, HWND_TOPMOST, mon.left + r.left, …, SWP_NOACTIVATE)` with the monitor from `MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST)`; reveal fade as for `show` when coming from `hide`. Leaving `side`/`full`: `HWND_NOTOPMOST`, whole monitor, then today's `show`/`hide` path (the hide-with-fade condition accepts `side`/`full` as the previous state). Log each change once.
- [ ] **Step 4:** `hook\build.bat` → `BUILD OK`; `python hook/run_lockstep_test.py`, `python hook/run_ggpo_test.py` still pass.
- [ ] **Step 5: Commit** `Hook: side / full window states for the watch view`.

### Task 3: Overlay watch packet, widget, names/score bar; panel removed

**Files:**
- Modify: `hook/overlay.inc.c`, `hook/test_overlay.c`, `hook/test_overlay_safety.c`

**Interfaces:**
- Produces: S6 type 10 body (empty = nothing): `{"view":"side"|"full","unread":N,"widget":true|false,"bar":{"left":"…","right":"…","sl":N,"sr":N,"ft":N}}`.
  `typedef struct { int view; int unread; int widget; int bar; wchar_t left[20], right[20]; int sl, sr, ft; } OvWatch;` (view 0 none, 1 side, 2 full).
  `static int ov_parse_watch(const char *s, int n, OvWatch *w)`; `static void ov_widget_rect(int W, int H, int unread, RECT *r)`.
- Removes: `OvChat`, `OvChatLine`, `ov_parse_chat`, the panel half of `ov_draw_chat`.

- [ ] **Step 1: Failing tests.** `test_overlay_safety`: parse normal packet; names cut to 19 chars + ellipsis rule as `js_str_cut`; `unread` clamped 0..999; `sl/sr` clamped 0..99, `ft` 1..99; missing `bar` → `bar = 0`; unknown view → 0; hostile/truncated JSON → 0 and no crash; no GDI leak drawing 1000 frames. `test_overlay`: capture `out\test_overlay_watch.bmp` in `full` (widget bottom-right, bar top centre); a `WM_LBUTTONDOWN` inside `ov_widget_rect` sends type 11 and the game proc never sees it; a click outside passes through; Tab sends 11 only while `view != 0`; `side` draws nothing.
- [ ] **Step 2:** `hook\build.bat` → FAIL.
- [ ] **Step 3: Implement.** Widget = today's minimized tab ("Chat" / "Chat (N new)" gold), moved to bottom-right (`x = W - tw - margin`, `y = H - th - margin`). Bar: top centre, height 44×s, `left  sl – sr  right`, "First to ft" in 16×s text under the score; same panel/frame/text colours. Drawn only when `view == 2 && widget`. Overlay shows when `view == 2` even if the game is not focused (the `want` test: `ov_game_focused(g) || g_ov_watch.view == 2`). Pad Back edge and Tab toggle when `view != 0`. 3 s refresh timeout as today.
- [ ] **Step 4:** `hook\build.bat` → `BUILD OK`; open the BMP and look at it.
- [ ] **Step 5: Commit** `Overlay: watch widget and names/score bar; floating chat panel removed`.

### Task 4: Bridge `spec-view`

**Files:**
- Modify: `bridge/src/agent.js` (`specChat` → `specView`, `toggleChat` → `toggleView`, `sendChat` → `sendWatch`, `endSpectate`, the `busy`/`ready` window lines in the game poll, UI message switch), `bridge/test/spectate.test.js` (replace the five chat tests)

**Interfaces:**
- Consumes: type 10 body (Task 3), window file values (Task 2).
- Produces: UI → bridge `{t:'spec-view', view:'side'|'full', widget:bool, unread:int, bar:{left,right,sl,sr,ft}}`; bridge → UI `{t:'spec-view-state', view:'side'|'full'|'show', reason?:'exclusive'}`. `this.watch = {view, widget, unread, bar}`.

- [ ] **Step 1: Failing tests:**
  - `spec-view while spectating writes side to the window file and sends type 10 every second`
  - `no type 10 and no side/full when not spectating (players never get it)`
  - `type 11 flips side <-> full, rewrites the window file, tells the launcher`
  - `unread counts only while full, resets on side`
  - `exclusive fullscreen: view stays show, launcher told reason exclusive` (fake game settings `mode: 'fullscreen'`)
  - `spectate-end restores hide and sends an empty type 10`
  - `widget:false (a Stream) sends full with widget false`
- [ ] **Step 2:** `cd bridge; npm test` → those FAIL.
- [ ] **Step 3:** Implement. While `this.spec && this.watch`, the poll's "show the game" path writes `this.watch.view` instead of `show`; the `ready`→`hide` line accepts `side`/`full`. Bar strings cut to 20, numbers clamped as in Task 3.
- [ ] **Step 4:** `cd bridge; npm test` → all pass.
- [ ] **Step 5: Commit** `Bridge: spec-view drives the watch layout`.

### Task 5: Launcher watch column

**Files:**
- Create: `ui/watch.js` (DOM + keys), extend `ui/watch-view.js` (pure)
- Modify: `ui/tournament.js` (sp.start/sp.end/tn.line/tn.state hooks, drop `pushSpecChat`, `S.specChat`, `#tn-spec-chat-row`), `ui/tournament-view.js` (drop `specChatLines`, `specChatFor`), `ui/index.html` (`#watch` column; remove the selector row), `ui/style.css`, `ui/app.js` (route `spec-view-state`; ignore pad button 8 while `S.watch`; hints), `bridge/test/watch-view.test.js`, `bridge/test/tournament-view.test.js`

**Interfaces:**
- Consumes: `dockLayout` (Task 1), bridge messages (Task 4).
- Produces (pure, `watch-view.js`): `watchBar(t, setId) -> {left,right,sl,sr,ft}` (names via `t.names`, `sl/sr` from `set.wins[a|b]`, `ft = ceil(bestOf/2)`); `watchFor(t, myId) -> {widget:bool, allowSide:bool}` (Stream without `streamChat` → `{widget:false, allowSide:false}`); `watchKeys(view, key) -> 'toggle'|'side'|null` (Tab → toggle; Escape in full → side; pad Back → null).

- [ ] **Step 1: Failing tests** for `watchBar` (a 2–1 set, bestOf 5 → ft 3; missing set → names 'TBD', 0–0), `watchFor` (viewer, Stream off, Stream on, Commentator), `watchKeys` (incl. `pad Back is ignored`); `tournament-view.test.js` loses the two removed helpers' tests.
- [ ] **Step 2:** `cd bridge; npm test` → FAIL.
- [ ] **Step 3: Implement.** On sp.start (not a Stream): show `#watch`, a fixed column at `left = col.x / devicePixelRatio` px, full height; header bar (names, score, "First to N"), chat log (same line markup as `#tn-chat-log`), chat form (same submit as tournament chat), buttons Fullscreen / Stop watching; the rest of the page dims to plain dark. Send `spec-view` on start, on every `tn.line`/`tn.state` (bar + unread), on toggle. `full`: hide `#watch`, keep focus on the page. Stop watching = today's unwatch path. Exclusive reason → toast with the exact note. Look: gold-outlined white headings, crimson accents as the tournament page.
- [ ] **Step 4:** tests pass; open the launcher with the scratch server (`sc6-server-dev`) and a fake spectate to check the column with mouse, keyboard (Tab, Esc, Enter in the box) and pad (d-pad between buttons/box, A, Back does nothing in the page).
- [ ] **Step 5: Commit** `Launcher: watch column (side by side / fullscreen)`.

### Task 6: Emoji picker

**Files:**
- Modify: `ui/watch-view.js` (`EMOJI`, `insertAt`), `ui/watch.js` or a new `ui/emoji.js` (DOM), `ui/index.html`, `ui/style.css`, `ui/tournament.js` (tournament chat form gets the button too), `bridge/test/watch-view.test.js`

**Interfaces:**
- Produces: `export const EMOJI` (24 strings: 😂 😮 😱 🔥 👏 💪 🙏 😎 😭 😤 🤯 🥶 💀 👀 ⚔️ 🛡️ 🏆 🎉 ❤️ 👍 👎 🤝 😅 and the text "GG"); `export function insertAt(value, start, end, s, max = 240) -> {value, caret}`.

- [ ] **Step 1: Failing tests:** `EMOJI.length === 24`, no duplicates; `insertAt('ab', 1, 1, '🔥')` → `{value:'a🔥b', caret:3}`; replaces a selection; refuses past `max` (value unchanged).
- [ ] **Step 2:** FAIL. **Step 3:** Implement: ☺ button after the text box; a 6×4 grid popover; spatial nav inside; A/Enter/click inserts and keeps the grid open; B/Esc/click outside closes and returns focus to the box. **Step 4:** pass + check with mouse, keyboard, pad. **Step 5: Commit** `Launcher: emoji picker in chat`.

### Task 7: Full verification and live check

- [ ] `cd server; npm test`; `cd bridge; npm test`; `cd rust-server; cargo test -p sc6-core`; `hook\build.bat`; both Python rigs. All green, counts noted.
- [ ] Real launcher, ask the user first: back up the deployed DLL, deploy, watch a real or harness set from a second launcher; check side by side (frames keep coming while the launcher has focus during a replayed battle), Fullscreen, widget click, Tab, pad Back, Stop watching, closing the launcher mid-watch (game back to normal within 8 s), Exclusive fullscreen note.
- [ ] `MODLOG.md` entry (what ran, what was seen); hand-over note in the shared notes folder.
