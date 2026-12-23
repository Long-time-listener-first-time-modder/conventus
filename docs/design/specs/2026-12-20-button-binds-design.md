# Button bindings and Button check - design (short)

Owner's ask 2026-12-20: bind A, B, K, G, A+B, B+K, A+K, A+B+K, G+A, G+K to X, Y, A, B, LT, LB, RT, RB in Options, with a
switch for the left stick (it acts as the d-pad), and a Button check in lobbies: an overlay in the theme with a fightstick
diagram whose buttons, and their binding in the game, light up when pressed.

## Intent
Fightstick and pad players set their buttons once in the launcher and get the same layout in every launcher fight
(online, Practice), without the game's own button menu, and can see in a lobby that each button does what they expect.

## Goals / non-goals / anti-goals
- Goal: Options > Controls: one row per controller button (X Y A B LT LB RT RB), each a list of the ten actions asked
  for plus Nothing and B+G; a "Left stick moves your fighter" switch; a master switch; reset to the game's layout.
- Goal: applies at once, also mid-fight; saved on this PC (one set for every controller on it).
- Goal: the lobby's Button check: fightstick (Xbox layout, top X Y RB LB, bottom A B RT LT), each button labelled with
  its game button(s), lit while held; the lever; four lamps A B K G for what the game would get.
- Non-goal: per-controller sets, two local players with different layouts, menu buttons (Start, Back), the right stick.
- Anti-goal: any desync. A binding must change only what the local player sends, never how a received input is read.

## How it works
- Input word bits (MODLOG 2026-11-23): A 0x1, B 0x2, K 0x4, G 0x8; directions in 0x3C00. The game's own shortcut
  buttons press several bits at once, so A+B is 0x3.
- DLL (hook/binds.inc.c, pure; wired in sc6hook.c and autopad.inc.c): the XInput import hook already sees every pad
  read. It records, per slot, the buttons and triggers it gave the game (after the overlay capture and the Practice menu
  mask). In lockstep and GGPO (Practice runs GGPO too) the local word for a new frame becomes
  `(game word & ~0xF) | bound buttons of every connected pad`, before it is stored, sent or given to GGPO. The remote
  word is never touched, so the two PCs keep simulating the same inputs whatever each player bound, and no netcode
  number changes (the wire and the word format are the same).
- Left stick off: during a battle (battle file present) the XInput hook zeroes the left stick's axes, so the game's
  directions come from the d-pad alone. Menus keep the stick.
- No bindings file, or on=0: the game's own button settings, as before.
- Bridge (bridge/src/binds.js): `{t:'binds', binds}` -> `<mod>/sc6hook_binds.txt`, one line
  `on=1 stick=1 x=1 y=2 a=8 b=4 lt=9 lb=3 rt=7 rb=10`, checked with ui/binds.js first. The DLL reads it every 250 ms.
- Launcher (ui/binds.js pure, ui/btncheck.js, app.js): localStorage `sc6.binds`; sent on change and whenever the launcher
  reaches the bridge. Button check reads the controllers with the Gamepad API (standard mapping) through the same
  bindings; while it is open the pad moves nothing in the launcher; View, Esc or Close shuts it, and it shuts itself
  when the lobby screen goes (a match starting).

## Decisions taken where the ask was open
- Defaults = the game's own Xbox layout: X A, Y B, B K, A G, LB A+B, RB B+G, LT G+A, RT A+B+K, stick on. Bindings start off and
  switch on when the player changes one, so a layout set in the game's own Options keeps working.
  B+G is not in the ask but is the game's RB (Reversal Edge); without it the defaults would lose it.
- One set per PC, applied to every connected controller (the DLL treats the PC as one player, like the overlay does).
- Button check only in the lobby, as asked. It closes when a match starts; nothing of it shows in the fight.
- Trigger threshold: XInput's own (30 of 255) in the DLL, half pressed in the Button check.

## Not checked yet (needs the owner's PC)
- The DLL change compiled and run on Windows (`hook\build.bat`, then the game): the bit layout for shortcut buttons (that
  the game itself sends 0x3 for A+B) and the left stick switch in a real fight.
