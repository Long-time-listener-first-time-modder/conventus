# Character creator menu item: design (project 3)

Approved by the user 2026-11-27.

## Intent
The launcher's main menu item **Character creator** (now disabled, "Coming soon") opens SOULCALIBUR VI's own Character
Creation by a scene switch, so players can make and edit fighters without seeing the game's menus.

## Goals
- Pressing Character creator brings the game window forward in the game's Character Creation (scene `creation`,
  `CreationScene_C`); the player uses it with their controller.
- When the player leaves Creation back to the game's main menu, the game window hides again and the launcher returns.
- Launcher shows a themed panel while Creation is open ("Character Creation open — return to the game's main menu to
  come back").

## Non-goals
- Created characters in online matches (project 4).
- Any launcher-side editor.

## Anti-goals
- Never touch official online scenes. No visible game menus beyond Creation itself.

## Constraints
- Launcher theme rule: crimson moon, white lettering with gold outline/glow, gold-cornered panels, controller directions
  match the screen.
- Base branch: `master`.

## Approaches
1. **Copy the Practice flow (picked).** Practice already opens Training: UI message → bridge `openTraining()` writes
   `sc6probe_training.txt` → mod (`main.lua`) native `ChangeScene("training")` from the main menu via
   `sc6hook_direct_scene` → bridge tracks state `training` and ends when back on the main menu. The game flow data has
   `mainmenu --"creation"--> creation` and `creation --"mainmenu"--> mainmenu`, so the same path works with `creation`.
2. Launcher-side creator: rewrite of the game's editor. Rejected.
3. Start the game separately in normal mode: throws away the preloaded hidden game. Rejected.

## Design
- UI (`ui/index.html` + its JS): enable the button, new subtitle "Make and edit fighters in the game's own creator",
  sends `{t:'creation'}`; handles `{t:'creation', state:'open'|'ended'}` with the themed panel.
- Bridge (`bridge/src/agent.js`): `stateForScene` maps `CreationScene_C*` (and the creation test battle scene, if
  named differently) to `creation`; `openCreation()` mirrors `openTraining()` (request file `sc6probe_creation.txt`,
  timeout, window shown while open, `creation` open/ended messages).
- Mod (`main.lua`): reads `sc6probe_creation.txt` like the training request and calls `sc6hook_direct_scene("creation")`;
  done once a `CreationScene_C` scene is current.

## Left to the builder
- Whether to generalise the training code into one "open game mode" path or add a parallel one (prefer the smaller diff).
- The creation test-battle scene name (`creation_battle`) for state mapping, confirmed in the real game.

## Tests
- Bridge unit tests: scene → `creation` state; open/ended messages; request file written.
- Real game: launcher menu → Creation → back to main menu → launcher returns.
