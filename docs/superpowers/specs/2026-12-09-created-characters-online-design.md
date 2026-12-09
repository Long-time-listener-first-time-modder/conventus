# Created characters online: design (project 4)

Status: draft for the user's approval (2026-12-09). Branch `custom-chars`.

## Intent
Players can fight with the fighters they made in SOULCALIBUR VI's Character Creation: the launcher's select screens
list them, and casual matches and No Holds Barred ranked play them, with the opponent seeing the creation exactly as
it was made. Purist ranked stays preset fighters only.

## Goals
- The launcher's character select shows the player's created fighters (name, base fighter, the game's own
  thumbnail of the creation) next to the preset cast, with mouse, keyboard and gamepad, in the launcher look.
- Pickable in casual (quick match and lobby matches), No Holds Barred ranked and Practice; refused by the server in
  Purist ranked.
- Both PCs build the same fighter from the same data before the battle loads: identical look, moves and GGPO state,
  no desyncs. The HUD shows the creation's name.
- The opponent's select screen shows the creation's name and thumbnail once it is locked.

## Non-goals
- Editing creations in the launcher (the game's Character Creation does that, project 3).
- Sharing or saving another player's creation on your PC (it is built in memory for the match only).
- Created characters in tournaments (follow-up if wanted).

## Anti-goals
- Never touch official online scenes or the game's own online sharing.
- Never send the player's Steam ID or other personal data with a creation.
- Never commit or ship a creation, its thumbnail or any game-derived art.
- No crash or hang from a malformed or hostile creation sent by another player.

## Constraints
- The fighter of each side is `ULuxBattlePlayerSetup.CreationProfile`; the mod already repoints it per side
  (override.txt); GGPO needs both games to load identical data.
- UE4SS Lua must not pass structs it cannot marshal into native calls (MODLOG 01:19 crash): struct work is native.
- Server logic lives in the Rust core (`rust-server/core`); the Node server is a facade over it.
- Launcher theme and input rules; MODLOG/sc6hook.c/hub.test.js stay CRLF.

## What the spike proved (real game, 2026-12-09)
- `ULuxUIGameContent.GetCreationProfileByCharaCode("UNIQUE", i)` lists the player's creations by index 0..n-1 (the
  first invalid profile ends the list); name and base style come from the profile (`characterName`, `STYLE`).
- `GetProfileDataByCharaCode("UNIQUE", i)` fills an `FLuxProfileData` (0xC50 bytes) natively; UE4SS.dll exports
  `FProperty::ExportTextItem / ImportText / InitializeValue / GetSize`, which turn it into the engine's own text form and
  back. Exported against a freshly initialised struct as the default, text -> struct -> text is identical (twice).
- Size: ~42-46 KB of text per creation, plus a 256x384 BGRA thumbnail (`thumbnailTextureParam`, ~2 MB as text).
- `ULuxProfileFactory.kickStartByProfileData(Temporary, 0, data)` + `shipOut` builds a new `ULuxCreationProfile`
  (`factory.product`) with the same name, style, race, parts and colours; pointing the left player's
  `CreationProfile` at it put the creation (Queen Pink, an elf on Seong Mi-na's style) into a Practice battle.
- The HUD name still came from the setup's CharaCode (base fighter's name).

## Approaches
1. **Picked: the game's own profile record as engine text, relayed with the pick.** The DLL exports the creation;
   the launcher sends it with the lock through the lobby; the server checks size, ladder and base fighter; both games
   import the same text and build the fighter with the game's factory.
2. Lua-only field-by-field copy: no DLL work, but nested arrays/maps and the known Lua-marshalling crash. Rejected.
3. Base fighter + colours only: the opponent would not see the creation. Rejected.

## Design

### Game side (hook DLL `hook/creation.inc.c` + `main.lua`)
- **List** (main menu, and again after Character Creation closes): Lua walks `GetCreationProfileByCharaCode("UNIQUE",
  i)` until invalid and writes `sc6probe_creations.txt` (`index<TAB>style<TAB>name` per line). For each listed index the
  DLL exports the creation to `creations/<index>.txt` (sync text) and `creations/<index>.thumb` (raw 256x384 BGRA) in the
  mod folder; a list hash avoids re-exporting unchanged lists.
- **Sync text** = `ExportTextItem` against an initialised default, with `thumbnailTextureParam`, `authorId`,
  `authorsName`, `lastModified` and `ID` removed, then put through one import/export round so it is canonical.
- **Build** (match start): the bridge writes `creation_left.txt` / `creation_right.txt` for the sides that play a
  creation. Before the battle setup's players exist, Lua asks the DLL to import each text into an initialised
  `FLuxProfileData` (with an error device that logs and counts errors; any error = refuse) and build it with the
  factory. The product is kept alive for the match (GC root flag set by the DLL, cleared at the next build) and used by
  the existing override for that side instead of `findProfileFor(style)`; override.txt carries the base style as now.
- The owner's game also builds from the relayed text, never from its local profile, so both sides load the same data.
- **HUD name**: the existing HUD-name path writes the creation's name for that side.

### Launcher (bridge `bridge/src/creations.js`, UI)
- Reads `sc6probe_creations.txt` + the export files; validates and caches them; turns each thumbnail into a PNG (crop
  to the face area, 160 px tile, like preset tiles) served by the bridge as `/art/creation/<n>.png`; a 96x144 PNG goes
  with the pick so the opponent can show it.
- Select screen: a "Created" group after the preset cast (same tile grid, its own row/page), tile = thumbnail + name;
  shown in casual, NHB ranked and Practice; hidden in Purist ranked. Random never picks a creation.
- **Validation of received text (bridge, before anything reaches the game)**: at most 96 KB; printable ASCII only;
  balanced parentheses and quotes; object paths only `/Game/[A-Za-z0-9_/.]+`; no `thumbnailTextureParam`, `authorId`,
  `authorsName`; name at most 32 chars. Anything else: the match falls back to the base fighter and both players are told.

### Server (Rust core, Node facade)
- `cs.lock` accepts `charId: "creation"` with `creation: { name, style, data, thumb? }`.
- Refused with a reason in Purist ranked (and tournaments); the base style must be a roster fighter the player may pick
  (DLC ownership rule as for presets); `data` at most 96 KB, `thumb` at most 24 KB base64 PNG, `name` 1-32 chars and
  passed through the chat word filter.
- `match.start` player views carry `char: "creation"` and the creation object (both players get both), so each bridge
  writes the same text for that side. Hover shows "Created fighter" without data.
- Purist ladder remains preset-only; NHB rating counts creation games as any other.

### Testing
- Bridge: creations list parsing, text validation (accepts the spike's shape, rejects bad paths, oversize, unbalanced,
  Steam-ID fields), thumbnail -> PNG, match start writes the per-side files, select-screen gating.
- Server (Node over the addon) and Rust unit tests: creation lock allowed in casual/NHB, refused in Purist with reason,
  size limits, DLC base-style rule, name filter, relayed in `match.start`.
- DLL: export/import round trip on a synthetic struct is not possible offline; covered by the live run.
- Live: `node tools/two_launchers.js --auto --lobby-port 7480 --creation <i>[,<j>]`: A's real game plays its creation
  i; B (simulated PC) sends creation j (taken from A's own export cache at run time, never committed), so A's game
  builds both a sent creation and its own from relayed text. Pass = both fighters on screen as made, HUD names right,
  GGPO frames with 0 desyncs. User asked before running.

## Left to the builder
- Exact thumbnail crop for the tile; whether Practice dummy may be a creation (cheap: same build path).
- Where the factory's Temporary id is reused per side (0/1) vs one factory call per side.
- MODLOG entry and spike notes.
