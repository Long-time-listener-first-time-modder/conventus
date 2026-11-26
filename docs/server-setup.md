# Hosting the SC6 Netplay lobby server (rented VPS)

The lobby server handles logins, chat, matchmaking, the UDP introduction between two PCs and tester reports. Fights go
PC to PC, so the smallest server is enough.

## 1. Rent the server (you do this)
- Provider: Hetzner Cloud (CX22) or DigitalOcean (Basic, 1 vCPU / 1 GB). Region near the middle of your testers.
- Image: **Ubuntu 24.04 LTS**, with a public IPv4 address. Add your SSH key when asked.
- Domain: a cheap domain or a free DuckDNS name. Point an **A record** (e.g. `sc6.yourdomain.org`) at the server's IPv4.

## 2. First login and firewall
```bash
ssh root@<server-ip>
apt update && apt -y upgrade
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 7461/udp && ufw --force enable
adduser --system --group --home /opt/sc6netplay sc6
mkdir -p /var/lib/sc6netplay && chown sc6:sc6 /var/lib/sc6netplay
```
(Hetzner/DigitalOcean also have a cloud firewall in their panel: open the same ports there if you use it.)

## 3. Node.js LTS
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt -y install nodejs
node -v
```

## 4. Copy the server and start it
From your PC (PowerShell, in the repo folder):
```powershell
scp -r server ui deploy root@<server-ip>:/opt/sc6netplay/
```
On the server:
```bash
cd /opt/sc6netplay/server && npm ci --omit=dev
chown -R sc6:sc6 /opt/sc6netplay
cp /opt/sc6netplay/deploy/sc6netplay.service /etc/systemd/system/
nano /etc/systemd/system/sc6netplay.service   # set SC6_DOWNLOAD_URL to where testers download the setup
systemctl daemon-reload && systemctl enable --now sc6netplay
systemctl status sc6netplay --no-pager
```

## 5. HTTPS / WSS with Caddy
```bash
apt -y install caddy
cp /opt/sc6netplay/deploy/Caddyfile /etc/caddy/Caddyfile
nano /etc/caddy/Caddyfile                       # replace sc6.example.org with your domain
systemctl reload caddy
curl https://<your-domain>/health               # {"ok":true,...}
```

## 6. Build the tester setup for this server
```powershell
.\installer\build.ps1 -Lobby wss://<your-domain>/ws
```
The UDP introduction uses the same host name on port 7461 (opened in step 2).

## Day to day
- Logs: `journalctl -u sc6netplay -f`
- Tester reports: `/var/lib/sc6netplay/reports/<date>-<player>-<id>.json.gz` — read with
  `zcat <file> | python3 -m json.tool | less`
- Update: copy `server` again, `npm ci --omit=dev`, `systemctl restart sc6netplay`. Raise `SC6_MIN_VERSION` when an
  older launcher must not play any more.
- Backups: `/var/lib/sc6netplay/accounts.json` holds every account and rating — copy it off the server now and then.
