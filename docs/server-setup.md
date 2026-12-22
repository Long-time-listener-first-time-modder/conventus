# Hosting a Conventus (SC6 Netplay) lobby server

The lobby server handles logins, chat, lobbies, casual / ranked / tournament matchmaking, ratings, the UDP introduction
between two PCs, spectator relays and tester reports. Fights go PC to PC, so the smallest machine is enough. It never
talks to Bandai Namco's servers.

The server is one program, `conventus-server` (Windows `.exe` or Linux binary). It needs nothing else installed: the
launcher web UI is built in, and accounts are kept in one JSON file.

## Quick start (any PC)

> Ready-made archives are under **Assets** on the [Releases](https://github.com/Long-time-listener-first-time-modder/conventus/releases)
> page. A release without them has no server changes: use the newest one that has them. To build it yourself, see
> [Building it yourself](#building-it-yourself) or the README's
> [step-by-step instructions for an Ubuntu VPS](../README.md#set-up-your-own-server-step-by-step).

1. Download `conventus-server-<version>-windows-x64.zip` or `...-linux-x64.tar.gz` and unpack it anywhere.
2. Run it: `conventus-server.exe` (Windows) or `./conventus-server` (Linux). It prints
   `SC6 Netplay server  http://localhost:7460  ws:/ws  udp:7461`.
3. Open these ports to the internet (router port forward and/or firewall):
   - **7460 TCP**: logins, lobbies, matchmaking (WebSocket `/ws`), `/health`, `/report`, and for public tournaments `/tournament/<id>` (bracket JSON), `/tournament/<id>/live` (live results) and `/tn-icon/<id>` (big tournaments' icons)
   - **7461 UDP**: the introduction between two players' PCs (and spectator relay)
4. Check it: `http://<your-ip>:7460/health` answers `{"ok":true,"online":0}`.
5. Build the launcher setup for your server (from the repository, on Windows):
   `.\installer\build.ps1 -Lobby ws://<your-ip-or-name>:7460/ws`. Players can also type the address in the
   launcher's Options.

Stop it with Ctrl+C (or `systemctl stop`): it saves the accounts file before it exits.

## Settings

Every setting can be given as a command-line flag, an environment variable, or a line in `conventus-server.toml` next
to the program (copy `conventus-server.example.toml`). Flags win over environment variables, which win over the file.

| Flag | Environment | Default | |
|---|---|---|---|
| `--port` | `SC6_PORT` | 7460 | TCP port (HTTP + WebSocket `/ws`) |
| `--udp-port` | `SC6_UDP_PORT` | 7461 | UDP rendezvous port. The launcher uses 7461, so keep it unless you know why. |
| `--bind` | `SC6_BIND` | 0.0.0.0 | address for HTTP + WebSocket (`127.0.0.1` behind a reverse proxy) |
| `--udp-bind` | `SC6_UDP_BIND` | the `--bind` address | address for the UDP rendezvous (keep it public: `0.0.0.0`) |
| `--data` | `SC6_DATA` | `data/accounts.json` next to the program | every account, rating and session |
| `--reports` | `SC6_REPORTS` | `reports/` next to the accounts file | tester reports (`POST /report`) |
| `--min-version` | `SC6_MIN_VERSION` | (any) | launchers older than this are turned away... |
| `--download-url` | `SC6_DOWNLOAD_URL` | | ...and sent here |
| `--offer-ms` | `SC6_OFFER_MS` | 15000 | how long a ranked match offer waits for both players |
| `--ui` | `SC6_UI` | built in | serve the launcher UI from a folder instead |
| `--portraits` | `SC6_PORTRAITS` | | folder of portrait images for `/portraits/` |
| `--config` | `SC6_CONFIG` | `conventus-server.toml` next to the program | settings file |

`conventus-server --help` prints the same list.

## The accounts file

`accounts.json` is the same format the old Node.js server used, so an existing file can be copied in as it is:
logins, ratings, ranks, titles and sessions all carry over. It is written atomically (a temp file, then a rename), at
once for new accounts and within about a second for other changes. **Back it up** now and then: it is everything.

## Secure connections (wss://) with a reverse proxy

The server speaks plain `ws://`. For `wss://`, put Caddy or nginx in front of TCP 7460. UDP 7461 does not go through
the proxy: forward / open it directly.

Caddy (`/etc/caddy/Caddyfile`, gets a certificate by itself; also in `deploy/Caddyfile`):

```
sc6.example.org {
    reverse_proxy 127.0.0.1:7460
}
```

nginx:

```
server {
    listen 443 ssl;
    server_name sc6.example.org;
    ssl_certificate     /etc/letsencrypt/live/sc6.example.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sc6.example.org/privkey.pem;
    client_max_body_size 3m;                      # tester reports are up to 2 MB
    location / {
        proxy_pass http://127.0.0.1:7460;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
    }
}
```

Then build the setup with `-Lobby wss://sc6.example.org/ws`. The UDP introduction uses the same host name on port
7461.

## Linux VPS (systemd)

A small VPS is plenty (Hetzner CX22, DigitalOcean 1 vCPU / 1 GB, Ubuntu 24.04). Point a DNS name at its IPv4.

```bash
ssh root@<server-ip>
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 7461/udp && ufw --force enable
adduser --system --group --home /opt/sc6netplay sc6
mkdir -p /opt/sc6netplay /var/lib/sc6netplay && chown sc6:sc6 /var/lib/sc6netplay
tar -xzf conventus-server-<version>-linux-x64.tar.gz -C /opt/sc6netplay --strip-components=1
cp /opt/sc6netplay/sc6netplay.service /etc/systemd/system/
nano /etc/systemd/system/sc6netplay.service      # SC6_MIN_VERSION / SC6_DOWNLOAD_URL
systemctl daemon-reload && systemctl enable --now sc6netplay
apt -y install caddy && nano /etc/caddy/Caddyfile && systemctl reload caddy   # wss://, see above
curl https://sc6.example.org/health
```

(Copy the tarball up with `scp conventus-server-*.tar.gz root@<server-ip>:` first. Cloud firewalls in the provider's
panel need the same ports.)

- Logs: `journalctl -u sc6netplay -f`
- Update: unpack the new tarball over `/opt/sc6netplay`, then `systemctl restart sc6netplay`.
- Tester reports: `/var/lib/sc6netplay/reports/<date>-<player>-<id>.json.gz`. On your own PC, in the project folder,
  `node tools/reports.js --server root@<server-ip>` copies the new ones over SSH and makes a fix list from them:
  `reports/summary.html`, and one brief per problem in `reports/fixes/`. The server is remembered. Mark progress with
  `node tools/reports.js --status <id> fixing`, then `--status <id> fixed <version>`; if a problem shows up again in that
  version or later, it is listed first as "came back". Keep the `reports/` folder private: it holds players' logs.

## Windows

Run `conventus-server.exe` in a terminal, or as a service with [NSSM](https://nssm.cc):
`nssm install Conventus C:\conventus\conventus-server.exe`, then `nssm start Conventus`. Windows Firewall asks to allow
it the first time; allow it on the networks players come from, or add rules for TCP 7460 and UDP 7461.

## Docker

```bash
docker build -t conventus-server -f rust-server/Dockerfile .      # from the repository root
docker run -d --name conventus -p 7460:7460/tcp -p 7461:7461/udp -v conventus-data:/data conventus-server
```

The accounts file is `/data/accounts.json` in the volume.

## Building it yourself

Needs [Rust](https://rustup.rs). From the repository:

```bash
cd rust-server
cargo build --release -p conventus-server        # rust-server/target/release/conventus-server(.exe)
```

`rust-server/release.ps1` builds the release archives (Windows, and Linux when `cargo-zigbuild` or Docker is
available).
