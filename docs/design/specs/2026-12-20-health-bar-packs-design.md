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
Read from a real install: the fight HUD's pictures are all in `SoulcaliburVI/Content/HUD/Cockpit/Images` (`CockpitBase` the
frame, `VitalGauge` the life bar, `GuardGauge00`, `TimeBase` / `TimeCount` the timer, `SG*` / `SoulGauge*` the soul gauge,
`WinMarker*`). `isBarPath` takes those; they are the launcher's Game column and the starter pack. A pack may name any
texture under `UI/` or `HUD/` by its name. `CockpitBase` is also the name of a layout file: the picture wins.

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

- `pictures`: game picture name (the texture's file name without `.uexp`, any case) -> a PNG in the pack. At most 4096 (every UI picture of the game).
- PNG only (any colour type, 8 or 16 bit, not interlaced), up to 4096x4096 and 32 MB each, 512 MB a pack.
- `preview` (optional): a screenshot shown above the pictures.
- `recolor` (optional): `[{ "pictures": ["SGTame01", "UI_BA_*"], "ramp": ["#000000", "#c49c48", "#fff4d6"] }]`. Repaints the
  game's own fight HUD and announcer pictures that the pack does not draw: brightness picks a colour from the ramp, dark to
  bright. `*` stands for any letters (at most 3 in a name); the first rule that names a picture counts; at most 64 rules,
  2 to 16 colours each. Pictures with "mask" in their name are never recoloured.
- `barColors` (optional): `{ "full", "high", "low", "danger" }`, each `"#rrggbb"`. The game multiplies the life bar picture
  (`VitalGauge`) by one colour per health range (100 %, 30-100 %, 5-30 %, 0-5 %); these replace its blue, light blue, yellow
  and orange. White shows the picture as drawn. When the pack's `VitalGauge` is coloured, `full` and `high` are white unless
  the pack says otherwise; `low` and `danger` keep the game's warning colours.
  The game also brightens `VitalGauge` (linear light to the power 0.52); a coloured one is corrected for that when the
  pack is applied, so artists draw the colours they want to see. Grey ones are used as they are, like the game's own.
  The game also slants `VitalGauge`: each row is drawn 0.7 of its pixels further right than the row above (measured
  2026-12-21, the same at 1080p, 1440p and 4K). On Apply the pack's picture is leant back by that much about its middle
  row (`barUnslant`), so artists draw the bar as they want to see it: upright marks stay upright, stripes keep their lean.
- Draw every picture at the game's own size: one of another size is stretched over the whole game picture. The soul
  gauge arcs (`SGTame01`-`04`, `SGMax*`, `SGTimer*`) are 150x150 with the arc in the lower middle; a crop of just the
  arc comes out about twice as big in the fight. The first packs did that: `KNOWN_CROPS` puts their 69x89 arcs back at the arc's place
  (x 42, y 25) instead, so packs installed before the fix look right too.
- The timer (measured in fights 2026-12-22; an earlier 31 px reading was wrong): `TimeCount` holds the digits 0-9, and the
  game cuts them out every 32 px (digit d is x 32d to 32d+31; draw each whole and centred inside that), `TimeCountI` the infinity sign over most of its 50x30. The game
  draws them centred about 20 px below the middle of `TimeBase` (at 92, 111 in its 186x182), so a plate is drawn around
  that point, and kept above y 168, where the soul gauge counts begin.
- The life bar's marker (`VitalGaugeScale`) sits at x 482 of `VitalGauge` (its middle row, measured 2026-12-21): a split
  or stripe meant to meet it goes there. The game draws the marker under the fill, so it only shows where the bar is
  empty. The Conventus packs (2026-12-21, owner: "make the thicker bar show above the health indicator") also paint the
  marker into `VitalGauge` at that spot, at the marker's own slant (0.70 px per row, 6-7 px wide, all 21 rows), so it
  shows over the fill too. They have no other marks: no divider line in the track and no light stripes in the fill.
- `GuardGauge00` (784x76) is the frame the game shows around the life bar for the guard state, tinted by the game (red
  near a guard break). Its hole sits on the bar's outer border. The Conventus packs draw it as a soft glow with no
  border (2026-12-21, owner: "a huge distraction when playing"): light, half the pack's colour and half white, 85 %
  at the hole's edge, fading out over 9 px, about as far as the corner decorations.
- The weapon icon beside each fighter's name is `UI_Weapon_Icon_<id>` (UI/Resource/WeaponIcon, 48x48 DXT5, one per weapon
  type, 001 to 066 and `unknown`), with its square frame drawn into the picture: two lines, 1 px and 3 px in from the edge,
  in 145,133,106 (the grey one 139,139,139). bars.json `"iconFrame": "#rrggbb"` repaints the picture's outer 4 px in that
  colour at build time, from the player's own files, so a pack holds none of the game's weapon art (2026-12-21, owner:
  "a border around the weapon icon ... that matches the theme colors"). The same icons are used in menus too.
  The Conventus packs use their name plate's border colour.
- At full gauge the game shows `SGMax01`/`02` (and the glow `SGMaxEff01`/`02`) in place of the gauge: a pack with
  round-ended arcs draws these too, or the game's flat-ended ones stand out of its slots. `SGMaxEff031p`/`032p` are the
  swooshes beside the timer at full gauge (they cross a timer plate; the packs leave them clear).
- Packs Conventus made before these fixes (author "Conventus", timer digits 32 px apart) are brought in line when
  applied (`oldPackFixes`: the timer, the bar's split, the full soul gauge), so a copy installed from an older zip needs
  no reinstall. The packs of 2026-12-21 drew the
  digits 31 px apart: those are moved to 32 the same way. `BARS_BUILD` 4 rebuilds an applied one at the next game start.
- The game's life bar starts about 18 px in from the ends of the packs' first `CockpitBase` tracks (x 25 / 1745): a track
  drawn further out shows as a dark strip at full health. The soul gauge arcs sit on a ring about (139, 24) of their
  150x150 picture, radius 75-97; a slot drawn round that ring holds them centred.
- The shipped pack is kept as this launcher ships it: `barsRefreshDefault` puts a newer copy over the installed one
  (`.bundled` in its folder holds the copy's hash; one installed before has to carry the shipped pack's name) and the pak
  is made again if it is in use.
- `BARS_BUILD` in healthbars-agent.js is part of the applied pack's stamp: bump it when the pak a pack makes changes, and
  an applied pack is rebuilt at the next game start.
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

## The overlay's look (2026-12-20)
`playerName` { font, fill (1-5 #rrggbb, top to bottom), outline, plate, border } and `theme` (the launcher themes' names and values from `ui/themes.js`, plus
`fontFile`) are optional. Bad values are left out with a note. Fonts (.ttf/.otf, 4 MB at most) and their licence text stay with the pack on install and share.
`writeOverlayStyle` turns them into `healthbars\overlay.json` on Apply and before every game start, and removes the file when the game's own bars are chosen.
`ov_load_style` (hook/overlay.inc.c) reads it once at game start. The connection bars keep green / yellow / red in every look.
`hook/out/test_overlay.exe --look <packs folder> <out.bmp>` draws the overlay in a pack's look without the game.

## The default pack (2026-12-20, owner: "On for everyone")
The launcher ships `bridge/src/healthbars-packs/conventus-gilt.sc6bars` (swap the file to update it). Before a game start `barsFirstUse` installs it and
puts it on, until a pack or the game's own bars were put on once (`.chosen` in the packs folder). A failure never stops the game start. A first-time player
gets it from the first start the launcher makes itself, not the guided first run. The uninstaller removes the pak.
