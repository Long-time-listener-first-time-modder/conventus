# Launcher-only Character Select Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The game's character select never appears. One redesigned launcher select screen, using art taken from the
player's own game files, covers online matches and Practice. Practice starts Training directly.

**Architecture:** A bridge module reads the game's encrypted pak files (the key is found in the exe) and builds a local art
cache. The launcher serves that cache at `/art/`. The UI select screen is rebuilt around it, with a three-step Practice
flow. The mod gets a direct Practice start (the Versus direct-start path, run on the training setup scene). The
screenshot-portrait feature is removed.

**Tech Stack:** Node (bridge, `node:test`), plain JS/HTML/CSS (ui), UE4SS Lua (mod), C/MSVC (sc6hook.dll; only touched if
Task 6 needs the recorder).

**Spec:** `docs/superpowers/specs/2026-12-03-launcher-character-select-design.md`

## Global Constraints

- No regressions on master. Casual, Purist and No Holds Barred ranked with filters, the after-battle overlay, tournament,
  the character creator, the test match and the installer keep working.
- Launcher theme: crimson moon and starry sky, white text with a gold outline and glow.
- Art is made on the player's PC from their own game files. It is never uploaded, never shipped in the installer, and never
  committed. Game assets never go in test fixtures.
- The pak AES key is never written to disk or committed. It is re-found from the exe when the pak files change.
- Lock rules stay as they are: Inferno is banned in Purist Ranked only, DLC must be owned, and fighters the mod can't load
  are locked. The server keeps enforcing them.
- Never touch Bandai Namco official online. Ask the user before downloading anything.
- Files are CRLF. Edit with the Edit tool (heredocs mangle escapes).
- Commit only when the user asks.

## Review Focus

1. **A game update changes the pak files or layout.** Extraction fails cleanly: name tiles, one toast, a log line, and no
   crash or stuck "Preparing art…".
2. **The select screen opens before extraction finishes.** It shows name tiles marked "Preparing art…" and swaps the art in
   live. It never blocks.
3. **A fighter with no art** (a new DLC, or a code missing from the table) gets a name tile while the rest show art.
4. **B/Esc at every Practice step, and leaving Training mid-way.** It steps back correctly and the launcher returns to
   Casual. No orphaned `sc6probe_practice.txt` is left.
5. **Ranked search while in Training.** A match found during Practice still hides the game and shows the new select screen.

---

### Task 1: Pak reader and texture decoder

**Files:**
- Create: `bridge/src/gameart/pak.js`, `bridge/src/gameart/texture.js`, `bridge/src/gameart/png.js`
- Test: `bridge/test/gameart.test.js`

**Interfaces:**
- Produces:
  - `openPak(pakPath: string, key: Buffer) -> { mount: string, entries: Map<string, Entry>, read(name): Buffer|null, close() }`
    (pak v4 with an AES-256-ECB encrypted index; entries stored raw or zlib, with block offsets absolute in the file);
  - `pakIndexHead(pakPath) -> Buffer` (the first 32 encrypted index bytes, used for key checks);
  - `decodeTexture(uexp: Buffer) -> { w, h, rgba: Buffer, format }` (PF_DXT1, PF_DXT5 and PF_B8G8R8A8; otherwise it throws
    `Error('unsupported pixel format <fmt>')`);
  - `encodePng(w, h, rgba) -> Buffer`.
- The spike code in `_lab/art-spike/pak.mjs`, `tex.mjs` is the reference. Cooked mip layout: FString format, FirstMip,
  NumMips, bCooked (int32), then bulk flags, count, size, offset (int64), inline data, SizeX, SizeY.

- [ ] **Step 1: Write failing tests.** Use a test helper `makePak(files, key)` that writes a synthetic v4 pak in the test:
  an encrypted index, one stored entry and one zlib entry (encrypted). Cases:
  - `openPak` lists both names and `read` returns the original bytes;
  - a wrong key throws `/bad key/`;
  - `decodeTexture` on a synthetic DXT5 uexp of an 8x8 texture with known blocks gives the expected RGBA at 4 sampled pixels;
  - a BGRA8 uexp round-trips;
  - `PF_BC7` throws `unsupported pixel format`;
  - `encodePng` output starts with the PNG signature, and its IHDR has the width and height.
- [ ] **Step 2:** `cd bridge && node --test test/gameart.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the three modules from the spike.
- [ ] **Step 4:** `node --test test/gameart.test.js`. Expected: PASS.

### Task 2: Key finder and art extractor

**Files:**
- Create: `bridge/src/gameart/extract.js`
- Test: `bridge/test/gameart.test.js` (extend)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `findKey(exe: Buffer, indexHead: Buffer) -> Buffer|null`: tries 64-hex, 32-char ASCII and 44-char base64 strings, plus
    the 8x `mov [rcx+N]` pattern. A key is valid when the decrypted head starts with an int32 length in 4..511 followed by
    `../`.
  - `extractArt({ gameDir, outDir, codes: {fighterId: charaCode}, stages: [stageCode] }) -> Promise<Manifest>`.
  - `Manifest = { stamp, fighters: {id: {full, tile}}, stages: {code: preview}, missing: [string] }`, written as
    `outDir/index.json`.
  - `artStamp(gameDir) -> string`: pak names with their size and mtime.
- Asset paths:
  - fighter full art: `UI/GameFlow/GameScenes/BattleSetup/texture/UI_Chara_2D/UI_Chara_2D_<code>`;
  - Random: `..._random`;
  - stage previews: the first entry whose name ends in `UI_SS_Stage_Preview_<n>.uasset`, in any folder including
    `DLC/*/UI/texture/BattleSetup/`, where `<n>` is the stage code without `STG` (for example `STG014_V` matches
    `014_V`).
- Tile: a square crop from the full art. Default box: centred x, top 6%, side 46% of the width; per-fighter overrides go in
  `TILE_CROP = {id: {x, y, s}}` (fractions). Scale to 160x160 with nearest or box filtering in JS. No outside library.
- Output names: `fighters/<id>.png`, `tiles/<id>.png`, `stages/<code>.png`, `random.png`.

- [ ] **Step 1: Write failing tests.** Cases:
  - `findKey` finds a key placed as a 64-hex string in a fake exe buffer, and returns null when it is absent;
  - `extractArt` on a synthetic game dir (a pak made with `makePak` holding two fighter textures and one stage) writes the
    manifest, the PNGs and `missing: ['<id with no art>']`;
  - the stamp changes when a pak's mtime changes.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement. Release the key Buffer after use (`key.fill(0)`) and never log it.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Manual check against the real game:
  `node -e "import('./src/gameart/extract.js').then(m=>m.extractArt({...}))"` into `_lab/art-check/`. Open 3 fighters, a
  tile and 2 stages and confirm they look right. Record the output in the ledger only; never commit it.

### Task 3: Mod writes the fighter code table

**Files:**
- Modify: `game/ue4ss/SC6NetplayProbe/Scripts/main.lua`, in the main-menu stage-list writer (`sc6probe_stages.txt`).

**Interfaces:**
- Produces: `sc6probe_charcodes.txt`, one `style\tCODE` line per fighting style (0..80) for which `codeForStyle(style)`
  returns a code, written atomically at the main menu next to the stage list.

- [ ] **Step 1:** Add the writer next to the stage list writer, reusing `codeForStyle`.
- [ ] **Step 2:** Deploy `main.lua` and restart the game parked (`sc6probe_park.txt` first). Expected: the file exists and
  contains `12\t012` and `8\t00C`.

### Task 4: Bridge serves the art cache and drops portrait capture

**Files:**
- Modify: `bridge/src/agent.js`.
- Delete: `bridge/src/portraits.js`, `bridge/src/crop-portraits.ps1`.
- Test: `bridge/test/launcher.test.js`.

**Interfaces:**
- Consumes: Task 2 `extractArt` and `artStamp`; Task 3 `sc6probe_charcodes.txt`; the roster's `gameId` (fighting style).
- Produces:
  - Agent options `artDir` (default `%LOCALAPPDATA%/SC6Netplay/art`), `gameDir`, and `extractArt` (injectable).
  - HTTP routes: `/art/index.json` (the manifest, or `{state:'preparing'}`), and `/art/(fighters|tiles|stages)/<name>.png`
    plus `/art/random.png`, using a strict name regex.
  - UI messages:
    - `{t:'art', state:'preparing'|'ready'|'failed', text?}`, sent on start, on change, and to a newly connected UI;
    - `{t:'game', ...}` no longer carries `portraits`.
- Behaviour:
  - Extract once the code table exists and the stamp differs from the manifest's. Run in the background and never more
    than one job at a time.
  - On success, delete the legacy `%LOCALAPPDATA%/SC6Netplay/portraits` folder.
  - On failure, send `failed` with a reason and log it.
- Remove: the portraits routes, `setPortraitsAllowed`, `capturePortraits`, `havePortraits`, the silent boot capture, the
  `{t:'portraits'}` message, and the `boot` step `portraits`.

- [ ] **Step 1: Write failing tests.** Cases:
  - with a fake `extractArt`, the UI gets `preparing` then `ready`, and `/art/index.json` serves the manifest;
  - a path-traversal name gets a 404;
  - an extract that throws sends `failed` and doesn't crash;
  - no extraction runs again when the stamp is unchanged;
  - `{t:'portraits'}` is ignored.
- [ ] **Step 2:** `cd bridge && npm test`. Expected: the new tests FAIL. Old portrait tests also fail; delete them.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test`. Expected: all pass.

### Task 5: Redesigned select screen

**Files:**
- Modify: `ui/index.html` (the `#screen-select` markup), `ui/style.css`, `ui/app.js` (the character select section,
  `buildGrid`, the art on the sides, and the portrait dialog code removed along with `#portraits-dialog` and
  `#opt-portraits`).
- Create: `ui/select-layout.js` (pure helpers), tested in `bridge/test/select-layout.test.js` (same pattern as
  `tournament-view.test.js`).

**Interfaces:**
- Consumes: `/art/index.json`, `/art/...png`, and `{t:'art'}`.
- Produces:
  - `gridRows(n, maxPerRow = 11) -> number[]` (3 rows, balanced, centred);
  - `selectSteps(kind: 'online'|'practice') -> [{id:'fighter'|'dummy'|'stage', title}]`;
  - `sideArt(manifest, charId) -> url|null` (`null` gives a silhouette);
  - `tileArt(manifest, charId) -> url|null`.
- Layout: the spec's sketch.
  - Big art on the left (yours) and right (the opponent once confirmed; until then a dim silhouette with "Choosing…").
  - 3 rows of square gold-framed tiles in the lower half, over the existing scene background.
  - Locked tiles are dimmed with a lock icon and today's `lockReason` text.
  - "Preparing art…" label while the art state is `preparing`.
  - Controls, timer and confirm behaviour are unchanged.

- [ ] **Step 1: Write failing tests** for the four helpers. Cases:
  - `gridRows(29)` gives `[10,10,9]`, `gridRows(33)` gives `[11,11,11]` and `gridRows(34)` gives `[12,11,11]` (rows grow
    past `maxPerRow` instead of adding a 4th row);
  - `selectSteps('practice')` gives three steps with the titles "Choose your fighter", "Choose the training dummy" and
    "Choose the stage";
  - `sideArt` gives null for `'random'` and for missing ids.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the helpers, then the markup, CSS and app.js wiring.
- [ ] **Step 4:** Tests PASS. Then check in the browser preview (launcher dev server):
  - casual select with art;
  - a locked tile;
  - the opponent silhouette, then their confirm (use `tools/two_launchers.js` manual mode);
  - "Preparing art…" with the art dir emptied;
  - keyboard, controller and mouse.
  Take screenshots.

### Task 6: Practice direct start

**Files:**
- Modify: `game/ue4ss/SC6NetplayProbe/Scripts/main.lua` (apply `_lab/art-spike/practice-spike.diff` and give it its own
  JSON), `bridge/src/agent.js` (`openTraining` becomes `openPractice({left, right, stage})`), `ui/app.js` (the Practice
  button opens the select screen in `practice` mode; after step 3 it sends `{t:'training', left, right, stage}`).
- Create: `game/ue4ss/SC6NetplayProbe/direct_training.json` (a copy of `direct_versus.json` with BattleType TRAINING and
  `Endless: true`).
- Possibly modify: `hook/direct.inc.c` (only if the DLL must read `direct_training.json`; prefer passing the JSON name in
  `sc6hook_direct_call.txt`'s `tag` line).
- Test: `bridge/test/launcher.test.js`.

**Interfaces:**
- Produces:
  - Bridge: `openPractice({left: fighterId, right: fighterId, stage: stageCode|'random'})` writes `override.txt`
    (left/right styles; the seed is random), sets the StageCode in `direct_training.json`, writes `sc6probe_practice.txt`,
    and keeps today's timeout and error.
  - Mod: `sc6probe_practice.txt` runs the spike path with `direct_training.json`.
  - `sc6probe_training.txt` is removed.

- [ ] **Step 1: Write failing tests.** Cases:
  - `{t:'training', left:'mitsurugi', right:'kilik', stage:'STG003'}` writes override.txt `left=<style>`/`right=<style>`,
    `direct_training.json` with StageCode STG003, and `sc6probe_practice.txt`;
  - a missing `left` gives an error;
  - the timeout removes the request file.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement the bridge and mod, then test live.
  - Expected: Practice reaches `TrainingBattleScene_C` without `TrainingBattleSetupScene_C` ever being drawn in front.
    Take a screenshot.
- [ ] **Step 4: Training rules, in this order.** Stop at the first that gives no timer and no intros:
  - a. From the main menu, `ChangeScene` into `training_select_skip_setup` (the mod first tries `"training"` and then the
    skip scene's tag), then Setup + Start + `"battle"` there.
  - b. Record the game's own Training start. Open Training the old way once, pick fighters by hand with the user's OK, and
    use the existing ChangeScene recorder plus a `Stringify` of the launcher setting at Start. Then put the recorded rules
    into `direct_training.json`.
  - c. Fallback (user decision): ship with Versus rules. Note it in MODLOG.
  - Record which one worked in the ledger and MODLOG.
- [ ] **Step 5:** `npm test` passes. Live check of B/Esc, then leaving Training back to the launcher, then a ranked search
  started from Practice.

### Task 7: Cleanup, docs and full regression

**Files:**
- Modify: `tools/boot_test.js` and `tools/training_test.js` (remove the portrait steps; Practice uses the new flow),
  `MODLOG.md`, `README.md` (if it mentions portraits or the game's select), and `installer` (check that nothing references
  `portraits.js` or `crop-portraits.ps1`).

- [ ] **Step 1:** `grep -rn "portrait" bridge/src ui tools installer/*.iss installer/*.ps1`. Expected: no references to
  the removed code.
- [ ] **Step 2:** Run both suites: `cd bridge && npm test`, then `cd ../server && npm test`. Expected: all pass.
- [ ] **Step 3:** Run `node tools/two_launchers.js --overlay --mode ranked` and `node tools/two_launchers.js --auto --mode casual`.
  Expected: PASS for both.
- [ ] **Step 4:** Build the installer (`installer/build.ps1`). Expected: it builds, and the staged app has no art files and
  no key.
- [ ] **Step 5:** Write the MODLOG entry. Then ask the user whether to commit.
