# <div align="center">Conventus</div>

<div align="center">

**Community-run online play for SOULCALIBUR VI on PC**

[![Latest release](https://img.shields.io/github/v/release/Long-time-listener-first-time-modder/conventus?display_name=tag)](https://github.com/Long-time-listener-first-time-modder/conventus/releases/latest)
[![Tests](https://github.com/Long-time-listener-first-time-modder/conventus/actions/workflows/tests.yml/badge.svg)](https://github.com/Long-time-listener-first-time-modder/conventus/actions/workflows/tests.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Download](https://github.com/Long-time-listener-first-time-modder/conventus/releases/latest) ·
[Installation](#install) ·
[Troubleshooting](#troubleshooting) ·
[Host a server](#hosting-a-server) ·
[Build](#build-from-source)

</div>

> [!NOTE]
> **Alpha · v0.3.20-alpha**<br>
> Matches between two PCs work, including rollback at 100–150 ms. Expect bugs. Use **Options → Help → Send report** after a problem.

Conventus adds a launcher and lobby server to SOULCALIBUR VI, with peer-to-peer matches that never touch Bandai Namco's
official online modes. The netcode adapts GGPO-style rollback with a small input delay based on your connection.

<p align="center">
  <img src="docs/images/00-title.jpg" alt="Conventus title screen" width="49%">
  <img src="docs/images/37-online-fight.jpg" alt="An online fight in Conventus" width="49%">
</p>

## Highlights

| Play | Compete | Make it yours |
|---|---|---|
| Quick match and lobby browser | Two ranked ladders and leaderboards | Launcher themes and profile themes |
| Live spectating and in-lobby chat | Tournaments for up to 500 players | Custom health bar packs |
| Practice with the in-game training menu | Friends and player profiles | HDR, lighting and display settings |

<details>
<summary><strong>Browse the full guide</strong></summary>

- **Getting started:** [Install](#install) · [First start](#first-start) · [The main menu](#the-main-menu) · [Controls](#controls)
- **Playing:** [Casual and lobbies](#casual-quick-match-lobbies) · [Practice](#practice) · [Ranked](#ranked) · [Tournaments](#tournaments) · [Spectating](#spectating)
- **Your account:** [Profile](#your-profile) · [Friends](#friends) · [Character creator](#character-creator)
- **Setup:** [Options](#options) · [Health bars](#advanced-health-bars) · [Launcher](#launcher)
- **Developers:** [Hosting a server](#hosting-a-server) · [Build from source](#build-from-source) · [Project layout](#project-layout) · [Contributing](#contributing)

</details>

---

## Install

1. Own SOULCALIBUR VI on Steam and **start it once normally**, through to its main menu, then quit. The setup checks
   for this, because the game creates its settings and save on that first run.
2. Download `Conventus-Setup-<version>.exe` (for example `Conventus-Setup-0.3.20-alpha.exe`) from the
   [Releases](https://github.com/Long-time-listener-first-time-modder/conventus/releases) page. It is under **Assets** of the newest release whose tag starts with `v`.
3. Run it. Windows SmartScreen may warn about an unsigned app: **More info → Run anyway**.
4. Click **Next → Finish**. The setup finds the game folder and installs:
   - the game mod: UE4SS, a small Lua mod and `sc6hook.dll` (the input hook and netcode);
   - the launcher, with its own Node runtime, so nothing else needs to be installed.
5. The launcher opens when the setup finishes.

**You don't need a particular browser.** The launcher gets its own full-screen window from Edge, Chrome, Brave, Vivaldi or
Chromium, whichever it finds first. With none of these, it opens as a tab in your default browser, such as Firefox; press
**F11** for full screen. Its window is kept separate from your own browsing: it does not sign in to your browser account
or use your saved passwords.

To uninstall, use **Windows Settings → Apps**. This removes everything the setup installed and puts back any game file
it replaced.

The launcher checks GitHub for a newer release once a day. When there is one, a banner says **Update available**:
**Download** opens the release page, and **Dismiss** hides that version.

### Update required

Both players must run the same Conventus build to play each other, because different builds would fall out of sync.

**When your build is older than the lobby server's**, the launcher shows a red **Update required** banner: *a newer
Conventus is out, download it from GitHub to play online matches.* You can still log in, chat, and use Friends.
Quick match, Ranked and lobby challenges stay closed until you update.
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

Open **Conventus** from the Start menu or the desktop. The launcher starts the game **hidden in the background**, so
the game is ready by the time you pick a mode. The bar on the title screen shows its progress,
and the game's announcer calls out when it is done. At the bottom are the versions of Conventus and of the game (its Steam build).

Press **Enter**, or **A / Start** on a pad.

![Login](docs/images/01-login.jpg)

**Log in**, or switch to **Create account** (LB / RB on a pad switches tabs). Pick a fighter name and a password.
Every new fighter gets a permanent player ID like `SC6-K7QX-M2PA`. Names that contain slurs are refused, and one
internet connection can have up to 5 accounts.

Under the login form are three more buttons, for when the server can't be reached or you have no account yet:

- **Play offline** opens the main menu without an account: Practice, Character creator, Options, Send report and
  Exit. Online modes stay hidden until you pick **Log in** there.
- **Server…** changes the lobby server address, for example to a friend's or your own server. **Default** goes back
  to the address the launcher came with.
- **Exit** closes the launcher and the game. A closing screen with the fighters, one after another, its own music and a
  line from the game stands while the game shuts down. The music needs DLC5 and the line DLC4.

![The offline menu](docs/images/40-offline.jpg)

The launcher starts the game **borderless**, because exclusive fullscreen does not hide cleanly. Resolution, display mode
and the monitor or TV are in [Options → Game](#game).

## The main menu

![Main menu](docs/images/02-main-menu.jpg)

The top bar shows how many fighters are online, open lobbies, matches in progress, the game's state (**Game: ready**),
and your picture, name, ID and rank.

On the right, from top to bottom:

- **Your card**: your picture, name and player ID, your record, your reliability (how often you finish your ranked
  games), and each ranked mode with its rank emblem, rating and record. **Shown title** and **Shown badges** choose what
  others see beside your name. **View my profile** opens [your profile page](#your-profile), and **Log out** is next to it.
- **Send report**: for when something goes wrong. See [Help](#help).

Pictures show next to names everywhere in the launcher: lobbies, chat, friends, character select and the VS screen.
Players without a picture get a gold letter crest, as in the screenshots here. The picture is your Steam profile
picture; your Steam name is never used, and [Options → Launcher](#launcher) turns the picture off.

| Entry | What it is |
|---|---|
| **Casual** | Quick match, the lobby browser, and practice |
| **Ranked** | Rated matches in two rule sets, and the leaderboards |
| **Tournament** | Double elimination brackets up to 500 players, with staff roles and stream tools |
| **Character creator** | The game's own Character Creation |
| **Options** | Game graphics, screen and HDR, lighting, sound and headphone 3D sound, button bindings, health bars, launcher theme and music, help, account and advanced settings |

## Casual: quick match, lobbies

![Casual menu](docs/images/03-casual.jpg)

- **Quick match** finds anyone else who is searching. **B / Tab** stops the search.
- **Lobby browser** lists open rooms (below).
- **Practice** opens the game's own Training mode with the launcher's menu. See [Practice](#practice).

### Lobby browser

![Lobby browser](docs/images/04-lobby-browser.jpg)

Each row shows the lobby's name, host, region, how many fighters are in it, and whether a match is running.

- **Search lobbies** filters the list by name.
- **Refresh** reloads the list.
- **Create lobby** makes your own: a name, its size (2 to 50 fighters), the set length (**First to 1** and up), a region and
  an optional password. Spectators don't count towards the size, and a full lobby shows **Watch** instead of **Join**.

![Create lobby](docs/images/23-create-lobby.jpg)

### In a lobby

![A lobby](docs/images/05-lobby.jpg)

On the left is the lobby chat. On the right are the fighters: **Looking to fight** at the top, everyone else under
**Not searching**.

- **Join the list**: puts you under **Looking to fight**, so others can challenge you. **Leave the list** takes you off.
- **Challenge**: asks a fighter who is looking to fight for a match. They can accept or decline.
- The host can change the set length and remove a fighter with **✕**. When the host leaves, the next fighter becomes host.
- Everyone else in the lobby watches the match's character select live.
- **Button check**: a fightstick on screen that lights up while you hold a button, with the game button it presses. It uses
  your [button bindings](#controls-tab). **View** or **Esc** closes it.
- Fights running in the lobby show under **Not searching** with a **Watch** button. See [Spectating](#spectating).

![Button check](docs/images/46-button-check.jpg)

When a challenge is accepted or a match is found, the launcher announces it and burns away to character select:

![A new challenger approaches](docs/images/25-challenger.jpg)

## Practice

Practice runs the game's own Training mode, but the launcher does the setup and replaces the game's pause menu. It is under
**Casual**, and on the main menu when you play offline.

1. Pick your fighter, with its color and weapon, then the training dummy the same way. The launcher shows each outfit and
   weapon as you move along them.

   ![Choosing the training dummy](docs/images/29-practice-select.jpg)

2. Pick the stage. The last tile is **Random stage**. **Ruins of the Creators** is the stage where Character Creation tests your
   fighter; the game itself has it in no other mode. In a match its light changes with every round: day, evening, night, then
   day again. Practice stays on day. Seagulls
   stand at the edge by day and in the evening, and fly off when a fighter comes close. The left and right sides are open for
   ring outs; the stairs and the rock side are closed. In Character Creation the stage stays as the game has it, with no ring outs.

   ![Stage select](docs/images/30-stage-select.jpg)

3. The launcher shows this card while the game loads, and the fight comes forward when it is ready.

   ![Practice is loading](docs/images/44-practice-loading.jpg)

### The Practice menu

![Practice menu: Training](docs/images/22-practice-menu.jpg)

**Start**, **Tab** or **Back + X** opens it over the fight. **LB / RB** change pages, and **B** resumes. **Back + A** puts
both fighters back to their starting positions at any time.

| Page | What is on it |
|---|---|
| **Training** | Move lists for you and the dummy, combat lessons, instant replay, reset positions, controls, another fighter, dummy or stage, reset all settings, **Exit to launcher** |
| **Dummy** | What drives the dummy, its settings slot and actions, counter hits, ukemi, Reversal Edge and aerial control |
| **Gauges** | Health, soul gauge, Soul Charge and guard gauge for both fighters |
| **Position** | Where a reset puts the fighters, which way they face, your side, and Soul Charge on reset |
| **Display** | Which of the game's Training read-outs show: gauges, mode and state, damage, attack attributes, command inputs, and a simulated network delay |

| | |
|---|---|
| ![Dummy page](docs/images/31-practice-dummy.jpg) | ![Gauges page](docs/images/41-practice-gauges.jpg) |
| ![Position page](docs/images/42-practice-position.jpg) | ![Display page](docs/images/43-practice-display.jpg) |

**Exit to launcher** goes back to the menu you opened Practice from.

## Character select

![Character select](docs/images/06-character-select.jpg)

The launcher has its own character select, so the game only appears once both fighters are locked in. Your pick stays
hidden from your opponent: you only see that they are **Choosing** or **Ready**. The timer at the top counts down.

1. Move with W A S D or the d-pad and press **Space / A** on a fighter.
2. Pick a **Color** (usually 1-4), then a **Weapon** (usually 1-7), then **Confirm**. **B / Tab** goes back one step.

   ![Color and weapon](docs/images/24-color-weapon.jpg)

3. If both players pick the same fighter in the same color, player 2 gets the next color.

More options on this screen:

- **Random** picks a fighter for you.
- A DLC fighter you don't own shows a **Buy** pop-up. You can still fight against it.
- Where created fighters are allowed (Casual, lobby matches, No Holds Barred Ranked and Training), the
  **compass tile**, next to Random, opens your Character Creation fighters. It appears once the game has listed at
  least one. A created fighter keeps its own colors and weapon.

When both fighters are locked in, the VS screen shows both fighters (created fighters too) in framed portraits over
the stage, with your names, then the game window comes forward for the fight.

![VS screen](docs/images/38-vs.jpg)

> The launcher can show fighter portraits and the game's font, music and menu sounds. It reads them from **your own
> copy of the game** on your PC. This project does not include them. The pictures on this page are screenshots, taken on
> a PC where the launcher had already read them from the game.

## In the fight

![An online fight, with name tags and the connection bar](docs/images/37-online-fight.jpg)

On screen during an online fight:

- **Name tags** above the health bars show both players' account names.
- A small **connection bar** at the bottom shows ping, Wired or Wi-Fi for both players, and the average rollback
  depth.
- **Pause is off** in online matches. Start does not open the pause menu, and unplugging a controller does not pause
  the fight, because a paused PC would stall the other.

### The netcode

Conventus uses an updated **hybrid GGPO** netcode with modern improvements, designed with 3D fighting games in mind. It
starts from [GGPO](https://github.com/pond3r/ggpo), the rollback library made for 2D fighting games, and runs inside the
real game. Both PCs send only their inputs. When a late input changes what happened, the game rewinds a few frames and
replays them, without stopping the fight.

**Hybrid: rollback and adaptive delay together**

- An **input delay** of 1 to 4 frames, picked from the ping, absorbs most of the trip. Rollback hides the rest, so
  rewinds stay short: about 3 frames at most on a steady connection.
- At the start of every round the delay follows the ping measured in the fight. It changes only between rounds, so you
  never feel it move while fighting.
- **Ranked** is stricter: both PCs measure the ping, agree on one delay for the slower reading, and keep it for the whole
  match and its rematches. Neither player gets less input delay than the other.
- If inputs arrive too late even for rollback, the game waits for them instead of guessing further ahead.

**Made for a 3D fighter**

- A 3D fight has more to rewind than a 2D one. Each saved frame covers both fighters' full state and poses, the game's
  random numbers, and the wind and gusts that move hair and cloth.
- Replayed frames run through the game's own fight logic, so moves, ring-outs and stage positions come out the same on
  both PCs.
- Sounds and effects are muted while frames are replayed, and round events such as a KO are not shown twice.
- Rounds stay in sync from one to the next, even when a rollback lands right on a KO.

**Other improvements**

- Both games compare a **checksum** of the fight once a second. If they ever differ, the launcher notes it in its log, so
  **Send report** carries it.
- Both PCs start on the same first frame, and rematches restart without reloading the game.
- Damaged or malformed network packets are thrown away before they reach the game.
- Spectators never use the players' connection. See
  [why watching never slows the players down](#why-watching-never-slows-the-players-down).

## Spectating

Conventus lets you watch other players' fights live, inside your own copy of SOULCALIBUR VI. You pick a fight
from the lobby the way you'd pick a stream, and you watch it beside a live chat, the way stream viewers are used to.
It isn't a video, though: your game plays the real fight as it happens, at full quality, about 2 seconds behind the
players. Most fighting games give you a replay afterwards, or nothing at all.

### Watching a lobby fight

- Every fight running in the lobby shows under **Not searching** as **A vs B**, with the set score and
  **First to N** when the set is longer than one game. Each has its own **Watch** button (your own fight says
  **Your fight**).
- Press **Watch** and the fight plays in your game. SOULCALIBUR VI has to be running with the Conventus mod.
- While the next fight loads, a **VS screen** shows both fighters. Then the fight starts in your game.
- If a fight is already well under way, you start watching from the next one. Rematches carry on in your game.
- Press **Stop watching** to leave, or press **Watch** on another fight to switch.
- Your pad never touches the fight you're watching: both sides come from the players.

### The watch view

Watching looks like a stream page:

![Watching side by side with the lobby chat](docs/images/32-watch.jpg)

- **Side by side:** the game takes the left of the screen at its largest 16:9 size, and the lobby chat runs down
  the right. A bar above the game shows both names and the set score, and the strip below lists the other fights
  under **Also fighting**, each with its own **Watch** button.
- **Chat:** type into **Say something to the lobby**, with an emoji picker. Everyone in the lobby sees it,
  players included.
- **Fullscreen:** press **Fullscreen** or **Tab** and the game fills the screen. The mod draws the names and score
  bar and a small chat box over the game; the chat box shows how many new lines came in. **Tab** or a click on the
  chat box goes back to side by side, **H** hides or shows the score bar, and the pad works too.
- Everyone in the lobby also sees the fighters' character select live, before the fight starts.

![Watching fullscreen](docs/images/33-watch-full.jpg)

### Why watching never slows the players down

The players fight peer to peer with rollback. Their launchers send the inputs the game has confirmed to the lobby
server, and the server passes them on to the watchers, whose games replay them.

- The players' own connections are never used for watchers.
- Only the inputs travel, so a watcher costs the server a tiny fraction of what a video stream would.

### Watching tournaments

Watching a tournament gets the full stream-night treatment:

- **A stream crew:** the Creator names **Stream Techs**, and they name **Streams** and **Commentators**.
- **On stream:** Streams and Commentators follow the featured set automatically. A Stream's game shows no chat,
  so it is a clean feed for broadcasting.
- **Stream crew tab:** every running set with its score, seeds and **Close** or **Upset** tags, and
  **Put on stream** for the one to feature.
- **OBS overlay:** a Browser source at `http://127.0.0.1:7462/obs.html` (1920 × 1080) shows names, scores and
  player pictures.
- **Commentary in OBS:** the Stream Tech's launcher receives each commentator's voice, and the Conventus OBS plugin
  adds every commentator as their own audio source, with OBS's own faders and filters. See
  [obs-plugin/README.md](obs-plugin/README.md).

## After the fight

When the match ends, the winner's pose plays on a clear screen: the game's own win banner, result screen and closing
line are hidden, and one menu appears over it. Both players see the same choices:

![The after-battle menu](docs/images/34-after-battle.jpg)

| Choice | What happens |
|---|---|
| **Rematch** | The same fighters and stage restart at once, without reloading, once both players pick it |
| **Change character** | Pick a new fighter; the match reloads with it once both players are ready |
| **Change stage** | Losers' choice: only the player who lost the fight can pick the next stage. The match reloads there once both players are ready |
| **Leave** | Ends the set and goes back to searching (or to the lobby) |

Below the choices, the menu shows both fighters and whether each player is **Ready** or still **Choosing**, then the
stage, any rank change, and a last line that says what the menu is waiting for. That line is gold when it is waiting for
you. The red bar shows the time left.

The menu works with the mouse, keyboard (W A S D, Space, Tab) and pad, and it waits 30 seconds. When one player
changes a fighter or the stage, the other presses Ready to fight on the new setup.

| Change character | Change stage |
|---|---|
| ![Changing the fighter over the game](docs/images/36-change-character.jpg) | ![Changing the stage over the game](docs/images/35-stage-list.jpg) |

In **Ranked**, the matchmade match and the first two rematches are rated. Later rematches are friendly: they are
recorded but do not change ratings.

After the set, the launcher returns to the menu you came from:

- Ranked → Ranked;
- Casual → Casual;
- Practice → Casual, or the offline menu if you opened it there;
- a lobby → that lobby.

## Ranked

![Ranked](docs/images/07-ranked.jpg)

There are two ranked modes, each with its own rating and leaderboard:

- **Purist Ranked**: the standard cast, DLC included. No Inferno, no created fighters.
- **No Holds Barred Ranked**: anything goes, created fighters included.

Ratings use Elo with tiers. Your first games are **placement** games, and titles and badges unlock as you rank up.

How a ranked search goes:

1. Choose the mode. The **Search filters** window opens; **Continue** goes on.
2. Choose your fighter (with color and weapon) and your stage.
3. Practice opens with them, and the search starts once the fight is on the screen. A small turning compass at the bottom
   edge shows that it is searching.
4. Accept a match and the VS screen covers the loading while the game's announcer calls the fighters and the stage. There is
   no second fighter select: you play the fighter you chose, and the stage is drawn from yours and your opponent's.

Opening the Practice menu pauses the search and closing it goes on. **Stop search** in that menu turns it off until you
choose **Start search**. A fighter or stage you change in the menu is used for the match too. **Exit to launcher** ends the
search and returns to Ranked, without restarting the game. If a match is declined, you keep practising and searching.

**Search filters** limit who you are offered:

- connection quality and the opponent's connection type (wired or Wi-Fi);
- maximum ping;
- how far above or below your rank an opponent may be.

You only meet players whose filters you pass too. When a match is found, a countdown asks you to **Accept** (A).
**B** declines.

### Ranking up

When a win takes you into a new rank, the rank-up screen shows your new badge, your rating and what the next rank needs. It
comes after the fight, and takes you out of the search first, so nothing interrupts it.

![The rank-up screen](docs/images/59-rank-up.jpg)

### Leaderboard

**Leaderboard** shows the top fighters of each ranked mode (switch with LB / RB).

![Leaderboard](docs/images/27-leaderboard.jpg)

## Your profile

![A profile page](docs/images/48-profile.jpg)

Every player has a full-page profile: name plate, title, badges, record, reliability and both ranks with their full
rank pictures. Click a name anywhere in the launcher to open that player's page. Right-click it (or press **Y**, or the
Menu key) for **View profile**, **Challenge** and **Add friend**.

**Edit profile**, on your own page and in **Options → Account**, picks the theme everyone sees on your page and in the match
offer. There are 16, plus Plain. The page behind the list changes as you move along them; **Save** keeps one.

![Edit profile](docs/images/57-edit-profile.jpg)

## Friends

![Friends](docs/images/08-friends.jpg)

**Friends** is at the top right of every menu, next to **Game: ready**.

- **Add friend**: type a fighter name. They get a request they can **Accept**, **Decline** or **Block**.
- **Your friends** lists who is online first, and what they are doing: in the menus, searching, or in a match.
- **Invite** asks a friend who is online into your lobby; if you are not in one, it opens one for the two of you. They get
  a window with **Join** and **Decline**, and need no password. In a lobby, **Invite friends** does the same.
- **Remove** ends a friendship. **Block** hides that player's requests for good.

Limits: up to 200 friends and 50 pending requests. The list refreshes every 10 seconds while it is open.

## Tournaments

**Tournament** on the main menu lists the tournaments on your lobby server. **Create tournament** makes one: 4 to 500
players, double elimination, sets best of 3 and the grand final best of 5. Games are unrated.

| The list | Creating one |
|---|---|
| ![Tournaments](docs/images/47-tournaments.jpg) | ![Create tournament](docs/images/50-create-tournament.jpg) |

1. **Invite only** (ticked by default) hides it from the list: hand out invite codes, then press **Go public**.
2. Players **Join**, then **Check in**. The Creator presses **Start tournament**; anyone not checked in is left out.
3. The bracket runs on its own: each set is called, both players press **Ready**, and results move winners and losers on.

![A tournament before the start](docs/images/51-tournament-open.jpg)

![The bracket](docs/images/52-tournament-bracket.jpg)

When your set is up, the call finds you on any screen:

![Your match is called](docs/images/58-match-call.jpg)

### Roles

Each role sees only its own tools, and the lobby server refuses anything a role isn't allowed to do. The **Your role**
box at the top of the tournament says what yours is for, with a button to its tab.

| Role | Given by | Tools |
|---|---|---|
| **Creator** | made the tournament | everything; names Mods and Stream Techs; Go public; Start |
| **Mod** | Creator | **Organizer** tab: fix scores, re-call a set, pause, kick, disqualify, seeds, invite codes, the icon. Not on their own sets |
| **Stream Tech** | Creator | **Stream crew** tab: the set on stream, Streams and Commentators, OBS |
| **Stream** | Stream Tech | **Stream** tab: what their game shows. Nothing to press |
| **Commentator** | Stream Tech | **Commentary** tab: microphone and Go on air |
| **Player** | joining | Check in, Ready |

![The Organizer tab](docs/images/54-mod.jpg)

### Big tournaments

- Up to **500 players**. A bracket over 32 players shows one side and two rounds at a time: **Winners**, **Losers**,
  **Grand final**, ‹ › between rounds, **Now** for the round being played, and **Find a player**.
- The Players list, the Mods' Sets list and the Stream crew board have the same search.
- Tournaments of **50 players or more** can show an **icon** on the tournament list (Organizer tab, **Tournament icon**).
- Updates are small: the server sends only what changed, at most twice a second, so 500 players don't slow it down.
  Chat is in slow mode (one line every 5 seconds; staff are not slowed).

### Bracket data for web pages and graphics

**Download** above the bracket saves it as JSON (names, seeds, scores, where each winner and loser goes next) or CSV.

![Downloading the bracket](docs/images/53-export.jpg)

While a tournament is public, web pages can also read it from the lobby server:

| Address | What it gives |
|---|---|
| `https://<server>/tournament/<id>` | the bracket as JSON |
| `https://<server>/tournament/<id>/live` | a live feed (Server-Sent Events): the bracket first, then a `set` event each time a score or result changes, and a `tournament` event when it starts, pauses or ends |

Both say who may read them with `Access-Control-Allow-Origin: *`, so any web page can use them. Private
tournaments give nothing.

## Character creator

**Character creator** opens the game's Character Creation with its menus in the launcher's look: the launcher's lettering, brushed
rows, gold-framed cards and button prompts. Editing and saving work as in the game. Stickers, battle comments, Share Over Network and
Player Licenses are taken off the list of created fighters. While the creator is open, the game cannot connect to anything outside your PC, so Bandai Namco's
servers are never reached from it. Your fighter stands in the Ruins of the Creators by night. Leaving returns you to the launcher. The launcher builds the file for this look from your own game files: `Content\Paks\~mods\zzz_ConventusCreator_P.pak`. The uninstaller deletes it.

Your creations can be used online where created fighters are allowed. Your opponent does not need your creation: the
server sends it to them for the match. Only the fighter itself is sent, with no author, ID, date or other personal
data.

**Nightmare's claw:** in the game itself, a customized Nightmare's claw hand is cramped, with its fingers pulled in. Conventus
gives him the full claw of the standard Nightmare, for creations you saved earlier too. It builds the small file for this from
your own game files: `Content\Paks\~mods\zzz_ConventusClaw_P.pak`. The uninstaller deletes it.

If one PC cannot build a creation, the match is cancelled as **no contest** on both PCs instead of starting out of
sync. This only happens when game files are missing or damaged: in Steam, right-click **SOULCALIBUR VI** →
**Properties** → **Installed Files** → **Verify integrity of game files**, then try again.

## Options

Options has seven tabs: Game, Sound, Controls, Launcher, Help, Account and Advanced. **LB / RB** switch between them on a pad.
Game has two sections (Graphics, Screen and HDR) and Advanced has three (Lighting and ground, Health bars, Troubleshooting).
**LT / RT** switch between those.

Each tab is one list. **Up / Down** choose a setting, **Left / Right** change it; hold them to go faster. **A** turns a switch
on or off and presses buttons. The line under the list says what the highlighted setting does. With the mouse, click the arrows of a **‹ value ›**,
or its middle for the whole list.

### Game

![Options: Game](docs/images/14-options-game.jpg)

- **Quality** is the game's own graphics level. Changing it restarts the game; **Apply** does it for you.
- **Anti-aliasing**: **Steady TAA** keeps thin lines calmer than the game's default.
- **Texture filter**: Trilinear, or Anisotropic 2x to 16x. Higher keeps the floor sharp further away. The game's own is 8x at Epic texture quality.
- **Render scale** draws the game at up to 200 % of your resolution for a cleaner picture. It is kept per screen. Lower
  it if the frame rate drops. Very high settings can also run the graphics card out of memory and crash its driver, and
  that depends on your screen: 200 % draws 4K on a 1080p screen, 5120 x 2880 on a 1440p screen and 8K on a 4K screen.
  5120 x 2880 can need more than 10 GB of graphics memory. If the game crashes, choose a lower scale.
- **Smoother motion** draws fights at your screen's rate (up to 144 pictures a second on a 144 Hz screen) instead of 60. The
  fight itself still runs at 60, with the same moves, timing and result, also in Conventus matches. It is off at first. It
  needs a screen above 60 Hz and about twice the graphics power; turn it off if the picture stutters. Movement shows
  about 8 ms later at 120 Hz and 15 ms at 144 Hz, but a button press counts at the same moment. Watching, replays and the
  game's own online modes stay at 60.
- **Background blur** is the soft focus behind the fighters. Off makes the stage sharp.
- **Screen** (on Screen and HDR) picks the monitor or TV for the game: Left / Right to the one you want, then **A**. The launcher moves there too. **Resolution**, **Display**
  (Borderless or Window) and **V-Sync** are on Graphics. These restart the game. The mod needs a normal window, so the
  launcher always starts the game borderless: if exclusive fullscreen was picked in the game's own Options, it switches
  back at the next start.
- **HDR output** turns on the game's own HDR for that screen, if the screen supports it and HDR is on in Windows.
  Pick the curve that matches your screen, 1000 nits for most monitors or 2000 nits for bright TVs, then set saturation,
  contrast, mid-tones, brightness, highlights, shadows and the HUD. Each screen keeps its own settings.
- **Picture setup** opens by itself the first time the launcher sees a new monitor or TV: two pictures from the game with one slider each, for the
  shadows and the brightness, or three on a screen with HDR (shadows, bright light, health bars). The pictures change as you move the slider and look
  like the game will, so there is no need to start a fight. **Skip** leaves everything as it is, and the setup can be opened again here. Each screen keeps its own
  settings. On a screen with HDR it turns HDR output on; **Without HDR** shows the other two pictures instead.

![The picture setup: brightness, on Astral Chaos](docs/images/39-screen-setup.jpg)

### Sound

![Options: Sound](docs/images/62-options-sound.jpg)

Everything here applies at once, also in a fight, and only on your PC. It does not touch the netcode, and your opponent needs nothing.

- **Game volume**, and separate levels for **music, effects, voices** and the **announcer**. They go on top of the levels in the game's own
  Options menu.
- **Preset**: *Game default*, *Competitive* (less music, louder hits and voices), *Music*, or *Custom*, your own levels.
- **Sound delay**: the game keeps about 67 ms of finished sound waiting before you hear it. *Low* cuts that to 33 ms and *Lowest* to 25 ms.
  Other programs keep their sound. If the sound drops out at the delay you picked, the game goes back a step by itself and the launcher tells you.
- **Headphone 3D sound** places every hit, swing and voice where it happens instead of nearly all in the middle. **Spread** sets how far to the
  sides sounds go, **Distance** how far away they feel. Music, the announcer and the reverb stay as they are. Turn off spatial sound in Windows first: two at once
  sound smeared.

#### Find your ear profile

![The ear test](docs/images/63-ear-test.jpg)

Everyone's ears shape sound differently, so 3D sound needs a profile that suits yours. **Find my ear profile** takes under a minute: footsteps
walk around you, behind your head and then past in front. You hear four examples that differ as much as possible and pick the one that sounds most like
that. The next four are the ones most like your pick, and after three choices you have your profile. If you already know your profile from another game (for example IRC 1002), pick it under **Ear profile**.

#### Why sound is worth setting up

- **You react to sound sooner than to light.** Average reaction times are about 140-160 ms to a sound and 180-200 ms to a light
  ([BioNumbers](https://bionumbers.hms.harvard.edu/bionumber.aspx?id=110800)); a small test with 14 people measured 284 and 331 ms
  ([Shelton and Kumar](https://coachsci.sdsu.edu/csa/vol191/shelton.htm)). That is about 40 to 50 ms, or up to 3 frames at 60 fps, for a hit, a Guard
  Impact or a move's startup sound.
- **Sound delay eats that lead.** *Low* gives about two frames of it back. Your headphones and sound card add their own delay, and wireless headphones
  can add more than the whole lead, so use wired ones.
- **3D sound helps to tell sounds apart.** Sounds at the same moment come from different places instead of one. In a study with a 3D shooter, 22 players
  located sounds better with 3D audio made for their own ears than with a one-size-fits-all version
  ([Andersen and others, 2021](https://repository.tudelft.nl/record/uuid:601d8686-f143-4e23-a2ea-2d9e10a7247d)). The profiles here are other people's
  measured ears: the ear test finds the closest of 50, not an exact copy of yours.
- **Tournaments:** agree on wired headphones and one Sound delay setting, so nobody plays behind because of their setup.

### Controls tab

![Options: Controls](docs/images/45-options-controls.jpg)

- **Set up controller** asks for each button once. It opens by itself for a controller the launcher does not know; use it here to
  set one up again.
- **Button icons**: *Match my controller* shows Xbox, PlayStation or Switch buttons, or the button's position when the labels are
  unknown. Pick a set to keep it, for example when a driver makes a PlayStation controller look like an Xbox one.
- **X, Y, A, B, LB, RB, LT, RT** each press a game button (A, B, K, G), a combination such as A+B, or nothing.
- **Use these buttons in fights** turns itself on when you change one. While it is off, the buttons you set in the game's own
  Options count.
- **Left stick moves your fighter**: turn it off to move with the d-pad only, so a drifting stick can't move you.
- Changes apply at once, in Practice and in online matches. The keyboard keeps its own keys. Your opponent needs nothing.

![Set up your controller](docs/images/61-controller-setup.jpg)

### Launcher

![Options: Launcher](docs/images/15-options-launcher.jpg)

- **Theme** opens the themes as pictures. The launcher shows the highlighted one at once; it stays only when you choose it.
  **Default** is midnight blue with silver-blue edges and gold titles, with buttons painted in brush strokes like the sky behind them; the
  in-game menus use the same colours. **Gilt** is the black and gold look, **Classic** the see-through gold one, and **Dark** is the crimson-moon look. Behind them is an oil painting that paints itself while you
  watch: moonlit clouds roll round a full moon and slowly change shape, and embers drift past. It stops while the game is in front.
- **Get more**, the last picture, opens [Downloads](#downloads) with the themes to download.
- **More** (Y, or the Menu key) installs, exports or deletes a theme. **Install theme** adds a `.sc6theme` file someone shared. Dropping one into the themes folder also installs it.
- **Theme editor** makes a new theme or opens one you have installed. Every change shows at once behind the editor;
  nothing is kept until you save. Its settings are on tabs (**LB / RB**, or **Page Up / Page Down**):
  - **Colours**: every colour of the launcher, each with its own see-through slider.
  - **Font**: any font installed on your PC, or a font file of your own. Fonts whose maker allows sharing are packed
    into the theme, so the people you share it with see them without installing anything.
  - **Background**: a built-in scene, a picture, or videos. You can add a **16:9**, a **21:9** and a **48:9** video
    (mp4 or webm, no sound); the launcher plays the one that fits the window best.
  - **Shapes**: the corners of panels and buttons (square, rounded, cut, scooped, notched, pill, pointed), their size,
    the border thickness, the gold corner marks, and buttons that are plain or painted with brush strokes.
  - **Layout**: **Arrange screens** shows each screen with a handle on every block. Drag a block to move it and its
    corner to resize it; it snaps to a grid (1, 2.5 or 5 %, or off). With keys or a controller, press **A** on a block,
    then the arrows: **A** again switches from moving to resizing. **LB / RB** change screens.
  - **Sounds**: your own menu music and interface sounds.

![Theme editor](docs/images/18-theme-editor.jpg)

![Arrange screens](docs/images/19-arrange-screens.jpg)

- **Test theme** closes the editor so you can try the theme all over the launcher; the bar at the bottom brings you
  back. **Tutorial** in the editor walks you through every part of it.
- **Made by** is your account's name. When you edit a theme someone else made, their name stays and yours is added
  as **Edited by**. If you save or install a theme with a name you already have, the launcher asks first: overwrite
  it, keep both with a version number (v1, v2, ...), rename it, or go back.
- A theme is a `.sc6theme` file: **Save and export** makes one to share. [docs/theme-template](docs/theme-template)
  lists every setting.
- **Health bar themes** are made in [Options → Advanced → Health bars](#advanced-health-bars), not in the theme editor:
  - **Make your own** makes a starter pack from your copy of the game, with every fight picture it can replace, and
    opens its folder. Paint over the pictures you want to change and delete the rest.
  - The pack's `bars.json` names the pack and its author, maps each game picture to your PNG, and can also recolour
    the pictures you didn't draw (`recolor`), set the life bar's colours for full, normal, low and almost empty health
    (`barColors`), and dress Conventus's own in-game overlay: the player name tags (`playerName`) and its colours and
    font (`theme`, using the same names as a launcher theme).
  - **Apply** to try it in a fight, then **Export** to share it as a `.sc6bars` file. **Conventus Gilt** is a full
    example, and its menu colours are those of the launcher's Default look.
- **Background**: the theme's own, or another scene.
- **Menu music** and **interface sounds** come from your own game files, each with its own volume. The menu track is one of
  SOULCALIBUR II if you own DLC5 (Character Creation Set B), one of SOUL EDGE if you own DLC3 (Set A), else the game's main
  menu theme.
- **Show my Steam picture**: on by default. Turn it off to stop sharing your picture; this also removes it from the
  lobby.
- **Filter chat** shows strong swearing and slurs in chat as `****`, only on your PC. Words with a space between each letter count too.

### Advanced: lighting and ground

![Options: Lighting](docs/images/21-options-lighting.jpg)

Five switches for better shadows and shading: soft shadows, contact shadows, distant shadows, deeper ambient shading and
brighter bounce light. A sixth, **Glowing eyes and weapons**, makes the parts of a fighter that shine, like Nightmare's eyes, glow brighter.
A seventh, **Firelight on Astral Chaos**, lets the giant burning eye behind that stage light up the floor and the fighters.
All are off in the original game. They apply at once; if the frame rate drops, turn them off one by one.

| The game's own look | Every lighting switch on, suggested fighter lighting |
|---|---|
| ![Astral Chaos as the game draws it](docs/images/64-astral-own.jpg) | ![Astral Chaos with every lighting switch on](docs/images/65-astral-all-on.jpg) |

**Brightness** makes the whole picture darker or brighter, from 40% to 130%; 100% is the original game. **Lighter shadows** is a slider that brings out more detail in the dark parts of the picture. Both are only for players without HDR: while HDR output
is on they do nothing, since HDR has sliders of its own. Each screen keeps its own values.

**Fighter lighting per stage** makes the fighters look like they stand in the stage. The game lights them with extra lights of their own, which look
pasted on in dark places. Choose a stage and set two sliders and a switch; the right picture follows them, beside the game's own look:

- **Fighter lights**: how strong those extra lights are, from 0 to 100% of the game's own.
- **Stage light**: the stage's sun, moon or window light, from 100 to 200%. It falls on the fighters too.
- **Stage colors**: gives those extra lights the colors of the stage, like orange at sunset or blue under the moon. One of them shines up
  from below in the color of the floor. On Astral Chaos this is the Firelight switch.

On a controller, **LB / RB** go through the stages, **Y** is Use suggested and **X** is Reset stage.

**Use suggested** takes the suggested values for that stage, **Reset stage** and **Reset all** go back to the game's own look. Changes apply at once,
also in a fight, and only on your screen.

**Ground textures** opens [Downloads](#downloads), where you get sharper ground for 10 stages. The button then shows whether they are on or off.

### Advanced: health bars

Swap the game's health bars, timer and fight lettering for other pictures.

![Options: Health bars](docs/images/55-options-health-bars.jpg)

- **Conventus Gilt** and **Conventus Moonlit** come with the launcher; Moonlit is on from the start. It puts the painted moon behind the
  timer, with silver-blue health and small moons for won rounds. The button with its name opens all packs as
  pictures; choose one to use it. The game loads health bars when it starts, so choosing one restarts it (never during a match). **The game's own** puts the original bars back.
- **More** (Y, or the Menu key) holds the rest. **See every picture** shows each one as **Game | Pack**.
- **Make your own** makes a pack holding the game's own health bar pictures, read from your copy of the game, and opens
  its folder. Paint over them in any paint program (keep each picture's size; another size is stretched to fit), then
  press **Apply again**. **Export** saves a pack as a `.sc6bars` file to share; **Install a pack**, or dropping a `.sc6bars` into the
  packs folder, adds one. Before sharing, delete the pictures you did not change.
- A pack can also recolour the game's other fight pictures (the soul gauge, hit and K.O. effects) without drawing them, and
  choose the life bar's colours for full, normal, low and almost empty health.
- Only your game shows your bars: your opponent and anyone watching see their own. Nothing about them goes online.

**19 ready-made packs** are on the [health bar packs page](https://github.com/Long-time-listener-first-time-modder/conventus/releases/tag/healthbar-packs-1).
Each has its own life bars, timer, soul gauge, fight lettering and win and lose art:

![The 19 health bar packs](docs/images/60-health-bar-packs.jpg)

1. In **Options > Advanced > Health bars**, open the packs, choose **Get more** at the end and then **Download** on the packs you want.
2. Press **Done**, open the packs again and choose one.

A file you have already: **More**, then **Install a pack** and pick it, or **Open folder** and copy it in.

How it works: the launcher rebuilds those game pictures from the pack, in the game's own size and format, into
`Content\Paks\~mods\zzz_ConventusHealthBars_P.pak`. When the game updates, it rebuilds the pak before the next start.
Uninstalling Conventus deletes it. Pack format: [docs/design/specs/2026-12-20-health-bar-packs-design.md](docs/design/specs/2026-12-20-health-bar-packs-design.md).

### Downloads

Extra ground textures, themes and health bars, straight from this project's release page. The window opens with **Ground
textures** and with **Get more** at the health bars, both in Options > Advanced, and with **Get more** in Options > Launcher.

- **Ground textures** are sharper ground pictures for 10 stages, drawn new for Conventus: about 0.8 GB to download and 1 GB on your
  drive. They stay off until you switch them on, and switching restarts the game. **Remove** frees the space again.
- **Ruins of the Creators** gets moss, cracks and ivy instead, on the floor, the towers and the columns in the sea. The download
  holds only what we painted: your launcher lays it over the pictures from your own game files, which takes about 20 seconds.
- **Themes** and **health bars** are installed as soon as they are downloaded. You then pick them in Options.
- **Cancel** stops a download. It goes on where it stopped when you start it again, also after a lost connection.
- During a match nothing is downloaded or installed: a running download waits until the match is over.
- Only your game shows any of this. Your opponent needs nothing.

The launcher takes files only from this project's GitHub releases and checks each one against the list's SHA-256 before opening it.
It sends nothing about you. The ground files hold only our own pictures: the launcher joins them with your copy of the game into
`Content\Paks\~mods\zzz_ConventusGround_*.pak`, checks them again after a game update, and the uninstaller deletes them.

### Help

![Options: Help](docs/images/16-options-help.jpg)

- **Send report** sends the mod's own logs, and Windows' crash records for the game if there are any, to the
  developers when something went wrong. You see the list of files first. Your Windows user name and IP addresses are
  removed.

  ![Send report](docs/images/28-send-report.jpg)

- **Test match vs scripted opponent** checks the netplay path on your PC: a GGPO match against a scripted opponent.

### Account and Advanced

![Options: Account](docs/images/26-options-account.jpg)

- **Account**: **Edit profile**, **View my profile** and **Log out**.
- **Delete account** erases your account for good: name, ranks, record, titles, badges and friends. It asks for your
  password, then asks once more. It is refused during a match or a running tournament.

  ![Delete account](docs/images/56-delete-account.jpg)

- **Advanced: troubleshooting**: a switch for each number of the small performance panel at the bottom left of a fight:
  **FPS**, **Frame time** (average of the last second), **Slowest frame** (of the last second) and **Input delay**. Input delay is how
  many frames a button waits before the fight uses it: the game's own frame plus, in a match, the match's input delay. Your controller, graphics card and screen
  add to it and are not counted. Also **Show the game window while it loads** (for troubleshooting), the game and mod folder, and the
  **lobby server** address. Only change the server to test another one; both players must use the same server.

![Options: Advanced](docs/images/17-options-advanced.jpg)

![The performance panel in a fight](docs/images/66-performance-panel.jpg)

## Controls

Xbox, PlayStation, Switch and other USB or Bluetooth controllers and fightsticks work in the launcher and in fights. A
controller the launcher does not know opens **Set up controller** at its first press: press each button it asks for, once.
Button icons follow the controller you use (Xbox, PlayStation, Switch, or the button's position when its labels are unknown);
**Options > Controls > Button icons** fixes one set.

If Share / View and Options / Menu do nothing on a fightstick, switch off its tournament lock, then run **Set up controller** again.

Every launcher screen, and the mod's menus over the game, work with the **mouse**, the **keyboard** and a **gamepad**. Whichever you used last steers, so only one
thing is ever highlighted; the mouse pointer hides until you move it.

| Action | Keyboard | Pad |
|---|---|---|
| Move | W A S D | D-pad / left stick |
| Select / confirm | Space (or Enter) | A |
| Highlight the Menu / return button; again: go back | Tab (Esc in a text field) | B |
| Cancel a window | Tab or Esc | B |
| Switch tabs (Options, Leaderboard, tournaments, …) | Q / E | LB / RB |
| Switch the sections inside a tab, or a bracket's side | Z / C | LT / RT |
| Lobby: next or previous window (chat, Looking to fight, Not searching) | Z / C | LT / RT |
| A player's menu: profile, challenge, add friend | Menu key, or right-click | Y |
| Leave a text field | Up / Down arrow, or Tab | D-pad |
| Open the Practice menu | Tab | Start, or Back + X |
| Reset positions in Practice | — | Back + A |
| Fullscreen or side by side (spectating) | Tab | Back / View |

The prompts in the bottom-right corner show what each button or key does on the current screen. On the D-pad prompt the directions
that do nothing there are faded. While you type in a text field, Page Up / Page Down switch the tabs.

## Troubleshooting

- **The game never gets ready**: start SOULCALIBUR VI once on its own, through to its main menu, then try again.
  Options → Advanced → *Show the game window while it loads* shows what it is doing.
- **The game window doesn't hide or come forward**: the game was probably switched to exclusive fullscreen in its own
  Options. Restart it (Options → Screen → **Apply**): the launcher starts it borderless again.
- **A match dropped or desynced**: use Options → Help → **Send report**, and say when it happened.
- **Frame rate drops on Far Away Meadows above 4K**: this stage is the heaviest at very high resolutions, even on a
  fast PC (seen on an i7-12700K with an RTX 3080). Lower **Render scale** in Options → Game, or turn off the
  [Lighting](#advanced-lighting-and-ground) switches one by one.
- **Opponent can't connect**: both players must use the same lobby server (Options → Advanced). Strict routers can
  block peer-to-peer play; a wired connection helps.

## Hosting a server

The lobby server is a single program, `conventus-server`, for Windows and Linux. It handles logins, chat, lobbies,
matchmaking and the introduction between two players' PCs; the fights themselves go PC to PC, so the smallest server
is enough. It needs no Node.js, no database and nothing else installed.

**Ready-made downloads** for Windows (`conventus-server-<version>-windows-x64.zip`) and Linux
(`conventus-server-<version>-linux-x64.tar.gz`) are under **Assets** on the [Releases](https://github.com/Long-time-listener-first-time-modder/conventus/releases) page. A release
without them has no server changes: use the newest one that has them. Unpack it and run it; the `HOSTING.md` inside has the
settings. You can also build it yourself, as below.

- **On a Linux server (VPS)**, so it stays online for everyone: follow
  [docs/server-setup.md](docs/server-setup.md), written for someone who has never set up a server.
- **On your Windows PC**, for testing or a LAN: install [Rust](https://rustup.rs), then double-click
  **`start-lobby.bat`** in a copy of this repository. It stops the running lobby, rebuilds it from the newest code and
  starts it. Allow it through Windows Firewall when asked.

Either way, players connect to it on **TCP 7460** (logins, lobbies, matchmaking) and **UDP 7461** (the introduction
between two PCs, and spectating), and point their launcher at it with **Server…** on the login screen.

The server has its own version number, separate from the launcher's, and prints it when it starts. A launcher and a server work together when their netcode build stamp matches, not their
version numbers. The public server also takes only the launcher from the [Releases](https://github.com/Long-time-listener-first-time-modder/conventus/releases) page: one you build or change yourself
can join your own server, not that one. Its chat opens once SOULCALIBUR VI has started with your account.
When the build stamps differ, the launcher shows **Update required** or **Server update needed**.

[docs/server-setup.md](docs/server-setup.md) also covers updating, backups, secure `wss://` addresses, every setting,
Windows services and Docker.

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
cd server; npm install; npm test                              # tests of the Rust lobby server
npm run launcher                                              # open the launcher against a local server
hook\build.bat                                                # rebuild hook\out\sc6hook.dll and run its tests
.\installer\build.ps1                                         # installer\out\Conventus-Setup-<version>.exe
.\installer\build.ps1 -Lobby ws://your-host:7460/ws            # the same, with your own server as the default
```

`hook/out/sc6hook.dll` is kept in the repository so the launcher and installer work without MSVC; everything else in
`hook/out/` is build output. [docs/developer-notes.md](docs/developer-notes.md) has more detail on every component,
environment variable and test rig.

## Project layout

| Folder | What is in it |
|---|---|
| [`ui/`](ui) | The launcher's screens (HTML, CSS, JS) |
| [`bridge/`](bridge) | The launcher program (Node.js): starts the game, talks to the lobby server and the mod |
| [`hook/`](hook) | `sc6hook.dll` (C): rollback netcode, inputs, in-game overlay, with its own copy of [GGPO](hook/ggpo) |
| [`game/`](game) | The Lua mod that starts matches and reads the game's menus |
| [`rust-server/`](rust-server) | The lobby server (Rust) |
| [`server/`](server) | The lobby server's tests, and the list of fighters |
| [`obs-plugin/`](obs-plugin) | OBS Studio plugin: each commentator as their own audio source |
| [`installer/`](installer) | Builds the Windows setup program |
| [`deploy/`](deploy) | Service and proxy files for a hosted server |
| [`tools/`](tools) | Scripts for server owners, art and pack generators, [listed by purpose](tools/README.md) |
| [`docs/`](docs) | [All documentation](docs/README.md): developer notes, server setup, theme guides, designs |

[The coding-agent guide](AGENTS.md) contains the repository map, commands and rules. The
[agent context](agents/README.md) also links archived agent reviews; [MODLOG.md](MODLOG.md) is the shared development log.

## Contributing

Bug reports, desync reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License and credits

Original Conventus code is licensed under the [MIT License](LICENSE). Third-party components retain their own licenses,
including vendored GGPO ([MIT](hook/ggpo/LICENSE)) and the Cinzel Decorative font
([SIL Open Font License 1.1](ui/fonts/CinzelDecorative-LICENSE.txt)). The MIT license does not cover SOULCALIBUR VI
materials, screenshots, recordings or other third-party assets. Also uses UE4SS (MIT) and ws (MIT).

SOULCALIBUR is a trademark of Bandai Namco Entertainment. This is an unofficial fan project, not affiliated with or
endorsed by Bandai Namco. You need your own copy of the game: this project does not include its files, music, sounds or
fonts. The pictures on this page, the launcher's pictures of outfits and weapons, and the fighters on its closing screen are
screenshots and recordings of the launcher and the game running; the characters and art in them belong to Bandai Namco Entertainment.

The ear profiles for headphone 3D sound (ui/ears) come from the [IRCAM Listen HRTF database](http://recherche.ircam.fr/equipes/salles/listen/) (Olivier Warusfel, Room
Acoustics Team, IRCAM, Paris), "public and available for any use". Thanks to kcat for [OpenAL Soft](https://github.com/kcat/openal-soft) and
[DSOAL](https://github.com/kcat/dsoal), whose file format these profiles use; to IDrinkLava, whose [DSOAL guide](https://www.nexusmods.com/newvegas/mods/65094) and
ear test video our ear test is based on; and to Kittaywoman for the [updated DSOAL configs](https://www.nexusmods.com/newvegas/mods/88098).

The full moon on the Crimson moon background (ui/moon.webp) is cut from a photo courtesy of NASA.

Thanks to AtrumRuina on Reddit for the heads-up on customized Nightmare's cramped claw.
