# Anti-aliasing, Screen tab and one-screen Options - design (short)

## Intent
The owner sees moire / shimmering crawling along character edges in motion (fine detail - hair, cloth, armour,
highlights - under one pixel, not settled by the game's TAA). Fix it with better anti-aliasing, and while there make the
Options screen fit one screen with no scrolling, and make dropdowns read as left/right choosers.

## Approaches (owner picked C)
- A. Supersampling (`r.ScreenPercentage` above 100): strongest against shimmer; heavy GPU (150% on the 4K TV = 5760x3240).
- B. Steadier TAA (`r.TemporalAASamples`, `r.TemporalAACurrentFrameWeight`, `r.TemporalAAFilterSize`,
  `r.TemporalAACatmullRom`): almost free; can add faint trails.
- C. Both: an Anti-aliasing choice plus a Render scale per screen. **Chosen.**
- Rejected: MSAA (needs forward shading; the game ships deferred shaders only); SMAA/DLAA by shader injection (a
  project the size of the HDR work).

## What gets built
- **Game tab:** Quality, Game volume, Background blur, **Anti-aliasing** (Game default | Steady TAA), **Render scale**
  (100 / 125 / 150 / 200 %, only the scales that hold 60 fps are offered), Apply (restarts the game, for Quality).
  Anti-aliasing and Render scale apply at once through the mod (`sc6probe_gfx.txt`, the blur file, one line per
  setting), like the blur.
- **Render scale is saved per screen** (by the screen key the HDR values use), so TV and monitor can differ; the
  launcher sends the current screen's value on connect and on a screen change.
- **Screen tab (new, after Game):** Screen, Resolution, Display, V-Sync, HDR output, HDR curve, HDR sliders, Reset,
  Adjust in Practice, Apply (same action as the Game tab's: Resolution/Display/V-Sync restart the game). Adjust in
  Practice keeps working; Done returns to the Screen tab with focus on Adjust in Practice.
- **Options fits one screen at 1080p and up:** the panel widens from 640 px to about 1100 px; tabs use two columns
  (Screen: settings left, HDR sliders right). Focus moves by D-pad/stick in the direction that matches the columns.
- **Dropdowns everywhere in the launcher show ‹ value ›:** gold chevrons left and right instead of the down arrow,
  same box and border. Pad/keyboard unchanged: A / Enter starts changing, Left/Right step, A or B ends (value-edit.js);
  the chevrons brighten while changing. Mouse: clicking a chevron steps the value; clicking the middle opens the list.

## Constraints
Launcher theme (gold double frame, existing panel and pad-hints legend); mouse, keyboard and pad for everything;
leaving a screen returns one level up; 60 fps in a fight; no regressions on master.

## Left to the builder (decided by a live test in Practice with the owner)
The Steady TAA values, and which render scales hold 60 fps on the 27GL850 (2560x1440) and the LG TV (3840x2160).
