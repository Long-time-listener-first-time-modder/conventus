# Player profile page and profile themes

Every player can pick a profile theme. Clicking a player's name (friends list, lobby member list, lobby chat,
leaderboard) opens a full-page profile in that player's theme: their name on the theme's banner, avatar, title,
badges, record, reliability and both ladders, over the theme's background. Right-click on a name, the Menu key on
a focused name, or the pad's Y button on it opens a small menu (View profile, Challenge when they are looking in
your lobby, Add friend). Your own page opens from Home ("View my profile") and has **Edit profile**, where you pick
your theme from the 16 plates (or Plain) and Save. During matchmaking the offer card shows the opponent's name on
their plate. Nothing appears in a fight.

## Numbers, not files

The lobby server keeps only a number per player, `profileTheme` (1-16; missing, null or 0 = plain). Every launcher
draws the theme from its own copy in `ui/profile-themes/<folder>/`. The numbers never change once released; a new
theme takes the next number, and a launcher that doesn't know a number yet shows the plain look.

| # | Theme | Folder |
| --- | --- | --- |
| 1 | Verdant Filigree | verdant-filigree |
| 2 | Ash Filigree | ash-filigree |
| 3 | Ember Wall | ember-wall |
| 4 | Crest: Crimson | crest-crimson |
| 5 | Crest: Azure | crest-azure |
| 6 | Crest: Jade | crest-jade |
| 7 | Crest: Amber | crest-amber |
| 8 | Crest: Amethyst | crest-amethyst |
| 9 | Plain Steel | plain-steel |
| 10 | Holo Glass | holo-glass |
| 11 | Candy Ribbon | candy-ribbon |
| 12 | Sprinkle | sprinkle |
| 13 | Bubble Garden | bubble-garden |
| 14 | Serpent Knot | serpent-knot |
| 15 | Street Paint | street-paint |
| 16 | Hunter's Leather | hunters-leather |

The table is in `ui/profile-themes.js` and `rust-server/core/src/profile_themes.rs`;
`bridge/test/profile-themes.test.js` fails if they differ. All themes are free for everyone.

## Server

- `profile.set { profileTheme: n }`: a number from the table, or 0 / null for plain; anything else is refused
  (`bad_theme`).
- The number is on the public profile (`profile`, the `mm.offer` opponent), lobby member entries and friends list
  entries.
- `{ t: 'profile', playerId }` for another player: 30 a minute per player (`slow_down`); a player who blocked you
  answers `no_player`.
- The launcher also keeps your pick on the PC (localStorage `sc6.profileTheme`) and sends it at login when the
  server has none for you, so a lobby server without this change still shows your own theme to you.

## Files

Each folder holds `profile.json` (number, id, name, colours, where the name sits on the banner: `nameArea` as a
fraction of the width), `banner.png` 1200x160, `plate.png` 300x40 and `background.jpg` 1920x1080. The launcher
writes the name itself and checks the colours (plain colour values only). The art is drawn from scratch by
`tools/art/profile_themes/` (`python3 build.py <out> <font.ttf>`; numpy + Pillow); no game pixels or emblems.
