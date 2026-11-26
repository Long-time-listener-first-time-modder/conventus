# Pre-alpha Installer + Client Logger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A one-click setup .exe for pre-alpha testers (launcher + UE4SS + mod + server address, clean uninstall), a
mod-only session logger with a Send report button, a client version gate, and the files/steps to host the lobby
server on a rented VPS.

**Architecture:** Node pieces first (config, session log, report collection on the bridge; report endpoint and version
gate on the server), all unit tested. Then packaging: a PowerShell build script stages a self-contained tree (bundled
`node.exe`, a tiny no-console starter exe, launcher, UE4SS with player settings, mod), and an Inno Setup script turns
it into `SC6Netplay-Setup-<version>.exe`. Server hosting = systemd unit + Caddy (HTTPS/WSS) + a copy-paste doc.

**Tech Stack:** Node (ESM, `node --test`, no new npm deps), MSVC `cl` (as `hook/build.bat`), PowerShell, Inno Setup 6.

**Spec:** `docs/superpowers/specs/2026-11-26-pre-alpha-installer-design.md`

## Global Constraints
- No npm dependencies added. Report bundles are gzipped JSON (`.json.gz`), not zip (Node has gzip built in; decided here).
- Version string: `0.1.0-prealpha` (one constant, `VERSION` in `bridge/src/config.js`, stamped by the build script).
- Install dir `%LOCALAPPDATA%\SC6Netplay`; logs in `%LOCALAPPDATA%\SC6Netplay\logs`; keep the last 10 session logs.
- Report limits: 2 MB body, 10 reports per player per UTC day, session token required.
- Logger reads only: launcher session logs, `<modDir>\sc6hook.log`, `[SC6Probe]` + error lines of `<ue4ss>\UE4SS.log`.
  Windows user name in paths → `%USERNAME%`. Never send without the player's click.
- Never overwrite a file in the game folder without a backup in `<install dir>\backup\`; uninstall restores it.
- UE4SS player settings: `ConsoleEnabled = 0`, `GuiConsoleEnabled = 0`, `GuiConsoleVisible = 0`.
- Downloads (Inno Setup, Node runtime) only with the user's OK, asked when the task needs them.
- Commit on branch `ranked-mode` (worktree `G:\17 Claude Code\sc6-netplay-ranked`); never push.

## Review Focus
1. A tester's Windows user name contains regex characters or appears in mixed case in paths → still redacted (Task 3 test).
2. UE4SS.log of several MB → only our lines kept, report stays under 2 MB (Task 3 test: 5 MB input).
3. Old client with no `version` field logs in → gated as outdated, not crashing (Task 5 test).
4. Report POST with a bad/expired token or oversized body → 401/413, nothing written (Task 4 tests).
5. Game folder already has a different `dwmapi.dll` → installer asks, backs up, uninstall restores byte-identical (Task 8 manual check with hashes).

---

### Task 1: Launcher config + version

**Files:** Create `bridge/src/config.js`; Modify `bridge/src/launcher.js` (lobbyUrl), `bridge/src/agent.js` (`/config.json`
adds `version`), `ui/app.js` (send `version` with register/login/resume; default server from config `lobby`);
Test `bridge/test/config.test.js`

**Interfaces:** Produces `VERSION: string`; `loadConfig(dir: string, env = process.env): { lobby: string, version: string }`
— reads `<dir>/config.json` if present; `SC6_LOBBY` env wins; default lobby `ws://localhost:7460/ws`.

- [ ] Step 1: tests `config.json lobby is used`, `SC6_LOBBY overrides config.json`, `missing or broken config.json -> defaults`
  (temp dirs; broken = `{not json`).
- [ ] Step 2: `cd bridge && node --test test/config.test.js` → FAIL (module missing).
- [ ] Step 3: implement; launcher uses `loadConfig(ROOT).lobby`; agent `/config.json` gains `version: VERSION`; UI keeps
  `CONFIG.version` and adds `version` to `register`/`login`/`resume` messages.
- [ ] Step 4: test → PASS; `npm test` (bridge) → all PASS.
- [ ] Step 5: commit `feat(launcher): config.json with lobby address and version`.

### Task 2: Session log file

**Files:** Create `bridge/src/logfile.js`; Modify `bridge/src/launcher.js` (agent `log` also writes the session log);
Test `bridge/test/logfile.test.js`

**Interfaces:** Produces `openSessionLog(dir: string, now = new Date()): { write(line: string): void, path: string }` —
file `launcher-YYYYMMDD-HHMMSS.log`, each line prefixed `[HH:MM:SS.mmm] `; on open deletes oldest so ≤ 10 remain;
`listSessionLogs(dir): string[]` newest first.

- [ ] Step 1: tests `writes timestamped lines`, `keeps only the 10 newest logs` (create 12 then open → 10 left, oldest gone).
- [ ] Step 2: run → FAIL. Step 3: implement (sync appends; logging must never throw). Step 4: run → PASS.
- [ ] Step 5: commit `feat(launcher): per-session log file`.

### Task 3: Report collection + redaction

**Files:** Create `bridge/src/report.js`; Test `bridge/test/report.test.js`

**Interfaces:** Produces
- `redact(text: string, userName: string): string` — case-insensitive literal replace of `userName` in paths
  (`\Users\<name>\`, `/Users/<name>/`) → `%USERNAME%`; also removes `token=<...>` / `"token":"..."` values.
- `ue4ssLines(text: string): string` — keeps lines containing `[SC6Probe]`, `Error`, `Fatal`, `crash` (case-insensitive).
- `collectReport({ logsDir, modDir, ue4ssLogPath, versions, sys, note, playerId, userName }): { files: {name,text}[], meta }`
  — last 2 session logs, `sc6hook.log` (last 512 KB), filtered UE4SS log (last 512 KB of kept lines); every text redacted;
  `meta = { versions, sys, note, playerId, created }`.
- `systemInfo(): Promise<{ windows: string, gpus: string[] }>` — `os.release()` + `Get-CimInstance Win32_VideoController` names.

- [ ] Step 1: tests `redacts the user name in any case and regex-special names` (`'A.n+dy'` in `C:\Users\a.N+dy\x`),
  `drops tokens`, `ue4ssLines keeps only our and error lines`, `5 MB UE4SS log -> report text under 1.5 MB total`,
  `only files from the three sources are included` (decoy file in modDir not included).
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run → PASS.
- [ ] Step 5: commit `feat(launcher): mod-only report collection with redaction`.

### Task 4: Server report endpoint

**Files:** Create `server/src/reports.js`; Modify `server/src/index.js` (route `POST /report`), `server/src/accounts.js`
(`playerForToken(token): string|null`); Test `server/test/reports.test.js`

**Interfaces:** Produces `handleReport(req, res, { accounts, dir, now = Date.now }): void` — body = gzipped JSON
`{ meta, files }`, header `Authorization: Bearer <token>`; writes `<dir>/<YYYYMMDD>-<playerId>-<6 hex>.json.gz`; replies
`201 {id}`; `401` bad token, `413` > 2 MB, `429` 11th report that UTC day, `400` not gzip/JSON.

- [ ] Step 1: tests (real `http.createServer` on port 0 + `fetch`): `stores a valid report`, `401 without/with bad token`,
  `413 over 2 MB, nothing written`, `429 on the 11th report of the day, next day OK`, `400 on garbage`.
- [ ] Step 2: run → FAIL. Step 3: implement (data dir `SC6_REPORTS` env, default `<data dir>/reports`). Step 4: `npm test` → PASS.
- [ ] Step 5: commit `feat(server): POST /report for tester reports`.

### Task 5: Client version gate

**Files:** Modify `server/src/hub.js` (`_authed` path for register/login/resume); Test `server/test/hub.test.js`

**Interfaces:** Hub option `minVersion` (env `SC6_MIN_VERSION`, default none = gate off) and `downloadUrl`
(`SC6_DOWNLOAD_URL`). Older or missing `version` → `error { code: 'outdated', url, message: 'A newer pre-alpha build is out.' }`
and no login. `compareVersions(a, b): -1|0|1` on the numeric `x.y.z` part (suffix ignored), exported from `hub.js`.

- [ ] Step 1: tests `gate off: any client logs in`, `gate on: 0.0.9 and missing version rejected with url`,
  `gate on: 0.1.0-prealpha accepted`, `compareVersions('0.10.0','0.9.9') === 1`.
- [ ] Step 2: run → FAIL. Step 3: implement; UI shows the message with the link on `outdated`. Step 4: `npm test` → PASS.
- [ ] Step 5: commit `feat: minimum client version for pre-alpha builds`.

### Task 6: Send report (bridge upload + UI)

**Files:** Modify `bridge/src/agent.js` (UI msg `{ t: 'report', note, playerId, token }` → collect, gzip, POST to the
lobby's http(s) origin `/report`; replies `{ t: 'report', ok, id?, error? }`; `{ t: 'report-preview' }` → file list + sizes),
`ui/index.html` + `ui/app.js` (Options: "Send report" button → dialog: list of what is sent, note field, Send/Cancel;
after `match.result` with reason `forfeit`/`no_contest`/`disputed` or a bridge `error` during a match, one toast-button
"Something went wrong — send a report?"); Test `bridge/test/report.test.js` (agent part)

**Interfaces:** Consumes Tasks 2–4. Lobby http origin = `lobby` with `ws`→`http`, `wss`→`https`, path dropped.

- [ ] Step 1: test `agent uploads a report to the lobby's /report with the token` (local http server records the request:
  gzip body decodes to `{meta, files}`, header `Bearer tok`), `upload failure answers ok:false with the error`.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: bridge `npm test` → PASS.
- [ ] Step 5: browser check against a local server (`SC6_NO_GAME=1` launcher + local hub): dialog lists the files, Send
  stores a `.json.gz` under the server's reports dir, decoded content has no user name. Screenshot `_lab/report_dialog.png`.
- [ ] Step 6: commit `feat: Send report button`.

### Task 7: Starter exe + staging build

**Files:** Create `installer/starter.c`, `installer/build.ps1`, `installer/ue4ss-settings-player.ini` (copy of the
working settings with the Global Constraints values); Output `installer/out/stage/` (git-ignored)

**Interfaces:** Produces staged tree:
```
stage\app\  SC6Netplay.exe  node\node.exe  bridge\src  bridge\node_modules\ws  ui\  server\src\roster.js
           game\ue4ss\SC6NetplayProbe\direct_versus.json  config.json  version.txt
stage\game\ dwmapi.dll  ue4ss\(UE4SS.dll, UE4SS-settings.ini, LICENSE, Mods\mods.txt, Mods\SC6NetplayProbe\{Scripts, sc6hook.dll, direct_versus.json, enabled.txt if used})
```
`SC6Netplay.exe`: WinMain, `CreateProcessW("<exe dir>\node\node.exe", "bridge\src\launcher.js")` with
`CREATE_NO_WINDOW`, cwd = exe dir; exits after spawn. `build.ps1 -Lobby <wss url> [-NodeExe <path>]` builds the starter
with `cl` (vcvars as `hook/build.bat`), copies `node.exe` (from `-NodeExe` or the build PC's installed Node — ask before
any download), takes UE4SS files from the build PC's game folder, writes `config.json` (`lobby`) and `version.txt`.

- [ ] Step 1: run `installer\build.ps1 -Lobby ws://<LAN-IP>:7460/ws` → stage tree as above (list it).
- [ ] Step 2: verify: `stage\app\SC6Netplay.exe` with `SC6_NO_GAME=1` starts the launcher without a console window,
  `http://127.0.0.1:7462/config.json` shows the lobby + version; then stop it.
- [ ] Step 3: commit `build: staged pre-alpha tree with no-console starter`.

### Task 8: Inno Setup installer

**Files:** Create `installer/sc6netplay.iss`; Modify `installer/build.ps1` (calls `ISCC.exe` → `installer/out/SC6Netplay-Setup-<version>.exe`)

Decisions the script must implement:
- `PrivilegesRequired=lowest`, `PrivilegesRequiredOverridesAllowed=dialog`; app files → `{localappdata}\SC6Netplay\app`.
- Game folder: registry `HKCU\Software\Valve\Steam\SteamPath` → `steamapps\libraryfolders.vdf` (each `"path"`), first
  with `steamapps\appmanifest_544750.acf` → `<lib>\steamapps\common\SoulcaliburVI\SoulcaliburVI\Binaries\Win64`; else a
  folder page, Next disabled until `SoulcaliburVI.exe` is in it. Not writable → message "Run setup as administrator".
- Before copying into the game folder: each existing file it would replace → `{localappdata}\SC6Netplay\backup\` (same
  relative path), list stored in `backup\manifest.txt`; a `dwmapi.dll` whose size differs from ours → ask
  "Another mod loader is installed. Replace it (a backup is kept)?" No = cancel setup.
- Uninstall: delete installed game files, restore everything in `manifest.txt`, delete app dir (keeps `logs\` only if
  the user ticks "keep logs").
- Warnings page (only if something found): game running; Edge/Chrome `HardwareAccelerationModeEnabled = 0` policy;
  display adapter `DriverDesc` containing "Virtual" under `HKLM\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\*`.
- Shortcuts: Start menu + desktop "SC6 Netplay" → `app\SC6Netplay.exe`; Finish page "Start SC6 Netplay" checked.

- [ ] Step 1: ask the user to OK downloading Inno Setup 6 (jrsoftware.org, ~6 MB); install it.
- [ ] Step 2: `installer\build.ps1 -Lobby ws://<LAN-IP>:7460/ws` → setup exe produced.
- [ ] Step 3: on this PC: hash the game folder's `dwmapi.dll` + `ue4ss\` tree; run setup; launcher starts, game loads the mod
  (UE4SS.log has `[SC6Probe]`); uninstall; hashes equal the "before" hashes (Review Focus 5). Record in `MODLOG.md`.
- [ ] Step 4: commit `build: Inno Setup pre-alpha installer`.

### Task 9: Server hosting files + guide

**Files:** Create `deploy/sc6netplay.service` (systemd: `User=sc6`, `WorkingDirectory=/opt/sc6netplay/server`,
`ExecStart=/usr/bin/node src/index.js`, env `SC6_DATA=/var/lib/sc6netplay/accounts.json`, `SC6_REPORTS=/var/lib/sc6netplay/reports`,
`SC6_MIN_VERSION`, `SC6_DOWNLOAD_URL`, `Restart=always`), `deploy/Caddyfile` (`<domain> { reverse_proxy 127.0.0.1:7460 }`),
`docs/server-setup.md` (Ubuntu 24.04: create VPS, DNS A record, `ufw allow 22,80,443/tcp` + `7461/udp`, Node LTS from
NodeSource, copy `server/`, `npm ci --omit=dev`, install unit, install Caddy, check `https://<domain>/health`).

- [ ] Step 1: write the files; `systemd-analyze verify` is not available on Windows → check by reading; `node server/src/index.js`
  with the unit's env vars locally → `/health` OK.
- [ ] Step 2: commit `docs: rented server setup`.

### Task 10: Two-PC test through the installer

- [ ] Step 1: build setup with `-Lobby` = the rented server (once the user has it) or `ws://<LAN-IP>:7460/ws` (lobby on this PC,
  firewall rule for 7460/tcp + 7461/udp asked first).
- [ ] Step 2: user installs on the second PC; both PCs: ranked search → Training → offer overlay → accept → rated match →
  promotion line; one Send report from the second PC arrives on the server.
- [ ] Step 3: `MODLOG.md` entry with times, screenshots, report id. Commit `docs: first two-PC ranked test via installer`.
