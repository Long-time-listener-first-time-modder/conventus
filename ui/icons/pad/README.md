# Controller button icons

Xbox-layout button icons (filled set), royalty free, supplied by the project owner on 2026-12-11. Black shapes with the
button letter cut out (transparent). The launcher uses them as masks painted in the theme's text colour
(`ui/pad-icons.js`, `.pbi` in `ui/style.css`); the game overlay uses the same shapes, compiled into the DLL by
`tools/art/gen_pad_icons.py` (`hook/padicons.inc.c`).

`ps/`, `ns/` and `any/` hold the icons that differ on PlayStation and Switch controllers, and the by-position ones for a
controller whose labels are unknown. They are drawn by `tools/art/make_pad_sets.py` (shapes taken from the set above, signs
drawn from lines); an icon a folder does not have is the Xbox one. After a change run `gen_pad_icons.py` for the overlay.
