# Launcher-only character select - design

Status: draft for approval (2026-12-03)

## Intent

Players should only ever choose fighters on the launcher's own character select, never on SOULCALIBUR VI's. The user wants
the launcher and the game to feel like one product. The launcher's select screen is redesigned to match a reference the
user gave: a wide strip of square portraits across the lower half, with large art of the highlighted fighter behind it.

## Goals

- The game's character select (Versus and Training) never appears in any launcher flow.
- One redesigned select screen covers online matches (casual, both ranked ladders, tournament sets) and Practice.
- Practice goes straight from the launcher into Training with the fighters and stage picked in the launcher.
- The art is official, sharp, and covers every fighter and stage, including DLC.

## Non-goals

- Training's in-game pause menu (dummy settings, recording and so on) stays the game's.
- Character Creation stays the game's own screen.
- The after-battle overlay's Character Select is already the launcher's, not the game's. It stays a text list drawn over
  the game, because HTML can't be shown there. A portrait version of the overlay is a possible follow-up.
- Offline Versus, Story and other game modes reached without the launcher are not changed.

## Anti-goals (a failure even if it technically works)

- Any flash of the game's character select, however short.
- Art that is uploaded, shared between PCs, or shipped in the installer. The art is made on each player's PC from their
  own game files and stays there.
- A screen that breaks the launcher theme: crimson moon and starry sky, white text with a gold outline and glow
  (see the launcher theme constraint).
- Picking anything slower or clumsier than today, with controller, keyboard or mouse.

## Constraints

- No regressions on master. Casual, both ranked ladders and filters, the after-battle overlay, tournament, the character
  creator and the installer must keep working.
- Lock rules stay as they are and the server keeps enforcing them: Inferno is banned in Purist Ranked, DLC must be owned,
  and fighters the mod can't load yet are locked.
- Never touch Bandai Namco's official online service. Ask before downloading anything.

## Approaches considered

1. **Chosen: art from the game's files, plus a direct start into Training.** Sharp official art for everything. The 2026-12-03
   test run proved both parts.
2. Art from automated screenshots of the game's own select screens. No full-body figures, low-quality crops, and the game's
   screen still runs in the background. Rejected.
3. Covering the game's select screen with the launcher and pressing its buttons automatically. Fragile: one missed press
   and the game's screen shows. Rejected.

## Test run results (2026-12-03, `_lab/art-spike`)

- **Game files.** The pak index is AES-encrypted. The 32-character key is a plain string in `SoulcaliburVI.exe`. A small
  Node reader (pak v4, zlib blocks at absolute offsets) and a DXT5/BGRA8 decoder turn the textures into PNGs. No outside tool
  is needed.
  - Fighter full-body art: `UI/GameFlow/GameScenes/BattleSetup/texture/UI_Chara_2D/UI_Chara_2D_<code>` (724x980, alpha;
    also `_random` and `_creation`).
  - Fighter icons: `.../texture/UI_CS_Icon/UI_CS_Icon_Select_<code>` (96x96, round).
  - Stage previews: `UI_SS_Stage_Preview_<n>` (582x582); DLC stages are under `DLC/<nn>/UI/texture/BattleSetup/`.
- **Practice direct start.** From the main menu, `ChangeScene("training")` reaches `TrainingBattleSetupScene_C`. The
  Versus direct start's steps run unchanged on that scene: assign pads, Setup + Start natively from the setup JSON, then
  `ChangeScene("battle")`. That gave `TrainingBattleScene_C` with the chosen fighters (override.txt) and stage (StageCode)
  about 14 s after the request. The game's select screen never showed.
- **Not solved yet:** the battle still used Versus rules (60 s timer, character intros, rounds), even with
  `BATTLE_RULE_BATTLETYPE_TRAINING` and `Endless: true`. The game also has a `training_select_skip_setup` scene
  (`TrainingSelectSkipSetupScene_C`, "battle" goes to `training_battle`) that no table transition leads to. It is the
  game's own "skip select" path and the first thing to try.

## The design

### 1. Art cache (bridge)

- On launcher start, if the cache is missing or the game's pak files changed (size and modification time), the bridge
  extracts the art in the background:
  - full-body art for every fighter in the roster, plus Random;
  - a square tile image per fighter, cropped from the full-body art around the face;
  - a preview image per stage on the stage list.
- The key is found the same way as in the test run, by scanning the exe for a string that decrypts the index. Nothing about
  the key is stored in the repo or shipped. The repo holds only the code that finds it.
- The cache lives in the launcher's per-user data folder next to today's portraits and is served to the UI the way
  `/portraits/` is today.
- The screenshot-based portrait capture goes away, along with the portraits question dialog and its option.
- If extraction fails (for example after a game update that changes the files), the screen falls back to name tiles,
  says so once in a toast, and logs why.

### 2. Select screen (UI)

```
 ┌─────────────────────────────────────────────────────────────┐
 │  RANKED · PURIST                                0:24        │
 │   ▓▓ your fighter ▓▓                 ▓▓ opponent ▓▓         │
 │   ▓▓ (big art)    ▓▓                 ▓▓ (or dim   ▓▓        │
 │   ▓▓              ▓▓                 ▓▓ silhouette▓▓        │
 │   MITSURUGI · Ready                  Choosing…              │
 │ ┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐┌──┐               │
 │ ├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤  3 rows       │
 │ ├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤├──┤               │
 │ └──┘└──┘└──┘└──┘└──┘└──┘└──┘└──┘└──┘└──┘└──┘               │
 └─────────────────────────────────────────────────────────────┘
```

- The background is the launcher's own scene (moon, clouds, stars, red gradient, embers), not the reference's blue.
- Your fighter's large art is on the left and follows the cursor. Once you confirm, it settles and shows "Ready".
- The opponent's side shows a dim silhouette with "Choosing…" until they confirm, then their fighter's large art.
  (User decision.)
- Random shows a silhouette with a "?".
- Tiles are square, in 3 rows sized to fit the roster (about 11 per row today). They are framed in the gold style; the
  highlighted tile glows. Locked tiles are dimmed with a small lock icon and give the same reason text as today.
- The title line, timer, confirm and change (Esc / B) and the controller, keyboard and mouse controls keep today's
  behaviour and timings.

### 3. Practice flow

1. "Choose your fighter": your pick goes on the left.
2. "Choose the training dummy": the dummy goes on the right.
3. "Choose the stage" (user decision): a stage list with a large preview of the highlighted stage, drawn on the same
   background. Random stage is offered.

B or Esc steps back one step; from step 1 it returns to the Casual menu. After step 3 the launcher writes the fighters
(override.txt) and the training setup (stage and Training rules) and asks the mod for a direct Practice start. The game
then fades in already in the battle. Leaving Training returns to the launcher as today.

Ranked players who wait in Training reach it through this same flow, so the game's select never shows there either.

### 4. Mod and DLL

- New request `sc6probe_practice.txt`, which replaces `sc6probe_training.txt`. The flow is the test run's code path, with a
  setup JSON of its own (`direct_training.json`) so it never touches the Versus one.
- Training rules: first try the game's `training_select_skip_setup` scene. If that doesn't give real Training rules,
  record what the game's own Training start passes to the launcher's Setup (with the existing ChangeScene recorder and
  Stringify) and reproduce it.
- **Fallback (user decision, 2026-12-03):** if neither approach gives real Training rules, Practice still ships on the
  new launcher flow, running with Versus rules (timer, intros). It never falls back to the game's character select.
- If the game's own `TrainingBattleSetupScene_C` would ever come up outside a launcher direct start, the launcher's
  current guards still apply. No new guard is planned.

## Calls made after the builder check (author's calls, open to change)

- **The Practice dummy pick** uses the same screen with a single local picker. Step 1 fills the left side, step 2 the
  right. There is no timer in Practice. Locks for DLC not owned and fighters the mod can't load apply to both picks. The
  Inferno ban is Purist Ranked only, so Inferno is allowed in Practice.
- **Fighter codes.** The art is keyed by the game's CharaCode (style 12 is `012`, style 8 is `00C`). At the main menu
  the mod writes a style-to-CharaCode table, using the same `GetCharaCodeByFightStyle` it already uses for the setup JSON,
  next to `sc6probe_stages.txt`. The bridge joins it to the roster's `gameId`. Stage previews are found by stage code in
  the base and DLC folders. A fighter or stage with no art gets a name tile; nothing else changes.
- **Old screenshot portraits.** They are deleted on the first successful extraction. The launcher's background, which uses
  `/portraits/index.json` today, switches to the new cache's square tiles. `crop-portraits.ps1`, `portraits.js`, the dialog,
  its option, and the portrait steps in `tools/boot_test.js` and `tools/training_test.js` are removed or updated.
- **First run.** Extraction covers about 40 fighter textures and about 25 stage previews from an index that takes about
  a second to decrypt, so it should take seconds. Until it finishes, the select screen shows name tiles marked
  "Preparing art…" and swaps the art in when it's ready. It never waits.
- **The key** is never written to disk. It is found again only when the pak files change, which is also when the cache
  is rebuilt.

## Left to the builder

- The exact crop box per fighter for square tiles (a default box plus a small per-fighter override table is fine).
- Image formats and sizes in the cache (PNG or WebP), and when to clean up old cache files.
- How the extractor reports progress at first launch (a small line on the title screen is enough).
- Test structure. The pak reader and texture decoder need unit tests against small fixture files made from synthetic data,
  never from the game's assets.
