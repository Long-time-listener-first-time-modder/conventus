// SPDX-License-Identifier: MIT
//! Profile themes: the looks a player can pick for their profile page (banner, background, name plate). The art ships
//! with the launcher (ui/profile-themes/<name>/); the server only keeps which one each player picked, as a number in
//! `profileTheme` on their record (missing, null or 0 = the plain look). All are free for everyone.
//! The numbers never change once released; a new theme takes the next number. The launcher has the same table
//! (ui/profile-themes.js, PROFILE_THEMES) and bridge/test/profile-themes.test.js checks the two match.

/// (number, launcher folder) for every theme.
pub const PROFILE_THEMES: &[(u64, &str)] = &[
    (1, "verdant-filigree"), (2, "ash-filigree"), (3, "ember-wall"),
    (4, "crest-crimson"), (5, "crest-azure"), (6, "crest-jade"), (7, "crest-amber"), (8, "crest-amethyst"),
    (9, "plain-steel"), (10, "holo-glass"), (11, "candy-ribbon"), (12, "sprinkle"), (13, "bubble-garden"),
    (14, "serpent-knot"), (15, "street-paint"), (16, "hunters-leather"),
];

/// Whether `n` is a theme number a player may pick (0 = the plain look is always allowed).
pub fn known(n: u64) -> bool { n == 0 || PROFILE_THEMES.iter().any(|(k, _)| *k == n) }
