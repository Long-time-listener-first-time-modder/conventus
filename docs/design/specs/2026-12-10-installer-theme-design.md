# Installer theme: full dark (2026-12-10)

**Intent.** Testers open the Conventus installer and it already looks like the launcher: night lacquer, crimson moon,
gold headings, gold-outlined white lettering. Installing must work exactly as before.

**Approaches.**
- *Full dark theme* (picked): Inno Setup 6.7's forced dark style, tinted to the launcher's lacquer, gold headings,
  redrawn side art. Every control (buttons, folder box, progress bar, bottom strip) turns dark; low risk.
- *Night sky behind pages*: the above plus a full-page background picture. Closer to the launcher, but it puts
  readability at risk. Not picked.

**Design.**
- `sc6netplay.iss` `[Setup]`: `WizardStyle=modern dark`, `WizardBackColor=#0e1220` (the launcher's `--lacquer`),
  `WizardImageBackColor` to match.
- `[Code]` theme: fix the colours to the `ui/style.css` values (the current `LACQUER` is `#120e22`, not `#0e1220`).
  Gilt `#e6c36f` for page titles, welcome and finish headings; vellum `#ece3cc` for body text; vellum-dim
  `#a99f88` for page descriptions. Drop colour painting the dark style already does.
- `make_wizard_art.py`: redraw the side picture closer to the launcher: lacquer-to-crimson sky, red cloud bands
  across the moon, bronze/gilt frame, "SOULCALIBUR VI" over "CONVENTUS" in white with gold outline (Georgia Bold,
  which comes with Windows). Badge: the launcher icon on lacquer. Same 8 BMP sizes.
- No game fonts or art; no downloads.

**Non-goals.** Custom-painted gilt buttons (would need a hand-made VCL style file); a background picture; changes to
what the installer does.

**Done.** `installer/build.ps1` builds; the installer installs and starts the launcher; screenshots of every wizard page.

**Left to the builder.** Exact art proportions, and whether the dark style overrides label colours (if it does, keep
gold only where Inno allows it).
