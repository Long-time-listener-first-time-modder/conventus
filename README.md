# SC6 Netplay (Conventus)

An unofficial, community-run online mode for **SOULCALIBUR VI** (Steam, PC). It brings its own launcher, lobby server,
casual and ranked matchmaking, lobbies, live spectating, friends, HDR and graphics settings, its own Practice menu, themes
and peer-to-peer rollback. It never touches Bandai Namco's official online.

**The netcode is an updated hybrid of GGPO**, with modern improvements and designed with 3D fighting games in mind. It
blends rollback with a small input delay that adapts to your connection. See [The netcode](#the-netcode).

![Title screen](docs/images/00-title.jpg)

| | |
|---|---|
| ![VS screen](docs/images/38-vs.jpg) | ![An online fight](docs/images/37-online-fight.jpg) |
| ![Watching a fight beside the chat](docs/images/32-watch.jpg) | ![The after-battle menu](docs/images/34-after-battle.jpg) |

> **Status: alpha (v0.3.12-alpha).** Matches between two PCs work, including rollback at 100-150 ms. Expect bugs, and
> use **Options → Help → Send report** in the launcher when something breaks.

**Contents:** [Install](#install) · [First start](#first-start) · [The main menu](#the-main-menu) ·
[Casual](#casual-quick-match-lobbies) · [Practice](#practice) · [Character select](#character-select) ·
[In the fight](#in-the-fight) · [Spectating](#spectating) · [After the fight](#after-the-fight) · [Ranked](#ranked) · [Friends](#friends) ·
[Character creator](#character-creator) · [Options](#options) ·
[Controls](#controls) · [Troubleshooting](#troubleshooting) · [Hosting a server](#hosting-a-server) ·
[Build from source](#build-from-source)

> **Tip:** GitHub's **Outline** button (the list icon at the top right of this file) shows every section and
> sub-section, so you can jump around without scrolling.

---

## Install

1. Own SOULCALIBUR VI on Steam and **start it once normally**, through to its main menu, then quit. The setup checks
   for this, because the game creates its settings and save on that first run.
2. Download `Conventus-Setup-<version>.exe` (for example `Conventus-Setup-0.3.12-alpha.exe`) from the
   [Releases](../../releases) page. It is under **Assets** of the newest release whose tag starts with `v`.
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
the game is ready by the time you pick a mode. The bar on the title screen shows its progress.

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

![The offline menu](docs/images/40-offline.jpg)

The launcher starts the game **borderless**, because exclusive fullscreen does not hide cleanly. Resolution, display mode
and the monitor or TV are in [Options → Screen](#screen).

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

Pictures show next to names everywhere in the launcher: lobbies, chat, friends, character select and the VS screen.
Players without a picture get a gold letter crest, as in the screenshots here.

**Log out** is at the bottom of the card, and **Send report** is just under it.

| Entry | What it is |
|---|---|
| **Casual** | Quick match, the lobby browser, and practice |
| **Ranked** | Rated matches in two rule sets, and the leaderboards |
| **Friends** | Your friends list, requests and blocks |
| **Tournament** | Double elimination brackets up to 500 players, with staff roles, stream tools and upcoming tournaments |
| **Character creator** | The game's own Character Creation |
| **Options** | Game graphics and sound, screen and HDR, lighting, button bindings, launcher theme and music, help, account and advanced settings |

## Casual: quick match, lobbies

![Casual menu](docs/images/03-casual.jpg)

- **Quick match** finds anyone else who is searching. **B / Esc** stops the search.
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

2. Pick the stage. The last tile is **Random stage**.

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

1. Move with the arrows or d-pad and press **Enter / A** on a fighter.
2. Pick a **Color** (usually 1-4), then a **Weapon** (usually 1-7), then **Confirm**. **B / Esc** goes back one step.

   ![Color and weapon](docs/images/24-color-weapon.jpg)

3. If both players pick the same fighter in the same color, player 2 gets the next color.

More options on this screen:

- **Random** picks a fighter for you.
- A DLC fighter you don't own shows a **Buy** pop-up. You can still fight against it.
- Where created fighters are allowed (Casual, lobby matches, No Holds Barred Ranked and Training), the
  **compass tile** opens your Character Creation fighters. A created fighter keeps its own colors and weapon.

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

When the match ends, an overlay appears over the game. It replaces the game's own result menu, and both players see
the same choices:

![The after-battle menu](docs/images/34-after-battle.jpg)

| Choice | What happens |
|---|---|
| **Rematch** | The same fighters and stage restart at once, without reloading, once both players pick it |
| **Change character** | Pick a new fighter; the match reloads with it once both players are ready |
| **Change stage** | Losers' choice: only the player who lost the fight can pick the next stage. The match reloads there once both players are ready |
| **Leave** | Ends the set and goes back to searching (or to the lobby) |

The overlay works with the mouse, keyboard (arrows, Enter, Esc) and pad, and it waits 30 seconds. When one player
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

**Search filters** limit who you are offered:

- connection quality and the opponent's connection type (wired or Wi-Fi);
- maximum ping;
- how far above or below your rank an opponent may be.

You only meet players whose filters you pass too. When a match is found, a countdown asks you to **Accept** (A).
**B** declines.

**Leaderboard** shows the top fighters of each ranked mode (switch with LB / RB).

![Leaderboard](docs/images/27-leaderboard.jpg)

## Friends

![Friends](docs/images/08-friends.jpg)

- **Add friend**: type a fighter name. They get a request they can **Accept**, **Decline** or **Block**.
- **Your friends** lists who is online first, and what they are doing: in the menus, searching, or in a match.
- **Remove** ends a friendship. **Block** hides that player's requests for good.

Limits: up to 200 friends and 50 pending requests. The list refreshes every 10 seconds while it is open.

## Tournaments

**Tournament** on the main menu lists the tournaments on your lobby server. **Create tournament** makes one: 4 to 500
players, double elimination, sets best of 3 and the grand final best of 5. Games are unrated.

1. **Invite only** (ticked by default) hides it from the list: hand out invite codes, then press **Go public**.
2. Players **Join**, then **Check in**. The Creator presses **Start tournament**; anyone not checked in is left out.
3. The bracket runs on its own: each set is called, both players press **Ready**, and results move winners and losers on.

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

### Big tournaments

- Up to **500 players**. A bracket over 32 players shows one side and two rounds at a time: **Winners**, **Losers**,
  **Grand final**, ‹ › between rounds, **Now** for the round being played, and **Find a player**.
- The Players list, the Mods' Sets list and the Stream crew board have the same search.
- Tournaments of **50 players or more** can show an **icon** on the tournament list (Organizer tab, **Tournament icon**).
- Updates are small: the server sends only what changed, at most twice a second, so 500 players don't slow it down.
  Chat is in slow mode (one line every 5 seconds; staff are not slowed).

### Upcoming tournaments

The panel under your profile on the main menu shows the tournaments people have announced, one at a time. **Announce**
opens a short form: name, day and time (in your own time zone), players and a line about it. A Creator or Mod can link
their own tournament, so the news gets a **Join** or **Watch** button. Web addresses aren't allowed. Each player can
have 3 announcements up, and each goes away 6 hours after its start.

### Bracket data for web pages and graphics

**Download** above the bracket saves it as JSON (names, seeds, scores, where each winner and loser goes next) or CSV.
While a tournament is public, web pages can also read it from the lobby server:

| Address | What it gives |
|---|---|
| `https://<server>/tournament/<id>` | the bracket as JSON |
| `https://<server>/tournament/<id>/live` | a live feed (Server-Sent Events): the bracket first, then a `set` event each time a score or result changes, and a `tournament` event when it starts, pauses or ends |

Both say who may read them with `Access-Control-Allow-Origin: *`, so any web page can use them. Private
tournaments give nothing.

## Character creator

**Character creator** opens the game's own Character Creation. Leaving it returns you to the launcher.

Your creations can be used online where created fighters are allowed. Your opponent does not need your creation: the
server sends it to them for the match. Only the fighter itself is sent, with no author, ID, date or other personal
data.

If one PC cannot build a creation, the match is cancelled as **no contest** on both PCs instead of starting out of
sync. This only happens when game files are missing or damaged: in Steam, right-click **SOULCALIBUR VI** →
**Properties** → **Installed Files** → **Verify integrity of game files**, then try again.

## Options

Options has nine tabs: Game, Screen, Lighting, Controls, Health bars, Launcher, Help, Account and Advanced. **LB / RB** switch between them
on a pad. Settings with a list of choices show as **‹ value ›**: step through them with Left / Right, or click the
arrows.

### Game

![Options: Game](docs/images/14-options-game.jpg)

- **Quality** is the game's own graphics level. Changing it restarts the game; **Apply** does it for you.
- **Anti-aliasing**: **Steady TAA** keeps thin lines calmer than the game's default.
- **Render scale** draws the game at up to 200 % of your resolution for a cleaner picture. It is kept per screen. Lower
  it if the frame rate drops.
- **Background blur** is the soft focus behind the fighters. Off makes the stage sharp.
- **Game volume**. Music, effect and voice levels are in the game's own Options menu.

Everything but Quality applies at once.

### Screen

![Options: Screen](docs/images/20-options-screen.jpg)

- **Screen** picks the monitor or TV for the game; the launcher moves there too. **Resolution**, **display mode**
  (Borderless or Window) and **V-Sync** are here as well. These restart the game. The mod needs a normal window, so the
  launcher always starts the game borderless: if exclusive fullscreen was picked in the game's own Options, it switches
  back at the next start.
- **HDR output** turns on the game's own HDR for that screen, if the screen supports it and HDR is on in Windows.
  Pick the curve that matches your screen, 1000 nits for most monitors or 2000 nits for bright TVs, then set saturation,
  contrast, mid-tones, brightness, highlights, shadows and the HUD. Each screen keeps its own settings.
- **Adjust in Practice** shows the sliders beside the running game, so you see every change as you make it.

![Adjusting HDR beside the game](docs/images/39-hdr-adjust.jpg)

### Lighting

![Options: Lighting](docs/images/21-options-lighting.jpg)

Five switches for better shadows and shading: soft shadows, contact shadows, distant shadows, deeper ambient shading and
brighter bounce light. All are off in the original game. They apply at once; if the frame rate drops, turn them off one
by one.

### Controls tab

![Options: Controls](docs/images/45-options-controls.jpg)

- **X, Y, A, B, LB, RB, LT, RT** each press a game button (A, B, K, G), a combination such as A+B, or nothing.
- **Use these buttons in fights** turns itself on when you change one. While it is off, the buttons you set in the game's own
  Options count.
- **Left stick moves your fighter**: turn it off to move with the d-pad only, so a drifting stick can't move you.
- Changes apply at once, in Practice and in online matches. The keyboard keeps its own keys. Your opponent needs nothing.

### Health bars tab

Swap the game's health bars for your own pictures.

- **Conventus Gilt** comes with the launcher. Pick a pack and press **Apply**. The game loads health bars when it starts, so Apply restarts it (never during a
  match). **The game's own** puts the original bars back.
- Each picture shows as **Game | Pack**, so you see what changes before you apply it.
- **Make your own** makes a pack holding the game's own health bar pictures, read from your copy of the game, and opens
  its folder. Paint over them in any paint program (keep each picture's size; another size is stretched to fit), then
  press Apply. **Export** saves a pack as a `.sc6bars` file to share; **Install pack**, or dropping a `.sc6bars` into the
  packs folder, adds one. Before sharing, delete the pictures you did not change.
- A pack can also recolour the game's other fight pictures (the soul gauge, hit and K.O. effects) without drawing them, and
  choose the life bar's colours for full, normal, low and almost empty health.
- Only your game shows your bars: your opponent and anyone watching see their own. Nothing about them goes online.

How it works: the launcher rebuilds those game pictures from the pack, in the game's own size and format, into
`Content\Paks\~mods\zzz_ConventusHealthBars_P.pak`. When the game updates, it rebuilds the pak before the next start.
Uninstalling Conventus deletes it. Pack format: [docs/superpowers/specs/2026-12-20-health-bar-packs-design.md](docs/superpowers/specs/2026-12-20-health-bar-packs-design.md).

### Launcher

![Options: Launcher](docs/images/15-options-launcher.jpg)

- **Theme**: **Default** is the Conventus Gilt look, which matches the Conventus Gilt health bars. **Classic** is the
  earlier see-through gold look, and **Dark** is the crimson-moon look: a softly glowing full moon whose light catches
  the drifting clouds as they pass in front of it.
- **Install theme** adds a `.sc6theme` file someone shared. Dropping one into the themes folder also installs it.
- **Theme editor** makes a new theme or opens one you have installed. Every change shows at once behind the editor;
  nothing is kept until you save. Its settings are on tabs (**LB / RB**, or **Page Up / Page Down**):
  - **Colours**: every colour of the launcher, each with its own see-through slider.
  - **Font**: any font installed on your PC, or a font file of your own. Fonts whose maker allows sharing are packed
    into the theme, so the people you share it with see them without installing anything.
  - **Background**: a built-in scene, a picture, or videos. You can add a **16:9**, a **21:9** and a **48:9** video
    (mp4 or webm, no sound); the launcher plays the one that fits the window best.
  - **Shapes**: the corners of panels and buttons (square, rounded, cut, scooped, notched, pill, pointed), their size,
    the border thickness and the gold corner marks.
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
- **Health bar themes** are made in [Options → Health bars](#health-bars-tab), not in the theme editor:
  - **Make your own** makes a starter pack from your copy of the game, with every fight picture it can replace, and
    opens its folder. Paint over the pictures you want to change and delete the rest.
  - The pack's `bars.json` names the pack and its author, maps each game picture to your PNG, and can also recolour
    the pictures you didn't draw (`recolor`), set the life bar's colours for full, normal, low and almost empty health
    (`barColors`), and dress Conventus's own in-game overlay: the player name tags (`playerName`) and its colours and
    font (`theme`, using the same names as a launcher theme).
  - **Apply** to try it in a fight, then **Export** to share it as a `.sc6bars` file. **Conventus Gilt** is a full
    example, and the launcher's Default look matches it.
- **Background**: the theme's own, or another scene.
- **Menu music** and **interface sounds** come from your own game files, each with its own volume.
- **Show my Steam picture**: on by default. Turn it off to stop sharing your picture; this also removes it from the
  lobby.
- **Filter chat** shows strong swearing and slurs in chat as `****`, only on your PC.

### Help

![Options: Help](docs/images/16-options-help.jpg)

- **Send report** sends the mod's own logs, and Windows' crash records for the game if there are any, to the
  developers when something went wrong. You see the list of files first. Your Windows user name and IP addresses are
  removed.

  ![Send report](docs/images/28-send-report.jpg)

- **Test match vs scripted opponent** checks the netplay path on your PC: a GGPO match against a scripted opponent.

### Account and Advanced

![Options: Account](docs/images/26-options-account.jpg)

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
| Highlight the Menu / return button; again: go back | Esc | B |
| Cancel a window | Esc | B |
| Switch tabs | Page Up / Page Down, or Q / E | LB / RB |
| Lobby: next or previous window (chat, Looking to fight, Not searching) | Page Up / Page Down | LT / RT |
| Open the Practice menu | Tab | Start, or Back + X |
| Reset positions in Practice | — | Back + A |
| Fullscreen or side by side (spectating) | Tab | Back / View |

The prompts in the bottom-right corner show what each button does on the current screen.

## Troubleshooting

- **The game never gets ready**: start SOULCALIBUR VI once on its own, through to its main menu, then try again.
  Options → Advanced → *Show the game window while it loads* shows what it is doing.
- **The game window doesn't hide or come forward**: the game was probably switched to exclusive fullscreen in its own
  Options. Restart it (Options → Screen → **Apply**): the launcher starts it borderless again.
- **A match dropped or desynced**: use Options → Help → **Send report**, and say when it happened.
- **Frame rate drops on Far Away Meadows above 4K**: this stage is the heaviest at very high resolutions, even on a
  fast PC (seen on an i7-12700K with an RTX 3080). Lower **Render scale** in Options → Game, or turn off the
  [Lighting](#lighting) switches one by one.
- **Opponent can't connect**: both players must use the same lobby server (Options → Advanced). Strict routers can
  block peer-to-peer play; a wired connection helps.

## Hosting a server

The lobby server is a single program, `conventus-server`, for Windows and Linux. It handles logins, chat, lobbies,
matchmaking and the introduction between two players' PCs; the fights themselves go PC to PC, so the smallest server
is enough. It needs no Node.js, no database and nothing else installed.

**Ready-made downloads** for Windows (`conventus-server-<version>-windows-x64.zip`) and Linux
(`conventus-server-<version>-linux-x64.tar.gz`) are under **Assets** on the [Releases](../../releases) page. A release
without them has no server changes: use the newest one that has them. Unpack it and run it; the `HOSTING.md` inside has the
settings. You can also build it yourself, as below.

- **On a Linux server (VPS)**, so it stays online for everyone: follow the steps just below.
- **On your Windows PC**, for testing or a LAN: install [Rust](https://rustup.rs), then double-click
  **`start-lobby.bat`** in a copy of this repository. It stops the running lobby, rebuilds it from the newest code and
  starts it. Allow it through Windows Firewall when asked.

Either way, players connect to it on **TCP 7460** (logins, lobbies, matchmaking) and **UDP 7461** (the introduction
between two PCs, and spectating), and point their launcher at it as in [step 9](#9-point-your-launcher-at-it).

The server has its own version number, separate from the launcher's; it prints it when it starts
(for example `conventus-server 0.3.8-alpha`). A launcher and a server work together when their netcode build stamp matches, not their
version numbers. When it doesn't, the launcher shows **Update required** or **Server update needed**.

### Set up your own server, step by step

These steps are for a fresh **Ubuntu 24.04** server with a public IPv4 address, such as the smallest DigitalOcean
droplet (1 GB of memory). Any provider works. In the commands, replace `YOUR-SERVER-IP` with your server's IP address.

#### 1. Log in to the server

New servers usually let you log in as `root` with the SSH key or password you chose when you made it.

- **Windows with PuTTY:** under **Session**, enter `YOUR-SERVER-IP` as the **Host Name** (port 22). If you use a key,
  pick your `.ppk` file under **Connection → SSH → Auth → Credentials**. Click **Open** and log in as `root`.
  In PuTTY, a right-click pastes.
- **Windows PowerShell, macOS or Linux:** `ssh root@YOUR-SERVER-IP`

Every command below runs as `root`. If you logged in as another user, run `sudo -i` first.

#### 2. Add swap (servers with 2 GB of memory or less)

Building the server needs about 600 MB of memory. Swap is disk space the server can use as extra memory, so the build
can't run out on a small machine. Skip this step if `free -h` already shows a `Swap:` line with a size above zero.

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
echo 'vm.swappiness=10' > /etc/sysctl.d/99-swap.conf && sysctl -p /etc/sysctl.d/99-swap.conf
```

The second line keeps the swap after a reboot. The third tells Linux to use it only when memory runs low.
`free -h` now shows `Swap: 2.0Gi`.

#### 3. Install the build tools and Rust

```bash
apt update && apt install -y build-essential git curl
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source ~/.cargo/env
```

`cargo --version` should now print a version number. (In a new login, `cargo` is found by itself.)

#### 4. Download the code

```bash
cd ~ && git clone https://github.com/Long-time-listener-first-time-modder/conventus.git
```

#### 5. Build the server

```bash
cd ~/conventus/rust-server && cargo build --release -p conventus-server -j 1
```

`-j 1` builds one piece at a time, which keeps the memory use low. On a 1 GB server it takes about 10 to 20 minutes and
ends with a line that starts with `Finished`. The program is now at `~/conventus/rust-server/target/release/conventus-server`.

#### 6. Install it as a service

A service starts the server when the machine boots, keeps it running after you log out, and restarts it if it ever
crashes. The repository has a service file in [`deploy/sc6netplay.service`](deploy/sc6netplay.service); these commands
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
proxy in front of the server, which needs a domain name; see [Secure connections](#secure-connections-with-a-domain)
below. To change other settings, such as the oldest launcher version the server accepts (`SC6_MIN_VERSION`), edit
the file with `nano /etc/systemd/system/sc6netplay.service`, then run
`systemctl daemon-reload && systemctl restart sc6netplay`. Every setting is listed in
[docs/server-setup.md](docs/server-setup.md#settings).

#### 7. Open the ports

```bash
ufw allow OpenSSH && ufw allow 7460/tcp && ufw allow 7461/udp && ufw --force enable
```

Keep `ufw allow OpenSSH` first: turning the firewall on without it would lock you out. If you also made a firewall
in your provider's dashboard (for example a DigitalOcean Cloud Firewall), open **TCP 7460** and **UDP 7461** there too.

#### 8. Check that it's running

```bash
systemctl status sc6netplay
```

It should say `active (running)`. Press `q` to leave that screen. Then, on your own PC, open
`http://YOUR-SERVER-IP:7460/health` in a browser. It shows `{"ok":true,"online":0}`, where `online` is the number of
players connected.

#### 9. Point your launcher at it

On the launcher's login screen, click **Server…**, enter `ws://YOUR-SERVER-IP:7460/ws` and click **Save**. The same
address is also under **Options → Advanced**. **Default** goes back to the address the launcher came with.

Both players in a match must use the same server, so give your friends the same address. To hand out a setup that
uses your server by default, build it with `.\installer\build.ps1 -Lobby ws://YOUR-SERVER-IP:7460/ws` (see
[Build from source](#build-from-source)), or edit `app\config.json` in an installed copy:
`{"lobby": "ws://YOUR-SERVER-IP:7460/ws"}`.

### Looking after your server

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

### Secure connections with a domain

The steps above use plain `ws://`, which the launcher accepts. For a secure `wss://` address you need a domain name
pointing at the server, and a proxy such as Caddy in front of port 7460. In that case leave `SC6_BIND=127.0.0.1` in
the service file and open TCP 80 and 443 instead of 7460; UDP 7461 still goes straight to the server.
[docs/server-setup.md](docs/server-setup.md) has the Caddy and nginx settings, and also covers running the server as a
Windows service and in Docker.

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
.\installer\build.ps1                                         # installer\out\Conventus-Setup-<version>.exe
.\installer\build.ps1 -Lobby ws://your-host:7460/ws            # the same, with your own server as the default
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
| [`obs-plugin/`](obs-plugin) | OBS Studio plugin: each tournament commentator as their own audio source |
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
endorsed by Bandai Namco. You need your own copy of the game: this project does not include its files, music, sounds or
fonts. The pictures on this page, and the launcher's pictures of outfits and weapons, are screenshots of the launcher and the
game running; the characters and art in them belong to
Bandai Namco Entertainment.

The full moon on the Crimson moon background (ui/moon.webp) is cut from a photo courtesy of NASA.
