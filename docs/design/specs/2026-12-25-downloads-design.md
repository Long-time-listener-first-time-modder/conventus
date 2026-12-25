# Downloads inside the launcher (ground textures, themes, health bar packs)

**Why:** players should get the extra packs without leaving the launcher, finding files on GitHub and installing them by hand. The installer
stays small: the ground textures alone are about 1.9 GB on disk.

## What the player sees
- One **Downloads** window in the launcher's own panel style, with three tabs: **Ground textures**, **Themes**, **Health bars**.
- It opens from three places, each on its own tab: a **Get more** button in Options > Health bars and in Options > Launcher (themes), and the
  new **Ground textures** row in the graphics options. Closing it returns to the button that opened it.
- Themes and health bars: a list with picture, name, author and size. Each has one button: **Download**, **Update** or **Installed**.
  Downloading also installs it. It is not put on by itself: the player picks it in the list as today.
- Ground textures: one entry for all stages, with the full size shown and a question before the download starts. Afterwards the row is an
  **On / Off** switch, plus **Remove** to free the space. Off is the default for everyone.
- A progress bar with size and speed, and **Cancel**. A broken download goes on where it stopped.
- Nothing downloads or installs during a match; a running download waits until the match is over.
- The list scrolls inside its own frame. Mouse, keyboard and gamepad all work, with entries in the button legend.

## How it works
- **Catalog:** one file, `packs.json`, on a fixed release named `downloads` in our own repository. It lists type, id, name, author, version,
  size, SHA-256, picture and file. New packs appear without a new launcher version. No list or no internet: a plain message, the rest works.
- **Safety:** HTTPS only, from our repository's release files only (and GitHub's own file servers they redirect to). Size and SHA-256 must match
  before anything is opened. Themes and health bar packs then go through the checks that **Install** uses today.
- **Privacy:** the launcher asks GitHub for files and sends nothing about the player.
- **Ground textures** are one file per stage (28 to 229 MB each on disk), so a break costs little and one stage can be updated alone. A file holds only our
  pictures. The launcher joins them with the small file headers from the player's own game and writes one pak per stage into `~mods`, as for
  health bars; it needs the free space checked first. The game's own files are never changed or published.
- Turning them on or off closes the hidden game and starts it again. After a game update the paks are rebuilt before the game starts. If that
  fails, they are taken out and the game starts with its own floors. The uninstaller deletes them.
- Only this player's screen changes. The opponent needs nothing, and online play is not touched.

## Approaches
1. **Catalog file on a fixed release (picked):** new packs without a launcher update; pictures and names in the list.
2. **Read the release's file list from GitHub's API:** no catalog to keep, but no pictures or authors, and GitHub limits requests per hour.
3. **List built into the launcher:** simplest, but every new pack needs a new launcher version.

## Not part of this
- Packs uploaded by other players, automatic updates of packs, the reimagined textures pack (it can use the same window later).

## Before it can go public (owner decides)
- Uploading the files to the release page.
- Some stages' floor shapes were traced from the game's own pictures.
- There is no theme to offer yet: the Themes tab needs at least one `.sc6theme` file. The 19 health bar packs are already online.
- How much more graphics memory the larger textures need has not been measured.
