# Live lobby bots and crowd test (2026-12-17)

## Why
Find out how the live lobby (droplet) copes with many players doing different things at once, and get a spread of
real reports with different pings to try the report triage (`tools/reports.js`) on.

## Approaches
1. **Picked first:** `tools/bots.js` gains `--lobby-host`: full bots (bridge + fake game + scripted GGPO peer) from this PC.
2. A second cloud VM for the bots: more realistic addresses, costs money. Not now.
3. **Picked second:** `tools/crowd.js`: many light lobby-only clients (no bridge), a load test. No matches, no reports.
Then remove everything the bots made on the droplet.

## Decisions
- Bots connect through an SSH tunnel (plink `-L`, the user's key in Pageant), so the server sees loopback: no per-address
  limit on connections (16) or new accounts (5 an hour). Match rendezvous UDP goes straight to the droplet.
- Every bot account is named `bot_...`. Bots only fight bots: on the live lobby they never challenge a person, join only
  "Bot Cup" tournaments, never queue Casual (FIFO pairing could give a tester a bot), and decline any Ranked offer
  from a non-bot.
- Each bot has its own fake network (`SC6_NETSIM`, one-way delay / jitter / loss), from about 10 ms to 200 ms, so the
  reports show different pings. Each bot keeps its own log folder so a report holds only that bot's logs.
- After about 40 % of its matches a bot presses Send report (note names its network profile). Server limit: 10 a day each.
- No server change: ranked bot ratings live only on bot accounts, which are removed at the end.
- Removal: on the droplet, stop the service, take every `bot_` account (and its sessions, friend links) out of
  accounts.json, drop bot-only tournaments and the bots' reports, start the service. A backup is made first.
</content>
</invoke>
