# Player reports -> fix list: design (2026-12-16)

**Why:** reports are stored one by one and nothing sums them up. The owner wants them turned into fixes quickly.
Approved in chat 2026-12-16: logging improvements first, then the tool. No fix is made or released without the owner's go.

## Approaches
1. **A command on the owner's PC (chosen).** Nothing new on the server; needs SSH to it.
2. A page on the server. Viewable anywhere, but needs a protected admin page and a server update.

## Part 1 - logging (launcher + DLL)
- **Failed connection:** logged with the reason (the lobby never introduced the other PC / it did not answer). Until now
  it was only shown on screen.
- **Crashes:** `game-crashes.txt` in the report: the last 10 crash/hang records Windows kept for SoulcaliburVI.exe within
  14 days (time, module, module version, exception code, offset; no paths). No crash handler goes into the game. A
  launcher that loses the game without such a record means "closed, not crashed".
- **`sc6hook.log`:** lines carry the date. The session line and the first line of `sc6hook_sums.txt` carry the match id
  (`mid=` in the control file; a rematch has its own id, the same on both PCs). Idle `stats: calls` lines are left out
  of the report, so its 512 KB cover more play.
- **Privacy:** IPv4 addresses become `[ip]` / `[lan-ip]` before sending (127.x stays). The dialog and README name the
  crash records.
- **meta:** `netcode`, and `tz` (minutes from UTC; the logs are in local time).

## Part 2 - the tool: `node tools/reports.js`
- `--server user@host` (remembered): lists the server's report folder over SSH, copies the new ones to `reports/raw`
  (git-ignored). Without a server it works on what is there. `--from <dir>` adds a folder.
- **Detects:** crash, hang, desync, dropped match (by reason), failed connection, game closed mid-match, created fighter
  not built, rematch restart failed, rollback session failed, mod version mismatch. An opponent or player who chose to
  leave is not a problem. Reports with none of these are listed with their notes.
- **Desync** = the two players' checksum files for the same match id differ. "lost desync" from the DLL is a failed
  snapshot load, and is named so.
- **Counts once** per match (or crash record), however many reports contain it. Players are counted separately.
- **Order:** came back, then severity, then players, then occurrences; fixed problems last.
- **Output:** `reports/summary.html` and one `reports/fixes/<id>.md` per problem: what happened, who and which versions,
  log lines before it, code that writes those lines, what affected players share compared with everyone, how to try to
  reproduce it, what is unknown.
- **Tracking:** `--status <id> new|fixing|fixed [version]` in `reports/status.json`. A report from that version or later
  with the same problem shows it as "came back".
- Reports are written by players' PCs: their text is escaped, size-limited, and marked as data in the briefs.

## Limits
Reports come only from players who press Send: counts are what was reported, not how often it happens. A desync needs
both players' reports, from launchers with Part 1.
