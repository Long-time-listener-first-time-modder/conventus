# Tools

Scripts for testing and maintaining Conventus. Each one explains its options in its first lines. None is needed to play.

## Safe anywhere: no real game, nothing online
| Script | Use |
|---|---|
| `layout_check.js` | Opens every launcher screen at 11 window sizes and reports overlaps, controls off the window and page scrolling. Run it after any change in `ui/` |
| `bots.js` | Players for a local lobby: chat, queue, tournaments, fake matches |
| `vs_demo.js` | The challenger and VS screens with any fighters |
| `netrelay.js` | Adds delay, jitter and loss between two hooks |
| `ggposums.py` | Compares the two sides' checksums after a match (finds a desync) |
| `luacheck_strings.py` | Quick check of the Lua mod before copying it into the game |
| `make_packs_list.js` | Writes `packs.json` and the pictures for the launcher's Downloads window from a folder of packs |
| `make_theme_template.js` | Rewrites `docs/theme-template/` from the launcher's theme values |

## Start or use the real game
| Script | Use |
|---|---|
| `two_launchers.js` | A whole match on one PC: your launcher and game against a simulated second one |
| `autorun.py` | Starts the game, drives its menus, takes window pictures (the other game scripts build on it) |
| `boot_test.js`, `training_test.js`, `training_to_match_test.js` | First start, Practice, Practice to match |
| `rematch_test.py`, `rematch_ggpo_test.py`, `restart_check.py` | Rematches and restarts in place |
| `interp_run.py` | Frame interpolation: probe, extra pictures, blending, the proof that the fight is unchanged |
| `interp_run_test.py` | Checks that script's judge on made-up logs; starts no game |
| `keys.py`, `keys_check.py` | Keyboard to the in-game overlay |
| `fakepeer.js` | A scripted opponent for the hook alone |
| `focus_probe.py`, `cover_probe.py`, `game_onscreen.py`, `grid_map.py`, `hud_dump.js` | Which window is in front, the fighter grid, the fight HUD's files |
| `crashwatch.py`, `minidump_fault.py` | Notice a crash, and find the module it was in |

## For the owner of a lobby server
| Script | Use |
|---|---|
| `reports.js` (with `triage/`) | Gets player reports and groups them into a fix list |
| `avatar.js` | Removes or allows a player's picture |
| `crowd.js`, `clean_live_bots.py` | Load test of a live server, and the clean-up after it |

## Folders
| Folder | What |
|---|---|
| `art/` | Generators for the launcher's own drawings (moon, stage shapes, pad icons, rank pictures, profile themes) |
| `research/` | Reverse-engineering scripts: how the game stores inputs, scores and state |
| `triage/` | The parts of `reports.js` |
