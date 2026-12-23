# Pre-alpha installer + client logger - design

Date: 2026-11-26.

## Why
Pre-alpha testers on other PCs need to get from "download" to "in a match" with as few steps as possible, without
Node, git or manual file copying. When something breaks on their PC, you need the mod's logs from that PC, collected in
a way that is as little invasive as possible and that testers can trust.

## Goals
1. **One setup .exe** (Inno Setup). Tester steps: download → run → (SmartScreen: More info → Run anyway, once) → Next →
   Finish → launcher opens. Nothing else to install.
2. It installs: the **launcher** (bridge + ui + roster + `ws`, with its own Node runtime), **UE4SS** into the game
   folder, the **mod** (`Mods\SC6NetplayProbe`: Lua scripts, `sc6hook.dll`, `direct_versus.json`) plus its entry in
   UE4SS's mod list, and the **lobby server address** (the rented server).
3. **Clean uninstall** (Windows Apps list): removes everything it installed and restores any file it replaced, so the
   game is back to normal.
4. **Client logger** + **Send report** button in the launcher; after a failed or disconnected match the launcher offers
   it once. Nothing leaves the PC without that click.
5. Install-time checks with plain warnings: existing UE4SS / other `dwmapi.dll` in the game folder (ask, back up),
   virtual display adapters, Edge/Chrome policies that turn off hardware acceleration (saved user note).
6. **Lobby server on a rented Linux server** (~$5-6/month), with written setup steps.

## Non-goals
- Auto-update (testers run the newer setup over the old one; it upgrades in place).
- Code signing, Steam distribution, Steam networking.
- Automatic log upload, crash dumps of the game process, telemetry of any kind.

## Anti-goals (a failure even if it "works")
- The game left broken after uninstall, or another mod's files overwritten without asking.
- The logger reading or sending anything outside the mod's own files, or sending without a click.
- Passwords sent over the internet unencrypted.

## Constraints / facts
- UE4SS is loaded through `dwmapi.dll` next to `SoulcaliburVI.exe`, with `ue4ss\` (UE4SS.dll, settings, Mods). The
  build in use here is tuned for SC6's UE 4.17; the installer bundles exactly this build (MIT license, LICENSE shipped)
  with **settings for players**: console and GUI console off (they were the cause of a focus bug, MODLOG ~1041).
- ReShade's `dxgi.dll` may be present: leave it alone.
- The game folder can be under Program Files (needs admin to write) or another Steam library (often doesn't).
- The launcher already finds the mod folder (`findModDir`) and takes the lobby address from `SC6_LOBBY`.
- The launcher opens in Edge app mode; Edge ships with Windows 10/11.
- Ranked mode is on branch `ranked-mode` (not merged). The installer packs whatever the build is run from.

## Approaches (chosen with the user)
| Approach | Trade-off |
|---|---|
| **A. One setup .exe, Inno Setup (chosen)** | Fewest steps, real uninstaller, Start menu + desktop shortcut. Needs Inno Setup on the build PC (free download, ask first). |
| B. Zip + install script | Nothing to build with, but Windows script blocking and no clean uninstall. |
| C. Portable zip, launcher sets itself up | No installer tool, but unzip-somewhere step and manual uninstall. |

Server: **rented server (chosen)** over your home PC (port forwarding, PC always on) and Steam servers (need an app ID
that isn't Bandai Namco's, and can't hold ranked data). Logs: **Send report button (chosen)** over automatic opt-in
upload and local-only.

## Design

### Installer
- Install dir `%LOCALAPPDATA%\SC6Netplay` (no admin) for the launcher; admin is requested only when the game folder is
  not writable (my call).
- Finds the game: Steam install path from the registry → `steamapps\libraryfolders.vdf` → the library with
  `steamapps\appmanifest_544750.acf` → `common\SoulcaliburVI\SoulcaliburVI\Binaries\Win64`. Not found → the tester
  picks the folder (wizard page, checked for `SoulcaliburVI.exe`).
- Game folder files: `dwmapi.dll`, `ue4ss\` (UE4SS.dll, UE4SS-settings.ini, LICENSE, Mods\mods.txt with our mod
  enabled, Mods\SC6NetplayProbe\...). Any file it would replace is backed up to `<install dir>\backup\` first and
  restored on uninstall. An existing different UE4SS: the wizard says so and asks (replace with backup / cancel).
- Writes `<install dir>\config.json`: `{ "lobby": "wss://<server>/ws", "rendezvous": { "host": "<server>", "port": 7461 },
  "version": "0.1.0-prealpha" }`; the launcher reads it (env vars still override, for development).
- Launcher start: a small `SC6Netplay.exe` (Node single-executable build of the launcher, so no console window and no
  separate node.exe) - builder may fall back to bundled `node.exe` + a no-console starter if the single-exe build
  doesn't work with the launcher's ESM; my call either way, the tester never sees the difference.
- Checks (warning page, never blocking): virtual display adapters; `HardwareAccelerationModeEnabled = 0` under
  HKLM\SOFTWARE\Policies\Microsoft\Edge and \Google\Chrome; game running during install (asks to close it).
- Finish page: "Start SC6 Netplay" checked.

### Version check
- The launcher sends its version on login; the server has a minimum version and answers an older client with "A newer
  pre-alpha build is out: <link>" instead of logging in (my call: keeps every tester on a build you can read logs for).

### Client logger
- The launcher writes its own log to `%LOCALAPPDATA%\SC6Netplay\logs\launcher-<date>-<n>.log` (one per session, keep
  the last 10). What it logs is what the bridge already logs (game state, link, ping, overlay, match events).
- **Send report** (Options screen, and offered once after a failed / disconnected / disputed match): shows the list of
  what will be sent and a note field, then uploads one zip:
  - launcher log of the current and previous session;
  - `sc6hook.log`; from UE4SS.log only lines from our mod (`[SC6Probe]`) and UE4SS errors/crash lines;
  - versions (launcher, mod, UE4SS, game exe file version), Windows version, GPU name(s), connection type;
  - player ID, recent match IDs (from the logs), tester note.
  - Redaction before zipping: the Windows user name in paths becomes `%USERNAME%`; session tokens and passwords never
    appear (the bridge never logs them; checked by a test).
- Server: `POST /report` (session token required, max 2 MB, max 10 reports per player per day), stored as
  `data/reports/<date>-<playerId>-<id>.zip`; a `reports` list readable only from the server console.

### Server hosting
- Rented Linux VPS (Hetzner CX22 / DigitalOcean basic). Node LTS, the server as a systemd service, firewall open on
  443/tcp and 7461/udp. **Caddy** in front for HTTPS/WSS with an automatic certificate (needs a domain name: a cheap
  domain or a free DuckDNS name) so logins are encrypted.
- `docs/server-setup.md`: copy-paste steps. You create the account and pay; I never handle that.

## Left to the builder
- Exact Inno Setup script layout, wizard wording, icons.
- Single-exe vs bundled node.exe for the launcher (above).
- How the version number is stamped at build time.
