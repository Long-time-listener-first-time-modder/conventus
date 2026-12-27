# Hosting a Conventus lobby server

The lobby server handles logins, chat, lobbies, casual / ranked / tournament matchmaking, ratings, the UDP introduction
between two PCs, spectator relays and tester reports. Fights go PC to PC, so the smallest machine is enough. It never
talks to Bandai Namco's servers.

- Trying it on your own PC or a LAN: [Quick start](#quick-start-any-pc)
- A server that stays online for everyone: [Set up a Linux server, step by step](#set-up-a-linux-server-step-by-step)
- Then: [Looking after your server](#looking-after-your-server) · [Settings](#settings) · [Secure connections](#secure-connections-wss-with-a-reverse-proxy) · [Windows](#windows) · [Docker](#docker)

The server is one program, `conventus-server` (Windows `.exe` or Linux binary). It needs nothing else installed: the
launcher web UI is built in, and accounts are kept in one JSON file.

## Quick start (any PC)

> Ready-made archives are under **Assets** on the [Releases](https://github.com/Long-time-listener-first-time-modder/conventus/releases)
> page. A release without them has no server changes: use the newest one that has them. To build it yourself, see
> [Building it yourself](#building-it-yourself) or the
> [steps for an Ubuntu server](#set-up-a-linux-server-step-by-step).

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

## Set up a Linux server, step by step

These steps are for a fresh **Ubuntu 24.04** server with a public IPv4 address, such as the smallest DigitalOcean
droplet (1 GB of memory). Any provider works. In the commands, replace `YOUR-SERVER-IP` with your server's IP address.

### 1. Log in to the server

New servers usually let you log in as `root` with the SSH key or password you chose when you made it.

- **Windows with PuTTY:** under **Session**, enter `YOUR-SERVER-IP` as the **Host Name** (port 22). If you use a key,
  pick your `.ppk` file under **Connection → SSH → Auth → Credentials**. Click **Open** and log in as `root`.
  In PuTTY, a right-click pastes.
- **Windows PowerShell, macOS or Linux:** `ssh root@YOUR-SERVER-IP`

Every command below runs as `root`. If you logged in as another user, run `sudo -i` first.

### 2. Add swap (servers with 2 GB of memory or less)

Building the server needs about 600 MB of memory. Swap is disk space the server can use as extra memory, so the build
can't run out on a small machine. Skip this step if `free -h` already shows a `Swap:` line with a size above zero.

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/99-swap.conf && sysctl -p /etc/sysctl.d/99-swap.conf
```

The second line keeps the swap after a reboot. The third tells Linux to use it only when memory runs low.
`free -h` now shows `Swap: 2.0Gi`.

### 3. Install the build tools and Rust

```bash
apt update && apt install -y build-essential git curl
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source ~/.cargo/env
```

`cargo --version` should now print a version number. (In a new login, `cargo` is found by itself.)

### 4. Download the code

```bash
cd ~ && git clone https://github.com/Long-time-listener-first-time-modder/conventus.git
```

### 5. Build the server

```bash
cd ~/conventus/rust-server && cargo build --release -p conventus-server -j 1
```

`-j 1` builds one piece at a time, which keeps the memory use low. On a 1 GB server it takes about 10 to 20 minutes and
ends with a line that starts with `Finished`. The program is now at `~/conventus/rust-server/target/release/conventus-server`.

### 6. Install it as a service

A service starts the server when the machine boots, keeps it running after you log out, and restarts it if it ever
crashes. The repository has a service file in [`deploy/sc6netplay.service`](../deploy/sc6netplay.service); these commands
install the server under its own user, with its data in `/var/lib/sc6netplay`:

```bash
adduser --system --group --home /opt/sc6netplay sc6
mkdir -p /opt/sc6netplay /var/lib/sc6netplay && chown sc6:sc6 /var/lib/sc6netplay
cp ~/conventus/rust-server/target/release/conventus-server /opt/sc6netplay/
cp ~/conventus/deploy/sc6netplay.service /etc/systemd/system/
sed -i 's/SC6_BIND=127.0.0.1/SC6_BIND=0.0.0.0/' /etc/systemd/system/sc6netplay.service
systemctl daemon-reload && systemctl enable --now sc6netplay
```

The `sed` line lets launchers connect straight to port 7460. The service file as it comes expects a secure `wss://`
proxy in front of the server, which needs a domain name; see [Secure connections](#secure-connections-wss-with-a-reverse-proxy)
below. To change other settings, such as the oldest launcher version the server accepts (`SC6_MIN_VERSION`), edit
the file with `nano /etc/systemd/system/sc6netplay.service`, then run
`systemctl daemon-reload && systemctl restart sc6netplay`. Every setting is listed in
[Settings](#settings).

### 7. Open the ports

```bash
ufw allow OpenSSH && ufw allow 7460/tcp && ufw allow 7461/udp && ufw --force enable
```

Keep `ufw allow OpenSSH` first: turning the firewall on without it would lock you out. If you also made a firewall
in your provider's dashboard (for example a DigitalOcean Cloud Firewall), open **TCP 7460** and **UDP 7461** there too.

### 8. Check that it's running

```bash
systemctl status sc6netplay
```

It should say `active (running)`. Press `q` to leave that screen. Then, on your own PC, open
`http://YOUR-SERVER-IP:7460/health` in a browser. It shows `{"ok":true,"online":0}`, where `online` is the number of
players connected.

### 9. Point your launcher at it

On the launcher's login screen, click **Server…**, enter `ws://YOUR-SERVER-IP:7460/ws` and click **Save**. The same
address is also under **Options → Advanced**. **Default** goes back to the address the launcher came with.

Both players in a match must use the same server, so give your friends the same address. To hand out a setup that
uses your server by default, build it with `.\installer\build.ps1 -Lobby ws://YOUR-SERVER-IP:7460/ws` (see
[Build from source](../README.md#build-from-source)), or edit `app\config.json` in an installed copy:
`{"lobby": "ws://YOUR-SERVER-IP:7460/ws"}`.

## Looking after your server

- **See what it's doing:** `journalctl -u sc6netplay -f` shows its log as it runs. `Ctrl+C` stops the log view, not
  the server.
- **Stop, start or restart it:** `systemctl stop sc6netplay`, `systemctl start sc6netplay`,
  `systemctl restart sc6netplay`. It saves the accounts file before it stops.
- **Update it** to the newest code. Stop it before copying the new program in, because Linux refuses to overwrite a
  program that is running (`Text file busy`). Accounts and settings are kept.

  ```bash
  cd ~/conventus && git pull
  cd rust-server && cargo build --release -p conventus-server -j 1
  systemctl stop sc6netplay
  cp target/release/conventus-server /opt/sc6netplay/
  systemctl start sc6netplay
  ```

- **Back it up:** everything the server saves is in `/var/lib/sc6netplay`: `accounts.json` (every login, rating and
  rank), `tournaments.json`, the `avatars` folder (players' pictures) and the `reports` folder (tester reports).
  On the server, `tar -czf ~/conventus-backup-$(date +%F).tar.gz -C /var/lib sc6netplay` packs it into one file in
  root's home folder. Copy it to your PC with `scp root@YOUR-SERVER-IP:conventus-backup-*.tar.gz .` (PowerShell) or
  PuTTY's `pscp`. Your provider's snapshots back up the whole server.
- **Take down a player's picture:** install Node.js once with `apt install -y nodejs`, then run
  `node ~/conventus/tools/avatar.js --remove <player id> --dir /var/lib/sc6netplay/avatars`. That player can't upload
  another until you run it again with `--allow`; `--list` shows who is blocked.
- **Player reports** land in `/var/lib/sc6netplay/reports/<date>-<player>-<id>.json.gz`. On your own PC, in the project folder,
  `node tools/reports.js --server root@<server-ip>` copies the new ones over SSH and makes a fix list from them:
  `reports/summary.html`, and one brief per problem in `reports/fixes/`. The server is remembered. Mark progress with
  `node tools/reports.js --status <id> fixing`, then `--status <id> fixed <version>`; if a problem shows up again in that
  version or later, it is listed first as "came back". Keep the `reports/` folder private: it holds players' logs.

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
| `--launcher-key` | `SC6_LAUNCHER_KEY` | (any launcher) | only launchers built with this key get in: `installer/launcher.key` (64 hex digits, your own, never shared) when you run `installer/build.ps1`. Several keys: commas. Set it where only root can read it. |
| `--chat-needs-game` | `SC6_CHAT_NEEDS_GAME` | no | `yes`: an account can chat once its launcher has seen the game run |
| `--offer-ms` | `SC6_OFFER_MS` | 15000 | how long a ranked match offer waits for both players |
| `--ui` | `SC6_UI` | built in | serve the launcher UI from a folder instead |
| `--portraits` | `SC6_PORTRAITS` | | folder of portrait images for `/portraits/` |
| `--config` | `SC6_CONFIG` | `conventus-server.toml` next to the program | settings file |

`conventus-server --help` prints the same list.

Flood limits are built in: per address 16 connections, 2 new ones a second, 10 downloads a second and 1,500 UDP packets a second
(each with room for a burst), 100 messages a second on one connection, and 4,000 connections in all. An attack from many
addresses has to be stopped by your provider; set a billing alert there.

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

## Linux with the ready-made program

Shorter than building it: copy the archive up with `scp conventus-server-*-linux-x64.tar.gz root@YOUR-SERVER-IP:`, then
follow the steps above without 2 to 5, and in step 6 take the program and the service file from the archive:

```bash
tar -xzf conventus-server-<version>-linux-x64.tar.gz -C /opt/sc6netplay --strip-components=1
cp /opt/sc6netplay/sc6netplay.service /etc/systemd/system/
```

To update, stop the service, unpack the new archive over `/opt/sc6netplay`, and start it again.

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
