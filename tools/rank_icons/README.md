# Conventus rank icons (2026-12-21)

Original art, drawn from scratch by `source/build.py`. The SoulCalibur VI rank-up badges were used only as a guide to
structure (frame shape grows with the tier, a coloured ribbon, a corner letter, stars for the sub-rank). No game art,
portraits or weapons were copied. One fixed look, not themed per launcher pack. The launcher uses
`emblem/<tier>-128.png` and `small/<tier>-<div>.png` (copied to `ui/ranks/`).

## The ladder

The icons follow Conventus's own ladder in `rust-server/core/src/rating.rs`, not the game's letters: 7 tiers, each
with divisions III, II and I (III lowest), 21 ranks in all. The rank name the server sends ("Knight II") maps to
the file `<tier>-<division>.png`, lower case, spaces as hyphens: `knight-ii.png`, `soul-sovereign-iii.png`.

| Tier | Letter | Frame | Ribbon | Centre picture |
| --- | --- | --- | --- | --- |
| Initiate | I | plain square, iron | slate | a ring with a dot |
| Squire | S | square, bronze | bronze | a plain shield |
| Knight | K | square with cut corners and rivets, steel | steel blue | shield with a sword |
| Champion | C | hexagon, gold | teal | shield with a chevron and a star |
| Paladin | P | round, gold with studs | violet | shield with a cross, in a halo |
| Warlord | W | octagon with spikes, gold | crimson | crossed swords |
| Soul Sovereign | SS | octagon with a sunburst, bright gold | gold | crown with a glowing gem, light rays |

The frame shapes climb the way the reference set does (square, then hexagon, round, octagon). The centre pictures
match the small emblems the launcher already shows (`ui/rankicons.js`), so the two read as one family.

Stars show the division: III = 1 star, II = 2, I = 3. In the references the stars count up the same way (C5 one
star, A1 five), but Conventus has three divisions, so three stars is the most.

## Files

| Folder | Size | For |
| --- | --- | --- |
| `large/<tier>-<div>.png` | 780x548 | the rank-up screen: frame, ribbon with the tier name, stars under it |
| `small/<tier>-<div>.png` | 200x182 | profile, leaderboard, match cards: frame, corner letter, stars on the ribbon |
| `emblem/<tier>-128.png`, `-64.png` | 128, 64 | list rows (the launcher's 26-34 px `.rank-ic` spots): frame and picture only |

All have transparent backgrounds. Below about 48 px the ribbon and stars turn to mush, so the emblem drops them;
the division is already in the text next to it ("Knight II").

## Look

Painted, like the stage pictures: the frame, field and ribbon get a brush-dab filter, faint brush streaks and a
canvas weave. The tier name, the corner letter and the stars are drawn after the paint, so they stay sharp and
readable. Kept plain on purpose ("less is more"): one picture per tier, no portraits or filigree.

## Redraw

    python3 source/build.py <out_dir> <path to ui/fonts/CinzelDecorative.ttf> [tier-id]
    python3 source/sheet.py <out_dir> <same font>

Colours, frame shapes and pictures are in the `TIERS` table at the top of `build.py`. A full run takes a few
minutes per tier (the paint filter is slow); pass a tier id to redraw just one.
`preview-small.png` and `preview-large.png` are the contact sheets.
