# Contributing

Thanks for helping. Conventus (SC6 Netplay) is in alpha, so bug and desync reports are the most useful thing right now.

## Reporting a problem
- Use the launcher's **Send report** button right after the problem; it sends the mod's logs (with your Windows user
  name removed) to the lobby server. Nothing is sent without that click.
- Then open an issue with the **Bug report** or **Desync report** form and mention roughly when you sent the report.
- Never post passwords, and don't attach logs you haven't looked at.

## Changing the code
1. Read [docs/developer-notes.md](docs/developer-notes.md) for how the parts fit together, and
   [MODLOG.md](MODLOG.md) for what has already been tried.
2. For a larger feature, write a short design first in `docs/design/specs/` and open it as a draft PR or issue.
3. Keep tests passing:
   ```powershell
   cd server; npm test        # builds the Rust core (rust-server/) and runs the hub tests against it
   cd bridge; npm test
   node tools/layout_check.js   # launcher changes: nothing overlaps or runs off the screen at 11 window sizes
   ```
   For the hook, rebuild with `hook\build.bat` and run `python hook/run_lockstep_test.py` /
   `python hook/run_ggpo_test.py`.
4. Add an entry to `MODLOG.md` for anything checked in the real game (what you ran and what you saw).
5. Don't commit build output (`hook/out/` except `sc6hook.dll`), `_lab/` captures, or game files and assets.

## Ground rules
- Never touch the game's official online modes or Bandai Namco servers.
- No game files, extracted assets or portraits in the repository.
- By contributing you agree your work is released under the [GPL-3.0](LICENSE).
