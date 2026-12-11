# Installer Dark Theme Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Inno Setup tester installer looks like the launcher (dark lacquer, gold headings, crimson-moon art) and installs exactly as before.

**Architecture:** Inno Setup 6.7's forced dark style plus `WizardBackColor`, Pascal `[Code]` label colours from `ui/style.css`, and redrawn BMPs from `installer/make_wizard_art.py`.

**Tech Stack:** Inno Setup 6.7 (ISCC), Python + Pillow, PowerShell `build.ps1`.

**Spec:** `docs/superpowers/specs/2026-12-10-installer-theme-design.md`

## Global Constraints
- Colours: lacquer `#0e1220`, gilt `#e6c36f`, bronze `#b8914a`, vellum `#ece3cc`, vellum-dim `#a99f88`.
- No game fonts, art or audio; Georgia Bold (Windows) for lettering; no downloads.
- `build.ps1` keeps staging `hook/out/sc6hook.dll` and `Scripts/main.lua` (commit 79f7397).
- Commit only when the user asks.

## Review Focus
- 125/150/200 % DPI: the side art must be crisp at each size (all 4 BMPs regenerated).
- Dark style overriding label `Font.Color`: headings must still read gold, else text stays readable vellum.
- Message boxes (UE4SS replace, warnings) must be readable in dark style.
- First-run page buttons and status text readable on lacquer.
- Uninstaller also opens in dark style without errors.

---

### Task 1: Redraw wizard art
**Files:** Modify `installer/make_wizard_art.py`; regenerates `installer/wizard*.bmp`.
- [ ] Sky lacquer `#0e1220` → crimson at the horizon, red cloud bands across the moon, bronze/gilt double frame, "SOULCALIBUR VI" above "CONVENTUS" (white, gilt outline). Badge: icon on `#0e1220`.
- [ ] Run `python -I installer/make_wizard_art.py`; expect "wrote 8 images". View the 164 and 328 renders.

### Task 2: Dark style and colours
**Files:** Modify `installer/sc6netplay.iss` (`[Setup]`, theme consts and `ThemeWizard`).
- [ ] `[Setup]`: `WizardStyle=modern dark`, `WizardBackColor=#0e1220`, `WizardImageBackColor=#0e1220`.
- [ ] Consts to BGR of the Global Constraints colours; titles/headings gilt bold, description vellum-dim, body vellum; drop panel/form painting the style does.
- [ ] Compile with `build.ps1 -Lobby <current alpha lobby>`; expect `Conventus-Setup-<v>.exe` and no ISCC errors.

### Task 3: Verify
- [ ] Run the installer; screenshot every page (welcome, game folder, first-run if shown, ready, installing, finished).
- [ ] Finish with "Start Conventus" checked; the launcher window opens.
