# Steam profile pictures - design (short)

## Intent
The profile, and the launcher in general, looks plain. Each player's Steam profile picture is shown everywhere their
name is shown, so the lobby, chat, VS screen and profile feel personal.

## Goals / non-goals
- Goal: your own Steam picture, picked up without any action from you, shown to everyone next to your name.
- Goal: works without a Steam login, API key or Steam web request; your Steam ID is never shown to other players.
- Only the picture is taken from Steam: the Steam name is never read, sent or shown (players keep their Conventus name).
- Non-goal: uploading any other image (only the Steam picture). Non-goal: animated avatars or frames.
- Anti-goal: slowing the lobby, or pictures that cannot be removed if someone uses something offensive.

## Approaches (the user picked 1)
1. **The lobby keeps a copy** (picked: pictures arrive over a connection already open, no Steam ID shared, server cost
   ~5 KB a player).
2. Each launcher fetches from Steam by Steam ID (no server storage, but shows Steam IDs, pictures pop in late or not
   at all for private profiles).

## Design
- **Finding the picture (bridge):** the signed-in Steam user is `HKCU\Software\Valve\Steam\ActiveProcess\ActiveUser`
  (account id); Steam ID = 76561197960265728 + that. The picture is `<Steam>\config\avatarcache\<steamid>.png`
  (184x184). The bridge serves it to the UI on a local route; no picture -> none.
- **Shrinking (UI):** the launcher window draws it to a 96x96 canvas and makes a WebP (about 5 KB). No new packages.
- **Upload:** `POST /avatar` to the lobby with the session token (like `POST /report`), at login and only when the
  picture's hash changed. Server checks: WebP or PNG signature, at most 32 KB, 20 uploads a player a day. Stored as
  `lobby-data/avatars/<playerId>.webp`; the account gets `avatar: <hash>` (not the image, so accounts.json stays small).
- **Profile card:** the picture sits next to the player (friend) ID at the top of the card.
- **Showing:** every member/profile record the server sends carries `avatar` (hash or null). The UI loads
  `GET /avatar/<playerId>?v=<hash>` (cached by the window, so each picture comes once). Elsewhere the picture sits
  left of the name: lobby lists, chat lines, the VS screen name plates and tournament bracket slots.
- **In game (user asked, 2026-12-11):** the overlay shows the two fighters' pictures beside their names: the in-fight
  name tags (HUD `p1`/`p2`) and the watch view's names/score bar. The launcher window decodes each picture to 40x40
  BGRA (the DLL gets no image decoder) and the bridge sends it on the overlay's local UDP channel as a new message
  `'S' '6' 1 13 <slot 0|1><40*40*4 bytes>` (6.4 KB; an empty body clears the slot). The DLL draws it with the gilt
  hairline frame; no picture = the letter crest, drawn in GDI. Chat-widget lines stay text (too many pictures, too
  small to read in game).
- **Picture frame = the theme's frame, everywhere (user asked, 2026-12-11):** in the launcher every picture frame
  uses the active theme's variables (`--t-border` hairline, `--t-selected` corner marks, `--t-panel` behind), so a
  theme change restyles them with everything else. The in-game overlay follows the theme too, for all of it, not
  only the pictures: today its colours are fixed in the DLL (`OV_GOLD`, `OV_LINE`, `OV_PANEL`, `OV_BOX`, `OV_TEXT`,
  ...). The bridge sends the active theme's colours on a new overlay message `'S' '6' 1 14 <JSON palette>` at start
  and on each theme change; the DLL keeps today's values as the default and swaps them for the theme's. Mapping:
  selected -> OV_GOLD, border -> OV_LINE, panel (+ its alpha) -> OV_PANEL / OV_A_PANEL, button -> OV_BOX,
  text -> OV_TEXT, muted -> OV_HINT, dim -> OV_DIMTEXT.
- **No picture** (bots, no Steam cache, switched off): a gold-outlined crest with the first letter, launcher look.
- **Options:** "Show my Steam picture" toggle, on by default; off removes it from the server (`DELETE /avatar`).
- **Removing a bad picture:** `node tools/avatar.js --remove <playerId>` (server owner) deletes it and sets
  `avatarBlocked`, so that account's uploads are refused until `--allow`.

## Left to the builder
Exact sizes/rounding of the picture in each place (fit the gilt frame look); the crest's lettering.
