# Health bar packs (Options > Health bars) - design, 2026-12-20

Goal (owner, 2026-12-20): "a way to change out health bars with custom ones easily within the launcher."

## How the swap works
The health bars are the game's own HUD pictures: UE4 `Texture2D` assets in the encrypted paks. The launcher already reads
those paks with the key from the player's own exe (`bridge/src/gameart/pak.js`, `extract.js`) and decodes `PF_DXT1`,
`PF_DXT5` and `PF_B8G8R8A8` (`texture.js`). A pack swaps pictures by **rebuilding those textures**:

1. Each pack PNG is decoded (`gameart/pngread.js`), resized to every mip of the game texture and encoded in the game
   texture's own format (`gameart/texencode.js`).
2. The new bytes go over the old mip bytes in a copy of the `.uexp` (and `.ubulk` when a mip lives there): same format,
   same size, so no offset in the package moves and the `.uasset` is copied as it is (`gameart/texwrite.js`). A mip
   stored at the end of the package is refused rather than guessed at (the picture is then listed as not used).
3. Those files go into one plain (unencrypted, uncompressed) v4 pak at the game's own paths (`gameart/pakwrite.js`):
   `Content\Paks\~mods\zzz_ConventusHealthBars_P.pak`. SOULCALIBUR VI loads `~mods` paks over its own files (the usual
   way SC6 mods install); `_P` and `zzz` put it after the game's paks.

Why not the other ways:
- Drawing bars in the hook's overlay: the overlay is a GDI colour-keyed window (no soft edges), OBS game capture does not
  see it, and the DLL does not know each fighter's health.
- Loading PNGs at runtime from the UE4SS mod: UE 4.17 has no `ImportFileAsTexture2D`; the other routes are guesswork.
- Cooking assets in the UE editor: players would need UE 4.17 to make a pack.

Defaults chosen (not asked):
- **Only this PC shows the bars.** Nothing goes online; opponents, spectators and casters see their own. Fair, and no
  netcode or version-guard change. A stream shows the streamer's bars (OBS captures the game's own picture).
- **Apply restarts the game** (paks load at start), like HDR on/off: `hdrRestart` closes it, the pak goes in while it is
  closed, the watchdog starts it again. Refused during a match.
- Pack pictures of another size are stretched to the game's size; the launcher says which.
- Before each game start `barsPrepare()` rebuilds the pak when the game files changed (`artStamp`), and drops it when its
  pack was deleted. The uninstaller deletes the pak.

## Which pictures
The game's picture names are not known from here (no game files in the repo). `isBarPath` takes every UI texture whose
path below `UI/` names life, vital, health, gauge or HP. Those are the launcher's Game column and the starter pack. A pack
may name any UI texture by its name, so the list can be corrected without a launcher change. **To check on a real install:**
which of the listed pictures are the health bars, and whether the gauges are drawn from textures at all (a flat-colour
material would not change).

## Pack format
A folder in `%LOCALAPPDATA%\SC6Netplay\healthbars\<id>`, or the same files zipped as `<name>.sc6bars`:

```json
{
  "format": 1,
  "name": "Neon",
  "author": "Your name",
  "preview": "preview.png",
  "pictures": {
    "T_LifeGauge_Fill": "fill.png",
    "T_LifeGauge_Frame": "frame.png"
  }
}
```

- `pictures`: game picture name (the texture's file name without `.uexp`, any case) -> a PNG in the pack. At most 64.
- PNG only (any colour type, 8 or 16 bit, not interlaced), up to 4096x4096 and 8 MB each, 96 MB a pack.
- `preview` (optional): a screenshot shown above the pictures.
- Anything else in bars.json is dropped; files bars.json does not use are not kept. No code, no paths.
- Same name as a pack already here: installed as "Name v1", as themes do.

## Launcher
Options > Health bars (launcher only): picker (The game's own, then the packs; "(in use)"), Apply, Install pack, Make your
own (the game's own pictures as a new pack, folder opened), Export, Delete (not the pack in use), Open folder, and a
Game | Pack card per picture on a checkerboard.

Bridge (`healthbars-agent.js`): `GET /healthbars/index.json`, `/healthbars/game/<name>.png`, `/healthbars/<id>/<file>`,
`/healthbars/<id>.sc6bars`; `POST /healthbars/install | starter | apply | folder | <id>/delete`, POSTs only from the
launcher's own page.

## Tests
`bridge/test/healthbars.test.js`: PNG reading (filters, palette, 16-bit, refusals), DXT1/DXT5/BGRA8 encode against the
existing decoder, mips inline / end of file / .ubulk rewritten in place, the pak read back by pak.js with the hashes the
engine checks, pack checks, the store, a whole synthetic game (encrypted pak, key in a fake exe) through export and build,
apply / prepare / restart, and the HTTP requests.
