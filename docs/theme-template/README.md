# Conventus theme template

A theme changes how the launcher looks and sounds: colours, text, background, music and sounds. It is a single
`.sc6theme` file you can share; anyone installs it from **Options > Launcher > Install theme** (or by dropping the file
into `%LOCALAPPDATA%\SC6Netplay\themes`, which works with a gamepad too).

**Only use art and sound you made or have the right to share. Never put pictures, sounds, music or fonts taken from the
game (or any other game) in a theme.**

> This page is generated from the launcher's own list of settings (`node tools/make_theme_template.js`), so it always
> lists every setting the launcher knows. Try colours live in [preview.html](preview.html) (open it in a browser).

## Two ways to make a theme

1. **In the launcher (easiest).** Options > Launcher > Make theme. Change the colours with swatches or by typing,
   pick a background, add your own pictures and sounds, then Export to get the `.sc6theme` file.
2. **By hand.** Copy [theme.json](theme.json), change the values, put your own files next to it, and zip them (the zip's
   extension must be `.sc6theme`; `theme.json` must be at the top of the zip, not inside a folder). Check the result in
   [preview.html](preview.html) first.

## theme.json

```json
{ "format": 1, "name": "My theme", "author": "Your name", "values": { "title": "#e6c36f", "scene": "campfire" } }
```

- `format` is always `1`. `name` is required (40 characters at most); `author` is optional.
- `values` only needs the settings you want to change. Everything left out keeps the **Default** theme's value.
- A setting with an unusable value, or one the launcher does not know, is ignored (the rest of the theme still loads).

## Every setting

| Key | Name in the editor | Kind | Default | What it changes |
| --- | --- | --- | --- | --- |
| `panel` | Panel | colour | `rgba(16,15,14,0.68)` | Frames and panels (every boxed area), dialogs, the top bar |
| `button` | Button | colour | `rgba(62,55,38,0.47)` | Buttons and menu entries at rest (a fade from this colour to nothing on menu entries) |
| `buttonHover` | Button (pointed at) | colour | `rgba(103,92,65,0.62)` | Buttons, menu entries and table rows while the mouse is over them |
| `selected` | Selected item | colour | `rgba(196,156,72,1)` | The selected tab, the gold primary buttons, the keyboard / gamepad focus outline and frame corners |
| `selectedText` | Selected item text | colour | `rgba(18,14,22,1)` | Text on a selected tab and on a primary button |
| `highlight` | Highlighted text | colour | `rgba(255,70,54,1)` | Highlighted words: key names and emphasis in hints and messages |
| `border` | Border | colour | `rgba(146,130,95,0.55)` | Frame lines, table lines, small plates and pills |
| `text` | Text | colour | `rgba(236,230,214,1)` | Normal text and the names on menu entries |
| `muted` | Quiet text | colour | `rgba(236,230,214,0.68)` | Quiet text: descriptions under menu entries, hints, switches |
| `title` | Titles | colour | `rgba(196,156,72,1)` | Screen titles, the SOULCALIBUR title lettering, dialog headings, timers |
| `outline` | Text outline | colour | `rgba(12,9,14,0.9)` | The thin outline around all text (keeps it readable on any background) |
| `glow` | Text glow | colour | `rgba(255,220,150,0)` | A soft glow behind titles; transparent by default |
| `font` | Font | font | `game` | Every piece of text: "game" (the game's own title serif, from the player's files) or the name of a font installed on the player's PC |
| `fontFile` | Font file | file name of a file in the theme (see "Files") | none | The font's own file inside the theme, so players see it without installing it. The launcher's editor adds it for fonts whose maker allows sharing; otherwise pick a file you may share (TTF, OTF, WOFF or WOFF2, up to 8 MB) |
| `scene` | Background | one of the choices listed | `crimson` | The picture behind everything: crimson moon, moonlit campfire, your own picture or plain (`crimson` (Crimson moon), `campfire` (Moonlit campfire), `image` (My picture), `video` (My video), `none` (Plain)) |
| `dim` | Darken background | number | `0` | How much the background is darkened (0 = not at all, 0.9 = nearly black) (0 to 0.9) |
| `background` | Background picture | file name of a file in the theme (see "Files") | none | Your own background picture (used when Background is "My picture") (PNG, JPG or WebP, up to 8 MB) |
| `video16` | Video 16:9 | file name of a file in the theme (see "Files") | none | A video behind everything, for 16:9 screens (used when Background is "My video"). The launcher plays the one nearest to the window's shape, without sound, over and over; it stands still while the game is in front (MP4 (H.264) or WebM, up to 100 MB) |
| `video21` | Video 21:9 | file name of a file in the theme (see "Files") | none | The same, for 21:9 screens (MP4 (H.264) or WebM, up to 100 MB) |
| `video48` | Video 48:9 | file name of a file in the theme (see "Files") | none | The same, for 48:9 screens (MP4 (H.264) or WebM, up to 100 MB) |
| `panelShape` | Panel shape | one of the choices listed | `square` | The corners of every panel and dialog (`square` (Square), `rounded` (Rounded), `cut` (Cut corners), `scoop` (Scooped corners), `notch` (Notched corners)) |
| `panelCorner` | Panel corner size | number | `16` | How big those corners are, in pixels (not for square panels) (4 to 48) |
| `cornerMarks` | Corner marks | one of the choices listed | `on` | The gold brackets and studs at the corners of square panels (`on` (On (square panels)), `off` (Off)) |
| `buttonShape` | Button shape | one of the choices listed | `slanted` | The shape of buttons and menu entries (`slanted` (Slanted), `square` (Square), `rounded` (Rounded), `cut` (Cut corners), `scoop` (Scooped corners), `notch` (Notched corners), `pill` (Pill), `pointed` (Pointed ends)) |
| `buttonCorner` | Button corner size | number | `8` | How far buttons slant, or how big their corners are, in pixels (2 to 24) |
| `buttonFinish` | Button look | one of the choices listed | `plain` | Plain plates, or brush strokes in the theme's own colours like the default look (the shape and border of buttons are then the paint's) (`plain` (Plain), `painted` (Brush strokes)) |
| `borderWidth` | Border thickness | number | `1` | How thick the lines around panels and buttons are, in pixels (0 = none) (0 to 5) |
| `layout` | Screen layout | layout | none | Where the blocks of each screen sit and how big they are. Made with Layout > Arrange screens in the launcher's editor |
| `music` | Menu music | file name of a file in the theme (see "Files") | none | The menu music, instead of the game's (OGG, MP3 or WAV, up to 20 MB) |
| `soundMove` | Sound: move | file name of a file in the theme (see "Files") | none | Sound when the selection moves (OGG, MP3 or WAV, up to 4 MB) |
| `soundDecide` | Sound: select | file name of a file in the theme (see "Files") | none | Sound when you select (OGG, MP3 or WAV, up to 4 MB) |
| `soundCancel` | Sound: back | file name of a file in the theme (see "Files") | none | Sound when you go back (OGG, MP3 or WAV, up to 4 MB) |
| `soundTab` | Sound: tab | file name of a file in the theme (see "Files") | none | Sound when you change tab (OGG, MP3 or WAV, up to 4 MB) |
| `soundTick` | Sound: countdown | file name of a file in the theme (see "Files") | none | Sound of the countdown (character select timer) (OGG, MP3 or WAV, up to 4 MB) |
| `soundFire` | Sound: fire | file name of a file in the theme (see "Files") | none | Sound of the fire when a challenger is found and on the VS screen (OGG, MP3 or WAV, up to 4 MB) |

Colours accept transparency (`rgba(…, 0.4)`). The Default look is see-through panels over the background; the built-in
**Dark** theme (Dark) is the launcher's older solid look and cannot be changed.

## Files

- A setting of kind *file* names a file inside the theme, e.g. `"background": "moon.png"`. File names: letters, digits,
  `_ . - space`, up to 64 characters, no folders.
- Limits: pictures 8 MB each, videos 100 MB each, sounds 4 MB, music 20 MB, 240 MB for the whole theme.
- To use your picture, set `"scene": "image"` and `"background": "yourfile.png"`. Use a wide picture (16:9, 1920x1080 is plenty).
  Raise `dim` if text is hard to read on it.

## The parts of the launcher

```
+-----------------------------------------------------------+
|  top bar (panel, border)                    name · rating |
+-----------------------------------------------------------+
|  TITLE (title, outline, glow)                             |
|  +--------------------------------------+  background     |
|  | panel + border                       |  (scene / dim / |
|  |  [ Menu entry: text on button ]      |   background)   |
|  |    quiet description (muted)         |                 |
|  |  [ Menu entry, pointed at: buttonHover ]               |
|  |  [ Selected tab / primary: selected + selectedText ]   |
|  +--------------------------------------+                 |
+-----------------------------------------------------------+
   all text: font · highlighted words: highlight
   sounds: move / select / back / tab / countdown / fire · music
```

## Sharing

Export the `.sc6theme` from the launcher (or zip it yourself), and post it where the community shares mods. Players
install it from Options > Launcher > Install theme, or by dropping it in the themes folder. Delete it there to remove it.
