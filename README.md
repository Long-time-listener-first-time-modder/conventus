# SC6 Netplay (Conventus)

An unofficial, community-run online mode for **SOULCALIBUR VI** (Steam, PC). It brings its own launcher, lobby server,
casual and ranked matchmaking, lobbies, friends, tournaments and peer-to-peer **GGPO rollback** netcode. It never
touches Bandai Namco's official online.

![Title screen](docs/images/00-title.jpg)

> **Status: alpha (v0.3.0-alpha).** Matches between two PCs work, including rollback at 100-150 ms. Expect bugs, and
> use **Options → Help → Send report** in the launcher when something breaks.

**Contents:** [Install](#install) · [First start](#first-start) · [The main menu](#the-main-menu) ·
[Casual](#casual-quick-match-lobbies-practice) · [Character select](#character-select) ·
[In the fight](#in-the-fight) · [After the fight](#after-the-fight) · [Ranked](#ranked) · [Friends](#friends) ·
[Tournaments](#tournaments) · [Character creator](#character-creator) · [Options](#options) ·
[Controls](#controls) · [Troubleshooting](#troubleshooting) · [Hosting a server](#hosting-a-server) ·
[Build from source](#build-from-source)

> **Tip:** GitHub's **Outline** button (the list icon at the top right of this file) shows every section and
> sub-section, so you can jump around without scrolling.

---

## Install

1. Own SOULCALIBUR VI on Steam and **start it once normally**, through to its main menu, then quit. The setup checks
   for this, because the game creates its settings and save on that first run.
2. Download `SC6Netplay-Setup-<version>.exe` from the [Releases](../../releases) page.
3. Run it. Windows SmartScreen may warn about an unsigned app: **More info → Run anyway**.
4. Click **Next → Finish**. The setup finds the game folder and installs:
   - the game mod: UE4SS, a small Lua mod and `sc6hook.dll` (the input hook and netcode);
   - the launcher, with its own Node runtime, so nothing else needs to be installed.
5. The launcher opens when the setup finishes.

To uninstall, use **Windows Settings → Apps**. This removes everything the setup installed and puts back any game file
it replaced.

The launcher checks GitHub for a newer release once a day. When there is one, a banner says **Update available**:
**Download** opens the release page, and **Dismiss** hides that version.

### Update required

Both players must run the same Conventus build to play each other, because different builds would fall out of sync.

**When your build is older than the lobby server's**, the launcher shows a red **Update required** banner: *a newer
Conventus is out, download it from GitHub to play online matches.* You can still log in, chat, use Friends and watch
brackets. Quick match, Ranked, lobby queues, challenges and tournament entry stay closed until you update.
**Download from GitHub** opens the releases page. Install the new version over the old one.

The launcher also checks the game's mod files on every start:

| Banner | What it means | What to do |
|---|---|---|
| **Update required** | Your launcher is older than the lobby server | Download the newest release from GitHub |
| **Reinstall needed** | The mod files in the game folder are from another build, and the launcher could not fix them | Reinstall Conventus from GitHub |
| **Restart the game** | The game loaded old mod files before the launcher replaced them | Close SOULCALIBUR VI; the launcher starts it again |
| **Conventus update needed** | SOULCALIBUR VI itself was updated, and this Conventus build does not support it yet | Wait for, then download, a new Conventus release |
| **Server update needed** | Your launcher is newer than the lobby server | Wait for the server to be updated |

When the game is closed, old mod files are replaced automatically, without a banner.

## First start

Open **SC6 Netplay** from the Start menu. The launcher starts the game **hidden in the background**, so the game is
ready by the time you pick a mode. The bar on the title screen shows its progress.

Press **Enter**, or **A / Start** on a pad.

![Login](docs/images/01-login.jpg)

**Log in**, or switch to **Create account** (LB / RB on a pad switches tabs). Pick a fighter name and a password.
Every new fighter gets a permanent player ID like `SC6-K7QX-M2PA`. Names that contain slurs are refused.

Under the login form are three more buttons, for when the server can't be reached or you have no account yet:

- **Play offline** opens the main menu without an account: Practice, Character creator, Options, Send report and
  Exit. Online modes stay hidden until you pick **Log in** there.
- **Server…** changes the lobby server address, for example to a friend's or your own server. **Default** goes back
  to the address the launcher came with.
- **Exit** closes the launcher and the game.

Run the game in **windowed or borderless** mode. Exclusive fullscreen does not hide cleanly. You can change this in
[Options → Game](#options).

## The main menu

![Main menu](docs/images/02-main-menu.jpg)

The top bar shows how many fighters are online, open lobbies, matches in progress, the game's state (**Game: ready**),
and your picture, name, ID and rank.

The card on the right is your profile:

- your **Steam profile picture**, your fighter name and your friend ID at the top (only the picture comes from Steam,
  never your Steam name);
- your win / loss record and casual games played, and your reliability (how often you finish your ranked games);
- each ranked mode with its **rank emblem**, rank, rating and record;
- your badges, once you have earned some.

Pictures show next to names everywhere in the launcher: lobbies, chat, friends, character select, the VS screen and
tournament brackets. Players without a picture get a gold letter crest.

**Log out** is at the bottom of the card.

| Entry | What it is |
|---|---|
| **Casual** | Quick match, the lobby browser, and practice |
| **Ranked** | Rated matches in two rule sets, and the leaderboards |
| **Friends** | Your friends list, requests and blocks |
| **Tournament** | Double-elimination brackets |
| **Character creator** | The game's own Character Creation |
| **Options** | Game graphics and sound, launcher theme and music, help, account and advanced settings |

## Casual: quick match, lobbies, practice

![Casual menu](docs/images/03-casual.jpg)

- **Quick match** finds anyone else who is searching. **B / Esc** stops the search.
- **Lobby browser** lists open rooms (below).
- **Practice** opens the game's own Training mode. Leaving Training back to the game's main menu returns you to the
  launcher.

### Lobby browser

![Lobby browser](docs/images/04-lobby-browser.jpg)

Each row shows the lobby's name, host, region, how many fighters are in it, and whether a match is running.

- **Search lobbies** filters the list by name.
- **Refresh** reloads the list.
- **Create lobby** makes your own: name, size (2-8), region, and an optional password.

### In a lobby

![A lobby](docs/images/05-lobby.jpg)

On the left are the fighters in the lobby and the **Next up** queue. On the right is the lobby chat.

- **Join the queue**: the lobby plays **winner stays**. The winner keeps the seat and the next fighter in the queue
  plays them.
- **Challenge**: asks one fighter for a match directly. They can accept or decline.
- The host can remove a fighter with **✕**. When the host leaves, the next fighter becomes host.
- Everyone else in the lobby watches the match's character select live.

## Character select

![Character select](docs/images/06-character-select.jpg)

The launcher has its own character select, so the game only appears once both fighters are locked in. You are always
the **left** panel and your opponent the right; spectators see the game's sides. The timer at the top counts down.

1. Move with the arrows or d-pad and press **Enter / A** on a fighter.
2. Pick a **Color** (usually 1-4), then a **Weapon** (usually 1-7), then **Confirm**. **B / Esc** goes back one step.
3. If both players pick the same fighter in the same color, player 2 gets the next color.

More options on this screen:

- **Random** picks a fighter for you.
- A DLC fighter you don't own shows a **Buy** pop-up. You can still fight against it.
- Where created fighters are allowed (Casual, No Holds Barred Ranked, Training, and tournaments that allow them), the
  **compass tile** opens your Character Creation fighters. A created fighter keeps its own colors and weapon.

When both fighters are locked in, the stage is set and the game window comes forward for the fight.

> The launcher can show fighter portraits and the game's font, music and menu sounds. It reads them from **your own
> copy of the game** on your PC. None of the game's art, sound or fonts are included in this project; the screenshots
> here come from a launcher without them.

## In the fight

The fight runs in the real game with **GGPO rollback** netcode:

- Both PCs send only their inputs.
- When a late input changes what happened, the game rewinds a few frames and replays them, without stopping the fight.
- If a connection is very bad, the match falls back to delay-based play.

On screen during an online fight:

- **Name tags** above the health bars show both players' account names.
- A small **connection bar** at the bottom shows ping, Wired or Wi-Fi for both players, and the average rollback
  depth.
- **Pause is off** in online matches. Start does not open the pause menu, and unplugging a controller does not pause
  the fight, because a paused PC would stall the other.

Round ends are protected. A rollback at the moment of a KO no longer throws the next round out of sync.

## After the fight

When the match ends, an overlay appears over the game. It replaces the game's own result menu, and both players see
the same choices:

| Choice | What happens |
|---|---|
| **Rematch** | The same fighters and stage restart at once, without reloading |
| **Stage Select** | Both players pick a stage, then the match reloads on it |
| **Character Select** | Back to the launcher's character select with the same opponent |
| **Return to Search** | Ends the set and goes back to searching |
| **OK** | Ends the set and returns to the menu you came from |

The overlay works with the mouse, keyboard (arrows, Enter, Esc) and pad, and it waits 30 seconds. If both players
choose differently, player 1's choice wins on both PCs.

In **Ranked**, the matchmade match and the first two rematches are rated. Later rematches are friendly: they are
recorded but do not change ratings.

After the set, the launcher returns to the menu you came from:

- Ranked → Ranked;
- Casual or Practice → Casual;
- a lobby → that lobby;
- a tournament → its bracket.

## Ranked

![Ranked](docs/images/07-ranked.jpg)

There are two ranked modes, each with its own rating and leaderboard:

- **Purist Ranked**: the standard cast, DLC included. No Inferno, no created fighters.
- **No Holds Barred Ranked**: anything goes, created fighters included.

Ratings use Elo with tiers. Your first games are **placement** games, and titles and badges unlock as you rank up.

**Search filters** limit who you are offered:

- connection quality and the opponent's connection type (wired or Wi-Fi);
- maximum ping;
- how far above or below your rank an opponent may be.

You only meet players whose filters you pass too. When a match is found, a countdown asks you to **Accept** (A).
**B** declines.

**Leaderboard** shows the top fighters of each ranked mode (switch with LB / RB).

## Friends

![Friends](docs/images/08-friends.jpg)

- **Add friend**: type a fighter name. They get a request they can **Accept**, **Decline** or **Block**.
- **Your friends** lists who is online first, and what they are doing: in the menus, searching, in a match, or in a
  tournament.
- **Remove** ends a friendship. **Block** hides that player's requests for good.

Limits: up to 200 friends and 50 pending requests. The list refreshes every 10 seconds while it is open.

## Tournaments

Tournaments are double-elimination brackets for 4-16 players, run by the lobby server:

- sets are best of 3, and the grand final is best of 5;
- tournament games are unrated.

### Creating one

![Create tournament](docs/images/09-create-tournament.jpg)

**Tournament → Create tournament**: name it and pick the number of players (4, 8 or 16).

- **Allow created fighters** lets players use their Character Creation fighters. You can change this until the start.
- **Invite only** is on by default. The tournament is hidden from the list, and players join with codes you hand
  out. Press **Go public** when you want everyone to see it.

### Before the start: invites, check-in, roles

![Tournament lobby](docs/images/10-tournament-checkin.jpg)

The tournament page has three columns: players and tools on the left, the bracket in the middle, and the tournament
chat on the right.

To get players in and ready:

1. **Invite codes** (Organizer tab): make codes like `CNV-7K2Q-XM4P`, each good for 1-16 uses. You can revoke them.
   Players type a code into **Join with code** on the Tournaments screen.
2. **Check in**: every player presses it, and a ✓ appears by their name. The Creator then presses
   **Start tournament**.

![Player menu with roles](docs/images/11-tournament-roles.jpg)

Click **…** beside a player to give them a role, kick them, or mute them in chat. Roles show as tags in the list and
in the chat:

| Role | Given by | Can do |
|---|---|---|
| Creator | made the tournament | everything; names Mods and Stream Techs; Go public |
| Mod | Creator | kick, disqualify, fix a score or a set's winner, re-call a set, +2 minutes, pause / resume, seed order, mute in chat |
| Stream Tech | Creator | names Streams and Commentators, puts a set on stream |
| Stream / Commentator | Stream Tech | follow the set on stream in the game |
| Player / Spectator | joining / watching | play / watch and chat |

The lobby server checks every role action itself. The Organizer and Stream crew tabs, invite codes and the action log
are only sent to people allowed to see them. A Mod can't change the result of a set they play in.

### Playing

![Match call](docs/images/12-match-call.jpg)

When your set is ready, a **Match call** pops up. Press **Ready** to play, or **Later** if you need a moment; the
countdown shows how long you have. When both players are ready, you go to character select as usual.

![Bracket](docs/images/13-bracket.jpg)

The bracket shows the winners' side, the losers' side and the grand final, with live scores. **called** marks sets
waiting for their players.

### If the Creator or the server drops

The bracket lives on the lobby server, so it keeps going when the Creator disconnects. After 5 minutes away, the
first connected Mod becomes acting Creator until the Creator returns.

The server saves every tournament to `tournaments.json` and loads it again after a restart, **paused**. A game that
was being played is not counted, and nothing is forfeited until a Creator or Mod presses **Resume**.

### Watching and streaming

**Spectators** watch sets in their own game:

- The tournament chat shows on the right of the game window.
- **Tab** or the pad's **Back / View** button minimizes it.
- The tournament screen's **Chat in game** setting picks Shown, Minimized or Off.

**Streams and Commentators** follow the set on stream automatically. A Stream's game shows no chat, so it is a clean
feed, unless the Stream Tech turns chat on.

**Stream Techs** have the **Stream crew** tab. It shows every running set with its score, seeds, and **Close** or
**Upset** tags, and a **Put on stream** button. To set up OBS:

1. Add a Browser source at `http://127.0.0.1:7462/obs.html`, sized 1920 × 1080. It shows the set on stream, from your
   launcher.
2. Put player pictures in the assets folder (**Open assets folder**) as `Name.png`.

**How much data watching costs.** This is on the lobby server's upload, per watcher. Players' own connections are
never used:

| Watching | Data |
|---|---|
| In the launcher (bracket and chat) | a few kB per score change, about 0.2 kB per chat line |
| In the game (relayed inputs) | about 1 kB/s (7 kbit/s) while a game runs |

A server with 10 Mbit/s upload could feed roughly 1,000 in-game watchers in theory; a few hundred is comfortable.
Watchers never slow the players down: the fight runs peer to peer, and the relay only copies inputs that were already
played.

## Character creator

**Character creator** opens the game's own Character Creation. Leaving it returns you to the launcher.

Your creations can be used online where created fighters are allowed. Your opponent does not need your creation: the
server sends it to them for the match. Only the fighter itself is sent, with no author, ID, date or other personal
data.

If one PC cannot build a creation, for example because of missing DLC parts, the match is cancelled as **no contest**
on both PCs instead of starting out of sync.

## Options

Options has five tabs. **LB / RB** switch between them on a pad.

### Game

![Options: Game](docs/images/14-options-game.jpg)

- **Resolution, display mode** (Borderless or Window), **quality** and **V-Sync**. Changing these restarts the
  game; **Apply** does it for you. The mod needs a normal window, so the launcher always starts the game borderless:
  if exclusive fullscreen was picked in the game's own Options, it switches back at the next start.
- **Game volume** applies at once. Music, effect and voice levels are in the game's own Options menu.

### Launcher

![Options: Launcher](docs/images/15-options-launcher.jpg)

- **Theme**: **Default** is the game's own see-through gold look, and **Dark** is the crimson-moon look.
- **Install theme**, or **Make theme** to build your own in an editor with a live preview: colors, font, background
  picture, menu music and interface sounds. A theme is a `.sc6theme` file you can export and share; dropping one into
  the themes folder also installs it. [docs/theme-template](docs/theme-template) lists every setting.
- **Background**: the theme's own, or another scene.
- **Menu music** and **interface sounds** come from your own game files, each with its own volume.
- **Show my Steam picture**: on by default. Turn it off to stop sharing your picture; this also removes it from the
  lobby.

### Help

![Options: Help](docs/images/16-options-help.jpg)

- **Send report** sends the mod's own logs to the developers when something went wrong. You see the list of files
  first.
- **Test match vs scripted opponent** checks the netplay path on your PC: a GGPO match against a scripted opponent.

### Account and Advanced

- **Account**: **Log out**.
- **Advanced**: **Show the game window while it loads** (for troubleshooting), the game and mod folder, and the
  **lobby server** address. Only change the server to test another one; both players must use the same server.

![Options: Advanced](docs/images/17-options-advanced.jpg)

## Controls

Every launcher screen works with the **mouse**, the **keyboard** and a **gamepad**:

| Action | Keyboard | Pad |
|---|---|---|
| Move | Arrow keys | D-pad / left stick |
| Select / confirm | Enter | A |
| Back / cancel | Esc | B |
| Switch tabs | — | LB / RB |
| Minimize in-game chat (spectating) | Tab | Back / View |

The prompts in the bottom-right corner show what each button does on the current screen.

## Troubleshooting

- **The game never gets ready**: start SOULCALIBUR VI once on its own, through to its main menu, then try again.
  Options → Advanced → *Show the game window while it loads* shows what it is doing.
- **The game window doesn't hide or come forward**: the game was probably switched to exclusive fullscreen in its own
  Options. Restart it (Options → Game → **Apply**): the launcher starts it borderless again.
- **A match dropped or desynced**: use Options → Help → **Send report**, and say when it happened.
- **Opponent can't connect**: both players must use the same lobby server (Options → Advanced). Strict routers can
  block peer-to-peer play; a wired connection helps.

## Hosting a server

The lobby server is a single program, `conventus-server`, for Windows and Linux. It needs no Node.js, no database and
nothing else installed.

1. Unpack the release archive and run it. Working from a copy of this repository on Windows instead? Double-click
   **`start-lobby.bat`**: it stops the running lobby, rebuilds it from the newest code and starts it (needs Rust).
2. Open **TCP 7460** and **UDP 7461**.
3. Players point their launcher at it with **Server…** on the login screen (or Options → Advanced), using
   `ws://your-host:7460/ws`, or `wss://your-host/ws` behind a TLS proxy. To change the default for everyone you
   hand an installer to, build it with `installer\build.ps1 -Lobby wss://your-host/ws`, or edit `app\config.json`
   (`{"lobby": "wss://your-host/ws"}`) in an installed copy.

Accounts live in one JSON file next to it, with `tournaments.json` and an `avatars` folder (players' pictures) beside
it. To take down a picture, run `node tools/avatar.js --remove <player id>`; that player can't upload another. For settings, `wss://` behind Caddy or
nginx, systemd, a Windows service and Docker, see [docs/server-setup.md](docs/server-setup.md).

## Build from source

Requirements:

- Windows 10/11 and [Node.js](https://nodejs.org) 20+;
- Visual Studio 2022 Build Tools (MSVC), for the hook DLL;
- [Rust](https://rustup.rs), for the lobby server;
- [UE4SS](https://github.com/UE4SS-RE/RE-UE4SS) in the game's `Binaries\Win64` folder;
- [Inno Setup 6](https://jrsoftware.org/isinfo.php), for the installer.

```powershell
cd rust-server; cargo build --release -p conventus-server   # lobby server
cd rust-server; cargo test --workspace                       # its tests
cd bridge; npm install; npm test                              # launcher / game agent
cd server; npm install; npm test                              # legacy Node lobby (used by the test harness)
npm run launcher                                              # open the launcher against a local server
hook\build_ggpo.bat; hook\build.bat                           # rebuild ggpo.lib and hook\out\sc6hook.dll
.\installer\build.ps1 -Lobby wss://your.server/ws             # installer\out\SC6Netplay-Setup-<version>.exe
```

`hook/out/sc6hook.dll` is kept in the repository so the launcher and installer work without MSVC; everything else in
`hook/out/` is build output. [docs/developer-notes.md](docs/developer-notes.md) has more detail on every component,
environment variable and test rig.

## Project layout

| Folder | What is in it |
|---|---|
| [`rust-server/`](rust-server) | Lobby server (Rust): accounts, lobbies, chat, matchmaking, ranked, friends, tournaments, UDP rendezvous, reports |
| [`server/`](server) | The earlier Node lobby server, kept for the test harness |
| [`bridge/`](bridge) | Launcher and local game agent (Node): talks to the lobby, drives the game, links the two PCs over UDP |
| [`ui/`](ui) | Launcher interface (HTML/CSS/JS), served by the bridge |
| [`hook/`](hook) | `sc6hook.dll` (C, MSVC): input hook, lockstep and GGPO netcode, in-game overlay; vendored [GGPO](hook/ggpo) |
| [`game/ue4ss/SC6NetplayProbe/`](game/ue4ss/SC6NetplayProbe) | UE4SS Lua mod: applies characters, looks and seed, reports results, loads the DLL |
| [`installer/`](installer) | Inno Setup script and build script for the setup .exe |
| [`deploy/`](deploy) | Caddy and systemd files for a hosted lobby server |
| [`tools/`](tools) | Test harnesses and reverse-engineering scripts (game automation, two-launcher match test, network simulator) |
| [`docs/`](docs) | [Documentation index](docs/README.md): developer notes, server setup, design specs and plans |
| [`MODLOG.md`](MODLOG.md) | Development log |

## Contributing

Bug reports, desync reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License and credits

SC6 Netplay is licensed under the [GNU GPL v3.0](LICENSE). Vendored GGPO keeps its own MIT license
([hook/ggpo/LICENSE](hook/ggpo/LICENSE)). Uses UE4SS (MIT) and ws (MIT).

SOULCALIBUR is a trademark of Bandai Namco Entertainment. This is an unofficial fan project, not affiliated with or
endorsed by Bandai Namco. No game files or assets are included; you need your own copy of the game. The screenshots
show the launcher only, without any art taken from the game.
