# Tools

None of these is needed to play. Each script explains its options in its first lines. The test rigs (two launchers on one
PC, bots, scripts that drive the real game, reverse-engineering scripts) live in a repository of their own; where a comment
in the code names another `tools/...` script, it means one of those.

## For the owner of a lobby server
| Script | Use |
|---|---|
| `reports.js` (with `triage/`) | Gets player reports and groups them into a fix list |
| `avatar.js` | Removes or allows a player's picture |

## Generators
| Script | Use |
|---|---|
| `make_packs_list.js` | Writes `packs.json` and the pictures for the launcher's Downloads window from a folder of packs |
| `make_theme_template.js` | Rewrites `docs/theme-template/` from the launcher's theme values |
| `ears_index.py` | Rewrites the list of ear profiles in `ui/ears/` |
| `art/` | The launcher's own drawings (moon, stage shapes, pad icons, rank pictures, profile themes) |
