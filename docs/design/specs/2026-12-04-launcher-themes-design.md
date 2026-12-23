# Launcher themes - design (2026-12-04)

## Intent
Players can make, share and install looks for the launcher. The new default look is the in-game overlay's style
(branch overlay-slim): see-through gold-brown panels, a double thin gold border, off-white text in the game's own title
serif with a dark outline, gold titles, a solid gold selected item. The launcher's previous look (crimson moon, white
text with a gold outline and glow, night-lacquer panels) stays, pixel-identical, as the built-in **Dark** theme.

## Decisions (user)
- Everyone makes and shares themes. Options > Launcher: a theme dropdown and an **Install theme** button (file picker
  filtered to `.sc6theme`) that adds the theme to the dropdown.
- A theme can change colours, outline/glow, fonts, the background scene, the maker's own pictures, and the maker's own
  music and interface sounds.
- Made in an in-launcher editor or by hand; both produce the same file.
- File: `.sc6theme` = a zip holding `theme.json` plus PNG/JPG/WebP pictures and OGG/MP3/WAV sounds. Checked on install;
  no code, no CSS.
- Approach A: the bridge unzips, checks, stores and serves themes; the launcher applies named values.
- New style = default theme for the whole launcher; the current look = "Dark".

## Approaches considered
- **A (picked):** bridge stores/serves themes (`%LOCALAPPDATA%\SC6Netplay\themes`), launcher applies a fixed set of
  named values (CSS custom properties). Safe to share, survives browser-storage wipes, a themes folder gives a gamepad
  install path.
- B: everything in the page (browser storage): size limits hit music, no folder install.
- C: themes as CSS files: a shared theme could hide controls; not checkable.

## Design
- **ui/themes.js (pure, shared by launcher and bridge):** the token schema (key, kind: colour / alpha colour / font /
  choice / file, default), the two built-in themes (`default`, `dark`), `validateTheme(json)` (unknown keys dropped,
  colours must parse, files must name an allowed extension inside the theme, size caps), `themeVars(theme)` (token ->
  CSS custom property map), `fontStack(name)`.
- **Look layers:** `body[data-look="dark"]` (the Dark theme) applies no new rules: the existing stylesheet, unchanged,
  is the Dark look. The new style is a block of rules scoped to `body[data-look="game"]`, driven only by tokens, so
  user themes (always built on the new style) change it by setting tokens. The background scene choice
  (crimson moon / moonlit campfire / the theme's own picture) is a token of every theme, so Dark keeps the crimson moon.
- **Tokens:** panel fill, button fill, button hover, selected fill, selected text, border, text, dim text, title,
  outline, glow (colour incl. alpha; glow alpha 0 = none), display font, body font, scene (crimson | campfire | image),
  background picture, background dim, menu music, sounds (move, decide, cancel, tab, tick).
- **Font:** the game's FOT-Fontaine, copied from the player's files to `art/overlay-font.otf` by the bridge (existing
  `extractFont`), served at `/art/overlay-font.otf`, loaded by `@font-face` as "SC6 Game Serif"; falls back to a system
  serif. Never shipped or uploaded. A theme names a font: "game" or an installed font name.
- **Bridge (bridge/src/themes.js):** small zip reader/writer on Node's zlib (no new dependency). `install(buf)`,
  `list()` (also installs `.sc6theme` files dropped into the themes folder), `save(theme, assets)` (editor),
  `exportZip(id)`, `remove(id)`. HTTP: `GET /themes/index.json`, `GET /themes/<id>/<file>`,
  `GET /themes/<id>.sc6theme` (export), `POST /themes/install`, `POST /themes/save`, `POST /themes/<id>/delete`.
  POSTs must come from the launcher's own origin.
- **Options > Launcher:** "Theme" dropdown (Default, Dark, installed themes); buttons Install theme, Make theme /
  Edit theme, Export, Delete (installed only). The old "Background theme" dropdown becomes the scene token.
- **Editor (dialog):** name, author, then one row per token: colours as a colour field + opacity slider, choices as
  selects, files as a "Choose file" button + clear. Live preview behind the dialog. Save stores and selects it;
  Export downloads the `.sc6theme`. D-pad moves between rows, left/right adjusts sliders and selects, A confirms,
  B closes (asks nothing: unsaved edits are dropped and the saved theme comes back).
- **Choice is kept** in localStorage `sc6.look` (theme id); `sc6.theme` (old scene key) is read once to keep a
  player's scene choice.
- **Audio:** a theme's music replaces the menu music (looped whole); its sounds replace the named interface sounds;
  missing ones fall back to the game's.

## Non-goals / anti-goals
- No raw CSS or scripts in themes. No game-derived files inside a theme (the editor only takes files the player
  picks; the built-ins reference the game font by name, never bundle it).
- Themes are local; other players never see them. No online theme gallery.

## Builder's calls (mine)
- Dark is a fixed built-in (not editable); user themes build on the new style.
- Size caps: pictures 8 MB, sounds 4 MB each, music 20 MB, whole file 40 MB.
- The OS file picker needs a mouse; the themes folder (dropped files are listed) is the gamepad route.
- The builder check by a sub-agent was skipped (the standing rule: few tokens, no multi-agent work unasked).
