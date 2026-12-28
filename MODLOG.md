# SC6 Netplay — MODLOG

## Goal
Community netplay layer for SOULCALIBUR VI (Steam 544750, build 7575299):
login with unique player IDs, lobby browser + lobby chat, casual/ranked matchmaking,
game-styled UI incl. a character select screen, P2P matches. Rollback netcode as a phased research track.

## Scope rules (agreed 2026-11-22)
- Never touch Bandai Namco's official online. Mod matches run in the game's **offline Versus** mode with
  networked input. Our own self-hosted server (Node.js) handles accounts/lobbies/matchmaking.
- No anti-cheat found by `um scan`. No game files or extracted assets ship with the mod;
  character portraits are loaded at runtime from the user's own extracted install (bring-your-own).
- Phased: Phase 1 = server + UI + delay/rollback-ready input sync core; Phase 2 = SCVI battle-state
  save/load + determinism checks for real rollback.

## Install facts
- Game: `E:\Game Libraries\SteamLibrary\steamapps\common\SoulcaliburVI`
- Exe: `SoulcaliburVI\Binaries\Win64\SoulcaliburVI.exe` (not *-Shipping), UE4, classic .pak (no IoStore), 28 paks,
  `Content\Paks\~mods` already used (stage/voice/costume mods, FluffyModManager).
- Existing loaders: ReShade 6.5.1.2011 as `dxgi.dll` **with add-on support** (scans *.addon64).
- Tooling on host: Node 24.15, MSVC BuildTools 2022 + 18, Python 3.14 at C:\Python314 (WindowsApps python3 stub breaks `um`;
  run `C:\Python314\python.exe -m um` with PYTHONPATH=<plugin>/src).

## Changes to the game folder (restore path)
- 2026-11-23: backup of Win64 → `_backups/Win64-20261123-000042/` (restore: copy back, delete `dwmapi.dll` + `ue4ss/`).
- Installed UE4SS v4.0.0 (`dwmapi.dll` + `ue4ss/`). Settings: ConsoleEnabled=1, GuiConsoleEnabled=1, GuiConsoleVisible=1,
  GraphicsAPI=dx11, EnableHotReloadSystem=1. Disabled CheatManagerEnablerMod in mods.txt.

## Route
1. `server/` Node.js + ws: accounts (scrypt), unique IDs `SC6-XXXX-XXXX`, lobbies, chat, casual/ranked queues (Elo),
   synchronized character select, UDP rendezvous for NAT hole punching. Also serves the UI.
2. `ui/` web UI in the game's visual language (dark/gold, P1 blue / P2 red). Runs in a browser now; later as an
   overlay window over the game.
3. `netcode/` C++ rollback session core (GGPO-style input queue + prediction + save/load callbacks), tested against a
   deterministic toy sim. Becomes the core of the UE4SS C++ mod once SCVI hooks are found.
4. Game-side (next): UE4SS live view → find battle input path, versus-mode start, character/stage selection setters.

## Progress
- 2026-11-23: server done, 10/10 unit tests (`npm test`). UI verified in the browser pane with two accounts
  (fixture: server/test/dev-accounts.json): register/login, lobby create/join/chat, lobby queue → char select sync →
  versus → manual result → winner-stays chat line; ranked + casual queue pairing; arrow-key grid nav.
- Fixed: instant lobby rematch skipped result screen (now ROTATE_DELAY_MS=6000); token shared across tabs/instances
  (now sessionStorage per window); arrow nav assumed 8 columns on narrow layout.
- UI bridge contract (to implement in UE4SS mod, ws://127.0.0.1:7462):
  UI→bridge `start {matchId, side, seed, key, players[{id,side,char}], me, rendezvous{host,port}}`, `peer {...}`, `end`;
  bridge→UI `linked {ping}`, `status {text}`, `result {winnerSide}`.
  Bridge sends UDP `{matchId, playerId, key, local}` to rendezvous; server replies `match.peer` with peer endpoint.

- 2026-11-23 00:12: first modded launch (steam://rungameid/544750, PID 4512). Game reaches title screen
  (in-game "Ver. 02.31.01"). UE4SS v4.0.0 log: `Found EngineVersion: 4.17`, GameModeBase::InitGameState found,
  hash tables self-test passed (2196 classes with instances), Lua mods ConsoleCommandsMod / ConsoleEnablerMod /
  BPML_GenericFunctions / BPModLoaderMod / Keybinds started. Only warnings: "[Lua] Failed to expose size of
  FObjectPtrProperty/FStructProperty/FEnumProperty" (harmless for 4.17). ReShade log: 0 errors.
  => **UE4SS (dwmapi.dll) and ReShade (dxgi.dll) coexist with no chain-loading needed.**
- Window gotcha: the game window ('SOULCALIBUR™', 2194x1234 at 0,0 on primary "LG TV") can sit behind other
  windows; process MainWindowTitle reports the UE4SS debug window instead, which is minimized off-screen at -18286.
  Find the game window by enumerating the PID's windows, not by MainWindowHandle.

## Next steps
- Do not press start at the title screen during RE sessions unless needed (it begins Bandai Namco online sign-in);
  use offline Versus/Training only.
- UE4SS Live View: find the versus mode flow (mode select → char select → battle), character select setters,
  the battle input path (per-frame pad state for P1/P2), and a round/match-end event for automatic result reporting.
- Generate the SDK/object dump (UE4SS dumper) into `~/sc6-decomp` (outside repo).

## Hook map from SDK dump (2026-11-23, UE4SS "Dump CXX Headers" at title; dump kept in ../sc6-decomp, not in repo)
Game module: `/Script/LuxorGame` (474 classes). Battle core is a native "Sc" engine driven by UE (`FLuxBattleTickInfo.ScBattleFrame`).
- `ALuxBattleManager` (size 0x1650): owns all battle actors.
  - `BattleFrameInputLog` @0x478 — instance of `ALuxBattleFrameInputLog` (offline) or `ALuxBattleFrameInputSync` (official online;
    class chosen from `BattleFrameInputSyncClass` @0x470). **This is the input seam for netplay.**
  - `BattleTickInfo` @0x1488 {InputRound, InputTime, ScBattleFrame}; `BattleMode` @0x1480 (ELuxBattleMode: START=1 NORMAL=2 GAMESET=3 WIN=5 ...);
    `BattleTickState` @0x1461 (Initializing/BattleSetting/BattlePlaying/Finalizing); `BattleResult` @0x14E0 {Round, Match};
    UFunctions: IsMatchDecided, IsBattleCompleted, GetBattleSetup, RestartBattle, SetLocalInputEnabled, GetTickInfo.
  - `BattleKeyRecorder` @0x4B8 (training record/playback per player, slots) — possible remote-input injection path.
  - `BattleReplayRecorder/Player` @0x480/0x488 with `FLuxBattleStateResetData` (per-round start state, 0xC0) +
    `FLuxBattleRecordingData` (per-round inputs) → replays are input-driven from a round-start snapshot ⇒ strong evidence the
    Sc sim is deterministic given inputs + seed.
- `ALuxBattleFrameInputLog` (0x43E0): InputDelay@0x390, LocalInputMask@0x394, PlayerNum@0x398, LocalPlayerFlags@0x39C,
  GameRound@0x3A0, GameTime@0x3A4, then ~16 KB of input history (not reflected).
- `ALuxBattleFrameInputSync` (0x44D0): RTTInterval, InputLagMin/Max/Offset, SyncTimeOut, InputSizeSend/Reply,
  User/RemotePlayerFlags, bOnline, RTT, InputLag, SendTime, SyncTime, OnlineState (ELuxBattleOnlineState Begin/Wait/Play/...).
  Its send/receive are native (no UFunctions) → needs Ghidra on SoulcaliburVI.exe to find the transport vtable to replace.
- `ULuxBattleSetup`: BattleRule (FLuxBattleRuleParam, **RandomSeed @+0x80**, Type: Normal/Training/Story, Time),
  PlayerLeft/PlayerRight (ULuxBattlePlayerSetup: BattleDNA.Character = ELuxCharacter, STYLE, WEAPON; InputDeviceID),
  StageSetup.StageIndex, bAutoStart, bLocalBattleProvider.
- ELuxCharacter ids copied into server/src/roster.js (`gameId`). Raksha (33) was missing from the roster; added.
  Haohmaru not named in the enum → verify live.

## Plan for the bridge (derived)
1. Offline Versus, both PCs: set PlayerLeft/Right DNA.Character + BattleRule.RandomSeed from the lobby before battle load.
2. Delay-based first: per frame, write remote pad state into the FrameInputLog history for the remote side
   (find the history layout + write point with the probe and Ghidra).
3. Rollback (Phase 2): reuse the replay system's round-start snapshot mechanism as a model for mid-round save/load of the Sc state.

## Automation gotcha
- computer-use cannot send keys to the game window ("no app is frontmost (focus anomaly)") twice in a row; clicks into
  the UE4SS ImGui window work. Per tool rules, don't work around it: the user drives menus, the probe logs on its own.

## Live verification: offline Versus, 3 rounds (2026-11-23 00:21–00:23, user drove, probe read-only)
Setup read live: seed=102710629, rule Type=0 (Normal), Time=60, PlayerLeft char=1 (Seong Mi-na) device=0,
PlayerRight char=1 device=-1 (CPU), stage=22. Input log class = `LuxBattleFrameInputLog` (offline), InputDelay=1, PlayerNum=2.
Timeline (BattleMode / TickInfo):
- 00:21:30 FinishSublevelChange → mode 6 STAGE_INTRO, round=9 (pre-match sentinel), scFrame 0, GameTime ticking 60/s.
- 00:21:36 mode 7 PLAYER_INTRO. 00:21:44 mode 1 START, round=0, GameTime reset. 00:21:46 mode 2 NORMAL, scFrame starts.
- GameTime and ScBattleFrame advance 1:1 during NORMAL (481 = 481 over 8 s) ⇒ one Sc sim step per input frame.
- 00:22:09 mode 3 GAMESET (round end), scFrame 1388, matchDecided=false.
- 00:22:19 mode 1 round=1 (scFrame shows stale 1442 until NORMAL), 00:22:21 NORMAL scFrame resets to 59.
- 00:22:43 GAMESET round 1 (1–1). 00:22:48 FinishSublevelChange **mid-match** (stage section load between rounds).
- 00:22:50 round=2 NORMAL. 00:23:14 mode 3 GAMESET with **IsMatchDecided()=true** ⇒ match end signal.
Conclusions:
- Frame key for netplay = (InputRound, InputTime); both counters reset per round. ScBattleFrame resets at NORMAL start.
- Match end = BattleMode==GAMESET && IsMatchDecided(). Winner side: read FLuxBattleResult.Match (@0x14E0+0xC) next.
- Sublevel loads can happen between rounds: bridge must hold sync across them (pause input exchange outside NORMAL).
- 00:23:19 (5 s after match decided): still GAMESET round=2, but **scFrame went backwards 1473→1226** and
  IsMatchDecided()=false again; GameTime kept rising (1893). Matches the end-of-match short replay
  (ELuxBattleMode has SHORT_REPLAY=20; BattleManager has RequestStartShortReplay/IsExistShortReplay).
  ⇒ (a) the bridge must latch the result on the FIRST matchDecided=true edge, not poll it later;
  ⇒ (b) the game can put the Sc sim back ~250 frames mid-round. Find out whether it restores a snapshot or re-simulates from
     round start (FLuxBattleStateResetData) — either is the template for rollback save/load. Top Phase-2 lead.

## Override + winner tests (2026-11-23 00:30–00:36, user drove; override.txt left=11 right=12 seed=12345)
- Hot reload works with Ctrl+R pressed by the user on the main menu ("Re-installing all mods").
- Hooks that FIRE (through ProcessEvent): `LuxBattlePlayerSetup:CreatePlayerSetup` only — on EVERY cursor move/preview and
  on confirm on the char-select screen (~15 calls in one select). Hooks that never fired: LuxPortableBattle
  CreatePortableBattle / OverrideBattleSetup / RequestLoad / SpawnBattleManager / OverridePlayerSetupLeft/Right
  (called natively). NotifyOnNewObject(LuxBattleSetup / LuxPortableBattle) logged nothing.
- **Late override does not work**: writing BattleDNA.Character/STYLE + RandomSeed once ALuxBattleManager exists (mode 0, before
  STAGE_INTRO) changes the values the probe reads (L=11 R=12 seed=12345) but the user's pick (2B, id 29) is what loaded and
  fought. No crash over 5 rounds with the mismatched setup. Late path now report-only.
- Next attempt (deployed, untested): apply override in a POST hook on CreatePlayerSetup (last call = confirm), side by
  InputDeviceID (0 = left). Logs Identifier/outer to learn the real side mapping.
- **Winner works**: latch on first edge of (BattleMode==GAMESET && IsMatchDecided && round>=0 && Match.WinnerIndex>=0).
  Match went 5 rounds (rounds can exceed 3: draws/time-outs and/or first-to-3 rule) → MATCH DECIDED match.WinnerIndex=1,
  round.ResultType=1; result.txt written. 4 s later the short replay flipped IsMatchDecided back to false (confirms latch need).
  **WinnerIndex: 0 = left, 1 = right** (confirmed by the user: CPU on the right won). Bridge `result.winnerSide = WinnerIndex + 1`.
- The end replay ends with IsMatchDecided true AGAIN (second MATCH DECIDED at 00:36:02, then mode 5 WIN) → report once per
  battle manager (reportedForManager), not once per edge.
- Round.WinnerIndex sampled at the GAMESET transition is stale (showed 1 after a round the left side may have won);
  don't use per-round winner at the transition edge.
- RandomSeed differs per match (102710629, -552396345) → game picks a fresh seed each match; bridge must force the shared one.

## CreatePlayerSetup is a factory; BattleDNA.Character is NOT the roster id (2026-11-23 00:41–00:43)
- Post-hook Context of `LuxBattlePlayerSetup:CreatePlayerSetup` is the class default object
  (`Default__LuxBattlePlayerSetup`, ident=None, device=-1). The probe wrote char 12 into the CDO (memory only, nothing saved);
  stopped by renaming override.txt → override.txt.off. A game restart clears it. Code now refuses to write any Default__ object
  and targets the newest real instance via NotifyOnNewObject("/Script/LuxorGame.LuxBattlePlayerSetup").
- ULuxCreationProfile (factory input) is Creation-mode appearance data (characterName string, STYLE, parts, colours), not the
  roster pick.
- **BattleDNA.Character reads 1 for every pick**: Seong Mi-na mirror, 2B match, and Talim vs Hwangseo (HUD) all showed L=1 R=1.
  The CDO edit (12) did not reach the battle (still 1). So the fighter comes from elsewhere: candidates GetCharacter(),
  GetFightStyle()/GetStyle() (ELuxFightStyle), EdgeMasterStyle, PathBases/Override*Paths. Probe now logs all getters at
  STAGE_INTRO and on each factory call (deployed; loads on next game start).
- Gated winner latch confirmed: decided=true during mode 0 no longer produces a MATCH DECIDED line.

## Where the roster pick lives (2026-11-23 00:44–00:46, logging only, override disabled)
Match: HUD left **VOLDO**, right **MAXI** (ELuxCharacter VOLDO=4, MAXI=3). At STAGE_INTRO:
- L: GetCharacter=5 GetFightStyle=4 GetStyle=5 EdgeMasterStyle=13 DNA.char=1
- R: GetCharacter=4 GetFightStyle=3 GetStyle=4 EdgeMasterStyle=12 DNA.char=1
⇒ **GetFightStyle() == ELuxCharacter** and **GetCharacter() == GetStyle() == ELuxCharacter + 1** (two data points; verify with a
  non-adjacent pick). BattleDNA.Character is always 1 (body-shape data, not the roster id).
- Char-select previews: every cursor move creates a NEW LuxBattlePlayerSetup_N (N increments; ~18 in one select) with
  device=-1 and ident=None; values seen include 96/97/98/40 (special slots: Random / Creation / extra?) — map later.
- GetCharacter/GetFightStyle have no reflected backing property ⇒ the writable field is native (unreflected) inside
  ULuxBattlePlayerSetup (size 0x2E0; reflected gaps at 0x240–0x2A0 and 0x2B9–0x2E0 are candidates, also PathBases).
Next: find the field by reading raw memory of two setups with known picks (Cheat Engine / UE4SS C++ mod / Live View hex),
then write it in the factory post-hook on the newest instance. Alternative: drive the game's own select-screen selection.

## FOUND: the roster pick = CreationProfile->STYLE (2026-11-23 00:47–00:50, tools/setupscan.py)
- Depth-0 scan of ULuxBattlePlayerSetup (0x2E0 bytes) over 24 setups: no inline byte/i32 equals the pick → not stored inline.
- Depth-1 scan (follow each aligned pointer, read 0x200): after 3 picks a single candidate, stable over 14 distinct picks /
  21 setups: **u8 at [setup+0x150]+0xC8 == GetFightStyle()**. setup+0x150 = `CreationProfile` (ULuxProfileBase*),
  ULuxCreationProfile+0xC8 = `STYLE` (ELuxFightStyle). Reflected ⇒ readable/writable from Lua.
  (Earlier note "CreationProfile is Creation-mode appearance data, not the pick" was wrong: preset characters are profiles too.)
- ELuxFightStyle == ELuxCharacter for 0..27; after Edge Master the DLC ids are one lower (2B 28, Cassandra 29, Amy 30,
  Hilda 31, Raksha 32, Setsuka 33, Hwang 34). server/src/roster.js now uses ELuxFightStyle. GetCharacter() is a separate
  id space (e.g. Talim 15→22, specials 96–101): don't use it.
- Override design: never write STYLE (preset profiles are probably shared); set `ps.CreationProfile` on the newest setup to an
  existing LuxCreationProfile whose STYLE is the target (FindAllOf). Target's profile must be loaded (hover it once).
  Deployed with override.txt left=11 right=12 seed=12345; needs a game restart to load.

## Swap test 1 (2026-11-23 00:59–01:00): profile repoint works, but on the wrong objects
- Factory post-hook repointed every preview setup to RP_112 (Astaroth's preset profile; loaded at boot, no hover needed):
  "style 8 -> 12 via RP_112 (ok)", read-back confirmed. Side guess by InputDeviceID failed (previews all device -1 → all "right").
- Battle start check: L=17 (Zasalamel) R=30 (Amy) seed=-1858536586 ⇒ MISMATCH; screenshot confirms Zasalamel vs Amy.
  ⇒ the fighting setups are separate objects built natively after confirm (confirm ~00:59:55, STAGE_INTRO 01:00:20).
- Next (deployed): no override on previews; 50 ms poll while no LuxBattleManager exists repoints PlayerLeft/PlayerRight
  CreationProfile + BattleRule.RandomSeed on any LuxBattleSetup that has both players; logs when each setup is first seen.
- 01:01:51 swap test 2 attempt: the menu-background LuxBattleSetup_0 (exists at boot, L=0 R=0 seed=0) matched the poll and,
  with no Nightmare/Astaroth profile loaded yet, logged two failures every 50 ms (~40 lines/s). Stopped by renaming
  override.txt (read each poll). Fix: ignore setups that exist before the first CreatePlayerSetup call; log each failed
  side once. Override is re-enabled automatically only after the restarted game prints "probe loaded".
- 01:03–01:04 swap test 2: MISMATCH again (L=17 Zasalamel, R=30 Amy). Only ONE LuxBattleSetup exists: LuxBattleSetup_0,
  created at boot together with LuxPortableBattle_0 (menu background) and **reused for the real match**; the "ignore
  pre-select setups" rule skipped exactly the battle's setup. 12 factory calls happened, so select was detected.
  Fix (deployed): watch every setup once char select has started (cpsCount > 0); re-repoint whenever the game writes a
  new pick; failure memo keyed by (setup, side, current style).

## ✅ CHARACTER + SEED OVERRIDE WORKS (2026-11-23 01:07–01:08, swap test 3)
- Watch LuxBattleSetup_0 once char select starts. During select its PlayerLeft/PlayerRight **follow the cursors live**
  (L: 8→3→5→12→17, R: 19→11→30); every change was repointed within ≤50 ms (RP_111 = Nightmare, RP_112 = Astaroth preset
  profiles, both loaded without hovering).
- On final confirm the game attaches NEW player setups (LuxBattlePlayerSetup_10/11 = Zasalamel 17 / Amy 30) and the seed;
  repointed + seed=12345 within the same poll.
- Battle start check: L=11 R=12 seed=12345 ⇒ CHARACTERS MATCH. Screenshot in PLAYER/fight: **Nightmare (left) vs Astaroth
  (right) models, moves, weapons**. No crash.
- ⚠ HUD nameplates still show the select-screen picks ("ZASALAMEL", "AMY"): the HUD name comes from another source
  (select-screen state / cockpit widget). Cosmetic, but netplay needs it right → next task.
- Override disabled again after the test (override.txt.off) so normal play is untouched.
- For netplay the bridge writes override.txt-equivalent state (left/right fight styles + seed from match.start) instead of a
  file; side mapping = PlayerLeft/PlayerRight of the battle setup (no device guessing).

## HUD nameplate source (2026-11-23 01:12, read-only probe, override on; user picked Cervantes vs Taki)
- Swap held again: battle start check L=11 R=12 seed=12345 ⇒ CHARACTERS MATCH.
- Nameplates come from `ULuxUIBattleLauncher` (BP_LuxUIGameFlowManager_C_0.LuxUIBattleLauncher_0):
  GetBattleCharaCode(side,0) = '014' / '003', GetBattleCharaName(side,0) = 'CERVANTES' / 'TAKI'. Its own PlayerLeft/Right are
  NULL (unused). Both getters are called by the UI through ProcessEvent (hooks fired before/at STAGE_INTRO).
- Chara codes are 3-digit strings and NOT the fight style: GetCharaCodeByFightStyle(11)='011', (12)='012', (17)='024', (30)='030'.
  Use ULuxUIGameContent:GetCharaCodeByFightStyle + GetCharaNameByCharaCode.
- Fix attempt (deployed): post-hooks on GetBattleCharaCode/GetBattleCharaName return the overridden character's code/name
  (relies on UE4SS post-callback return value replacing the UFunction result; verify live). Fallback if not supported: rewrite
  the launcher's per-side UI setting (GetBattlePlayerSetting → UMGUtilUIDataObjectLibrary SetField "CharaCode" →
  OverrideBattlePlayerSetting).
- 01:16 HUD fix test 1: swap held (Nightmare vs Astaroth; user's right pick was a Creation character: code 'UNIQUE',
  name 'Paradox' — creation characters are replaced correctly too). **Names not fixed**: no "hud override" lines, getters
  returned the original '002' SEONG MI-NA / 'UNIQUE' Paradox; HUD screenshot shows "Paradox". Likely the side param read
  returned nil (silent skip). Next run (deployed): log hook param shapes, and try the fallback of rewriting the launcher's
  per-side UI setting during loading (each step pcall'd + logged). Lua gotcha fixed: a `local function` declared later is
  not visible to earlier functions → forward-declare.

## ❌ CRASH 01:19 (HUD fallback) — cause, fix, rule
- Hook diag: the ELuxUIBattlePlayerSide param is userdata whose :get() returns more userdata (not a number) → side read nil
  → replacement silently skipped (explains HUD test 1).
- Fallback: `GetBattlePlayerSetting` returned a Lua **table** (FUIDataObject has no reflected fields → empty);
  `GetField(CharaCode)` filled nothing; the next call `SetStringValue(<empty table>, ...)` made native code read garbage →
  **fatal crash** (last log line "GetField(CharaCode): ok, out keys="). Crash report: CrashType=Crash, no callstack,
  engine 4.17.2. Override switched off right after (override.txt.off).
- Fix: fallback removed; HUD hooks are read-only (never return a replacement until a safe path is verified — returning a Lua
  string where native code expects FText could corrupt memory the same way).
- **Rule: never pass FUIDataObject (or any struct UE4SS can't marshal) from Lua into native UFunctions.**
- Next (deployed, read-only, override off): at fight start, find TextBlocks whose text equals the launcher names
  (nameplate widgets) → later fix via UTextBlock:SetText(FText) — a plain UI call, no FUIDataObject.

## ✅ HUD nameplates found and renamed (2026-11-23 01:23–01:25, reloads via UE4SS "Restart All Mods" click, no restart)
- Read-only scan v2: TextBlock 2 instances (no text), **UITextField 1617 instances** (text in `SourceText` FString /
  `DisplayText` FText, not `Text`), UITextElement 632. Nameplates = `BPLuxGameInstance_C_0.CockpitBase_C_0.WidgetTree_0.
  P1CharacterName` / `P2CharacterName` (UITextField), text 'YOSHIMITSU' / 'CERVANTES' (= launcher names, upper case).
- Fix: while an override is active, on every battle state change call `UITextField:SetOriginalText(FString)` with
  GetCharaNameByCharaCode(GetCharaCodeByFightStyle(style)). Live: "'YOSHIMITSU' -> 'NIGHTMARE' via SetOriginalText
  (display='NIGHTMARE')", same for P2 → ASTAROTH. No crash. Visual check pending (victory screen hides the bars).
- Hook diag finding: in this UE4SS build the first argument of a RegisterHook post-callback is the **return value**
  (FString userdata for GetBattleCharaCode/Name), not the first UFunction parameter.
- Reload trick: clicking "Restart All Mods" in the UE4SS window reloads mods in the running game (UE4SS window accepts
  clicks; the game window doesn't accept synthetic keys). A Steam overlay window in front blocks the click.
- 01:27 visual check ✅: fight screenshot shows HUD nameplates **NIGHTMARE** (left) / **ASTAROTH** (right) while the
  launcher still holds the user's picks (YOSHIMITSU / CERVANTES); scan finds no text field showing the launcher names.
  Character swap + seed + nameplates now all consistent. Override switched off again (override.txt.off).

## Bridge agent (2026-11-23 01:30–)
- `bridge/src/agent.js`: local agent per PC. UI ↔ ws://127.0.0.1:7462; writes `override.txt` (fight styles + int32 seed)
  into the mod folder on `start`; watches `result.txt` (only results with time ≥ match start) and sends
  `result {winnerSide = WinnerIndex+1}`; removes the override after the result / on `end`; UDP rendezvous with the lobby
  server + hole punch (public and LAN endpoints) → `linked {ping}`.
- e2e test (bridge/test): real server + 2 agents + fake mod folders: same override on both PCs, UDP link, mod result →
  ranked result on the server, override removed, stale results ignored. 3/3 pass; server 10/10.
- **Bug found by the e2e test**: the UI sent `{ t: 'start', ...start }` / `{ t: 'peer', ...m }`; the spread server message
  carries its own `t` and overwrote it, so the bridge never got a start. Fixed (type last). UI `?bridge=PORT` for a second
  local test window.
- Live (single PC): TestBlue (agent 7462 → real mod folder) vs TestRed (agent 7463 → scratch folder), casual, Ivy vs Kilik:
  both agents wrote `left=7 right=8 seed=1557348335`, linked over UDP (1 ms), server moved the match to playing.
- ✅ 01:37–01:41 **full lobby → game → lobby loop on the real game**: user picked Yoshimitsu / Setsuka; the mod held the
  lobby's picks through every cursor move and the final confirm → battle start check L=7 R=8 seed=1557348335 MATCH;
  nameplates IVY / KILIK (screenshot); Ivy won → mod result.txt (winnerIndex=0, time=1795419703) → real agent
  "side 1 won", override removed → stand-in result copied → lobby: TestRed (side 1, Ivy) **Victory**, TestBlue Defeat.
- Still per-PC: each player plays their own offline Versus with the same setup. Next: input exchange over the UDP link.

## ❌ CRASH 01:48:40 (nameplate diagnostic) + first input-log capture
- Crash at fight start (mode 2) inside `scanNameplates`: last lines were its TextBlock/RichTextBlock results; it died while
  reading SourceText/DisplayText of ~1900 UITextFields (same scan ran safely at 01:24 and 01:27 → race with widgets being
  built/destroyed). Crash report: CrashType=Crash, no callstack. Fix: scan + hudProbe + GetBattleChara* diag hooks removed.
  The nameplate fix stays: it matches widgets by FName only and touches just P1/P2CharacterName, and only with an override.
- **Rule: don't mass-read text/properties of every widget from Lua; target known objects.**
- inputscan (read-only, external ReadProcessMemory) captured 933 frames (intros + 2 s of round 0) before the crash:
  **input history = ring buffer of 512 records × 16 bytes at ALuxBattleFrameInputLog+0x3C0** (stride 16, 926/926 votes).
  Record +0x00 = round (9 during intros, 0 in round 0), +0x04..+0x05 = frame number (u16). No input bits yet (no inputs held
  in the captured window). inputscan now survives a moved object (re-reads INPUTLOG) and can analyze saved captures
  (`--from-file`).

## ✅ Input record layout decoded (2026-11-23 01:51, capture of 4493 frames, user held a known sequence vs CPU)
ALuxBattleFrameInputLog history = **two rings of 512 × 16-byte records**: ring0 @+0x3C0 (P1 / left, local pad) and
ring1 @+0x23C0 (all zeros vs CPU ⇒ presumably P2 pad history; CPU input does not go through it). Record:
  +0x00 i32 round · +0x04 u16 frame (resets per round) · +0x08 u32 **input bits** · +0x0C i32 flag (0/1)
Decoded from the user's sequence (round 0 and repeated in round 1, P1 on the left):
  still 7.3 s → 0 · forward 4.7 s → **0x400** · still 5.0 s → 0 · down 4.6 s → **0x1000** · horizontal taps ~1/s →
  **0x1** (A) · guard 5.4 s → **0x8** (G).
Open: 0x400 = forward or absolute right (same here); bits for B, K, up, back; confirm ring1 = P2 pad (needs a human P2).
Tools: tools/inputscan.py (capture + stride), tools/inputdecode.py (per-ring run-length timeline of the input field).
Next: injection experiment — with P2 human (second device or training dummy record), write ring1's record for frame f+1
right after the game writes it (InputDelay=1 gives ~16 ms) and check P2 obeys; then move the writer into the bridge.

## ❌ Live injection into the input log: no effect — the offline log is written AFTER the frame (2026-11-23)
- Versus, P2 = human slot on a second controller (untouched), inputinject pattern guard/0x400/none 4 s each for 36 s:
  only 100 P2 records written in ~2160 frames, screenshots show P2 standing still (no guard, no walk). No crash.
- tools/inputtiming.py (read-only, 19714 samples): newest record frame − GameTime = **−1** in 19713/19714 (P1) and
  19712/19714 (P2) samples ⇒ in offline Versus the ring is a log of inputs already consumed (written for frame f−1 at
  frame f). Overwriting it cannot drive the sim; the writes that "landed" were rare races.
- ⇒ The live input feed is upstream: candidates ALuxBattleFrameInput (0x510, unreflected 0x394–0x510: likely current/prev
  pad state per player) and ALuxBattleCommonInput (0x650). In official online play ALuxBattleFrameInputSync must fill the
  remote side BEFORE the sim needs it (InputLag/RTT fields) — that native path is the real netplay seam.
- Next options: (a) read-only scan of ALuxBattleFrameInput with held inputs (same method as inputscan) to find the live
  per-player pad state, then test a same-frame overwrite; (b) Ghidra on SoulcaliburVI.exe for the per-frame input fetch /
  FrameInputSync transport and hook it natively (UE4SS C++ mod) — needed eventually for frame-exact delay/rollback.

## Live-input scan 1 (2026-11-23 07:09, Versus P1 human vs P2 human on 2 controllers) — inconclusive
- Reload via "Restart All Mods" worked; battle logged LIVEINPUT BattleFrameInput 0x111DC3B70, BattleCommonInput 0x12937B9E0,
  INPUTLOG 0xE972AAB0.
- livescan: 3601 frames. **BattleFrameInput: 0 changing bytes** after +0x388 (its hidden block holds no live input).
  BattleCommonInput: 138 changing bits. **Answer key empty**: every P1/P2 record in the input log had input bits 0, so no
  correlation could be computed. Direct ring reads during round 1 (frames 976→2805, 20 samples): still all zeros.
- Unknown whether nobody pressed anything in that window, or whether with two local humans the input log stays empty
  (in the earlier vs-CPU match P1's inputs WERE logged). Needs the tester's account.

## ✅ LIVE INPUT FOUND (2026-11-23, livescan 2, P1+P2 human on two controllers, 3601 frames)
- **ALuxBattleFrameInput +0x3E0 (u16) = P1 live input, +0x470 (u16) = P2 live input** (stride 0x90 per player).
  Same encoding as the input log: every bit matched the log at **agree 1.000 / recall 1.00**, lag −1 (the value visible
  while GameTime = g is the input logged for frame g−1, i.e. the log lags the live state by one frame, as measured).
  Low byte bits 0–3 = 0x1/0x2/0x4/0x8 (A, B, K, G); high byte bits 2–5 = 0x400/0x800/0x1000/0x2000 (four directions;
  0x400 = forward-or-right, 0x1000 = down; others to label).
- ALuxBattleCommonInput +0x4E4…/+0x58B… also tracks inputs but only at 0.95–0.99 agreement (menu/pause copy?).
- Correction to scan 1: BattleFrameInput showed "0 changing bytes" only because the tester was idle.
- Next: overwrite P2's live u16 at FrameInput+0x470 in a tight loop and score success with the input log (it records what
  the sim actually used), i.e. fraction of P2 log records equal to the injected value.

## Live injection (2026-11-23, liveinject, P2 human slot untouched, guard/0x400/none 4 s × 3)
- 4,198,617 external writes to FrameInput+0x470 over 2161 frames (~2000/frame). Scorecard from the input log:
  injected 0x0008 used on **106/721 (14.7 %)**, 0x0400 on **104/720 (14.4 %)**, 0x0000 on 720/720 (idle pad's own value).
- ⇒ **FrameInput+0x470 IS the value the sim consumes** (the injected inputs were really used on ~15 % of frames), but each
  frame the game copies the pad into it and consumes it right after, so an external writer only wins the race ~1 in 7.
  Screenshots inconclusive (P2 at the stage edge). Useless for netplay, which needs every frame exact on both PCs.
- Next: in-process, frame-synchronous write. Find the function that fills FrameInput+0x3E0/+0x470 each frame (Ghidra on
  SoulcaliburVI.exe: xrefs to the +0x470 store / XInput calls) and hook it (UE4SS C++ mod or a small injected DLL with
  MinHook): after the game writes the pad value, replace the remote side's value with the netplay input for that frame.
  Not a virtual controller (ViGEm): pad timing is not frame-exact, so the two simulations would desync.

## Writer of the live input (2026-11-23 07:2x, tools/whowrites.py hardware watchpoint, game survived attach/detach)
- Debugger attach worked (no anti-debug reaction): DR0 write-watch armed in 143 threads, cleared, detached; game kept running.
- **P2 live input (FrameInput+0x470) is written by exactly one instruction**: 300/300 traps with RIP-after-write =
  **SoulcaliburVI.exe+0x3FC6A1** (RVA; the store instruction ends there).
- P1 live input (FrameInput+0x3E0): **0 writes** in the following 10 s (round over / paused, or P1 is written another way —
  re-check). Ghidra 12.2 downloaded to _downloads/ghidra (not in git).
- Watcher bug fixed: the game restart rewrites UE4SS.log, so "INPUTLOG count changed" fired at game start; the trigger now
  waits for a new LIVEINPUT BattleFrameInput address via livescan.latest_battle.

## ❌ CRASH 07:25:03 (whowrites detach race) — cause, fix, verification
- Timeline: fight 07:24:55 → P2 watch hit its 300-trap cap after ~5 s (the field is written every frame) → disarm + detach →
  game crash 07:25:03 → the P1 watch (07:25:0x–07:25:14) saw 0 writes because the game was gone (so the earlier
  "P1 not written" is NOT a finding). Crash report: CrashType=Crash, no callstack.
- Cause: a watchpoint trap that fired while disarming stayed queued; DebugActiveProcessStop then delivered that
  EXCEPTION_SINGLE_STEP to the game unhandled. The 20 Hz self-test never hit the window.
- Fix: after clearing DR7 on all threads, drain and DBG_CONTINUE queued events until 0.5 s of quiet, then detach; stop on
  --seconds, not a hit cap. Stress test vs a tight-loop writer (6.5M writes/6 s), 3 runs: ~44k traps each, **exactly 1
  queued event drained every run**, target alive every run.

## ✅ Input pipeline disassembled (2026-11-23, Ghidra 12.2 headless, -noanalysis, tools/ghidra/*.java)
Ghidra gotcha: OSGi/Felix failed with "The data file must be inside the data dir" using the default %APPDATA% settings
dir; fixed by `VMARGS=-Dapplication.settingsdir=<space-free path>` in support/launch.properties (a path WITH spaces breaks
the JVM launch: "Error occurred during initialization of VM").
**Per-player input update** (inside an ALuxBattleFrameInput method, RDI = this, RBX = per-player block, stride 0x90):
```
+0x3FC67E  LEA RCX,[RDI+0x3A0]            ; input source (interface) inside FrameInput
+0x3FC685  MOV [RSP+0x40],EAX             ; default value
+0x3FC68E  MOV EDX,EBP                    ; player index
+0x3FC690  CALL +0x3EEE80                 ; FetchPlayerInput(src, idx, &out)
+0x3FC69F  MOV [RBX],EDX                  ; held      (the store the watchpoint saw; ends at +0x3FC6A1)
           [RBX+4] = (new^prev)&new       ; pressed
           [RBX+8] = (new^prev)&prev      ; released
           [RBX+0xC], [RBX+0x10..+0x8C]   ; repeat flags / 32 repeat counters (RepeatDelay +0x38C, RepeatInterval +0x390)
```
**FetchPlayerInput @ +0x3EEE80** = thin wrapper over a virtual input provider:
`if src->+0x30==0 → false; prov = src->+0x20 (or src); if !prov->vt[0x38]() → false; return prov->vt[0x68](prov, idx, out)`.
Prologue (15 bytes, position-independent): `MOV [RSP+8],RBX; MOV [RSP+0x10],RSI; PUSH RDI; SUB RSP,0x20`.
**Hook plan (frame-exact delay netplay):** detour +0x3EEE80 (verify the 15 prologue bytes first; refuse on mismatch so a game
update can never be patched blindly). Call the original; for the local player, forward *out to the bridge tagged with
frame f+delay; for the remote player, replace *out with the input received for frame f (stall/predict if missing).
Everything downstream (pressed/released/repeat, input log, simulation) then follows consistently. Load the DLL from the
UE4SS Lua mod (package.loadlib) or as a UE4SS C++ mod; talk to the bridge over localhost UDP.

## ✅ NATIVE HOOK WORKS IN GAME — frame-exact P2 input (2026-11-23 07:37–07:39)
- UE4SS Lua `package.loadlib("ue4ss/Mods/SC6NetplayProbe/sc6hook.dll", "*")` works (no injector needed).
- sc6hook.log: target 0x7FF767E8EE80 (= exe+0x3EEE80), prologue check passed, installed with threads suspended; mode=off.
- tools/hookscore.py (control file mode=test player=1 pattern 8:4,400:4,0:4 for 36 s; referee = P2 input-log ring):
  frames 389–627 0x8 (239) · 628–867 0x400 (240) · 868–1107 0 (240) · 1108–1347 0x8 (240) · 1348–1587 0x400 (240) ·
  1588–1827 0 (240) · 1828–2067 0x8 (240) · 2068–2307 0x400 (240) · then 0 (pad). **Exactly 240 frames per 4 s phase, no
  stray frames** (vs 14.7 % for external writes). Game ran normally.
- Screenshots: P2 in a defensive stance during 0x8, moved toward the right stage edge (away from P1 on the left) during
  0x400 ⇒ **0x400 = absolute screen right** (not "forward"). Remaining direction bits: 0x800 / 0x2000 = left / up (to label).
- Next: delay-based netplay. Bridge ↔ DLL over localhost UDP: the DLL sends the local player's input for frame f+D and
  substitutes the remote player's input for frame f (stall when it hasn't arrived); both PCs run offline Versus with the
  same characters/seed (already done by the mod). Map sides so each PC's local pad drives its own side.

## ✅ Delay-based lockstep in sc6hook.dll — two-instance test passes (2026-11-23)
- DLL `mode=netplay side=1|2 delay=D bridge=PORT [timeout=ms] [trace=1]`; frame key (round, GameTime) read from the input
  log whose address the mod writes to sc6hook_battle.txt; local pad (player index 0) scheduled for k+D and sent with 7
  previous entries; game fed local[k]/remote[k], waits for remote[k] (stall) up to timeout; GameTime < D → 0 both sides.
- hook/run_lockstep_test.py: two stand-in PCs (hook/test_net.c: fake input log + fetch with the game's prologue,
  per-PC/per-frame distinct pad values, round change at frame 800) + tools/netrelay.js (40 ms one-way, ±15 ms jitter,
  5 % loss), D=3, 1500 frames at ~240 fps: **identical (P1,P2) input on all 1500 frames on both PCs, 0 wrong**; ~1375 of
  1455 packets arrived, redundancy covered every gap; 0 timeouts; max wait 94 ms; ~400 stalled frames (expected: at
  240 fps D=3 is only 12.5 ms of buffer vs 40 ms latency; at 60 fps D=3 = 50 ms).

## In-game lockstep test 1 (fakepeer, 07:55) + two fixes (start sync, tail loss)
- First in-game attempt failed to load: a "\n" escape in the new battle-file Lua became a real newline → "unfinished
  string" → whole mod script failed. Fixed; tools/luacheck_strings.py now checks for this before deploys. Inline Python
  via the bash tool turns "\n" into a real newline: put code with backslashes in files / use the Edit tool.
- After the fix: DLL installed (prologue check OK), fakepeer side=1 delay=3: **player index 1 matched the fake opponent's
  pattern on 2814/2814 frames (753 intro + 2061 round 0), 0 differences**; 2722 packets sent and answered.
  Player index 0 had 0 frames with input (tester not pressing, or the local pad is not index 0 — re-check).
- Bug: 3 × 3 s timeouts at battle start. The DLL first sees the battle at GameTime ≈ 11 (battle file read late), schedules
  local input from 11+D and waits for remote[11], [12], [13] that nobody ever schedules. Two PCs never see the first frame
  at the same moment. Fix: round 9 (pre-fight) = neutral input for both players, no network (also prevents one player
  skipping the intro on their PC only); lockstep starts at round 0 frame 0; the first D+120 frames of a round may wait up
  to 20 s (aligns PCs that finish loading at different times).
- Bug: tail loss. With 5 % loss, a lost final packet was never re-delivered (redundancy needs later packets) → timeouts on
  the last frames. Fix: resend thread repeats the newest packet every 8 ms for 2 s after the last new frame.
- Stand-in test now: 300 intro frames, PC 2 sees the battle 37 frames late, 1500 fight frames with a round change,
  40 ms ± 15 ms, 5 % loss, D=3 → **0 mismatches, 0 wrong, 0 timeouts**, intros neutral on both, max wait 531 ms
  (start-of-round sync).
- In-game test 2 (08:01–08:03, fixed DLL): **P2 matched the fake opponent on 2419/2419 frames, 0 stalls, 0 timeouts,
  0 ms waiting, 6949 packets sent and answered** → start-sync fix confirmed in the real game.
  But P1 again had 0 frames with input although the tester pressed buttons. Cause: the hook used `r ? *out : 0` for the
  local pad; the game's caller ignores the return value (reads [RSP+0x40] straight after the call), so the provider's
  false return discarded real input. Fix: always use *out. Stand-in fetch now returns AL=0 like the game; test still
  0 mismatches / 0 wrong / 0 timeouts.
- ✅ In-game test 3 (08:06–08:08, both slots human, P1 = tester's controller, P2 = fakepeer): **P2 2408/2408 frames
  match the remote pattern; P1 carried the tester's input on 1451/2408 frames (local pad → lockstep, delayed 3);
  0 stalls, 0 timeouts, 0 ms waiting; 5872 packets answered.** (Test 2's "P1 had no input" was the tester's CPU P1:
  CPU-controlled fighters bypass FetchPlayerInput and the input log. The `*out` change stays: the disassembly shows the
  caller ignores the return value.)
- Delay-based netplay works end to end in the real game on one PC. Next: bridge agent ↔ DLL relay over the punched UDP
  link for two PCs; pick D from the measured ping; requires both PCs to use Versus with both slots human.

## Bridge ↔ DLL netplay relay (2026-11-23)
- bridge/src/agent.js: UDP socket 127.0.0.1:7471 (SC6_DLL_PORT) for sc6hook.dll; learns the DLL from HELLO; on link
  writes `mode=netplay side=<side> delay=<D> bridge=<port> timeout=5000` (D = ceil((ping/2 + 10 ms) / 16.7 ms), 2..8,
  or SC6_DELAY); relays 'S6' INPUT packets DLL → peer over the punched socket and peer → DLL (only from the linked peer's
  address); `mode=off` at match end. UI shows the chosen delay.
- bridge e2e test extended with two fake DLLs: netplay control file per side with its own DLL port, input packets relayed
  byte-for-byte both ways, mode=off after the result. 3/3 pass.
- tools/fakepeer.js --as-dll --bridge <port>: the opponent's game DLL for a full single-PC rehearsal (real game + agent A,
  lobby, UDP link, agent B + fake DLL).

## ❌ CRASH 08:16:12 at stage select (rehearsal) — UE4SS reading a garbage object pointer
- tools/minidump_fault.py on UE4Minidump.dmp: **ACCESS_VIOLATION in UE4SS.dll+0xC81B58, read from 0x5E, rcx=rdi=0x53**.
  Netplay was not active yet (DLL 0 frames, 0 packets; no battle). Last mod log line 08:15:55 (end of char select).
- Most likely trigger: the loading-time override poll scanned **every** LuxBattleSetup 20x/s and read PlayerLeft/Right of
  each; at stage select a setup still being built held a garbage pointer (0x53) and UE4SS's validity check dereferenced
  it (0x53 + 0xB = 0x5E). The same poll ran through ~6 earlier matches without crashing → a race, not deterministic.
- Fix: find the one long-lived LuxBattleSetup (made at boot, reused for every match) once while in the menus and read
  only that object; never rediscover mid-selection; poll at 100 ms. **Rule: never poll objects the game may be
  constructing; cache stable objects found at a quiet time.**
- tools/luacheck_strings.py now also checks Lua block balance (function/if/do/repeat vs end/until); verified it flags a
  deleted `end` (187 vs 186).

## ✅ FULL SINGLE-PC REHEARSAL PASSED (2026-11-23 ~11:58–12:03)
Lobby server → TestBlue (bridge A, real game) vs TestRed (bridge B + fakepeer --as-dll), casual, server put the real game
on side 2: override left=4 Voldo / right=2 Taki, `mode=netplay side=2 delay=2` (ping-derived).
- No crash at stage select (stable-setup fix holds).
- Referee: **remote side (player index 0) 2012/2012 fight frames match the fake opponent's pattern**, after crossing
  fake DLL → bridge B → UDP link → bridge A → game DLL. Local side (index 1) had input on only 4/2012 frames: the tester
  probably held the second controller (the DLL takes "your controller" from pad slot 0 and routes it to your side).
  Open question; consider letting the player's actual pad drive their side regardless of slot.
- Whole match: 9938 netplay frames, 0 stalls, 0 timeouts, 27730 packets out / 27729 in.
- Result winnerIndex=1 (side 2) → bridge A + bridge B reported → lobby: **TestBlue Victory, TestRed Defeat**.
- Remaining before a real two-PC match: decide the local-pad source when the player is side 2; a second PC.
- Resolved: the tester confirmed the low local input (4/2012) was the wrong controller, not a bug. Netplay path verified
  on both sides. Added a `local_pad_active` counter to the DLL's netplay stats log so this is visible next time
  (stand-in test still PASS, 900/900 fight frames, 0 timeouts).
- STATUS: lobby + login + chat + matchmaking + character select + game bridge + character/seed/name override + automatic
  results + delay-based lockstep netplay all work on one PC. Next: real two-PC match; then rollback research.

## Rollback research 1 — static map of the sim loop and the game's own save/load state (2026-11-23, no game running)
New tools: tools/dispscan.py (find instructions using a struct displacement), tools/disasm.py (capstone, one function),
tools/rtti.py (MSVC RTTI name -> vtable -> constructor sites), tools/callers.py (direct CALL/JMP xrefs).
**Battle tick** `exe+0x3FE520` (ALuxBattleManager, called from its Tick while BattlePlaying):
- steps = InputLog.GameTime(+0x3A4) − TickInfo.InputTime(manager+0x148C); InputTime := GameTime; InputRound(+0x1488) :=
  log round. Loops `steps` times: per player `0x3FCD10(mgr, p, remaining-1, ...)` builds the step input, then
  `inc ScBattleFrame (+0x1490)` (only in BattleMode 2/3), then **`(*(mgr+0x1450))->vt[0x68](&inputs)` = one Sc sim step**,
  then delegates (+0xA30) and per-step managers (0x3FCE80, 0x3FCA60). ⇒ the game already runs several sim steps in one
  tick when GameTime jumps (catch-up). manager+0x1450 = native Sc battle engine interface (unreflected).
- Per-step input `0x3FCD10`: bits = **`InputLog::GetInput(p, round, GameTime − remaining − 1)` (`exe+0x3F0720`)**: record
  = log+0x3C0 + p*0x2000 + (t & 511)*16, valid only if record.round/frame match (minus InputDelay +0x390 when enabled).
  held→ TickInfo array (+0x14A8), pressed = (new^prev)&new with prev kept at manager+0x1498[p] (UE side, not Sc state).
  ⇒ **the sim reads input by frame number from the 512-frame log ring**: re-simulation can be driven natively by
  rewriting log records and moving InputTime back.
- Round/training reset `0x3F7D70` uses engine vt[0x100] → reset interface (vt 0x38 apply ResetParam, 0xA8 RoundSkipData).
**Battle state serializer (rollback save/load primitive) — the game has one:**
- RTTI: `CBattleGameClass::WorkMemory` (0x19A710 bytes, global ptr exe+0x4843F00): +0xA8 = 4 × `CBattleSerializeStream
  <char,0x28000>` (save slots, 160 KB each), +0xA0108 = one 0xA000 stream (view stash), +0xAA120 = short-replay object with
  6 more 160 KB streams (+0x488, snapshot every 0x5A = 90 frames) + CRecordRingBuffer<stBattleFixedKeyRecordItem>.
- Stream = { vt, u64 wpos, u64 rpos, u8 buf[cap] }; vt (exe+0x3E87118): [1] capacity, [2] reset, [3]/[4] set w/r pos,
  [5] Write(src,n) = bounded memcpy, [6] Read(dst,n), [7]/[8] get w/r pos.
- **`exe+0x3841E0` BattleSerialize(stream)** / **`exe+0x384540` BattleDeserialize(stream)** (same 16-byte prologue
  `40 55 48 8B EC 48 83 EC 50 48 C7 45 D0 FE FF FF`). Serialize registers the two Sc player objects (globals
  exe+0x470DE90 / +0x470DE98, 0x973F0 bytes each — likely a pointer-relocation table) and writes players (0x30A980),
  battle globals (+0x470E2C8, +0x470D200, +0x470DEE8 ...), and subsystems (0x31DC00, 0x321750, 0x391CA0, 0x390690,
  0x301820); total size accumulates in exe+0x470E870.
- Game wrappers: SaveState(slot<4) `0x395790`, LoadState(slot<2, keepView) `0x395880` (stashes camera into the 40 KB
  stream, keeps training settings: per-player +0x1268/+0x908/+0x840 and globals +0x48545B0..F4), both called only from the
  command interpreter `0x376B20`; short replay calls Serialize/Deserialize directly (0x37D670...).
⇒ Rollback plan, all native: per frame Serialize into our own ring of streams; on a late remote input: Deserialize the
  frame-f snapshot, restore manager-side input edge state (+0x1498) and TickInfo, rewrite log records f..now with
  confirmed inputs, set InputTime = f, let the battle tick re-simulate (catch-up loop). Unknowns to measure live: state
  size, Serialize/Deserialize cost, determinism after a load, side effects of re-sim (sounds/VFX/HUD), round-end edges.

## Rollback lab in sc6hook.dll (2026-11-23) — built, offline-tested, deployed, NOT yet run in game
- `mode=rblab [rbhash=1] [rbdet=K] [rbreps=N]` (hook/rblab.inc.c). Entry points verified by bytes (Serialize/Deserialize
  prologues, stream vtable vt[1] → `mov eax,0x28000; ret`); refuses otherwise; SEH around every call, a fault disables
  the lab. Calls run on the game thread in the input hook (FrameInput tick, between sim steps).
- rbdet: DLL scripts BOTH players (random direction+button every 6 frames, neutral first/last 8 frames so the edge state
  outside the snapshot matches), waits for fight frame ≥ 90, 8 neutral frames, SAVE, K frames hashing the serialized
  state each frame, LOAD (checks state-after-load == saved), K frames again, compares hashes; dumps both final streams on
  divergence (sc6hook_rb_a/b.bin). Output sc6hook_rb.txt. Aborts a rep on round change / frame skip.
- Offline (hook/run_rblab_test.py, toy sim with the game's one-frame input pipeline): det case 3/3 DETERMINISTIC +
  load EQUALS; nondet case (state outside the serializer) 3/3 DIVERGED + dumps. Lockstep regression still PASS.
- Live run needs: Versus, both slots human (CPU bypasses the input hook), ctl `mode=rblab rbdet=300 rbreps=3`.
  Expected on screen: both fighters act randomly ~5 s, then snap back to where they were and repeat the same moves.

## ✅/⚠️ Rollback lab in game — runs 1 and 2 (2026-11-23 12:25 and 12:30, Versus both slots human, rbdet=300 ×3)
- Entry points verified in the real build; **6 saves + 6 loads mid-fight, no crash, no fault**; game closed normally.
- **State size 106–110 KB** (varies with characters and over a match). **Serialize 37–70 µs avg (max 0.8 ms once),
  Deserialize 0.69–0.87 ms.** ⇒ saving every frame is cheap; a load + 8-frame re-sim fits a 16.7 ms frame budget
  (sim step cost still to measure).
- Hashes: run 2 never bit-matches run 1 (0/301 frames, mismatch from j=0) — but the difference is **small and bounded**:
  3.7–4.1 % of dwords at j=1/2/3/10, ~434 dwords (1.6 %) at j=300; it does not grow or spread. Diff (tools/rbdiff.py):
  - saved vs just-loaded: 74 dwords, mirrored per player (player block stride 0x8AF8): pointer +0x5670/+0xE168
    (0 → exe-range address), a 30-float array +0x78A8/+0x103A0 (0.0 → 1.0, after-load value is neither the saved nor the
    run-1 value ⇒ **written by the load itself**, looks like animation blend weights reset to "snap"), ints +0x7980/+0x798C
    (0→-1, 1→0) and floats +0x796C/+0x797C, +0x10464/+0x10474.
  - later frames: almost all differences are **3×4 rotation matrices** (per-player blocks 0x3D90–0x4E7B and
    0xC888–0xD8C3, i.e. bone/joint pose), mostly rounding-level, some ~3 % (0.217 vs 0.236), plus the same per-player
    scalars. Only 0–3 integer dwords ever differ. No differences elsewhere (the rest of the battle state replays exactly).
  ⇒ Game logic appears to replay identically after a load; what differs is pose/animation-blend state that
  BattleDeserialize resets on purpose (blend snap). Dumps kept in _lab/run1, _lab/run2 (git-ignored).
- Open, in order: (1) find the code in BattleDeserialize (0x384540 → player loader) that writes the 1.0 array / pointer
  and either skip it or re-write the saved values after load, then re-run for bit-exact hashes; (2) check whether hit
  detection reads the pose matrices (if not, pose can be excluded from the desync hash); (3) measure one sim step's cost
  and drive a native re-sim (rewind InputTime) in the lab.

## Rollback research 2 — what BattleDeserialize resets, and the rbfix test (2026-11-23 12:36, Versus, rbdet=300 ×3)
Static (player saver `0x30A980` vs loader `0x30AE80`, player objects = *(exe+0x470DE90/98), 0x973F0 bytes):
- Stream layout per player (P1 at stream offset 0): obj+0x10 (0x80), obj+0x90 (0x3510), sub-object +0x35A0 data (0x1840),
  sub-object +0x27760 data (0x800), +0x2B3E0 (0x50), +0x43D80 (0x50), +0x43DF0 (0x30), +0x444F0 (0xD38), +0x45230
  (0x370), +0x95FA0 (0x11F0), +0x971A8 (0x14), +0x971E8 (0x60), then 0x30EC90 (+0x44078, variable size → P2's start
  moves) and 8 pointers stored as (region index, offset) and relocated on load.
- The loader deliberately differs from a raw restore: keeps the CURRENT +0x244/+0x248/+0x324; calls **0x349290**
  (motion-blend channel reset: tables at +0x96FA0, mask +0x96F98, weights via 0x3493F0 → the 30 floats = 1.0), then
  puts back only the +0x1FF8..+0x2080 channel headers; sets +0x971E8 struct (+0x10 = obj+0x29120, +0x28 = 1.0) and calls
  **0x2F8FA0** = reset of the secondary-motion block at obj+0x29120 (7 × 0xB0 entries at +0x1DD8, +0x2148, array +0x4BC,
  +0x1DD0; +0x34 = −1, +0x50/+0x54 = 1.0) — that block is **not in the stream at all**; writes a self pointer at
  +0x43DF0; re-raises the 3 flags at +0x270 through notifications (global +0x470D188 vt[0xC0]).
  `0x309ED0(p, opp)` afterwards only re-links opponent pointers.
- **rbfix** (lab option): at save also copy raw obj ranges [+0x90,0x3510) [+0x29120,0x2300) [+0x43DF0,0x30)
  [+0x95FA0,0x11F0) [+0x971E8,0x60) for both players (≈19 KB each); write them back right after BattleDeserialize.
Live result (3 reps, no crash):
- **State after load now EQUALS the saved state byte for byte** (3/3). Load + raw restore 0.73–0.83 ms.
- Re-run still differs from j=1 on: ~275 dwords (≈1 %) constant over 300 frames — **almost all float rounding noise in
  pose matrices** (P2 sub-object +0x35A0 data, rel. diff ~1e-5), one small P1 block (stream 0x4E10–0x4E7B, +0x27760 data)
  with ~1 % differences, the secondary-motion control floats (+0x971E8 +0x20/+0x30, e.g. −20.3 vs −27.5, ±0.2), and one
  int at +0x4534C (0/−1, flickers). After 300 frames of random fighting: 377 noise + 5 big floats + 1 int; nothing else.
⇒ The battle logic (everything outside pose / secondary motion) replays identically after a load. The leftover drift
  comes from data the sim step reads from outside the snapshot — most likely UE-side animation evaluation feeding bone
  matrices / secondary motion back in. Next: (1) find that feed (who writes sub-object +0x35A0 data each step) and either
  snapshot it or confirm it is cosmetic (hit detection independent of it); (2) for netplay desync checks, hash only the
  logic ranges; (3) measure one sim step and try a native multi-frame re-sim. Dumps: _lab/run3.

## Pose feed hunt + ❌ CRASH 12:44:40 (UE4SS, not the DLL) — fixed in the mod
- Pose sub-objects: player+0x35A0 (vtable exe+0x3E87638) and +0x27760 (exe+0x3E87700) are matrix arrays:
  vt[0x28](i) = *(sub+0x28) + i*0x40 (768 / 32 slots). Player objects really live at exe+0x47156F0 / exe+0x47ACAE0
  (pointers at exe+0x470DE90/98 are set only in battle; sub-object vtables are empty at the menus). tools/posemap.py.
- Watchpoints (tools/whowrites.py, 4 s each, game survived both, detached cleanly 12:43:4x):
  P2 pose matrix (+0x35A0 data +0xF80) written by exe+0x2D1B92 (×2/frame), +0x389802, +0x34D355, +0x2D1401, +0x334BB4
  — all Sc battle code; P1 +0x27760 data +0x40 only by the memset helper 0x349C00 (that slot is just cleared for this
  matchup). The writer functions read **no writable globals** (only the stack cookie) ⇒ the pose is a pure function of
  player memory; the leftover drift must come from player-object bytes that are neither serialized nor in rbfix.
- CRASH 12:44:40 mid round 2 (≈55 s after the watchpoints detached): ACCESS_VIOLATION UE4SS.dll+0xC7341D reading 0xA;
  stack (minidump_fault.py now also reads MINIDUMP_MEMORY_LIST) goes engine tick → UE4SS ExecuteInGameThread →
  `process_lua_function` → UE4SS internals ⇒ a UE4SS API call from the mod's Lua poll. The 250 ms poll called
  FindFirstOf("LuxBattleManager") (walks all UObjects) right after the mid-match sublevel load. Same family as the
  08:16 stage-select crash (UE4SS+0xC81B58). Fix: battle manager captured via NotifyOnNewObject and re-checked by
  IsValid + name (one FindFirstOf at script load only); HUD nameplate widgets cached instead of FindAllOf("UITextField")
  at every round change. **Rule: no periodic FindFirstOf/FindAllOf during battles.**
- Lab: rbdump=1 dumps both raw player objects (0x973F0 each) at save, right after load(+rbfix), and at j=1 of both runs
  (sc6hook_obj_*.bin) to list the unsaved bytes directly.

## Rollback research 3 — raw object dump, rbfix=2, what is left (2026-11-23 12:51–13:02)
- Raw player-object dump (rbdump=1, _lab/run4): after BattleDeserialize + rbfix=1, ~13,000 dwords per player (~52 KB)
  still differ from the saved object — all outside the serialized blocks: pose matrix arrays beyond the 97 serialized
  matrices (+0x3610..+0x790C), a second copy +0x18000 later (previous-frame pose?), +0x10E50..+0x1390C, the tail of the
  +0x27760 block, and per-part arrays with 0x2B0 stride from +0x486A0 to +0x5A380, plus +0x95788, +0x959E4, +0x972A4.
  Only self pointers among them (no heap pointers).
- **rbfix=2** (raw span [+0x3600,+0x5A380) + small ranges, ≈0.36 MB/player, load+restore 0.80–0.85 ms): residual at j=1
  fell from ~275 to **25 dwords** (_lab/run5): 12 floats in P1 +0x27760 data matrices 1–2 (a mirrored pair), 10 floats
  in the battle-globals part of the stream (stream 0x13AD8/0x13B80, outside the players), 2–3 ints only at j=1. Still
  constant at j=2/3/10; by j=300 it has spread through P1's pose matrices (~1° rotations), the secondary-motion control
  struct (+0x971E8 +0x20: −39 vs −16) and a ±0.2 sign in P2's — chaotic but confined to pose / secondary motion. All
  integer state matched in every rep.
- That P1 pair is written by exe+0x34B7D0 (pure "scaled matrix copy": dst = src axes × scale, translation scaled about
  an origin), called from 0x34C1A0/0x34C3DF; the per-bone scale table it uses (exe+0x470E220, stride 0x10) is scratch
  rewritten every frame by 0x34B8D0, which also reads 0x3915A0(...) on serialized stage tables (0x4844DD0/0x4845E80,
  chosen by flag exe+0x470DEDC) — candidate: **stage wind (RTTI scbattle::StageWindParam) driving cloth/hair**.
  tools/ripxref.py (RIP-relative global xrefs; fixed a wrong-decode bug).
- The mod's cached battle manager survived a full 4-round match incl. mid-match sublevel loads (no crash).
⇒ Status: battle logic replays identically; a small chaotic secondary-motion (cloth/hair) residual remains, seeded by
  something still outside the snapshot (likely stage wind / time-based input). For rollback this is cosmetic unless hit
  detection reads those bones. Next: (1) a "logic hash" that skips the pose/secondary-motion ranges, soaked over many
  reps with hits; (2) native multi-frame re-sim (rewind InputTime) with that hash; (3) optional: find the wind/time input.

## Rollback research 4 — wind, gusts and the battle RNG (2026-11-23 13:05, static)
- 0x3915A0 (called by the motion code with player x/z) is a stage region/floor query on serialized tables — not wind.
- **Wind**: AddStageWind 0x2DAEB0 (reached virtually via thunk 0x3B3110, i.e. the UE side registers winds at stage
  load) copies an 80-byte scbattle::StageWindParam into a make_shared node on the pending list exe+0x470E9E0;
  0x2D9F30 turns them into wind emitters (init 0x334860) on the active list exe+0x470F1C0. Per frame 0x2DCB30 calls
  **0x334960** for each emitter: timer +0x5C −= global step exe+0x48462FC; when it expires it draws from the battle RNG
  (0x34F130), sets the next interval from it, and **allocates a 0x1E0-byte gust object** (0x333E80) linked into the list
  at *(exe+0x470E038), updated by 0x333FD0. Skipped while byte exe+0x48462D0 != 0.
- **Battle RNG = TT800** (25 words at exe+0x485EB30, index exe+0x485EB94, tempering 0x56B64A/0xFFFFB716), 280 call sites,
  seeded by the function at ~0x34F860. Neither the RNG state, the wind emitters nor the gusts are written by
  BattleSerialize ⇒ after a load the RNG continues from the future. Head-to-head fight logic apparently draws no random
  numbers (ints matched), but anything that does (effects, wind, possibly some moves/CPU) would desync after a real
  rollback. Rollback must snapshot the RNG; gusts need either restore support or a deterministic policy.
- Lab rbfix=3 (built, offline-tested, deployed, commit 0ce6570; NOT yet run in game): rbfix=2 + raw RNG (0x70 bytes from
  exe+0x485EB28) + every wind emitter's first 0xA8 bytes; logs live gust count at save/load (gusts not restored).

## CRASH 15:27 + Lua threading fix; rbfix=3 in game (2026-11-23 15:26–15:40)
- **Crash 15:27:25.99** (_lab/crash1527): ACCESS_VIOLATION in UE4SS.dll+0xC81B58 (Lua VM, read 0x54) on thread 23336,
  **not the game thread**, 0.3 s after the lab's save. No sc6hook frames. Cause: both periodic loops used `LoopAsync`,
  which runs Lua on UE4SS's async OS thread while the game thread runs Lua (hooks, NotifyOnNewObject, ExecuteInGameThread)
  → unsynchronised use of one Lua state. Same Lua-VM region as the 08:16 and 12:44 crashes, so those were very likely
  this too (12:44 was blamed on FindFirstOf; the cache fix stays, but it was probably not the whole story).
- **Fix**: main.lua `gameLoop()` uses `LoopInGameThreadWithDelay` (present in UE4SS 4.0.0, falls back to LoopAsync);
  no Lua runs off the game thread any more. Log line "probe loaded (game-thread loops: true)". Rule: never LoopAsync.
- Rerun after the fix: full lab (3 reps × 2 × 300 frames) plus the rest of the match, no crash.
- **rbfix=3 result** (_lab/run6): "state after load DIFFERS" in every rep is a false alarm — 4 high dwords of
  uninitialised padding (0x7FF9 stack garbage) at stream 0x1289C..0x128CC that appear only in the first save stream
  (j=1 streams have zeros there). Hashing should mask them (or compare from j=1).
  j=1 residual is **unchanged from rbfix=2**: the same 25 dwords (P1 +0x27760 matrix pair at stream 0x4E10, globals
  0x13AD8/0x13B80). Final frame (j=300): 359 dwords, all float noise + 3 ints (rbfix=2: 442, 91 of them larger floats)
  — slightly less drift, but one match each. Gusts alive: 4–9 at save, 7–8 at load (not restored).
⇒ Restoring the RNG + wind emitters is necessary for correctness but does not fix the frame-1 cloth residual. Remaining
  suspect: the live gust objects (heap, 0x1E0 bytes, list *(exe+0x470E038)), which differ between save and load.
  Next: snapshot/restore the gust list (or clear gusts on both sides at save and load to test the hypothesis).

## Rollback research 5 — gust restore, rbfix=4 (2026-11-23 15:37–15:45)
- Gust lifecycle (static): wind manager = *(exe+0x470E038); 0x333FD0 updates each gust through its vtable, sums the
  forces, writes them per player to player+0x29310 and manager+0xC0, and frees a dead gust by unlinking it, setting the
  base vtable exe+0x3E88D48 and calling exe+0x1F90000 (→ FMemory::Free 0xD46A00). 0x334960 allocates gusts with
  exe+0x4A61C0(0x1E0) (→ FMemory::Malloc 0xD4F760) and pushes them at the list head (next +0x10, prev +0x18, owner
  +0x28). No emitter holds a gust pointer.
- **rbfix=4** = rbfix=3 + snapshot of every live gust (0x1E0 bytes each, max 64) and manager bytes +0x08..+0xE0; on
  load: free the live gusts the game's way, allocate fresh ones with the game's allocator, copy, rebase any pointers into
  saved gusts, relink. Load+restore 0.84–0.88 ms. No crash over 3 reps (6/8/8 gusts saved, 7/8/8 freed).
- Result (_lab/run7): **j=300 final-frame diff: 4 dwords, all float noise (stream 0x13AD8/0x13B90) in every rep**
  (rbfix=3: 359, rbfix=2: 442). The 25-dword residual at j=1..10 (P1 +0x27760 pair, globals 0x13AD8/0x13B80, 3 ints at
  j=1) is unchanged but **decays** instead of spreading. The "after load DIFFERS" flag is still only the 4 padding
  dwords at 0x1289C (see previous section).
⇒ The gusts were the source of the chaotic, growing cloth/hair drift. The battle state now replays to within float
  noise after a rewind. Left: a short-lived frame-1 transient (likely a previous-frame value outside the snapshot) and the
  padding mask in the hash. Rollback state = BattleSerialize + RB_RAW2 player ranges + RNG + wind emitters + gusts/manager.

## Native re-simulation works (2026-11-23 16:00, rbresim=150, Astral Chaos, Kilik vs Grøh, rbfix=4)
- Battle tick 0x3FE520: steps = GameTime − min(InputTime, GameTime), no cap; InputTime resets only on a round change.
  Per step, held inputs go into the TArray at manager+0x14A8 (8 bytes per player); the tick block manager+0x1488..0x14A8
  holds InputRound/InputTime/ScBattleFrame/previous held bits. The mod now writes `manager=` into sc6hook_battle.txt.
- Lab `rbresim=R`: in run 2 at frame R, reload the snapshot (+ rbfix=4 restores) and put back the tick block + held array
  captured at the start of run 2. The battle tick then re-simulates R+1 frames in one tick from the inputs already in the
  512-frame log ring. Measured (_lab/run8): every rep "InputTime 547 → 397 … this tick should run 150 steps", next frame
  "ScBattleFrame advanced 151, expected 151". No crash, no visible glitch beyond a jump.
- Result: final frame (j=300) vs straight play: 18 dwords — the usual 4 float-noise dwords + 14 in stream 0x136E8..0x13733,
  a camera/view transform (rotation + position ≈ (−3.2, −7.3)): the camera updates once per rendered tick, not per sim
  step, so 151 steps in one tick ends it slightly elsewhere. Cosmetic; everything else matches.
⇒ **Rollback's "advance frame" exists natively**: load snapshot + restore tick block + rewrite log records + let the
  next tick catch up. Still open: cost of a long burst (frame hitch), sound/effect side effects of re-sim, the camera block.

## Unattended runs (2026-11-23 15:50–16:05)
- sc6hook.dll `autopad.inc.c`: patches the exe's import slot for xinput1_3 ordinal 2 (XInputGetState). While on, pads
  0/1 are virtual (driven by sc6hook_pad.txt scripts, acked in sc6hook_padack.txt); otherwise real pads pass through.
- UE4 ignores controller input and stops presenting frames while the window is not foreground; Windows blocks
  SetForegroundWindow from a background process. Working method: one real mouse click (SetCursorPos + mouse_event) on
  the game window's lower-right area, then WM_ACTIVATEAPP. The first press after the pads connect can be lost.
- PrintWindow returns black for the DX11 window; screen grabs (DPI-aware) of the focused window work.
- Menu path (fresh launch): title A (game's usual sign-in + "Checking downloadable content…") → main menu (cursor on
  MISSION) DOWN×3 A = BATTLE → DOWN A = VERSUS settings → pad 1 START registers 2P → Player RIGHT×4 (clamps at Player vs
  Player) → Battle Time RIGHT×8 (clamps at ∞) → UP×3 A Start VS Battle → char select: each pad START then A, A (colour)
  → stage A. Screens are recognised by comparing to tools/autorun_refs/*.png (64×36 grey mean diff < 15).
- tools/autorun.py: launch / shot / pad / padoff / tovs / lab / close / full. `full CTL` = launch, menus, lab, collect
  outputs to _lab/auto-<time>/, close; one retry with a relaunch. Log: _lab/autorun.log.
- **First fully unattended run 17:43:55–17:46:10** (`python tools/autorun.py full "mode=rblab rbdet=300 rbreps=3 rbfix=4
  rbresim=150"`, exit 0): launch 8 s, title 24 s, main menu 12 s later, battle at 1:15, lab done at 2:11, game closed
  at 2:15. Re-sim bursts again advanced exactly 151 frames in all 3 reps. Outputs _lab/auto-1123-174606/.
  Final-frame diff of that run: only the usual 4 float-noise dwords (the camera block matched this time).

## ✅ Rollback checksum (2026-11-23 17:47–18:09, unattended runs)
- `rb_checksum()` (hook/rblab.inc.c) = FNV-1a over the BattleSerialize stream minus hook/rbmask.h (22 ranges, ~9.8 KB of
  ~110 KB): both players' pose matrices + secondary motion, the per-part contact markers (P1 records at 0x6430, 5 × 0xB0,
  fields +0x14/+0x24 flip −1↔0 for one frame after a load), the 4 padding dwords at 0x1289C, the camera block
  0x134FC..0x13734 and the small global float blocks 0x13AD8/0x13B80/0x13D48/0x13E14. Streams shorter than the mask are
  hashed whole. Generated by tools/rbmask.py from replays of identical inputs (rbfix≥4 runs; runs with rbperturb are
  excluded — they contain real desyncs), mirrored onto both players (stride 0x8AF8).
- Lab now keeps all run-1 streams (k+1) and dumps both sides of the first checksum mismatch per rep
  (sc6hook_rb_c<rep>_j<j>_run1/2.bin). `rbperturb=J` changes P1's input in run 2 for frames J..J+11.
- Iterations: first mask missed the contact markers (intermittent −1/0, caught by the mismatch dumps at j=1/j=22).
- **Validation** (fresh matches, not training data):
  - clean, rbresim=150 (_lab/auto-1123-180545): CHECKSUM MATCH 301/301 in all 3 reps — including straight through the
    150-frame native re-sim burst.
  - rbperturb=200 (_lab/auto-1123-180804): identical up to j=201, first mismatch **j=202 in all 3 reps** (two-frame input
    pipeline) — no false alarm, desync caught at once.
- Automation fixes on the way: Battle/Versus/char-select screens are checked (a lost DOWN once opened ARCADE, whose box
  offers ranked standby — the script backs out with B and never confirms there); P2's START is retried until its
  "Press START" popup is gone (user spotted P2 not registering).

## Re-sim cost and the triple-buffered pose (2026-11-23 18:13–18:35, unattended)
- hook/ticktime.inc.c hooks the battle tick 0x3FE520 (one arg, the manager; prologue 4C 8B DC 53 48 81 EC E0 00 00 00
  48 8B 05 disp32 — trampoline replays 11 bytes + `mov rax,[cookie]`) and times every tick and its step count.
- **Cost** (Kilik vs Grøh-style matchups, Astral Chaos, this PC): normal 1-step tick avg ≈ 0.34 ms (max ≈ 0.8–1.0 ms);
  re-sim ≈ **0.17–0.25 ms per step**: 8 steps 1.4 ms, 9 → 1.6 ms, 13 → 3.1 ms, 21 → 4.6 ms, 31–32 → 7.0–7.5 ms,
  151–152 → 33.7–34.9 ms. Load + all restores ≈ 0.8–0.9 ms. ⇒ a typical 7–8 frame rollback costs ≈ 2.5 ms per frame:
  fits easily in a 16.7 ms frame; very long rewinds (> ~50 frames) would drop frames.
- **Bug found by short bursts**: bursts after 8 and 20 frames desynced (checksum mismatch from the next frame, ULP-level
  float differences everywhere → real divergence by j=10) while 12/30/150 matched; splitting the burst into one-step
  ticks (`rbsplit=1`, the tick hook lowers InputLog.GameTime per inner call) changed nothing. Raw object diff "after the
  run-2 start load" vs "after the burst load" (`rbdump=1` + rbresim → sc6hook_obj_r<rep>_start/burst.bin) showed
  player+0x35C0..0x35D4 differing only in the failing reps: the pose sub-objects (+0x35A0, +0x27760) are
  **triple-buffered** — buf[3] at +0x08/+0x10/+0x18 (0xC000 / 0x800 bytes), index +0x20 rotating each frame, cur/prev
  pointers +0x28/+0x30. BattleSerialize saves only the current buffer's contents; index, pointers and the other two
  buffers are not saved, so a load whose frame distance is not a multiple of 3 reads current/previous pose from the
  wrong buffers. (All earlier det runs loaded 300 frames later — a multiple of 3 — which hid it.)
- **rbfix=5** = rbfix=4 + snapshot of both sub-objects' index/pointers and all 3 buffers per player, restored after the
  deserializer. Result: bursts of 9/13/21 and 8/32/152 steps → **CHECKSUM MATCH 301/301 in all 6 reps**; the raw
  (unmasked) hash was even identical on 276/301 frames in one rep. Residual j=1 blip in the +0x27760 data: 15 dwords.
- **Sound side effects (indicative only)**: Windows output peak meter (tools/autorun.py PeakMeter, ~100 Hz, music
  playing): level rose from ≈0.19 to ≈0.5 for ≈0.4 s right after a 151-step burst, a smaller bump after 31, none after
  9 ⇒ re-simulated steps most likely replay their sound effects. Needs a proper check (game-only audio session, or the
  CRI player calls) before netplay; rollback will need to mute or dedupe sounds during re-sim.

## ✅ Re-sim replays sound effects (2026-11-23 18:37–18:42, unattended, music muted)
- main.lua: `sc6probe_audio.txt` ("Category=volume" lines) → CriWare `UAtomCategory.SetVolumeByName` (runtime only, not
  saved). Category **"BGM"** exists (reads back 1.0; unknown names read 0.0); BGM=0 drops the title level 0.106 → 0.01.
  tools/autorun.py `full CTL --audio "BGM=0"` mutes for the lab's duration and restores afterwards.
- DLL logs timestamped `rblab: SAVE / LOAD / resim burst` lines; the driver's peak meter (~100 Hz) is lined up with them.
- Run (_lab/auto-1123-184135): rbfix=5, three 151-frame bursts over attack-rich stretches, BGM muted (log: 1.0 → 0.0 at
  18:40:40, back to 1.0 at 18:41:36). Level right before → right after each burst: 0.26 → 0.45–0.64 (rep 0),
  **0.05 → 0.58** (rep 1), **0.07 → 0.46–0.54** (rep 2); mean 0.8 s after a burst 0.34–0.42 vs 0.23–0.34 before and
  0.23–0.27 while the same frames were played normally. A jump at the burst instant in 3/3 reps ⇒ re-simulated frames
  **do start their sound effects/voices again** (all at once, capped by the voice limits). Checksums still matched.
- Consequence for rollback: sound starts must be suppressed (or de-duplicated) during re-sim steps. A category mute
  around the burst tick is not enough (one-shots keep playing after unmute); the native sound request has to be found
  and skipped while re-simulating. Visual effects likely behave the same (untested).

## ✅ Sound trigger found: the battle event listener; muting it during re-sim works (2026-11-23 18:43–18:56)
- The Sc engine reports presentation events through `scbattle::EventListenerBase` (RTTI; base vtable exe+0x3E853C8,
  38 empty methods at 0x2D2BC0). The UE implementation: object 0x12A0 bytes, listener subobject at +0x28, deleting dtor
  0x9131F0 (thunk 0x91315C); **listener vtable rva 0x337C4F8**, slots 1..38 = exe+0x3FFE20..0x400C00 (next to the
  battle tick). Found via the base dtor reference at 0x913038 → dtor 0x912DF0 → caller 0x9131F0 → vtable scan.
- hook/events.inc.c wraps slots 1..38 with counting thunks (vtable data patch) that can also skip the call while
  `g_ev_mute` is set and the slot is in `rbmute=<hex mask>`. With `rbsplit=1` the tick hook runs replayed steps muted
  and the newest step normally.
- Counts (151-frame bursts): the burst fires **the same listener events as the original play of those frames**, e.g. rep 0
  `1:6 2:23 5:38 6:12 7:9 11:1 18:19 19:4 20:12 21:4 22:10 23:6 25:29 31:10 36:5 37:4` both times (+1–3 in slots 5/18/25
  from the newest step). Active slots: 1, 2, 5, 6, 7, 11, 17, 18–23, 25, 31, 36, 37.
- Audio, BGM muted, fighters idle from 30 frames before the burst (`rbquiet=1`), 3 reps each:
  - unmuted (_lab/auto-1123-185335): level jumps at the burst, 0.6 s after mean 0.37–0.50, peaks 0.54–0.69;
  - `rbmute=7FFFFFFFFE` (all slots, _lab/auto-1123-185552): no jump, the level just keeps decaying
    (e.g. 0.42 → 0.05), 0.6 s after mean 0.11–0.21.
  - CHECKSUM MATCH 301/301 in all 6 reps ⇒ skipping listener events does not affect the fight state.
⇒ Rollback can silence re-simulation by skipping the listener's events on replayed steps. Open: classify the slots
  (sound vs VFX vs HUD/flow). Skipping everything may lose events that must not be lost (e.g. KO / round end / HUD
  updates) if they fall inside replayed frames — those should be replayed (or re-derived), only sound/VFX muted.

## Listener slot classification (2026-11-23 19:00–19:40, unattended + user watching)
- events.inc.c thunks now call a C hook `ev_hook(slot, params, self)` (saves rax/rcx/rdx/r8/r9 + xmm0–3) that counts,
  optionally logs `{round, frame, slot, first 0x30 bytes of the parameter block}` (rbevlog=1 → sc6hook_events.bin,
  tools/evlog.py), and decides muting. The UE class is `ULuxBattleEventListenerHub` (0x12A0 bytes; native delegates,
  no reflected names); slot i broadcasts the delegate at hub+0x30+0x70·(i−1) (0x1D38300 = multicast Broadcast).
- KO run (`rbko=1`: after the lab P1 walks in tapping A, every other 20-frame block down+K — the user spotted that A
  never hits a grounded idle opponent; _lab/ko1, 7008 events, 3 KOs; rounds 1 and 2 replay identically):
  - **flow (do not mute; dedupe):** 11 battle phase (p0: 7 intro, 2 "Fight!" at gt 119, 3 pre-KO cinematic, 9 KO,
    1 next round, 5 match set, 10 result), 13 KO (once per round), 12 + 32 (20 = 2 players × 10) + 24 pre-KO block,
    27 + 28/30 pairs around KO and round start, 8 / 29 / 38 intro + match end.
  - **HUD suspects (keep):** 19, 22 (counter +1 per hit: combo display?), 31 (gauge-like floats).
  - **presentation (mute on replayed steps):** 1 effect id + position, 2 / 6 / 7 / 25 sound/voice-like ids per
    player, 5 id + hit position (most frequent), 17 small intensity 0.15–0.25 (vibration / shake), 18 60-frame screen
    effect, 20 / 21 / 23 / 36 / 37 hit sparks / positions.
- Selective mask `rbmute=3002B600E6` (slots 1,2,5,6,7,17,18,20,21,23,25,36,37), rbquiet, BGM muted, 151-frame bursts
  (_lab/auto-1123-193928): CHECKSUM MATCH 301/301 ×3; reps 1–2 no audio jump (like mute-all); rep 0's replayed frames
  contained the round start, so the unmuted flow event 11 ("Fight!") replayed — flow events must be **de-duplicated**
  (deliver each (slot, frame, params) once), not muted.
⇒ Rollback event policy: on replayed steps skip presentation slots; deliver flow/HUD slots only if that frame's event was
  not already delivered (and handle events a rollback cancels). Remaining checks: HUD correctness after bursts
  (screenshots), VFX behaviour.

## ✅ Event de-duplication for re-simulation (2026-11-23 19:40–19:53, unattended)
- events.inc.c ledger (`rbdedupe=1`): key (InputRound +0x1488, ScBattleFrame +0x1490, slot, n-th occurrence), ring of
  1024 frames. Normal play: deliver + record. Replayed steps (g_ev_mute set by the split tick hook): presentation slots
  (mute mask) skipped; other slots skipped if already delivered, else delivered + recorded ("new"). After the burst,
  recorded-but-not-reproduced events of the replayed frames are reported as "cancelled". Events raised by
  BattleDeserialize itself (slot 24 ×2, one per player — likely a HUD refresh) are delivered but not ledgered
  (`g_ev_loading` around the load); before that fix they showed up as 2 false "cancelled" per burst.
- `rbrewrite=J`: at the burst, rewrite P1's input-log records for 40 frames from run-2 frame J (A/K taps) — a late
  input, as a real rollback would apply.
- Same inputs (_lab/auto-1123-195011): per 151-frame burst 15–25 duplicate flow/HUD events skipped (incl. rep 0's
  "Fight!"), 0 new, 131–167 presentation muted, **0 cancelled**; CHECKSUM MATCH 301/301 ×3.
- Rewritten input (_lab/auto-1123-195228): rep 0 → 9 duplicates skipped, **14 new delivered, 16 cancelled**
  (slots 22 combo counter, 31 gauge, 19) — exactly the bookkeeping a late-input rollback needs; reps 1–2: state changed
  (checksum mismatch from the burst on, as expected) but no flow/HUD events changed (attacks whiffed / recovery).
- Open: what to do with cancelled HUD events (the HUD may keep a stale combo count / gauge until its next update —
  check whether the HUD polls state or only listens); events that a rollback cancels inside presentation (a hit spark
  that should not have happened) are already gone by then (cosmetic).

## HUD check: health bars read the state; round pips come from flow events (2026-11-23 19:55–20:05, unattended)
- `rbhudtest=1` (KO phase): alternating 10 s windows in NORMAL play where every listener event except match flow
  (8,11,12,13,24,27,28,29,30,32,38) is skipped; the driver captures the game every 2 s (_lab/hudtest, shots
  lab_1957*.png..lab_2004*.png; hudtest window changes are timestamped in sc6hook.log).
- **Health bars poll the fight state**: Grøh's bar kept shrinking through whole skipped windows (19:57:33 → :35 → :37 →
  :40, round 0; same in round 1) down to the KO. So rollback needs nothing for health: it follows the restored state.
- **Round-win pips** appear after each KO (flow events, never skipped): correct in all rounds.
- Skipping presentation + HUD-suspect events during normal play did not disturb the match: KOs, round transitions and
  the replay all ran.
- Not settled: the combo counter (slot 22 suspect) and the soul gauge never showed in the 2 s captures (combo text is
  brief; gauge not visible in this HUD layout) — needs a burst of fast captures around a combo. Worst case after a
  rollback: a briefly stale combo number.

## GGPO integration, step 1: rollback sessions in sc6hook.dll (2026-11-23 20:10–)
- GGPO (github.com/pond3r/ggpo, commit 7ddadef, MIT; cloned with the user's OK) vendored as `hook/ggpo/` (library sources +
  ggponet.h + LICENSE), built as a static lib by `hook/build_ggpo.bat` and linked into sc6hook.dll. Patches (all listed in
  `hook/ggpo/PATCHES.md`): ASSERT no longer `exit(0)`s or opens a MessageBox (reported to sc6hook.log); no DllMain in the
  static build (rand seeded in ggpo_start_session); `Logv` re-read a consumed va_list (crashed with ggpo.log=1); the empty
  `local` struct gets a member so ggponet.h compiles as C; `SetLastConfirmedFrame` never discards inputs of frames not
  simulated yet; new `ggpo_get_last_frame` (newest input frame of a player).
- `hook/ggposess.inc.c`, `mode=ggpo side=1|2 gport= gremote= [ghost=] gdelay= [gtest=1 gpdelay=] [rbfix=5]`
  (defaults: rbfix 5, event de-dup on, presentation mute mask 0x3002B600E6). Mapping of GGPO onto the lab's mechanics:
  - save_game_state = BattleSerialize + every rbfix=5 source (raw player ranges, triple-buffered pose, RNG, wind,
    gusts) + manager tick block, into a ring of 24 slots (~1.4 MB each). Taken at the player-0 input fetch.
  - load_game_state only records the frame; advance_frame writes that frame's corrected inputs into both players'
    input-log records (round/frame-tagged ring at +0x3C0/+0x23C0). After the GGPO call returns, "commit" loads the newest
    REAL slot at or before the oldest requested frame and arms the split re-sim: this frame's battle tick replays every
    frame since the slot from the log, one step per inner tick, presentation muted, flow/HUD events de-duplicated.
  - Slots GGPO re-saves while replaying are "virtual"; the tick hook fills each one with a real snapshot right after the
    inner step that reaches it (frame = InputTime + c, c = GameTime − InputTime learned at real saves). A later rollback
    to a still-virtual slot falls back to the newest real one before it (valid: the log holds every corrected input).
  - GGPO frame 0 = first fetch after the round-9 intro; one GGPO frame per new (round, GameTime) key; round changes stay
    in the session; a rollback reaching into the previous round re-simulates from the round's first frame (the old-round
    part is the KO pause; counted as xround). Start barrier: frame 0 is played only after the peer's first input arrived.
  - Order matters: once running, the first GGPO call of a fetch must be ggpo_advance_frame. An earlier `ggpo_idle` let
    GGPO roll back as if the frame just shown had not been played (the live frame kept its predicted input).
- `gtest=1`: both sides play `hook/ggpo_script.h` (a move per 8-frame block, so the "repeat last input" prediction is
  wrong about every 8 frames) and the DLL checks every frame's log records 12 frames later (verify ok/bad).
- Stand-in test `hook/run_ggpo_test.py`: two `test_ggpo.exe dll` PCs = a toy battle with the game's shapes (input log,
  manager tick block, fetch + tick prologues, serializer) at 60 fps, PC 2 arriving 700 ms late, round change at frame 800,
  through `tools/netrelay.js --raw 1`. Pass = both PCs end on the digest of the scripted inputs played without network.
  50 ms ± 15 one-way, 5 % loss, 1500 frames: **PASS on both PCs** (PC 2: 174 rollbacks, 652 frames re-simulated, avg 3.7,
  max 5; PC 1: 13; 0 stalls; verify bad 0 of ~2900 per PC; 0 GGPO assertions). 0 ms network: PASS.
  (The toy's pacing must not catch up after a late frame, like a vsync-paced game; otherwise GGPO's time-sync sleeps are
  absorbed and one PC sits at the 8-frame prediction limit, stalling.)
- Bridge: `SC6_NETCODE=ggpo` → on link writes `mode=ggpo side=S gport=<SC6_GGPO_PORT, 7472> gremote=<DLL socket>
  gdelay=gpdelay=1|2|3` (ping ≤ 60 / ≤ 140 / more); GGPO datagrams from the DLL's GGPO port cross the punched link tagged
  'G6' and are delivered to the other DLL's GGPO port from its bridge DLL socket (= its GGPO remote). e2e test runs the
  full flow for both netcodes: 4/4 pass.
- `tools/autorun.py ggpo`: game = side 1 vs `test_ggpo.exe peer` (GGPO without a game, side 2) through netrelay
  (UDP 7581/7582/7591/7592), both scripted, capture every 10 s, outputs in `_lab/ggpo-<time>/`.
- In-game run 1 (20:40, 40 ± 10 ms, 2 % loss): session opened in the intro, synchronized, frame 0 at round 0; then the
  match PAUSED at frame 121: autorun had unplugged the virtual pads after the menus ("Press START on the controller you
  wish to use"). Also: at a round's first fetch the tick block still holds the intro's InputTime (c read −842), so c is
  now learned from later frames; and the peer lacked the start barrier, so it ran ahead and the game never predicted
  (0 rollbacks, verify 220/220 ok). All three fixed.
- In-game runs 2–5 (20:46–21:09, unattended, Kilik vs Grøh-style match, both players scripted, game = side 1 vs the
  scripted GGPO peer, 40 ± 10 ms one-way, 2 % loss, GGPO frame delay 1):
  - Run 2: 5619 frames, 3 rounds, 643 rollbacks, **verify 11166/0**, no crash. In the real game GameTime − InputTime at
    the fetch = **0** (the stand-in has 1; the adapter learns it; fills worked: 4441/4441). But 4633 stalls / ~44 fps:
    the peer ran at ~44 fps (no timeBeginPeriod(1): Sleep(1) = 15.6 ms), so the game sat at the prediction limit.
    Also one 417 ms re-sim after a round change: loading the round's FIRST frame restores the previous round's
    InputTime/InputRound (the tick resets them only when it sees the new round) → the tick re-simulated ~2200 steps.
  - Run 3: a battle file left by run 2's game (closed mid-battle) held dead addresses; the DLL read it at launch,
    started a session on garbage keys, then reopened it when the real file came → the peer never re-synced.
    Fixes: battle files older than the game process are ignored; one session per input-log address.
  - Fix for round starts: the round's first frame is never a rollback base, and a **round barrier** plays a round's
    first frame only once the peer's inputs up to it have arrived (corrections of the old round are found there; the
    old round's tail is the KO pause). Stand-in: PASS (barrier waits 46–78 ms at 100 ms ping).
  - **Run 5 (final): 8321 frames, 5 rounds, 252 rollbacks (avg 3.8, max 5 frames, 947 frames re-simulated, all
    snapshots filled), 0 stalls, verify 16524/0, 0 asserts, no crash**; snapshot load avg 0.79 ms (max 1.26 ms); round
    barriers waited 0 ms. Captures (_lab/shots/ggpo_2106*–2108*) show the fight and KO replays running normally.
  - One slow tick left: 419 ms at F=2196, 3 inner steps, one frame before the round 0→1 change — the same tick runs the
    game's KO→next-round transition, so most likely that work, not re-sim (not yet measured separately).
- Not verified yet: state equality between two real games (needs a second PC or two game instances: compare per-frame
  checksums, `gsums=1`), audio/visual quality of rollbacks during real play, the bridge path in a real match.

## Two-game state check — attempt (2026-11-24 05:00–05:41): tooling done, blocked by the second instance's first-start
- A second SoulcaliburVI.exe runs next to the Steam-launched one when started directly with a temporary
  `Win64\steam_appid.txt` (544750; created and removed by `autorun ggpo2`). Both load UE4SS + sc6hook.dll.
- sc6hook.dll: the first process in the mod folder holds `sc6hook_inst0.lock`; a second one works in `<mod>\inst1\`
  (own control/log/pad/sum files) and takes the manager + input log from its battle tick (manager = the tick's argument,
  input log = manager+0x478). While a second instance exists, instance 0 ignores the shared battle file too.
- `gsums=1`: each frame's masked state checksum is written 12 frames after it was played (final: confirmed, re-filled
  after any rollback) to `sc6hook_sums.txt`; `tools/ggposums.py A B` compares two sides. Stand-in two-PC test now checks
  it: **1488/1488 final frames equal** at 100 ms ping, 5 % loss (and 888/888).
- `autorun ggpo2`: both games to stage select first, then both battles (a game waiting for its GGPO peer blocks its
  window, and the other game then ignored pad input); stage = one tile DOWN from RANDOM on both, checked by comparing
  the stage-name labels; main-menu entries are chosen by reading the highlighted row (the menu wraps).
- ⚠️ 05:25: while exploring instance 1 by hand, UP presses wrapped the main menu and A opened **NETWORK** on instance 1.
  It showed "An error has occurred. You will be unable to play this mode." (no Steam user) and was dismissed; nothing
  online was played. Fixed by the verified row selection above.
- Instance 1 has no Steam user: every launch makes a new `%LOCALAPPDATA%\SoulcaliburVI\Saved\SaveGames\<Windows user>-<id>`
  save (the real save, in the Steam-ID folder, is untouched), so it always shows first-start screens: keyboard
  controls, "save data created", auto-save, graphics notice, title, welcome/news popups, and in run 4 the **Bandai
  Namco Privacy Policy (I Disagree / I Agree)**. Not accepted (an agreement is the user's call); run stopped there.
- Also seen: instance 0 was found inside MISSION (story save slots) at 05:29 with its virtual pads never switched on
  (real input, not the scripts); backed out with B, saves untouched.

## Direct match research (2026-11-24 05:44–05:54)
- The Versus menus drive `ULuxUIBattleLauncher` (BP_LuxUIGameFlowManager_C_0.LuxUIBattleLauncher_0). Recorded with
  UE4SS hooks + the game's `UMGUtilUIDataObjectLibrary.Stringify`: `Setup(<JSON>)`, `ChangeBattlePlayerWeaponSetting`
  ×2, `SetBGM(-1)`, `SetBlowUpMode/DamageUp/NoRingOut/SlipOut(false)`, `ChangeBattleVersusType(0)`,
  `ChangeBattleRounds(3)`, `ChangeBattleTime(0)`, `Start`. The Setup JSON (characters by CharaCode + weapon/style,
  `StageSetting.StageCode` e.g. STG018, rules, sound) is in `game/ue4ss/SC6NetplayProbe/direct_versus.json`.
- UI scenes (flow manager `CurrentScene`, polled from the launcher's outer): InitScene_C_0 → AdvertiseScene_C_0 →
  TitleScene_C_0 → (START) → MainMenuScene_C_0. The mod can press START itself (sc6hook virtual pad) and reach the main
  menu without the launcher tool (`sc6probe_direct.txt` present).
- ❌ Calling the launcher from Lua crashes the game: at the boot logos and on the title scene (null read inside a
  UFunction), and on the main menu inside `Setup(Parse(json))` — the FUIDataObject (opaque shared-pointer struct)
  apparently does not survive UE4SS's Lua marshalling. Direct start via Lua `Setup` is not viable as is.
- 06:00–06:29 follow-up:
  - Native calls through UObject::ProcessEvent (exe+0xF71540) from a DLL export Lua calls on the game thread
    (`sc6hook_direct`, objects/UFunctions/offsets in sc6hook_direct_call.txt): Parse + Setup + settings + Start all
    return without crashing on the main menu, but nothing happens: Start's "completed" callback belongs to the setup
    scene. Recorded: the Versus setup scene passes `VersusBattleSetupScene_C_0.LoadedBattleResource`.
  - UI scenes during Versus: MainMenuScene_C_0 → VersusBattleSetupScene_C_0 → (Start) → VersusBattleScene_C_0.
  - The whole scene/transition table arrives at boot in UIGameFlowManager:CompleteToGetInitialGameSceneDataOnInitialize
    (dumped as JSON, `_lab/gameflow.json.txt`, 65+ scenes): mainmenu --versus--> versus_setup --battle--> versus_battle;
    also training_setup/training_battle, devBattle (dev), and the online ones (rank_*, player_match_*: never used).
  - Getting from the main menu into versus_setup without the menus: native ChangeScene("versus") faults (unbound
    OnPreUIChangeScene callback and/or data), Lua ChangeScene with the callback bound to the manager's "Empty" crashes
    the game, RegisterInterruptScene("mainmenu", "versus_setup") at the title is accepted but changes nothing.
- 2026-11-24 10:00–10:27 (after static-RE workflow wf_983815bb): **native ChangeScene works**. The 06:33 fault was
  not the game: the mod's own UE4SS RegisterHooks on UIGameFlowManager:ChangeScene / BP Empty (recording) ran inside the
  native call and handed FName::ToString (0xE12B20) a bogus FName. Those hooks, and the LAUNCHER recording hooks (same
  problem inside Setup/Start), are removed. The scene-change gate mgr+0xFA must be open (IsEnableChangeScene).
  Boot → title (mod presses START) → MainMenuScene → native ChangeScene("versus") → **VersusBattleSetupScene with our
  characters applied by Setup (Kilik vs Grøh), no menu presses**. Pads: the setup scene's two START prompts end in
  BP OnPadAssigned_L(true,0,0) / OnPadAssigned_R(true,1,0) (recorded); the mod calls them.
  Open: Start (callback = CurrentScene.LoadedBattleResource, bound natively) does not move on to the battle within
  20 s; a forced native ChangeScene("battle") enters versus_battle and crashes while loading (exe+0x21BB700, null+0x190,
  stack through the battle input update 0x3EF099). Static-RE workflow wf_fd4000ea running on Start's preconditions.

## ✅ Direct match: boot straight into a Versus battle (2026-11-24 11:17)
Trigger: `<mod>\sc6probe_direct.txt` present at launch (one-shot, the mod deletes it) + `<mod>\direct_versus.json`
(the launcher's Setup JSON: characters, stage code, rules). No user input; the only "menu" step is the mod's own START
press at the title (it loads the save). Sequence (Lua state machine on UI scene names + sc6hook.dll natively through
UObject::ProcessEvent; capture `_lab/direct_match_success.png`, Kilik vs Grøh on STG018):
1. TitleScene: virtual-pad START → MainMenuScene.
2. Native `UIGameFlowManager::ChangeScene("versus", Parse("{}"), callback mgr.Empty)` once the gate mgr+0xFA is open
   → VersusBattleSetupScene.
3. Lua `OnPadAssigned_L(true,0,0)` / `OnPadAssigned_R(true,1,0)` (what the two START prompts do).
4. When the launcher's job queue (+0x178) and the UI load manager (+0x198 busy) are idle: native Parse(JSON) + Setup +
   SetBGM/VersusType/Rounds/Time + Start(callback CurrentScene.LoadedBattleResource). Its 3 load jobs finish in seconds.
5. Native `ChangeScene("battle", …, callback CurrentScene.OnPreChangeBattleScene)` (the game's own callback, recorded by
   a native detour on the ChangeScene impl 0x2EF6E30). That callback takes the map from the scene's stage-select state,
   which a direct start skips, so the transition still names `/LuxorDeveloper/Maps/DevBattle` (not shipped → LoadMap
   failed → null-world crash in a PostLoadMap listener). A native detour on the transition setup 0x2F1E210 substitutes
   `ULuxUIGameContent.GetStagePathByStageCode(StageCode)` (e.g. /Game/DLC/13/Stage/STG018/Maps/STG018) and assigns the
   re-parsed data (FUIDataObject operator= 0x2ED9000) → VersusBattleScene, battle runs, sc6hook sees the input log.
Lessons: UE4SS Lua hooks that read/convert parameters inside these calls broke them (FName::ToString on a bogus FName);
FUIDataObject must never cross Lua; all such calls are native. Static RE workflows wf_983815bb / wf_fd4000ea did the
analysis (ChangeScene params, FUIDataObject layout {vtbl, Impl*, RefController*}, launcher Start job queue + tick).
Next: the launcher/bridge writes direct_versus.json for the matched characters/stage (or uses
ULuxUIDataObjectUtil.MakeVersusBattleSetting) plus the netplay control file, then launches the game.

## ✅ Direct match wired to the bridge + GGPO (2026-11-24 15:03)
Bridge (`bridge/src/agent.js`): on `start` it writes override.txt (fighters + seed), `direct_versus.json` (recorded
template, StageCode from `start.stage` if it is `STG###`) and the trigger `sc6probe_direct.txt`; with
`SC6_AUTOLAUNCH=1` it starts the game through Steam unless SoulcaliburVI.exe is running. `SC6_DIRECT=0` keeps the old
menu flow. `end` removes an unclaimed trigger. On link it still writes `mode=ggpo …` (SC6_NETCODE=ggpo). Tests: 6/6.
Mod: the trigger is also picked up while a running game idles on the title or main menu (checked 1/s); it resets the
per-match state, incl. the DLL's once-per-tag ChangeScene guard (new export `sc6hook_direct_reset`). A stale
`sc6hook_direct_state.txt` is deleted at load.
In game (`autorun.py ggpo --direct --seconds 60`, scripted GGPO peer via netrelay 40±10 ms, 2 % loss): launch →
battle scene in 52 s with no input; 2847 frames, 134 rollbacks, 0 stalls, verify ok=5648 bad=0. override.txt applied
(Sophitia vs Astaroth fought, seed 4242). HUD names first still showed the template's KILIK / GRØH (they come from
the setting's CharaCode); fixed 15:34: before Setup the mod puts `GetCharaCodeByFightStyle(override style)` into both
CharaCode fields of direct_versus.json (styles 5/12 → "006"/"012") → HUD SOPHITIA vs ASTAROTH
(`_lab/direct_names_fixed.png`), GGPO 852 frames, verify bad=0. Not
yet: a second match from the same running game after a battle (the game returns to the setup scene, not the menu).

## ✅ Direct rematch in a running game (2026-11-24 15:43)
A new `sc6probe_direct.txt` is now also picked up on the Versus battle / setup scenes (after or during a match). The
mod resets the per-match state, then calls native `ChangeScene("mainmenu")` (scene table: versus_battle and
versus_setup both have a "mainmenu" transition), and the usual main menu → versus → battle steps follow. Bug found on
the way: the scene checks matched `VersusBattleSetupScene_C_0` exactly; the second instance is `_C_1` → prefix match.
Test `tools/rematch_test.py`: match 1 (Sophitia vs Astaroth) 52 s after launch; new override + trigger 25 s into it →
battle 2 (Mitsurugi vs Ivy, HUD names right) 23 s later, no restart, no crash (`_lab/direct_rematch.png`). The
rematch test ran with netplay off; GGPO across two matches in one session is not yet tested.

## ✅ GGPO across a rematch in one game session (2026-11-24 15:51)
Test `tools/rematch_ggpo_test.py` (bridge sequence: match 1 vs a scripted GGPO peer → `mode=off` → new override +
trigger → fresh peer → `mode=ggpo` → match 2). Run 1 (15:45) failed: the link's `mode=ggpo` arrived while battle 1
was still being torn down, and the control handler's open request started a session inside that dying battle
(15:46:57). It used up the new peer and stalled at frame 44, so battle 2's session had nobody to talk to. Fix in sc6hook.dll: when
`mode=ggpo` is written while not already in GGPO mode, the battle running at that moment is marked stale (input log
address) and gets no session; the next battle opens one (`gnow=1` restores the immediate open). Run 2 (15:48): battle
1 still alive 1.3 s after the link, no session there; battle 2 opened a fresh session: 1527 frames, 171 rollbacks,
0 stalls, verify ok=3032 bad=0; match 1 1475 frames, bad=0; no crash. Note: `mode=off` alone doesn't close a session
until the next GGPO frame/battle (the close request is handled on the game thread in GGPO mode).

## ✅ Launcher: title → login → menu → practice match, game preloaded hidden (2026-11-24 16:29)
Plan `docs/superpowers/plans/2026-11-24-launcher.md` (spec `docs/superpowers/specs/2026-11-24-launcher-design.md`).
`npm run launcher` (bridge): serves `ui/` + `/config.json` on 127.0.0.1:7462 (same port as the bridge socket), opens an
Edge app window (own profile → login kept), writes `sc6probe_park.txt` and starts the game. Mod: park = title START →
main menu, stop; writes the UI scene to `sc6probe_scene.txt`. sc6hook.dll: `sc6hook_window.txt` hide/show (hidden
from boot, re-hidden whenever the game shows it; show = SW_SHOW + foreground). Bridge game state from process + scene
file (stale file older than the process ignored): missing/starting/ready/loading/battle; battle = battle scene after a
setup scene in this match → window shown; end → hidden. Practice: bridge runs netrelay + test_ggpo peer, ctl
`mode=ggpo side=1 gport=7591 gremote=7581` (local pad drives side 1).
In game (browser pane as the UI, `SC6_NO_EDGE=1`): login → "Game: ready" 32 s (game window never visible) → Casual →
Practice → Siegfried vs Nightmare VS screen → battle 13 s later, window foreground, HUD names right, GGPO session vs the
test opponent (6573 frames, 0 stalls) → result "side 2 won" → window hidden, UI "Defeat." → Practice again →
Xianghua vs Tira through the rematch path (`_lab/launcher_practice.png`). Edge app window spawn checked separately.
Bridge tests 14/14 (launcher.test.js: UI/config, scene→state, stale scene, missing game, battle→show, end→hide,
practice files/helpers, launch skipped when running). Not yet: a real two-player Casual/Ranked match through two
launchers; Character creator (project 3); created characters online (project 4).

## ✅ Two launchers on one PC: real game vs simulated opponent PC (2026-11-24 19:59)
`tools/two_launchers.js` starts launcher A (real game) and launcher B (`SC6_FAKE_GAME=1`: `bridge/src/fakegame.js`
answers the direct trigger with the setup/battle scene files, runs `test_ggpo.exe peer` on B's GGPO port when B's ctl
says `mode=ggpo`, copies A's result.txt), on separate ports (A 7462/7471/GGPO 7477, B 7464/7475/7476) and Edge
profiles (`SC6_PROFILE`). `--auto` plays both UIs over the lobby/bridge protocol. Run 19:56: casual match found,
Mitsurugi vs Siegfried, both bridges linked (ping 0–1 ms, delay 1), battle on A 18 s after matchmaking, scripted side
won; both bridges reported side 2, server accepted ("reported"); A's GGPO 8820 frames, 0 stalls. First run failed
because a leftover browser tab on 7462 kept taking over the bridge's single UI socket; the harness now reports that.
Note: an old rehearsal bridge from 2026-11-23 (agent.js, ws 7463 + udp 7472) is still running on this PC; the harness
avoids those ports. Manual mode (two Edge windows) not run yet.

## ✅ Launcher lag / lost mouse + pad input fixed; borderless full screen (2026-11-25)
Measured with `tools/focus_probe.py` (foreground window, game-window visibility, CPU, 50 ms samples):
1. The foreground for the whole session was UE4SS's debug GUI console (`UE4SSMainGUIWindow`, owned by the hidden
   game): UE4SS-settings.ini still had ConsoleEnabled/GuiConsoleEnabled/GuiConsoleVisible = 1 from early debugging.
   Chromium only gives gamepad input to a focused page, so pad and mouse input went to that window. Set to 0 (backup
   `UE4SS-settings.ini.bak-2026-11-25`); the launcher now warns if they are on.
2. The launcher's Edge used ~110% of one core on the title screen; with the title animations off 5%. Cause: the large
   slowly rotating background rings (title, login, character select) repainted the SVG every frame. Rings are static now.
After: launcher foreground 100% of a 20 s sample, 0 focus changes, game window stays hidden; launcher Edge 12–16% of
a core (blink + spinner remain). Launcher window: Edge `--start-fullscreen` (borderless, whole screen, F11 toggles,
Alt+F4 closes); `SC6_WINDOWED=1` for a normal window.

## ✅ Launcher Practice = the game's own Training mode; launcher font (2026-11-25)
Practice no longer starts a scripted GGPO match. It opens the game's Training mode: the bridge writes
`sc6probe_training.txt`, and the mod (main menu, also from a parked game) calls native `ChangeScene("training")`
(scene table: mainmenu --training--> training_setup = TrainingBattleSetupScene, the game's training character select).
Game state `training` for TrainingBattle(Setup)Scene; the bridge shows the game window there, and when the game is back
on its main menu it hides it and tells the launcher (`{t:'training', state:'ended'}`). `tools/training_test.js`
(real game): Training open 7 s after the request, window visible (`_lab/launcher_training.png`); B on the virtual pad
backs out to MainMenuScene_C_1, the launcher gets control back, game hidden. The scripted-opponent match moved to
Options ("Test match vs scripted opponent").
Font: the user's Gameness (Typodermic) is first in the launcher's font stack by name only. Its Desktop EULA allows
installing it on the user's workstation but forbids bundling it in apps/webfonts (4.3) or distributing it (4.1), so the
file is not in the repo or served by the bridge; it shows once installed in Windows, else Cinzel / Alegreya Sans.
Portraits: the paks are v4 with an encrypted index (AES), so extracting the select-screen icons needs the game's key
and a pak/texture reader.

## ✅ Readable character select + fighter portraits from the player's own game (opt-in) (2026-11-25)
Select grid: 86 px tiles with the full fighter name under each, portrait when available, else the initial.
Portraits are opt-in: after login the launcher asks once (Options can change it). Explanation shown: one screenshot of
the game's own character select screen, taken the next time Practice opens it; only the game's picture; deleted at
once; portraits kept on this PC; nothing uploaded. "No" or Esc = names only. Switching off deletes the portraits.
Capture: when Training mode opens and the player agreed, the bridge writes `sc6probe_shot.txt`; the mod runs UE4's
`shot showui` (KismetSystemLibrary.ExecuteConsoleCommand), so the image is the game's rendered frame only (no other
windows, no Steam overlay - which my screen grabs did contain). The game saves it to
`%LOCALAPPDATA%\SoulcaliburVI\Saved\Screenshots\WindowsNoEditor`; the bridge cuts 29 round icons
(`bridge/src/crop-portraits.ps1`, Windows System.Drawing, radius 24 in a 1280x720 frame, 21:9 centred, green-background
check) into `%LOCALAPPDATA%\SC6Netplay\portraits` and deletes the screenshot. Served locally as /portraits/<id>_icon.png.
Grid map (tile -> fighter) taken from the game itself: `tools/grid_map.py` moved the cursor over every tile and read
the game's name banner (Creation = centre, Random = last; Raksha has no tile on this install).
Real game (`tools/training_test.js --portraits`): Training open 8 s, 29 portraits saved, 0 rejected, 0 screenshots left.
Test portraits and lab images deleted afterwards (the player's own launcher asks first).
- Correction (2026-11-25): "Raksha" is not a playable SC6 fighter. It is an entry in the game's ELuxFightStyle enum
  (32, between Hilde 31 and Setsuka 33) that the early roster copied; the game's own select grid has no tile for it.
  Removed from server/src/roster.js (29 fighters, identical to the grid). Setsuka 33 / Hwangseo 34 are unchanged.

## ✅ Boot straight to the menu in the background: faster, invisible, muted, with progress (2026-11-25)
Boot timeline (UE4SS start -> parked main menu): before 39 s; now ~31 s.
- Logos: the mod takes advertise --"title"--> title natively as soon as the gate opens: 12.6 s -> ~4 s.
- Title: START every second (was every 4 s after a 2 s wait). The title still needs ~15 s: that is the game loading.
  Asking advertise --"mainmenu"--> lands on the title anyway, which moves on by itself after the same ~15 s
  (no presses needed) - the floor. Engine start ~8 s, Init ~2 s.
- 240 fps would not help: the waits are load time and timers, not frames (and SC6 runs at 60).
Hidden: sc6hook.dll now cloaks the window (DWM, instant from any thread) and then hides it; plain ShowWindow waited
~1.3 s for the busy game thread. While a hide is pending and the window does not exist yet it polls every 30 ms.
The game creates its window a moment before its mod loads, so the launcher window is always-on-top while the game
starts (released when it parks, so other apps are never covered). Probe (tools/cover_probe.py): 442 samples over the
whole boot, game on top 0 times.
Muted: the DLL mutes this process's own audio sessions (WASAPI session manager, per process) while the launcher keeps
it hidden, sound back when shown or when the launcher is gone (stale hide file).
Progress: the bridge sends the scene with every game-state message; the launcher shows a bar (title screen + top bar)
with steps Starting / Loading the engine / Loading the game / Skipping the intro / Loading save data and menus /
Taking fighter portraits, eased by the measured step times.
Silent portraits: with consent and no portraits yet, as soon as the game parks the bridge opens Training hidden,
the game takes its own screenshot, 29 portraits are cut, and sc6probe_menu.txt sends it back to the main menu
(tools/boot_test.js: ready 33.5 s, portraits + back on the menu at 48.6 s, never on screen, no screenshot left).
The game renders and screenshots fine while hidden.
Background: static coloured light, rising embers, and (with portraits) a slowly drifting wall of the fighters.
CSS animations made the full-screen Edge window redraw at 60 fps (~1 core); now a 10 fps script moves only small layers
and only while loading (5 fps on the title, still in menus): ~28% of a core while loading, 17% on the title, ~4% menus.

## ✅ Launcher background at 60 fps on the GPU (2026-11-25)
Why it was expensive: edge://gpu showed every feature "Software only" (Microsoft Basic Render Driver) although the RTX
3080 works for D3D11 from the same session. Cause: a machine policy `HardwareAccelerationModeEnabled = 0` under
HKLM\SOFTWARE\Policies\Microsoft\Edge (with StartupBoost/BackgroundMode = 0, likely a debloat tool; also set for
Chrome). With the user's OK it was removed (needed admin; the user ran it); Edge's GPU preference was also set to the
high-performance GPU (HKCU UserGpuPreferences). edge://gpu now: hardware accelerated on the RTX 3080.
Background back to CSS animations at 60 fps (light drifting, embers, portrait wall, Press Start): measured 61 fps,
10% of one core full screen (was 105% for the same scene in software). Fallback: if WebGL reports a software renderer
(or none), body.lowfx turns the CSS animations off and the 10 fps script runs instead (checked with --disable-gpu).
Installer TODO (user request): warn about virtual display adapters and these GPU policies.

## Launcher look: "SOUL CALIBUR 6 / Conventus", moonlit valley with drifting fog (2026-11-25)
Title, login, top bar, window title and messages renamed to SOUL CALIBUR 6 with "Conventus" beneath. Background:
static night sky, glowing moon (upper right), two mountain ridges and two rows of pines (SVG built once by app.js,
seeded so it is the same every time) - only the fog moves (two layers, CSS on the GPU, 140 s / 90 s loops). The
drifting light, embers and portrait wall are gone (portraits stay on the select grid). Edge full screen: 61 fps,
14% of one core. In software rendering (body.lowfx) the fog stays still.
- 2026-11-25: background repainted for detail: `ui/scene.js` paints three canvases once at screen resolution (back:
  sky with violet/teal/warm variation, 700 stars, textured moon + halo, thin moonlit clouds, three ragged ridges
  (midpoint displacement, moonlit rims, atmospheric perspective) and a far forest; mid: rim-lit near forest with a
  clearing, grass, a campfire (stone ring, logs, layered flames, firelight on the ground) with three seated figures
  reaching to the fire and a standing swordsman; front: big out-of-focus framing trees + vignette). Depth of field by
  blur per layer (far soft, camp sharp, foreground strongly blurred). Fog drifts between the canvases; 24 live embers
  rise from the fire (CSS, GPU). Edge full screen: 61 fps, 19% of one core, paint 15 ms at 3228x1816.

## Disconnect mid-match (2026-11-25)
Server (`hub.js`): new `match.disconnect {matchId, who}`. who=self (our game closed) -> ranked forfeit to the other
player / casual no contest. who=opponent -> waits 20 s for the other side; both report lost -> no contest; silence ->
ranked forfeit win for the reporter, casual no contest. A match with only one result report ends no contest after 90 s.
DLL: `sc6hook_net.txt` ("open" / "lost disconnected|desync|never-connected|stalled|never-started frame=N").
Bridge (`agent.js`): watches every 0.5 s - peer keep-alive (1 s, lost after 6 s), the DLL net file, our own game
process - and sends the UI `link-lost`; UI tells the lobby and shows the decision with a Back button.
Real-game test `node tools/two_launchers.js --disconnect --mode ranked`: opponent PC killed 10 s into the battle,
A noticed in 5.1 s (GGPO disconnected), server forfeit win for A after 25.8 s, A's game stayed off screen. PASS.
Tests: server 14/14, bridge 35/35.

## ✅ After-battle overlay + connection HUD (2026-11-26)
The game's own after-battle menu could not be intercepted and three of its options left broken stage state, so the
launcher now draws its own overlay over the game (spec `docs/superpowers/specs/2026-11-26-post-battle-overlay-design.md`).
- Spike: calling `VersusBattleScene_C:RequestRestartBattle()` from the mod restarts the fight in place (~2.75 s, 9/9,
  GGPO clean). Setting StageIndex before it does nothing; swapping loaded fighters works, unloaded fighters spawn
  invisible (models not loaded) -> stage/character changes reload through the direct start instead.
- Overlay: Rematch / Stage Select / Character Select / Return to Search / OK, 30 s countdown. Logic in the bridge
  (`bridge/src/postbattle.js`, pure, both PCs agree via peer `pb` messages); the DLL (`hook/overlay.inc.c`) draws the
  bridge's view in a click-through layered window over the game and blanks pads 0/1 for the game while it is up (the
  game's result menu never opens). Buttons held when it opens count only after a release.
- HUD bottom centre during GGPO fights: bars, ping, Wired/Wi-Fi of both PCs, average rollback depth.
- Server: `match.rematch kind:'change'` with an agreed setup -> new series match; `match.rematched` carries the start fields.
- Live (`node tools/two_launchers.js --overlay --mode ranked`, scripted attacker walks forward + horizontals, A holds
  toward it): 4 rematches (both pick orders) in-place, no lockup, rounds 3-4 friendly; stage change and character
  change reload with correct fighters/names; countdown sends both to search. PASS. Final review (fresh reviewer) found 11 issues, all fixed with tests (reliable ordered overlay messages, commit handshake, keyboard capture, ...); live run PASS again. Tests: server 28/28, bridge 62/62.
- Open: stage list shows codes (STG018), not names.
- Follow-up (2026-11-26): stage list now shows the game's own names (mod writes `sc6probe_stages.txt` from
  `ULuxUIGameContent.GetStageCodes` + `GetStageNameByStageCode` at the main menu; STG013 has no name and is left out;
  only stages both PCs have). Decisions are proposed (`commit`) and final on `commit-ok`; crossing proposals -> side 1's
  wins on both PCs. Keyboard capture checked in the real game (`tools/keys_check.py`: Down/Enter/Esc/Up reach the
  overlay, Enter does not reach the game). Live `--overlay --mode ranked` PASS incl. the keyboard check. Bridge 64/64.

## 2026-11-26 - Ranked spike: start a match straight from Training (tools/training_to_match_test.js)
Real game, launcher without window: Training opened in 8 s; a Practice start (the same direct-start path a ranked match
uses) sent while Training was up went Training setup -> ChangeScene(mainmenu) -> versus setup -> battle with no change
to the mod: battle scene 22.6 s after the request, stage intro + HUD correct (`_lab/shots/ttm_1_battle.png`). The
mod's existing "match request on a battle scene" handling (`directLeave`, onVersus also matches trainingbattle)
covers it. Only 1 run counted: the test harness could not bring the practice battle back to the main menu without
the scripted opponent (sc6probe_menu.txt ignored while the GGPO practice battle waits); repeats go to the final check.

## 2026-11-26 - Pre-alpha installer (installer/build.ps1 + sc6netplay.iss, Inno Setup 6.7.3)
`SC6Netplay-Setup-0.1.0-prealpha.exe` (28.6 MB). On this PC, silent install: game folder found from Steam's library list,
58 existing UE4SS files backed up, desktop + Start menu shortcuts. The installed `SC6Netplay.exe` started the launcher
(no console) and the game; mod loaded and parked on the main menu after 36 s. Silent uninstall: game folder
(`dwmapi.dll` + `ue4ss\`) back to 58/58 files with identical SHA-256 to before the install; app files and shortcuts gone.
Uninstall now also removes the launcher's browser profile (`SC6Netplay\launcher`). Not tested yet: the wizard pages
(game folder page, other-dwmapi question, warnings) - silent mode skips them.

## 2026-11-26 - First two-PC ranked test through the installer (LAN; Canned_Yams wired, ButtCheek Wi-Fi)
Worked: both PCs installed with the setup; ranked search -> Training opened -> test link 4-5 ms, 4 bars -> offer on
both -> both accepted (60 s test offer) -> match from Training straight into the battle, linked over LAN (3 ms, GGPO
rollback, delay 1). Send report from the second PC arrived (report 044317). Found and fixed: a leftover browser tab
fought the launcher for its bridge ("bridge offline" flicker); Exit restarted the game it had just closed; character
select stayed hidden behind the game (both got Mitsurugi by timeout) - the game now hides on match found; a result the
server did not count hard-cut to the launcher - now shown in game for 8 s; Wired/Wi-Fi arrived as "unknown".
Not solved: the fight DESYNCED - side 1 PC recorded "side 1 won", side 2 PC "side 2 won" -> disputed, not rated.
Side 1's battle start check: seed=-1402954510 (want 1637091693): the shared seed is not applied in the direct start.
Side 1 (Wi-Fi) had a GGPO "connection interrupted" ~3.5 min in, then ~7-frame rollbacks; side 2 a 1 s resim stall.
Simulation on one PC (tools/two_launchers.js --auto --mode ranked, A = real game, B = simulated PC): PASS. Search ->
A waited in Training -> test link -> offer -> both accepted in 6 s -> battle 28 s later (Training -> match) -> both
reported the same winner -> rated: 1500 -> 1520 / 1480 (K 40, placement 4 left), recent = clean. A's battle start
check again: seed=-980850625 (want 1953439892) - the shared seed is not applied on this PC either (desync lead).

## ✅ Desync fix: shared seed now applied in direct starts (2026-11-26 17:20–17:45)
Cause of the first two-PC desync (each PC saw itself win): in a direct start (launcher match, no character select)
the mod never wrote override.txt's seed. The loading poll that writes it (`overrideLoadingSetups`) only runs after
character select (`cpsCount > 0`), which a direct start skips, so each game fought with its own fresh RandomSeed.
Fix (`main.lua`): from the match request until the battle manager exists, a 100 ms poll keeps override.txt's seed on
the game's battle setup (getStableSetup = LuxBattleSetup_0, the one the battle uses). The battle start check now also
prints `SEED MATCH|SEED MISMATCH` and the setup's name.
In game: `autorun.py ggpo --direct --seconds 60`: `direct: seed 0 -> 1953439892 on LuxBattleSetup_0`, battle start
check `seed=1953439892(want 1953439892) SEED MATCH`; GGPO 2823 frames, 220 rollbacks, 0 stalls.
`two_launchers.js --auto --mode ranked` (Training -> match path, as in the two-PC test): `seed=-1351686125(want
-1351686125) SEED MATCH`. That run itself FAILED on "timeout waiting for result": round 0 was still going after
4 min (13351 frames, scripted side 1 vs idle side 2, no KO), so no winner was reported; the rerun found game A still
hung in that battle (peer gone) and timed out at "game ready". Not a seed problem. 22:05 rerun with A's virtual pad held toward the opponent (so a KO happens): seed=2005961637
(want 2005961637) SEED MATCH; A says side 1, B says side 1, server "reported" -> **PASS**.
Rollback lead from the same test: side 1's "connection interrupted" came 1 s after MATCH DECIDED (peer leaving, not a
mid-fight drop); the ~7-frame rollbacks before it all loaded real snapshots (fillfail/fallback/nobase = 0).
Desync check for the next two-PC test: the bridge now runs real matches with `gsums=1` (per-frame state checksums,
`sc6hook_sums.txt`) and Send report includes that file; `tools/ggposums.py A B` on the two reports shows the first
differing frame. Not done: a two-real-game checksum run (`autorun ggpo2`), still blocked by instance 1's first-start
Privacy Policy screen (the user's call).

## Launcher Character creator = the game's Character Creation (2026-11-27 09:59–10:04, real game)
- Launcher main menu **Character creator** → bridge `openCreation()` writes `sc6probe_creation.txt` → main.lua (`directMode = "creation"`)
  native `ChangeScene("creation")` from the main menu via `sc6hook_direct_scene` (no DLL change) → `CreationScene_C_n` in ~3 s.
- Scenes seen: MainMenuScene → CreationScene_C_1 → (test battle) CreationBattleScene_C_0 → CreationScene_C_2 → MainMenuScene_C_3.
  Bridge state `creation` = /^Creation\w*Scene_C/; the launcher stayed on its Creation panel through the test battle, came
  back on the main menu (user-checked). Practice/Training unchanged (checked 09:57).
- Harness note: the launcher window reconnects and replaces any other UI websocket, so a test client must send right on open.

## ✅ Launcher-only character select, art from the game's files, Practice straight into Training (2026-12-03/04)
Spec `docs/superpowers/specs/2026-12-03-launcher-character-select-design.md`, plan `docs/superpowers/plans/2026-12-03-launcher-character-select.md`.
- **Art cache** (`bridge/src/gameart/`): the pak index is AES-256 encrypted; the key is a 64-hex string in the exe and is
  found again on each rebuild (never written to disk or the repo). Pak v4 reader (zlib blocks at absolute offsets),
  DXT1/DXT5/BGRA8 decoder, PNG writer. Assets: `UI_Chara_2D_<CharaCode>` (724x980 full art), `UI_SS_Stage_Preview_<n>`
  (582x582). The mod writes `sc6probe_charcodes.txt` (style -> CharaCode) at the main menu. Cache in
  `%LOCALAPPDATA%\SC6Netplay\art`, rebuilt when the pak/exe stamp changes: 28 fighters + 22 stages in ~3 s; cold boot
  art ready at 39 s (boot_test PASS). Screenshot portraits, their dialog and option removed.
- **Select screen**: big art per side behind a 3-row strip of square tiles; the opponent is a silhouette until they
  confirm; Practice = fighter -> dummy -> stage (preview), Esc steps back. `/stages.json`, `/art/*` served by the bridge.
- **Practice direct start**: `sc6probe_practice.txt` + `direct_training.json` (copied over direct_versus.json by the mod);
  main menu -> training setup -> Setup + Start -> battle, the game's select never shown. Training rules recorded from
  the game's own Training start: after Setup it calls ChangeBattleVersusType(1), ChangeBattleRounds(0),
  ChangeBattleTime(0); the DLL now does the same for a TRAINING setup, intros set to NOTHING -> straight into the fight,
  infinite timer (live). `training_select_skip_setup` is not reachable from the main menu (unused).
  training_test PASS (Training battle 19 s, back to the launcher).
- **Clouds** (crimson theme): banded ellipses replaced by wispy fog banks (domain-warped tileable fBm, painted once,
  ~0.1 s) with open sky between them.

## ✅ After-match returns, select sides, pad/keyboard search cancel (2026-12-04)
- After a match the launcher returns to the mode's own menu (`ui/mode-nav.js`): Ranked -> Ranked (Search again keeps
  the ladder and filters), Casual/Practice -> Casual, lobby -> its room (or the lobby browser), tournament -> bracket.
- Opponent gone (left during select, aborted, forfeit win, no contest) -> straight back to the mode menu with a note.
- Character select: you are always the left panel (blue), the opponent the right; spectators see game sides.
- Searching: B / Esc stops the search; a ranked match offer focuses Accept (A) and B declines; the d-pad reaches the
  search bar. Rule going forward: every launcher function works with mouse, keyboard and pad.
- Live (local server + scripted opponent, browser launcher UI): Casual and Ranked NHB Search again, opponent leaving in
  select and mid-fight, sides as player 2, search cancel, offer focus/decline. Bridge tests 168/168.

## ✅ Launcher menu music from the player's own game files + game sound crossfade (2026-12-04, branch launcher-music)
- **Crossfade fix** (`hook/sc6hook.c`): the game's sound no longer cuts in at full volume when the launcher brings it
  forward. `audio_mute` (instant `SetMute`) and `volume_poll` are replaced by one audio thread that owns the session
  volume: hidden -> master volume ramps to 0, shown -> ramps up to the Options volume (`sc6hook_volume.txt`) over
  1.5 s (squared curve), re-applied every 2 s otherwise. Live: `audio: game fading in` ... `faded in (1500 ms)`,
  `faded out (1547 ms)`.
- **Menu music** (`bridge/src/gameaudio/`): pure-JS CriWare readers - `@UTF` tables, AFS2, ACB cue chains
  (cue -> sequence -> track -> note-on -> synth -> waveform) and an HCA v2.0 decoder. The menu theme is cue
  `001_Main_Menu` in `Content/Sound/_resource/BGM/BGM.acb` (memory AWB, 45 HCA streams; the cue is a 3-layer
  polyphonic sequence blended by an AISAC control - layer 0 is used). HCA: 48 kHz stereo, ciph 0 (not encrypted),
  no intensity stereo / HFR, loop 6.31-118.52 s. Decoded on a worker thread at launcher start (~1 s), cached as
  `%LOCALAPPDATA%\SC6Netplay\music\menu.wav` + `index.json` (rebuilt when the game files change), served at `/music`.
  The pak key and the decoder's IMDCT window (128 floats, power-complementary, no closed form - not KBD) are read
  from the exe each time, memory only. The other decoder tables were checked against the exe and are generated by
  formula (scale `sqrt(128)*2^(53/128*(i-63))`, range `2/(2m+1)`); the transform is an orthonormal DCT-IV + TDAC
  (no clicks at subframe boundaries on the real track).
- **Launcher** (`ui/music.js`): loops at the game's loop points, fades out over the same 1.5 s when the bridge says
  the game is shown (`{t:'window'}`, sent on change), back in when hidden. Options > Launcher: Menu music on/off and
  Music volume (mouse, keyboard, pad - existing toggle/range handling). Edge starts with
  `--autoplay-policy=no-user-gesture-required`.
- Tests: `gameaudio.test.js` (synthetic fixtures, no game data), `music.test.js`, launcher music/window tests.
- Seen once, not reproduced: with the first test build the DLL's main loop stopped in the stale-file ShowWindow path
  (20:09, game idle); three later runs (show/hide x3, stale path) were clean.

## ✅ Launcher interface sounds + match-found countdown (2026-12-04, branch launcher-music)
- The game's own menu sound effects, decoded with the music from `SE/System/System.acb` (same pipeline, same rules:
  key and IMDCT window from the exe in memory only, nothing shipped): move = `Menu_General_Select_V`, decide =
  `Menu_General_Decide`, cancel = `Menu_General_Cancel`, tab = `Menu_CHR_Select_H`, tick = `Menu_CharaSelect_TimeCount`
  (tock = the same clock at 0.84 pitch). Cached as `music/sfx/*.wav` (cache layout v2, rebuilt once), served at
  `/music/sfx/`. A sound the files don't give falls back to a small synthesized blip (`ui/sfx.js`).
- Where: move on every focus move made by the player (arrows, Tab, d-pad, select grid) and on mouse hover over a
  focusable; decide on click / Enter / A, fighter lock and Press Start; tab on tab clicks and LB/RB (Q/E);
  cancel on Back buttons, Decline and a B/Esc that went back. One input makes one sound (an element already sounded
  for by a hover or focus is not sounded again; 60 ms dedupe; hovers within 250 ms of a key press are ignored).
- Countdown: a match offer (`mm.offer`, `ms`) ticks / tocks once a second at 5, 4, 3, 2, 1, 0 s left; it stops on
  Accept / Decline (also from the in-game overlay) and on `mm.offer_end`.
- Options > Launcher: Interface sounds on/off and Sound effects volume (mouse, keyboard, pad).
- Live (browser launcher UI, real game files): all five effects from the game; hover, click, Tab, d-pad and LB each
  one sound; a fake lobby's 7 s offers gave tick/tock at 5..0 s left, and a Decline at 3.5 s stopped it at once.
  Tests: `sfx.test.js`, extract + `/music/sfx` route tests.

## ✅ Slimmer in-fight HUD, see-through overlays in the game's own style (2026-12-04)
- hook/overlay.inc.c draws into a 32-bit bitmap and shows it with per-pixel alpha (UpdateLayeredWindow) instead of a
  colour key plus 94% window alpha. Look matched to the game's weapon icons beside the fighter names: panel fill
  RGB(103,92,65) at 37% (measured from the icon over dark and blue backgrounds), buttons and unlit signal bars 47%,
  a double thin gold border (two 1 px lines at 1080p with a gap, 55%). Text, icons, the selected gold button and the
  signal bars stay solid; text has a dark outline like the game's titles.
- Font: the game's own title serif (FOT-Fontaine, as in "REPLAY" and the fighter names). The launcher copies it from
  the player's game files to %LOCALAPPDATA%\SC6Netplay\art\overlay-font.otf when it starts (gameart/extract.js
  extractFont, 0.7 s, then reused while the game files match; never shipped); the DLL loads it privately at game start
  and checks the face it got, else Segoe UI. The stage list's current-stage arrow stays Segoe UI (the serif has none).
- In-fight HUD: 30 px tall at 1080p (was 42), sized to its content instead of a fixed 560 px. "Wired" / "Wi-Fi" became
  icons: a drawn Ethernet port, and the Wi-Fi glyph from Segoe MDL2 Assets ("?" text when unknown).
- Checked: hook/test_overlay.exe, and live matches through tools/two_launchers.js --overlay (first run PASS; later
  runs timed out in long fights with Talim against the scripted opponent, not in the overlay). Bridge 191/191,
  server 151/151.

## ✅ Launcher themes: the overlay style is the new default, the old look is "Dark", players make and share themes (2026-12-04, branch launcher-themes)
- Default theme = the in-game overlay's style across the whole launcher (ui/style.css body[data-look="game"]): see-through
  panels RGB(103,92,65) 37%, buttons RGB(62,55,38) 47%, a double thin gold border RGB(146,130,95) 55% (3px double =
  two 1 px lines with a 1 px gap of panel fill), off-white text RGB(236,230,214) with a dark 1 px outline, gold titles and
  a solid gold selected item RGB(196,156,72) with dark text RGB(18,14,22). Font: the game's FOT-Fontaine, served from the
  player's own art folder (/art/overlay-font.otf, extractFont) through @font-face; a system serif when it is missing.
- "Dark" = the previous look (crimson moon, white text with a gold outline and glow): body[data-look="dark"] adds no rule,
  so the old stylesheet applies unchanged. The theme is applied before the first paint (cached in localStorage).
- Themes (design: docs/superpowers/specs/2026-12-04-launcher-themes-design.md): a .sc6theme is a zip of theme.json plus
  the maker's own pictures and sounds. ui/themes.js = the named values (colours, outline, glow, font, scene, darkening,
  background picture, menu music, five interface sounds) and the checks (no code or CSS, known values only, file types
  and sizes capped). bridge/src/themes.js = zip reader / writer on Node's zlib, store in %LOCALAPPDATA%\SC6Netplay\themes
  (.sc6theme files dropped there are listed: the gamepad install path), /themes routes; changes only from the launcher's
  own page (Origin check).
- Options > Launcher: Theme dropdown (Default, Dark, installed), Install theme (file picker), Make / Edit theme (editor
  dialog with live preview: colour + opacity, font, background, files; d-pad moves, left/right changes, colours step
  through swatches), Export, Delete (asks first). "Background" overrides the theme's scene (the old Background theme
  choice carries over). A theme's music / sounds replace the game's (music.js setOverride, sfx.js setOverrides).
- Checked: bridge 212/212 (incl. themes.test.js, themestore.test.js, the /themes HTTP test), server 151/151; live in the browser pane on a
  bridge at port 7480 (game font loaded, Default and Dark, editor save, delete, install by the file input).

## Pre-alpha review: security and robustness fixes (2026-12-05, branch prealpha-review)
- Findings, ranked, with file:line and failure scenarios: docs/review/2026-12-prealpha-findings.md (fixed and open items).
- Lobby server (Rust core, so the Node facade gets the same):
  - a challenge must be open to be accepted, only by the player who was challenged, and only while both are free
    (before, anyone could force a match on anyone);
  - login and register: 5 tries per connection per 30 s ("slow_down"), and 10 wrong passwords in 10 min lock the
    account for the rest of the window ("locked");
  - Log out now ends the session (the saved token no longer resumes); at most 10 sessions per player;
  - tournament chat and lobby challenges share the lobby chat limit (8 per 10 s);
  - expired matchmaking blocks and link results are forgotten; a WebSocket client that stops reading is dropped
    instead of buffered (bounded 1024-message queue), and a send the client does not take within 10 s ends the
    connection (so the hub sees it go offline);
  - a challenge ends when its challenger or target leaves the lobby or starts another lobby match; an accept refused
    as busy keeps it open.
- Bridge: peer-link control packets only from the opponent's address, match.peer over UDP only from the lobby server,
  only lockstep inputs (S6 type 2) reach the DLL from the opponent, theme changes only from the launcher's own origin,
  after-battle hold capped at 64 ahead.
- Hook: GGPO drops short or malformed Input packets (crafted packets could crash or hang the game); the overlay's view
  parser cannot spin on a stray } or ]. New tests hook/test_ggpo_hostile.c and hook/test_overlay_safety.c in build.bat.
- Third pass (the open items):
  - The lobby server checks passwords off its lock, on at most 4 threads.
  - Wrong passwords lock only the guessing address (per /64 for IPv6; behind Caddy the address comes from
    X-Forwarded-For).
  - Challenges have their own limit of 4 per 10 s.
  - Lobby passwords longer than 32 characters work.
  - The report limit holds for reports that arrive at the same moment.
  - Matchmaking, the spectator relay and the stats messages scale to hundreds of players.
  - New setting `--udp-bind` / `SC6_UDP_BIND`. The systemd unit now listens on 127.0.0.1 for the WebSocket, through
    Caddy, and keeps UDP public.
  - The CLI bridge refuses foreign web pages.
  - GGPO listens on 127.0.0.1 only and fails at once when its port is taken.
  - `delay=` is no longer read out of `gdelay=`.
  - `hook/build.bat` always rebuilds ggpo.lib.
  - Lua: no nil errors in the battle poll or the object logs, and one game-content lookup per charcodes pass. Not
    yet run in the game.
- Ranked: a lost-link report from one side against an opponent who is still connected to the lobby is now a no contest
  (it used to be a forfeit win for the reporter after 20 s). Findings O2, option (a).
- Checked: server and bridge npm test, cargo test --workspace, hook build.bat, hook/run_ggpo_test.py (offline two-instance
  rollback with latency, jitter, loss). Not yet checked live: the two-launcher match (tools/two_launchers.js --overlay).

## Pre-alpha plugin audit (2026-12-05, branch prealpha-audit)
- Findings: docs/review/2026-12-prealpha-findings.md, section "Plugin audit pass" (OWASP, finecomb, Claude Security
  (partial: usage limit), rust-analyzer).
- Lobby server:
  - Tournament spectators get at most 600 frames a second each. One forged UDP packet could make the server send a
    whole game's inputs to any address.
  - Spectator inputs are kept only for tournament games, at most 120,000 frames.
  - Bug reports: at most 2 are handled at once. Others get "The server is busy. Try again in a minute."
  - At most 5 new accounts per address per hour.
  - The chat and challenge limits stay with the player across reconnects.
  - Joining a queue no longer sends the online counts to every player at once. They go out once a second, as before.
  - Repeating a tournament join or check-in, or rejoining your own lobby, updates only you.
  - Lobby queue, lobby join, tournament join, leave and check-in, and queue searches are limited to 8 a second per
    player. Above that the server answers "You are sending requests too fast." Character-select hovers above the limit
    are kept and show on the next second's update.
- Open Lows (PA-6 to PA-11) are listed for review. Checked: cargo test --workspace, server and bridge npm test, hook
  build.bat.

## Pre-alpha Lows PA-6 to PA-13 (2026-12-06, branch prealpha-lows)
- Findings: docs/review/2026-12-prealpha-findings.md, "Plugin audit pass", section Low. Every one fixed, each with a
  test that failed first.
- Lobby server:
  - At most 16 WebSocket connections per address at once (loopback exempt); the next gets HTTP 429.
  - A lobby password takes one guess a second per connection ("Wait a second before you try again.").
  - A player's LAN address goes to the opponent only when both share a public address.
  - Profile badges: owned ones first, three at most. The leaderboard keeps its top 50 per ladder until a match result
    or a profile change.
- Bridge:
  - The launcher's local web server answers only 127.0.0.1:<port> and localhost:<port> (no DNS-rebinding reads).
  - A spectator takes inputs only from the lobby server's address.
  - The ranked test link takes its peer only from the lobby server, and answers pings only from that peer.

## Alpha 0.2.0: rematch netplay start fix, test-opponent restart fix (2026-12-06)
- Launcher version is now 0.2.0-alpha (all pre-alpha review, audit and Low fixes are in master).
- Hook: after an in-place rematch the game can give the restarted fight the same input-log address as the last one; the
  DLL took it for the old battle and never opened the GGPO session (rematch hung, "timeout waiting for result").
  The stale-battle mark is now cleared when the old battle's input log goes away.
- Test tool (bridge/src/fakegame.js): the scripted GGPO peer for a rematch starts only after the old one has exited, so
  it can bind its (exclusive) UDP port; leftover peers had caused rollbacks and camera jitter in the two-launcher test.
- Live two-launcher test: match, 4 rematches, stage and character change, 0 rollbacks: PASS.

## Launcher fixes from the 0.2.0-alpha test (2026-12-06, branch launcher-fixes)
- On-screen keyboard (ui/osk.js): A on any text field (login, chat, lobby name and password, search, server, report
  note, theme name) opens it. It writes into the field as you type, so B / Esc closes it without losing anything.
  X delete, Y space, LB / RB move the cursor, Start done (sends login / chat). Mouse and keyboard work in it too.
  Start on a text field sends its form. A locked lobby asks for its password in a dialog (no browser prompt).
- Main menu: the highlighted item's words are off-white with the dark outline and a shadow on the gold (they were
  dark letters on gold and ran together).
- Pad / arrow navigation is spatial on every screen and in dialogs (ui/spatial-nav.js): each direction goes to the
  nearest control that way; up / down loop round. Keyboard left / right still move the text cursor in a field.
- B / Esc steps back one level: regions marked data-back-to hand focus back to their control (lobby chat and members
  -> Join the queue, Options settings -> their tab, login fields -> the tab, ranked filters -> the first mode,
  tables -> Create, tournament panels -> its action). Only B at a screen's top level leaves it.
- Leaving Character Creation: the bridge reads the scene file every 0.1 s while Creation is open; the moment its
  scene is gone the game is hidden and the launcher is put on top for 2 s, so the game's main menu no longer flashes.
- No scroll bars in any theme. Lists still scroll by wheel, by moving the focus (keys / d-pad), and now by the pad's
  right stick (for lists without buttons, like the leaderboard and the chat log).
- A focused gold button (Join the queue, Log in) gets a light ring, so the pad's position shows on it.
- Browser lockdown (ui/lockdown.js + bridge/src/appwindow.js Edge flags): Ctrl+wheel / Ctrl +/-/0 zoom, Ctrl+F/P/U/S/R,
  F1-F12 (F5, F11, F12), Ctrl+Shift+I/J/C, Alt+Left/Right, mouse back / forward buttons, right-click menu, drag and
  drop, pinch zoom and swipe navigation are blocked in the launcher window. Alt+F4 is left alone.
- Alt+F4 / taskbar Close: the page sends a /closing beacon on pagehide; the bridge then exits about 1.5 s after the
  window goes (was 15-20 s, and never during a match) and closes the game it started, like Exit.
- First-run check (item 9, bridge/src/firstrun.js): the game writes SaveGames\<id>\GAME.sav once it reaches its main
  menu. With none, the launcher neither starts the game hidden nor covers it, refuses matches / Practice / creator, and
  shows a guide: start the game, go through its first-start screens yourself, reach the main menu, quit, Check again.
  "Start the game" starts it through Steam shown, not parked. The launcher never answers the game's first screens.
- Pad in use: the mouse lets go of the launcher. A pad press hides the pointer, switches off every hover highlight
  (:hover:not(.pad-nav *)) and stops the page reacting under the pointer; a real mouse move (over 6 px) or a click
  brings it back. Only in the launcher page: while the game window is in front (battle, Training, Creation) the
  launcher ignores the pad completely, so pad presses in the game no longer move the launcher's menus behind it.
- Crimson moon sky (ui/sky.js plan, ui/scene.js): smaller embers (1-2.6 px) blown up from a fire off screen (below,
  and in from the right edge): each rides the air on its own smooth winding path (steady drift and rise plus two slow
  sways of its own size, pace and phase; keyframes evenly timed, so no jerks or sudden speed-ups), at its own speed
  (3-16 s), with a soft flicker and a hot core that cools at its own moment. The faster an ember flies, the sooner it
  burns out. Round sparks only (tails and random-walk paths were tried and dropped: they looked alive).
  Clouds: same shapes, now see-through with depth: moonlit tops, shaded undersides and thick cores, the fire's red
  glow on the low ones, thin wisps mostly transparent; the shadows' grey wanders between cool slate, plum and warm
  ash across the banks. Painted once per load / resize (about 60 ms at 1280 x 900).
  The fire's red glow at the foot is broken up: drifting patches of amber, orange-red, magenta and plum over a dimmer
  red band (each layer a different width, so they slide past one another), and it thins out from the bottom up
  instead of staying solid to half height.
  The moon has more detail, lit from the upper left: its dark seas are great worn basins (so every soft shadow
  belongs to a crater shape), ~140 craters of many sizes and ages shaded only inside themselves (near wall in shadow,
  far wall lit, a fine rim; flattened toward the edge, fewer on the seas), a young ray crater, grain, a darker limb,
  and a gentle blur over the face so it reads as one surface.
- Login screen: the title is centred over its column as SOUL CALIBUR over VI (it wrapped into three ragged lines),
  with Conventus and the ring centred under and behind it; the lettering's colour runs top to foot on each line.
- Title screen: A (and Start) did nothing in the installed launcher while Enter on a keyboard worked. While the game
  boots, the bridge reports its window as shown (it is behind the launcher's cover), and the pad was ignored whenever
  the game was shown. Now the pad is ignored only when the game is shown and the launcher window has lost the focus.
  Now and then (every 20-60 s) a star-sized shooting star crosses from off screen and passes behind the moon, then
  fades out where the clouds begin; its layer sits between the painted stars and the clouds and a mask cuts out the
  moon, so it never draws over the moon, clouds, embers or launcher. Web Animations on transform / opacity only
  (graphics card, no repaint); both are off when the launcher draws in software (lowfx) or Windows asks for reduced
  motion. The look (default or Dark) does not matter: it belongs to the Crimson moon scene.
- Title reads SOUL CALIBUR VI (title screen, login, top bar, window title, exit and closing messages). Its lettering
  varies in colour: bright at the top, deeper warm gold at the foot with a red cast, fire-warm on the left, silvered
  toward the moon on the right, a soft sheen; built from the theme's title colour (default) or white-gold (Dark). The
  outline is drawn with tight drop-shadows, since a text stroke covers a gradient-clipped fill in Chromium.
  Every 11 s a soft silvery glint (and a faint ghost streak) rolls across the letters right to left, as if the moon
  were reflecting off them (3 s sweep; still under reduced motion or software drawing).
- Title lettering, chosen from mockups: SOUL CALIBUR in smooth forged gold (built from the theme's title colour) and
  a slightly larger VI in crimson metal, on the title screen and the login screen. One thin dark outline and a soft
  drop, nothing outside the outline, so the letters sit flat rather than raised. The moonlight glint now sweeps the
  gold letters only: the VI paints its own crimson over it.
- The highlighted control always stands out (a focused Cancel and the gold Exit beside it looked alike): its words turn
  crimson with a dark outline, everywhere and in both looks (buttons, menu items, tabs, toggles, on-screen keyboard keys,
  back links), whether the mouse, the keys or a pad put it there. New theme colour
  "Highlighted text" (default rgba(255,70,54,1)).
- The default look takes the Dark look's slanted buttons (1 px edge, burnished gold main button) and its bars that fade
  out to the right (menu items, toggle rows); the highlighted bar is gold fading the same way, and a highlighted
  button keeps its plate with crimson words, as in Dark. Menu bars are slanted like the buttons, and every panel and
  dialog has ornamented corners: a gold bracket, a finer bracket inside it and a stud at the corner.
- Character select tiles are the game's own square face portraits (the ones its Battle menus show):
  UI/Resource/CreationStyleIcon/<code>, or DLC/NN/UI/texture/Creation/<code> for a DLC fighter, scaled to 160 px
  (bridge/src/gameart/extract.js). A fighter without one keeps the crop of the full art; the Random tile uses the
  game's Random portrait (manifest randomTile). ART_VERSION in the cache key rebuilds older art caches once.
- Character select pictures: Practice shows both fighters (yours on the left, the training dummy on the right; the
  dummy used to take over the left panel, panelSlot in ui/select-layout.js); every other mode shows only your
  fighter's picture, on the left (the .one-side class hides the right one; names and states still show).
- Tests: bridge/test/launcherfix.test.js (15), bridge/test/firstrun.test.js (4), bridge/test/sky.test.js (9),
  bridge/test/highlight.test.js (4), bridge/test/gameart.test.js (portraits), bridge/test/select-layout.test.js
  (random tile, dummy side). bridge and server npm test pass.

## Installer: start the game once first (2026-12-06)
- Setup checks for %LOCALAPPDATA%\SoulcaliburVI\Saved\SaveGames\<id>\GAME.sav (written once the game reaches its main menu).
  If none exists, a page asks the player to start the game through Steam, go through its own start screens themselves
  (terms, settings), reach the main menu and quit; Check again re-tests, Next warns before installing anyway, and setup
  waits until the game is closed. The page is skipped when a save exists. /SAVEGAMES=<dir> points the check elsewhere (tests).
- The launcher gets the same check (branch launcher-fixes).

## Haohmaru on the launcher-fixes build (2026-12-09)
- master merged into launcher-fixes (Haohmaru playable as fighter 32, installer start-the-game-first page).
- server/test/hub.test.js back to CRLF (8d49987 had turned the whole file to LF).
- Installer rebuilt from launcher-fixes (lobby ws://<LAN IP>:7460/ws) and installed; LAN lobby rebuilt with
  the new Rust roster and restarted on 7460/7461.
- Live: two_launchers.js --auto --char haohmaru, both sides Haohmaru, 0 rollbacks, result reported: PASS.
  Tests: bridge 259, server 167 pass.

## Buy pop-up for unowned DLC fighters (2026-12-09)
- Picking a DLC fighter this Steam account does not own (click, Enter or the pad's A) opens a pop-up: "Haohmaru is DLC.
  You don't own Haohmaru yet. Open the DLC's store page in Steam?" with Not now / Open in Steam. Open in Steam has the
  bridge open steam://store/<appid> in the Steam client (chosen over the in-game overlay: no game changes, works while
  the game is busy). After buying, restart Conventus.
- The app id comes from the game's own DLC list (sc6hook_dlc.txt, bridge/src/dlc.js storeIds); the page only sends the
  fighter id. The owned message now carries store: { fighterId: appid }.
- Keys and pad: the select cursor now stops on buyable DLC fighters (other locks are still skipped), and the select
  screen leaves the keys to an open pop-up.
- Tests: bridge/test/dlc.test.js (storeIds, bridge store link), bridge/test/launcherfix.test.js (pop-up, cursor).
  bridge 262 and server 167 pass. Checked in the preview (mouse and keyboard), then with the real link: Steam
  opened the "SOULCALIBUR VI - DLC9: Haohmaru" store page.

## Color and weapon after the fighter (2026-12-09)
- Character select: after A on a fighter, a panel replaces the grid: Color (1-4) with A, then Weapon (1-7) with A,
  then Confirm with A. B / Esc goes back one step (at Color: back to the grid). Mouse: click a number (it picks and
  moves on), Back / Confirm buttons. Pad hints: Choose / Select or Confirm / Back. Random and stages skip it.
- Every mode: online (cs.lock carries color / weapon), Practice vs the test opponent, and Training (fighter and dummy).
- Counts from the game files (ui/looks.js): 4 colors and 7 weapons for most; Geralt and 2B 2 colors; Inferno 2 colors
  and 1 weapon; Taki, Xianghua, Raphael, Cassandra and Setsuka 8 weapons. Mirror rule: same fighter in the same color
  on both sides -> side 2 takes the next color (bridge, so both PCs agree).
- Game side (mod): the color is the fighter's preset profile RP_<color><code> (DLC ones under /Game/DLC/NN/), set as
  the player setup's CreationProfile; the weapon is LuxBattlePlayerSetup.WeaponVariation (found with a one-off field
  dump). override.txt gains leftColor / leftWeapon / rightColor / rightWeapon; direct_versus.json gets CharaColor and
  WeaponSetting.variation too. Lobby server (Rust hub): cs.lock keeps color / weapon (0-9) and match.start passes them.
- Live probes (Practice vs test opponent, Kilik mirror): color 3 blue vs color 2 yellow, then weapon 7 (purple staff)
  vs weapon 1, both shown in battle. Training: the mod log shows both sides set (Kilik RP_10C weapon 6, Taki RP_303
  weapon 3); no screenshot (window hidden at setup).
- Tests: bridge 264, server 168 pass. Preview: keys (Color -> Weapon -> Confirm, Esc back) and mouse (dummy) checked;
  the Training message reaches the bridge with both looks.

## Created fighters online (2026-12-09, branch custom-chars)
- Character Creation fighters can be picked in Casual, No Holds Barred Ranked, Training and tournaments whose host
  allowed them ("Allow created fighters" on the create form, off by default; the host can switch it in the lobby until
  the start). Purist Ranked and the scripted Practice fight stay preset-only.
- Select screen: a compass tile (the game's own Character Creation icon, from the art cache) before Random opens a
  window of the player's creations (their in-game pictures, name, base fighter). An unowned DLC base is locked with the
  Buy pop-up; a player without that DLC can still fight against it. No colour / weapon step: a creation keeps its own.
- Mod: at the main menu the mod lists the creations (sc6probe_creations.txt) and sc6hook.dll exports each one as
  canonical UE text with private fields removed (author, id, dates, picture); pictures go to creations\<i>.thumb.
  For a match the bridge writes creation_left/right.txt and override.txt cleft/cright/ctoken; the mod builds the
  fighter with the game's own factory and uses it for that side (sc6hook_creation_built.txt: ok / differs / refused).
- Wire: {name, data} where data is raw-deflated text, base64 (<= 8192 chars, <= 96 KB inflated); the picture travels
  separately (cs.thumb, PNG <= 12000 chars). The server reads the base fighter from the text itself, checks the rules
  and the picker's DLC, and relays the creation to the opponent and spectators. No Steam ID or other personal data.
- Live (two launchers, --creation 0,1): A = this PC's created Mitsurugi, B = created Seong Mi-na relayed from the
  opponent; both built "ok" on A, battle shown with the created look, frame 6600, rollbacks 0, stalls 0; both PCs
  reported the same winner. PASS. Harness fix: wait for the game's creation list (it lands just after the main menu).
- Tests: bridge 281, server 177, cargo test workspace, hook test_creation all pass. Launcher screens checked in a
  stand-in launcher (keyboard and mouse): compass, window, Training hand-off (override cleft=1), tournament switch.
- Nameplates fix: the custom names did not show in the match HUD (NIGHTMARE / SEONG MI-NA instead of Paradox /
  Queen Pink). The mod set them once at loading, on a field that was not the HUD on screen; the real HUD
  (BPLuxGameInstance_C_0.CockpitBase_C_0) appears at the stage intro. Now the mod looks again at the stage intro and
  at the first round, sets every live HUD instance (never a template), and puts the name back if the game rewrites it.
  Live (Queen Pink vs Paradox): both custom names shown in the match, confirmed by the user.

## Tournament roles, organizer tools, invite codes, backup (2026-12-09, branch tournament-roles)
- Spec docs/superpowers/specs/2026-12-09-tournament-roles-design.md (approved), plan docs/superpowers/plans/2026-12-09-tournament-roles.md.
  Part 1 of 2; part 2 (in-game spectator chat, Stream HUD toggles, Stream Tech multiview / OBS, plugins) gets its own design.
- Roles per tournament: Creator (hostId), Mod, Stream Tech, Stream, Commentator, Player, Spectator. Creator names Mods and
  Stream Techs; Stream Techs name Streams and Commentators (limits 8/4/4/8; a Stream or Commentator can't be in the bracket).
  New Rust module rust-server/core/src/hub/tn_roles.rs: can(), can_organize(tournament, player) (Creator, acting Creator or
  Mod; for the custom-chars allowCreations switch), tn.role. Every role action is checked on the server.
- Views per recipient: staff data (action log, invite codes, mute list) only to Creator/Mods, crew block only to Creator/
  Stream Techs. Chat goes out as tn.line {line:{from,name,text,ts,tag}} instead of a whole tn.state (cheaper with many watchers).
- Private tournaments + invite codes CNV-XXXX-XXXX (OS random, 40 bits, 1-16 uses, revocable; 5 tries a minute then 5 minutes
  locked), tn.code, Go public (tn.public, Creator / acting Creator only).
- Mod tools (tn.mod): kick, dq (forfeits the running and every later set), score, winner (locked once a fed set started; never
  the grand final), recall, extend (+2 min), pause / resume (call timers frozen, Ready refused), seeds (manual order at Start),
  mute. A Mod can't change results of a set they play in. tn.stream: the set on stream, Streams and Commentators watch it.
- Creator away 5 minutes -> the first connected Mod is acting Creator (chat notice, log) until the Creator is back; a Creator
  leaving before the start hands over to the first Mod.
- Backup: tournaments.json next to the accounts file, written when it changes (1 s tick, temp + rename), loaded at start;
  running tournaments come back paused, a game in flight is not counted, calls go out on Resume. Bad file -> .bad.
  Checked with the real conventus-server: tournament + code survived a kill and restart.
- Launcher: Players / Organizer / Stream crew tabs (Organizer and crew only when the server sends them), role tags in chat
  and the player list, person dialog (roles, kick / disqualify with a second press, mute), set dialog (score, give set,
  re-call, +2 min), invite codes with Copy / Revoke, seed order, action log, Put on stream, Join with code, Invite only
  (ticked) in Create. Checked in the browser on a scratch server (port 7590) with bot players: mouse and keys (arrows
  between tabs, Down into a panel, Esc back). README: Tournaments section with roles, codes, backup and data per watcher.
- A kicked player can't rejoin (tn.join, or a code made before the kick); a code made after the kick lets them back.
- Tests: server 203 incl. tournament.roles.test.js (36), bridge tournament-view helpers, cargo test (backup file round trip).


## No pause in online matches (2026-12-09, branch no-pause)
- Before: Start / Options (or a long press, or an unplugged controller) opened the game's pause menu in Casual, Ranked
  and tournament matches; the paused PC stops sending frames, the opponent stalls and the link drops.
- Mod (main.lua, 250 ms loop): while sc6hook_ctl.txt says mode=ggpo (a match) or mode=replay (watching one) and the
  scene is VersusBattleScene_C, the battle scene's own switches are turned off: bAllowControllPauseMenu and
  bEnableLongPressPause. A pause menu that opens anyway (RefPauseWindow valid) is closed with ClosePauseMenu. When the
  link goes off in the same scene the switches go back on. Training (TrainingBattleScene_C) and offline Versus keep
  their pause menu.
- Live (two launchers, casual, private lobby 7480): Start pressed twice mid-fight -> no pause menu; virtual pad
  unplugged mid-fight -> only the game's "connection status has changed" notice, the timer kept running (before this
  an unplug paused the match, see 2026-11-23). One log line per battle ("no pause: online battle - pause menu off").

## Batch A: slur filter, overlay name tags, update check (branch batch-a-cheap-wins, 2026-12-09)
- Slur filter: `rust-server/core/src/namefilter.rs` + the one word list `namefilter_words.txt` (sub: anywhere, tok: whole token
  only, ok: allowlist). Names are normalized (lowercase, separators dropped, leetspeak, runs of 3+ collapsed) before matching;
  token words stay legal inside ordinary names (Spicy, Raccoon, Pakito, Niger, Scunthorpe). Register answers `bad_name`
  ("That name isn't allowed. Please pick another."), shown on the login screen. There is no rename path. Existing accounts
  with such names are only logged at load. Known gap: a slur written with 3+ repeats of an inner letter and no other trick
  (e.g. "nnniiiggger") can slip past `sub:` terms; add variants to the file if one turns up.
- Overlay name tags: the bridge's HUD packet (S6 1 type 5) now also carries `p1` / `p2` (the lobby account names from
  `match.start`, left / right side); the DLL draws slanted panels (gold text, the HUD's colours) at the top, above the game's health bars: left name at 11.7 % of the width,
  right name ending at 88.3 %.
  No names (practice, spectate) = no tags. Checked live with two_launchers --auto --overlay --lobby-port 7480
  (real game, own lobby): tags show at the top with the right names, left = side 1. First version sat at the bottom; moved on the user's note.
- Update check: `bridge/src/updatecheck.js` asks `api.github.com/repos/Long-time-listener-first-time-modder/conventus/releases`
  (unauthenticated, 8 s timeout, silent offline) at most once a day, picks the highest non-draft release (prereleases count,
  since /releases/latest skips them) and compares semver incl. prerelease with the launcher's VERSION. State
  (`update.json` next to the launcher profile folder: last check, latest, dismissed version). The launcher shows a banner
  "Update available: vX" with Download (opens the release page via the bridge, URL never taken from the page) and Dismiss;
  both reachable with mouse, arrows / pad (also on the title screen). Hidden in a match and the select screen.
  `SC6_NO_UPDATE_CHECK=1` turns it off.
- Tests: Rust namefilter (3) + server badname (2), bridge hudnames (3) + updatecheck (11). Banner checked in the browser against a
  stub bridge (mouse, arrow keys + Enter); pad path goes through the same keydown handling, not run with a real pad.



## Batch B: netsim harness, friends list, themed installer, theme template (2026-12-09, branch batch-b)
- Netsim (todo #4): bridge/src/netsim.js = fake one-way delay, jitter and loss on the datagrams a bridge sends to its peer
  (GGPO relay, lockstep inputs, JSON peer messages; hello / punch / keepalives stay clean). Needs SC6_HARNESS=1 AND
  SC6_NETSIM=delay,jitter,loss in the environment, so a normal launcher never has it. `two_launchers.js --netsim 150,20,2`
  sets both for both launchers. 8 unit tests with a fake clock (bridge/test/netsim.test.js). Live matches at 80/150/250 ms
  are NOT run yet (waiting for the user's yes).
- Friends (todo #21): rust-server/core/src/hub/friends.rs. friend.list / request (by name) / accept / decline / cancel /
  remove / block / unblock; fields friends, friendIn, friendOut, blocked on the player record (saved in the accounts file,
  stripped from public profiles). Status offline / menu / queue / match / tournament. Limits: 200 friends, 50 pending in
  and out, 200 blocked, 8 requests a minute per player. Blocked players (and full inboxes) are dropped silently. There is no
  ban system in the server yet, so "banned" is covered by block only. Launcher: Friends menu entry + screen (ui/friends.js,
  friends-view.js): online first, request inbox with Accept / Decline / Block, add by name, Remove, Block, sent requests,
  blocked list; refreshes every 10 s while open. Buttons and one text field only, so mouse, keys, d-pad and the on-screen
  keyboard work. Invite to casual match is NOT built: the server's direct challenge only works inside a shared lobby.
  server/test/friends.test.js (13), bridge/test/friends-view.test.js (5); checked live in the browser pane (request, accept).
- Installer (todo #22): installer/make_wizard_art.py draws its own crimson-moon side picture (4 DPI sizes) and badge, gold-outlined
  white lettering; the .iss uses them and themes the wizard pages in the launcher's colours (night lacquer, vellum, gold).
  Compiled with ISCC and the wizard opened (not installed). Nothing game-derived, branding/ untouched.
- Theme template (todo #13): tools/make_theme_template.js writes docs/theme-template/ (README with every setting and the part it
  paints, theme.json, preview.html that previews a pasted theme). Built from ui/themes.js TOKENS; a test fails if it is stale.

## Round end under rollback: no re-sim after the round is over (2026-12-09/10, branch batch-b)
- Bug (user, live 80-100 ms): after round 1's KO the replay played while the fight was live and round 2 timed out as it
  ended. Log: a rollback at the round's last frame (F=2975) re-simulated 4 steps; the game ran its KO -> next-round change
  inside a muted replayed step, the split re-sim then wrote the old round's GameTime back, so round 2 started at GameTime
  2976 and the tick fast-simulated ~2975 steps of it (the 525 ms "SLOW re-sim").
- Fix 1 (ticktime.inc.c): stop the split re-sim when the game changes round or GameTime itself, and keep its values.
  Live: the clock was right, but the KO replay stayed on screen for the rest of the match and the game soft-locked.
- Fix 2 (ggposess.inc.c, events.inc.c): after GAMESET (listener slot 11 with phase 3 = KO or time over) the game ignores
  both players' inputs until the next round, so rollbacks whose oldest correction is at or after that frame are not
  re-simulated. A correction from before it re-simulates normally and clears the mark (the event fires again if the KO
  still happens). Slot 13 is NOT the KO: it fires at the next-round change (the first attempt used it: too late).
  Fix 1 stays as a guard.
- Probe (lab mod SC6ReplayProbe, not shipped, disabled in mods.txt): the round-end replay does not go through
  LuxBattleManager RequestStart/StopShortReplay (never fired); BattleMode stays 3 for ~10 s while the game replays the
  round internally, then 1 (next round). Skipping the replay needs more RE of the battle flow.
- Verified unattended, real game vs the scripted GGPO peer, side A attacking (KO rounds), netsim on both bridges:
  100 ms x2 and 150 ms x3 matches PASS (results agree, every round change at GameTime 0, no SLOW re-sim, no hang;
  150 ms: 512 rollbacks, max 7 frames). Stand-in run_ggpo_test.py PASS (50+-15 ms 5 % loss; 100 ms delay 2).
  Not covered: two real games (state equality across a round end needs a second PC).
## Tournament views: spectator chat in the game, Stream clean feed, Stream Tech tools (2026-12-09, branch tournament-spectate)
- Spec docs/superpowers/specs/2026-12-09-tournament-views-design.md (part 2 after tournament roles); built straight
  through at the user's request (relayed by the main session); calls not quoted from the user are marked in the spec.
- Spectator chat in the game: the launcher hands the last 8 tournament chat lines to its bridge (spec-chat); bridge ->
  DLL S6 type 10 {state, unread, lines} re-sent every second while spectating (empty = hidden; never while playing);
  the overlay draws a see-through panel on the right (newest at the bottom, 2 rows a line with an ellipsis, role tags)
  or a "Chat (N new)" tab when minimized; Tab in the game window and Back / View on the pad send type 11 TOGGLE; the
  launcher's "Chat in game" picks Shown / Minimized / Off (remembered). Hidden 3 s after the bridge stops sending.
- Stream clean feed: Streams and Commentators now follow the set on stream in the game (part 1's sp.start was dropped
  by the launcher unless they had picked the set); a Stream's chat is off unless the Stream Tech turns it on
  (tn.streamChat, crew rule, kept in the backup). Watchers never had the connection HUD.
- Stream Tech tools: multiview board in the Stream crew tab (players, seeds, round, score, state, Close / Upset);
  OBS overlay page ui/obs.html served by the Stream Tech's bridge (/obs/state.json from the launcher); stream assets
  folder %LOCALAPPDATA%/SC6Netplay/stream/assets (Name.png beside the player; file names only, own-host check).
- Tests: bridge spectate (chat) + obs.test.js + tournament-view helpers; hook test_overlay_safety (chat parser caps,
  hostile input, no GDI leak) and test_overlay (chat capture, Tab toggle, game never sees Tab); server roles
  (tn.streamChat). Browser: crew board checked on a scratch server. Not yet live-tested in the game (ask first).

## Created fighters: a one-sided build failure cancels the match (2026-12-10)
- Risk closed: the mod on only one PC fails to build a created fighter (`sc6hook_creation_built.txt` refused / differs /
  missing). That PC would fight the base fighter while the other fights the creation, so the games desync and nobody is told.
- Bridge: after a match `start`, `watchCreations` reads `sc6probe_creation_status.txt` (the mod's `creation.sync`:
  `token <n>`, then `L|R ok|refused|differs|missing`) for this match's ctoken. A stale token is ignored. A side the mod
  was asked to build but does not mention counts as missing. It sends `match.creations {matchId, ok, sides}` to the
  launcher once. A side the bridge itself refuses (bad data) is reported as `refused` at once, and is no longer a
  silent "you fight as <base> instead" fallback. Spectators still get the fallback note.
- Lobby core (`on_match_creations`, matches.rs): in phase connecting / playing, before any report, a non-ok side whose
  player picked a creation ends the match as `no_contest` with `why: "creation"` for both. There is no winner, so
  nothing is rated or counted; a tournament game is voided and re-called. A failure for a side without a creation,
  ok reports and anything after a result report are ignored.
- Launcher: forwards the status to the lobby and shows "A created fighter could not be loaded on one PC; the match
  was cancelled. Nothing was counted." It offers no report button for this case.
- Tests: server 215 (creations.test.js +3: no contest for both, ranked unrated, ignored cases), bridge 288
  (status file + stale token, start -> UI), cargo test --workspace (hub_fuzz knows match.creations).
- Not yet tested live: the real trigger, an opponent without the creation's base DLC fighter, still needs a match
  from such a PC.

## Version guard: mismatched builds never play each other (2026-12-10)
- Design: docs/superpowers/specs/2026-12-10-version-guard-design.md. The KO replay stays as it is (the round-end fix
  holds); revisit only if problems show up.
- One build stamp, NETCODE = 1, in four places that a bridge test keeps equal: SC6_NETCODE in hook/sc6hook.c (exported
  marker "SC6HOOK-BUILD netcode=1;"), MOD_NETCODE in main.lua, NETCODE in bridge/src/config.js and in the Rust hub.
  Bump all four when the netcode, input format, control files or the bridge protocol change.
- Lobby server (rust-server hub): login / register / resume carry `netcode` (none = 0, an older launcher). The server
  binary gates on its own NETCODE (HubOpts.netcode; unit tests without it stay ungated). A different stamp still logs in
  (friends, chat, brackets) but gets {t:'version.guard', code:'update_required' | 'server_outdated'} and every way into a
  match answers that error: mm.queue, lobby.queue / challenge / accepting a challenge, tn.join / code / checkin / ready,
  match.rematch. match.start carries the server's netcode.
- Launcher: a banner in the launcher's look, no Dismiss: "Update required - a newer Conventus is out. Download it from
  GitHub to play online matches." with Download from GitHub (opens the releases page through the bridge). Keyboard and
  pad reach the button. It hides the "Update available" banner while it is up.
- Game files (bridge/src/versionguard.js): the launcher keeps its own copy of sc6hook.dll and main.lua (repo paths; the
  installer now stages them in <app>) and checks the game's mod folder before every game start and every 15 s. Game
  closed + old files -> replaced (logged). Old build loaded in a running game (sc6hook_info.txt / sc6probe_info.txt,
  written at load) -> "Restart SOULCALIBUR VI". Files wrong and no good copy -> "Reinstall needed". The hook refusing the
  game's code (hooks=refused) -> "SOULCALIBUR VI was updated ... Download the newest Conventus". Any of these blocks
  match starts in the bridge; so does a match.start netcode other than the bridge's (backstop).
- Checked: server 235 (versionguard.test.js +4), bridge 343 (versionguard.test.js +10), cargo test workspace 41, hook
  stand-in PASS; release server binary over WebSocket (no netcode -> update_required + queue refused; netcode 1 -> no
  warning); banner in the browser pane (mismatch case, keyboard focus); the game's mod files repaired from the build by
  the guard (backup _lab/sc6hook.dll.before-vguard).

## Spectator watch view: game left, chat column right, fullscreen with widget (2026-12-10, branch watch-view)
- Design: docs/superpowers/specs/2026-12-10-spectator-watch-view-design.md. Replaces the floating in-game chat panel and
  its "Chat in game" selector.
- Spike in the real game (before building): borderless SC6 at 2560x1440 resized live with SetWindowPos to 1920x1080 on
  the left and back; the picture scales cleanly, and the title screen keeps animating while another window has the
  focus. Not yet seen: a replayed battle keeps drawing while the launcher has the focus (an older note says UE4 can stop
  presenting when not in front).
- Built: sc6hook_window.txt gains `side` / `full` (hook/dock.inc.c, same layout formula as
  ui/watch-view.js dockLayout); the game window goes topmost without taking the focus. Overlay packet type 10 draws the
  names/score bar (bottom centre, clear of the round timer) and a "Chat" widget (bottom right) in fullscreen; Tab, a click
  on the widget, or the pad's Back send type 11 (toggle). Exclusive fullscreen (FullscreenMode=0) keeps the old view and
  the launcher asks for Borderless.
- Live run in the game (2026-12-10, new DLL deployed, old one in _lab/sc6hook.dll.before-watchview): a node script stood
  in for the bridge (window file + type 10 packets on UDP 7471, flips on type 11); no launcher, no second player, so no
  real replay and no launcher column. Seen: title screen and a Training fight (Kilik vs Groh) in side (game left,
  vertically centred) and full (bar + "Chat (3 new)" widget); Tab and a click on the widget toggled (driver got type
  11, DLL logged the view change); the fight kept animating in both views while Notepad had the focus (two screenshots
  2 s apart differ); stopping the driver -> "stale full file - window shown" within 8 s; ending the view -> normal
  window. The widget did not cover anything in Training.
- Found and fixed live: (1) clicking the game raised its topmost window above the overlay, so the bar and widget
  vanished -> the overlay re-raises itself when the game covers it (test_overlay: "overlay above a topmost game
  window"); (2) the bar used the 37% weapon-icon panel fill, unreadable over the title screen's text -> own dark crimson
  fill OV_BAR at 215/255 (test_overlay_safety). Not checked: the pad's Back (no pad driven), a real spectated replay.
- Pad round (2026-12-11, owner testing with a pad, same stand-in rig): the owner's pad drove the game's menus behind
  the overlay -> while watching, XInput reads blank for the player's pads (autopilot virtual pads kept) and the game's
  window swallows key presses (Esc goes back to the chat, Alt+F4 still reaches the game). Prompt device: pad icons by
  default when a pad is connected, keyboard after a real key press (low-level hook, Steam Input's injected keys ignored),
  pad again after a pad press. Side by side hands the focus to the launcher window so its column gets the pad; full
  hands it back to the game. Spectators can hide the score bar (pad Y / H, bridge packet type 12, kept for the session).
  Owner's style call: prompts look like the launcher's hints (no box); the bar uses the standard overlay panel and
  double gold frame (OV_BAR removed); names in the title VI's crimson gradient (overlay and launcher column).
- Controller icons: owner-supplied royalty-free Xbox button icons (ui/icons/pad, README) now draw every pad prompt in the
  launcher (CSS mask in the text colour) and the overlay (tools/gen_pad_icons.py -> hook/padicons.inc.c). The watch
  column shows its own hints (A Select, View Fullscreen / Tab keycap); "B Cancel" no longer shows there.
- Owner confirmed in the game: pad no longer reaches the game, prompt device switching, Y / H hides the score, View / Tab
  and the chat prompt toggle, icons and crimson names. A ~50 ms rainbow ring at the game window's top-left on each resize
  is the owner's ReShade 6.5.1 (dxgi.dll) reloading its effects - not ours, left as is. Still not checked: the real
  launcher column with the pad (needs a real spectated set).

## 2026-12-11 - Launcher forces borderless (649f882), real game
- Ran: GameUserSettings.ini set to `FullscreenMode=0` / `LastConfirmedFullscreenMode=0` (game closed), then
  `node bridge/src/launcher.js`.
- Saw: log `the game was set to exclusive fullscreen - switched to borderless` before `starting SOULCALIBUR VI through
  Steam`; the game started, its DLL connected, no `overlay: exclusive fullscreen` warning. The game's UnrealWindow was
  WS_POPUP with no caption at 0,0-2560,1440 (the whole main display).
- Note: once running, the game rewrote the file without any `FullscreenMode` line (`LastConfirmedFullscreenMode=1`,
  `PreferredFullscreenMode=1`), so it keeps the mode in the Last/Preferred keys: patching all three keys is needed.
- Not checked: picking Fullscreen in the game's own Options mid-run (expected: exclusive until the next launcher start).
- Settings file restored from a backup afterwards.

## 2026-12-11 - title skip opened Libra of Souls (fixed in the DLL)
- What ran: launcher started the game (park mode); main.lua pressed START at the title once a second through the
  DLL's virtual pad.
- Seen: ChangeScene("mainmenu") at 19:00:57.975, then two more START presses (58.4, 59.4) while the mod still read
  the title scene; the second landed on the main menu after its fade and opened Libra of Souls ("shinedgemaster").
- Fix: the ChangeScene recorder sets a flag on "mainmenu"; the pad thread drops title START scripts (seq
  1800000001..40) once it is set. Re-run 19:05: ChangeScene("mainmenu") 29.898, seq 14 dropped, game on
  MainMenuScene_C_0.

## 2026-12-16 - Spectator watch view with real replays (0.3.3-alpha, real game)
- Ran: the game's deployed sc6hook.dll = hook/out (same hash); `node bridge/src/launcher.js` against a local lobby with
  `tools/bots.js --count 3`; a throwaway account joined the Bot Lounge, `!fight`, Watch. Four bot fights watched on a
  2560x1440 screen; the launcher window was driven through Edge DevTools, so keys were synthetic. No pad, no second PC, no tournament set.
- Seen working: VS screen while loading (23-27 s after Watch), then the replay on the left and the chat column on the
  right; a line sent from the column arrived; Fullscreen button and Tab both ways; score bar; "Chat (2 new)" after two
  lines in fullscreen, cleared on return; H hides the score; the replay keeps moving in both views; Stop watching goes
  back to the lobby; watching follows a rematch.
- Bug 1, watch stopped early: rematch 87RXkZ_7Kzg ended "the fight stopped coming" 5 s after it came on screen, with the
  bots still fighting for 13 s more. The stall check (agent.js, sp.needAt, 12 s) watches the DLL's NEED, but rp_need()
  looks at most 1200 frames ahead, so once 20 s are buffered NEED stands still until frame 0 plays. Frame 0 came 14 s
  after "on screen" in the two earlier fights (stage intro).
- Bug 2, the end is cut off: the replay ran 28.6 s and 23.6 s behind (1716 and 1416 frames buffered at frame 0), not
  about 2 s, and nothing catches up. WATCH_TAIL_MS is 9 s and a rematch replaces the replay at once: the 47 s fight
  7Se2GixYRy8 was left about 30 s in. The chat also says who won while the replay still runs. Bots start sending inputs
  without a stage intro, so the delay with real players is probably smaller; not measured.
- Bug 3, lobby chat list emptied: another pair's character select sends spectators to the select screen (app.js cs.state
  `go('select')`); the next lobby.state clears #chat-log without redrawing S.lobbyChat. The watch column keeps its lines.

### 2026-12-16 - The three watch bugs of the live test fixed (NOT yet checked in the real game)

- False stop in the stage intro: NEED (S6 type 9) is 12 bytes now, with the frame being played (-1 = frame 0 not
  started). The bridge judges a stall by that frame, not by the frame needed. An old 8-byte NEED keeps the old rule.
- Cut-off ending: on sp.end the launcher sends spec-final; the bridge answers spec-done once the replay has played what
  came. A rematch (or the next game of a tournament set) waits until then. The result line and the set score wait too.
- Wiped lobby chat: going back to the lobby redraws the lines instead of clearing them.
- Checked: test_replay, bridge 415, server 252, and the launcher with bots and a SIMULATED game that starts 35 s late:
  the replays played to the last frame (2537 of 2538, 3653 of 3654), one rematch waited and then played (3557 of 3558),
  the result line came after the replay, the chat list was kept. Not run: a tournament set, the real game.
- Known: in a long set the watcher falls further behind with each game (the game loads again between them).
- Needs the new sc6hook.dll (rebuilt, in hook/out) in the game's mod folder.

### 2026-12-18 - HDR output: the engine's own HDR works in borderless (spike, real game, 27GL850)

Throwaway spike (code kept in `_lab/hdr-spike/`, not in git). Game launched into Training with the mod's Practice
trigger; console commands typed into the game; Windows HDR state read with DisplayConfig (GET_ADVANCED_COLOR_INFO_2).
- SoulcaliburVI.exe (UE 4.17) has r.HDR.EnableHDROutput, r.HDR.Display.OutputDevice/ColorGamut, r.HDR.UI.CompositeMode
  and r.HDR.UI.Level; NvAPI + AMD AGS vendor paths; no DXGI SetColorSpace1. `stat fps` draws nothing (stripped).
- With EnableHDROutput=1 the swap chain is **R16G16B16A16_FLOAT, blt model (DISCARD), windowed**. Windows always reads an
  FP16 swap chain as linear scRGB, so OutputDevice 3/4 (PQ) looks grey/washed out in borderless. Setting the colour space
  (SetColorSpace1 G2084) is refused on a blt-model swap chain (E_INVALIDARG).
- **Works: borderless + Windows HDR on + EnableHDROutput=1 + OutputDevice 5 (ACES 1000-nit scRGB) + ColorGamut 0.**
  Exclusive fullscreen (Windows HDR off) let the NvAPI path switch the screen to HDR but was still pale, and the
  launcher does not work in exclusive fullscreen anyway.
- Quirk: OutputDevice=5 from Engine.ini [SystemSettings] at startup gives the grey picture; setting it again at runtime
  (3, then 5) fixes it. EnableHDROutput=1 from Engine.ini does take effect (FP16 swap chain from the start).
- The HDR path is the fixed ACES curve and ignores the game's own SDR film tuning. Owner tuned a colour grade live
  (PostProcessVolume + CameraComponent ColorSaturation/Contrast/Gamma/Gain/GainHighlights/GainShadows, scaled from the
  object's own values) and HUD level on the 27GL850 (~400 nits): sat 1.24, contrast 0.89, gamma 0.99, gain 1.26,
  highlights 0.97, shadows 1.02, r.HDR.UI.Level 2.05. STG015 has 1 PostProcessVolume and 2 CameraComponents
  (LuxBattleCamera_0, CameraActor_0), none with colour overrides.
- Compared with a DLL route (Present hook: OutputDevice 0 = the game's SDR look in the FP16 buffer, decoded and highlights
  pushed above paper white; HUD needs UI.CompositeMode 0). It worked; the owner preferred the engine HDR.
- Earlier judgements were void: the owner's ReShade (dxgi.dll) SDR grading was on. HDR testing needs ReShade off.
- Everything restored: Engine.ini, GameUserSettings.ini, mods.txt, spike mod removed. Windows HDR left on (owner's normal).

### 2026-12-18 - HDR output: tuned on the LG TV (1200 nits, Windows HDR calibrated)

Same spike rig, with a 1000/2000-nit curve switch (OutputDevice 5 / 6). The game window was moved onto the TV
(DISPLAY1, 3840x2160 at 175 %) with SetWindowPos from a per-monitor-DPI-aware process, then `r.SetRes 3840x2160wf`:
the game rendered 4K borderless on the TV, engine HDR right. Owner's values: **curve 2000 (OutputDevice 6)**, sat 1.00,
contrast 1.02, gamma 1.04, gain 1.79, highlights 1.12, shadows 0.99, r.HDR.UI.Level 2.45. Restored again afterwards
(Engine.ini, GameUserSettings.ini, mods.txt, spike mod removed).

### 2026-12-18 - HDR tuning in Practice: the fight cannot be frozen from the engine (real game)

Tried to open Practice paused for HDR tuning, with no game menu on screen:
- console `pause`: no effect; `slomo 0` (cheat manager on): no effect - the fight keeps animating.
- UGameplayStatics::SetGamePaused(PC, true) from the mod (spike, not committed): returns true and IsGamePaused reads true, but the fighters keep animating. The fight runs on its own frame clock, outside the engine's pause and time dilation.
- Only route left: the hook holding the fight's frame step (not tried; it is the netplay code path).
- Also seen: UE4SS hot reload (Ctrl+R) crashed the game; the launcher restarted it. Do not use it with this mod set.
- The console reached the game (r.ScreenPercentage 20 visibly applied, then put back).

### 2026-12-18 - HDR tuning in Practice: framed game beside the panel, input only to the panel (real game, 27GL850)

- Adjust in Practice puts the game in its own window placement ('tune', hook/dock.inc.c tune_rect): set in by
  max(3% of H, 24 px) on the left (measured 1809x1017 at 43,211 on 2560x1440); the launcher draws the theme frame flush
  around it and the Adjust HDR panel in the column beside it. No overlap (owner confirmed).
- While tuning the game window is disabled (EnableWindow FALSE) and the focus goes to the launcher, and the XInput hook
  gives the game idle pads: neither keys nor pad reach the fighter, so nothing can leave Practice for the game's menus.
  Input comes back when tuning ends. Owner confirmed "Looks right".

### 2026-12-18 - HDR on the LG TV, and tuning there (real game)

- Options > Game > Screen = LG TV: the game restarts on the TV at 3840x2160 with HDR on, the 2000-nit curve and the
  TV's own tuned values (sc6probe_hdr.txt "1 6 1 1.02 1.04 1.79 1.12 0.99 2.45 3840 2160").
- Adjust in Practice with the game on the TV: the DLL moves the launcher window to the TV (SetWindowPos onto the
  game's monitor, one px short like Edge's own full screen), the game sits framed beside the panel there; Done puts
  the launcher back on the main screen. Owner confirmed "Looks right".
- Adjust pressed while a screen / HDR change restarts the game was lost (it went to the closing game); it now waits
  for the new game's main menu (hdr-agent hdrAfterRestart).

### 2026-12-18 - Launcher follows the chosen Screen (real game, LG TV)

- Options -> Game -> Screen moves the launcher to the chosen screen at once (LG TV <-> Windows main screen), no restart needed.
- The launcher opens on the saved screen at start: measured 4480,-290 at 3840x2160 on the LG TV.
- Owner confirmed "Looks right". Branch hdr-output, commit 3d3276f.

### 2026-12-18 - HDR frame rate (real game, LG TV 3840x2160)

- Training on the LG TV with HDR on (scRGB, curve 2000, TV profile): holds 60 fps in FrameView. Owner-measured.
- Portrait-screenshot check dropped: fighter pictures now come from the game's files; the launcher no longer triggers `shot showui`.
- Overlay-over-HDR check moves to the 2-PC test: the after-battle, rematch and stage menus only appear in a netplay match.

### 2026-12-18 - Chosen screen unplugged: fallback to the main monitor (real game)

- LG TV chosen, then unplugged: Windows renumbered the monitor to DISPLAY1. First try showed the game starting with the TV's values (stale screen list, choice saved by display number) - fixed in aaca3ce (choice saved as the screen's edid|name; screen changes refresh the live line, DLL screen file and launcher).
- After the fix: launcher on the monitor (0,0 2560x1439), live line switched to the monitor profile (device 5, 2560x1440); mod log "hdr: on, device 5". Owner confirmed the picture matches the monitor tuning.

### 2026-12-18 - Background blur toggle (real game)

- Options -> Game -> "Background blur" (default on, saved in the launcher) writes `sc6probe_gfx.txt`; the mod sets
  `r.DepthOfFieldQuality 0` for off and `2` (Epic default) to undo it, live, logged as `gfx: background blur off/on (cvar)`.
- Method chosen in Practice with the owner watching: `r.DepthOfField.FarBlur 0` changed nothing; setting the far blur
  on the stage/camera post-process settings was rewritten by the game every frame; quality 0 sharpened the stage.
  Critical Edge close-ups lose their blur too; owner: "looks fine to me".
- Owner check in Training: sharp when off, soft when on. The launcher sends the setting when it connects, so a
  launcher restart with the game running applies it too (log: `gfx: background blur on (cvar)`).
- Not possible yet: changing it while in Practice (the launcher menu is unreachable until the game's in-game menu is
  replaced).

### 2026-12-18 - Anti-aliasing, render scale, Screen tab, one-screen Options, ‹ value › dropdowns (real game, 27GL850)

- Shimmer / moire crawling on character edges in motion: tested live in Training with the owner (RTSS):
  `r.TemporalAASamples 16` + `r.TemporalAACurrentFrameWeight 0.02` (Steady TAA): less shimmer, no ghosting, 60 fps;
  plus `r.ScreenPercentage 150`: less again, GPU much busier, 60 fps; 200 %: crawling all but gone, GPU 65 %, 60 fps.
- Built: Options > Game > Anti-aliasing (Game default | Steady TAA) and Render scale (100-175 %, "Overkill (200%)",
  owner's name), both live through `sc6probe_gfx.txt` (`blur`, `aa`, `scale` lines; log `gfx: aa steady`,
  `gfx: scale 150`). Render scale is saved per screen with its HDR values. New Screen tab (Screen, Resolution, Display,
  V-Sync, HDR); every Options tab fits 1080p; dropdowns show gold chevrons each side, a click on one steps the value.
- Owner: "all looks right, shimmer gone at 60 fps"; Adjust in Practice and Done back on the Screen tab work.
- Seen: one stutter when the first match loaded and the pad was used after the keyboard; not on later loads. The DLL
  log shows the game window shown without the foreground at that moment (`window: show (..., foreground no)`).

### 2026-12-18 - Lighting options: shadows, shading, bounce light (real game, 27GL850, 4K x render scale 200 %)

- Tuned live in Practice with the owner, then built as five switches on a new Options > Lighting tab, all off by default
  (base game). Lines `soft|contact|distant|ambient|bounce 0|1` in `sc6probe_gfx.txt`; log `light: soft on, ... - N lights`.
  - Soft shadows: `r.Shadow.FilterMethod 1` (PCSS), `LightSourceAngle` 1.5 (game 1; 4 and 2 blurred too early).
  - Contact shadows: `ContactShadowLength` 0.0105 (game 0). 0.1 speckles on far leaves, 0.03 flickers on thin grass,
    0.006 leaves the grass without a shadow.
  - Distant shadows: `DynamicShadowDistanceStationaryLight` 20000 (STG009: 2400), 4 cascades (2), small-object limit 0.005
    (Epic 0.03), shadow maps 4096 (2048).
  - Deeper ambient shading: the stage's own AO intensity x1.43 (max 1) and radius x1.33. Bounce: indirect light x1.25
    (1.9 turned a sunset blue).
- Did not work: capsule shadows (fighters lose their ground shadow), screen-space reflections and Light Propagation Volumes
  (no visible change), real shadows from grass (`bCastDynamicShadow` on, no size limit: STG009_DrygrassA/B cast none).
- A light property only takes after `SetVisibility` false / true. The exe has no `GetConsoleVariable*`: the shadow settings
  put back on "off" were read from the running game's memory at all four Quality levels. An `Engine.ini` line added by
  hand is written back by the game on a normal close; remove it while the game runs, then end the process.
- Checked: each switch on and off alone and together, light and post-process values return to the stage's own; STG009 and
  three more stages with all on: "all three stages look right, still 60 fps"; the choices survive a game restart.

### 2026-12-18 - Controller stutters: pad warm-up and device filter (real game)

- First switch from keyboard to pad in a game run hitched: the mod now clicks the right stick of the virtual pad once at
  the hidden main menu (`autopad on seq 1800000090`). Owner: "the stutter is gone".
- Random hitches after minutes in Practice: the game re-scans its controllers on every Windows device notice. The DLL
  keeps notices without a controller change from the game (`devices: ... kept from the game`, 57 in one evening) and
  passes a lost or added controller on within 0.3 s. Owner: "no stutters".
- Still there: a controller turned on during a fight costs a few frames (needed, so that a replacement pad works).
- Seen once, not explained: a crash at 17:45 in Practice (access violation at exe+0xf6a1a9, UE4SS Lua on the stack).

### 2026-12-19 - Real grass shadows on Snow-Capped Showdown (STG009, real game)

- Corrects "real shadows from grass ... cast none" above: the grass material fades with the distance to the camera, so the
  light never sees the grass. On the game's plain masked material (`MI_BGBase_Msk_BC_TS`, own texture) with
  `bCastDynamicShadow` on, the clumps cast real shadows. Part of Distant shadows; contact shadows drop to 0.006 there.
- Log `light: ... 70 grass` (all clumps). Distant shadows off and on twice in the fight: grass goes back to its own material
  and returns, no errors, about 60 game updates/s. Owner: "Looks right".
- Never keep the replaced material in Lua and put it back: the engine may have freed it. A test command that did this most
  likely caused the fatal error of 2026-12-18 22:22. The mod looks the material up by name instead.
- Not checked yet: leaving the stage and opening it a second time in the same game run.
- Silver Wolves' Haven (STG011_R): the same change gave no shadows and turned the grass black; left as the game has it.

### 2026-12-19 - Grass on Windswept Plains (STG003, real game)

- Needs no grass fix: the game has an invisible shadow copy of the ring's grass (`STG003_BA_grasses_S`, casts shadows while
  hidden). With contact shadows at 0 the owner still saw shadows under the grass.
- Contact shadows 0.006 there as on STG009, set live: "Steady and grounded". Built into the mod for this stage
  (syntax check OK; the built version itself not seen in a fight yet).

### 2026-12-19 - Grass on Faraway Meadow (STG015, real game): left as the game has it

- The stage's grass (`model_grass01..034`, `STG015_grass1*`) fades out near the camera on purpose: the fighters stand on bare
  ground, though grass meshes stand all over the ring (shown by the plain material, which has no fade).
- Its own material casts no shadow with `bCastDynamicShadow` on. The plain material does, but turns the grass nearly black,
  stops the wind and fills the ring with grass. Owner: "way to dark".
- Hidden shadow-only copies (one StaticMeshActor per clump, 243 placed in 0.1 s) cast nothing, neither with
  `bHiddenInGame` nor with `bVisible` off, hidden shadow on. If they did, they would shade the bare ground under faded grass.
- Fatal error at 08:05, most likely from test code that read components of the copies just destroyed (`GetOwner`). Test code
  only, not in the mod.
- A stage changed in the game's own Practice menu mixes into the next launcher start (Windswept Plains assets seen in this
  stage); a fresh game start loads it properly. Left to the Practice mode work (owner).

### 2026-12-19 - A stage picture for Faraway Meadow

- The game has no preview picture for STG015 (the launcher showed "FM"). `ui/stages/STG015.png` is painted from our own
  in-game screenshot (fighters hidden for the shot, colours and canvas matched to the other previews, same round soft edge);
  no extracted game file. `stageArt()` uses it only when the art cache has none. Owner approved the look.
- The bare ring on this stage is the game's own: the same with every graphics option off.

### 2026-12-19 - Faraway Meadow: why the grass (and the animals) change between visits (real game)

- Corrects the two entries above about this stage: its ring is not always bare, and the material's camera fade is not the reason.
- The stage is built from tiles: `STG015_InfinitySetting` (LuxBatleStageInfinitySettingDataAsset) lays a 5x5 grid of 5000-unit
  tiles out of `Chip_stg015_00..07`, `_ANIMAL_08` (deer) and `_ANIMAL_09` (foxes), different on each load, the start tile too.
  Unused tiles wait hidden at the origin.
- Checked live by showing each tile under the fighters: 00, 01, 02, 07 = full grass; 03, 04, ANIMAL_08 = patchy; 05 = almost bare,
  the look of the bare screenshots (2026-12-18 08:22, before any grass work, and 2026-12-19). 06 and ANIMAL_09 not tried.
- The graphics options don't remove it: all switched on live with the grass in view, no change.
- So "wolves instead of deer" = the fox tile (no wolf is referenced by this stage), not a wrong load.

### 2026-12-19 - Faraway Meadow always starts on full grass

- Owner's choice. `main.lua`: when the start tile is a sparse one (03, 04, 05, 06, ANIMAL_08, ANIMAL_09), the full-grass tile placed in
  the map (`Chip_stg015_00_59`, always loaded, hidden at the origin) is shown on top; same ground mesh, place and material. The
  game's own tiles are not changed. Once per stage load; log line `meadow: start tile NN`.
- Live on the open stage over tile 05: full grass around the fighters, no flicker in the ground, no errors.
- Not checked yet: a fresh load, and walking far from the start.

### 2026-12-19 - Snow-Capped Showdown: grass no longer black in shadow (real game)

- Owner: shadows too dark, the grass behind shadowed too harshly. Cause: the plain material (b1de41d) has no glow; the stage's own
  one has `Emissive` 0.6. Its camera fade is a setting, `CamOpacity` (400): at 1 the own material casts shadows too.
- `grass()` now keeps the stage's own material with `CamOpacity` 1 for the 70 clumps; the plain material is not used any more.
- Live with the same change from a test script: golden blades, shadows on the snow stay. Owner: "Looks right".
- Windswept Plains, built version (contact shadows 0.006): owner "is fine".
- Not checked yet: the built code in a fresh start.

### 2026-12-19 - Faraway Meadow: grass everywhere, no pop-in (real game)

- Owner: grass pops in at distance, many bare spots, wants everything grass. Pop-in = draw distance 5000/6000 of the tiles' grass.
- Now: an even carpet of the stage's own patch `STG015_grass1_set`, enlarged 1.5, on a 1900 x 1100 grid within 5000 of the camera
  (about 39 patches); patches left behind are moved ahead. The tiles' own `STG015_grass1*` are hidden, their other grass has no
  draw distance. Always on, like the grassy start; looks only.
- Cost at render scale 200: first try (95 patches of own size, 1250 x 700, own copies kept) fell to 55 fps and flickered in
  motion (owner). The built one holds 60. At 250 (not capped): no carpet 49.6, built 47.5, first try 42.5 fps.
- Same code run live from a test script: owner "Looks right", and after running far in one direction "Stays full".
- Not checked yet: the built code in a fresh start; a bare start tile under the carpet; slower graphics cards.

### 2026-12-19 - Both grass fixes checked in a fresh start (real game)

- Built mod after a game restart. Faraway Meadow opened twice: start tile ANIMAL_08 (patchy; 37 patches laid over it) and 02.
  Snow-Capped Showdown: 70 clumps. No errors. Owner: "Both look right".
- Still open: slower graphics cards, and a 2-PC online match on these stages.

### 2026-12-19 - Final review of the graphics branch: fixes (not yet tried in the real game)

- One fresh reviewer over 47450c3..2f3c23d: nothing critical, seven important points, all real, all fixed:
  HDR tuning state left on after a game restart, a match or a Practice that never opened (`hdrTuneEnd`); a pad dead after a short
  dropout (`g_dc_lost`: the game stops polling a slot it read as not connected); render scale 100 overrode a player's own
  `sg.ResolutionQuality`; the second of two identical monitors could not be chosen (place kept with the choice); the meadow carpet
  kept actors across a possible stage reload (names now); the screen scan ran every 5 s in fights (now when DXGI says so); the
  resolution of a chosen screen was written before the game closed and saved its own.
- Also: own `r.HDR.*` lines of a player who never used our HDR stay in Engine.ini; a failed Engine.ini write turns the live HDR
  values off too; tuning leftovers go when the window file is gone for 3 s.
- `hook/overlay.inc.c` has its CRLF line endings back (a4fddf9 had changed the whole file).
- Deferred: with a chosen screen the game always fills it, so the Display option "Window" has no effect.
- Tests: 543/543, DLL build tests pass.

### 2026-12-19 - Practice menu: the launcher's overlay instead of the game's pause menu (real game)

- Why: the game's own pause menu in Practice (Character Select, Main Menu, ranked Standby Settings) broke the launcher's flow.
- `SC.bAllowControllPauseMenu=false` keeps it shut. Start, Tab, Esc or Back+X open ours; Back+A resets the positions.
- Seen working: all five pages; move lists, lessons, controls, both action lists; instant replay; record, stop and play; counter
  hits, gauges, place and display settings; reset all; a new dummy and a new stage (about 25 s, behind the launcher); exit.
- The window was sampled every 10 ms during a fighter change and an exit: no scene but the fight was ever visible.
- The game's lists come from its own menu, opened off screen: Down until the wanted row is lit, then Enter. The menu remembers its
  row across fights and skips greyed rows, so counted presses opened the quick character grid once. The lit row is the one whose
  last `ActiveSequencePlayers` animation is `focusIn`.
- Record and Play: their rows do nothing from the hidden menu; `LuxBattleKeyRecorder:ReadyToRecord/ReadyToPlayback` do.
- The game keeps the training settings in its save, so the launcher sends its whole set at every start.
- A button that closed the menu between two pad reads reached the fighter as a kick; fixed in `pm_release`.
- Never build a `FUIDataObject` in Lua (`{}` crashed the game). `Conv_IntToUIDataObject` / `Conv_BooleanToUIDataObject` work.
- An action picked in the game's list needs `SC:ApplyDummySlotSetting()` after it closes, or the dummy keeps its old action.
- CPU mode fights; a virtual pad unplugged mid-fight opened nothing. Not checked: a real pad pulled out; the other CPU levels.

## 2026-12-19 - 0.3.7-alpha checks (merged master, packaged build, real game)
- two_launchers --overlay --mode ranked: PASS (match, 4 rematches, stage change by the loser, fighter change, countdown). The script now
  lets the loser pick the stage.
- Packaged app (installer/out/stage/app): offline Practice from the menu to the fight, menu, exit (focus back on Practice, game hidden);
  Adjust HDR opened, left with Done, and the game killed while adjusting: back on Options > Screen each time.
- Found, older than this work, not fixed:
  - Two bridges on one network can settle on different addresses for each other (127.0.0.1 / LAN); each then drops the other's packets
    and the link is lost after 6 s. Seen with --netsim jitter on one PC. onUdp compares with the one linked address.
  - sc6probe_scene.txt: if another program has the file open when the mod swaps it, the rename fails, is not retried, and the launcher
    stays on "Practice is on" although the game is on its main menu.
  - Leaving Options (go()) focuses the first menu item, not Options.
  - hook/run_lockstep_test.py times out, also in an older checkout (lockstep is not the netcode in use). run_ggpo_test.py: 1488 frames, 0 different.
- tools/bots.js has no --help: any argument starts the bots. A fake-game launcher (SC6_FAKE_GAME) still writes the real hdr.json and Engine.ini.

## 2026-12-19 - three older bugs fixed after 0.3.7-alpha (not released)
- Same-network link loss: once linked, onUdp takes the opponent's packets from any address it announced (public or LAN, exact port),
  not only the one this side linked to (fromPeer). Test: "peer link: both of the opponent's announced addresses".
- Scene file: the mod tries the swap again until the rename works. NOT yet run in the game.
- Launcher: leaving a screen puts focus on the menu item that opened it (openedBy in go()). Checked in headless Edge: Options (Esc and
  Back button), Practice's fighter select, Ranked > Leaderboard.

## 2026-12-19 - the three fixes checked in the real game
- two_launchers --overlay --mode ranked --netsim 40,8,1: PASS. 2 of 3 links had each side on a different address (127.0.0.1 / LAN), the
  case that dropped before; both held. 4 rematches, stage and fighter change, countdown; 4108 frames, 29 rollbacks, 0 stalls.
- Scene file held open by another program across a Practice exit (game on its main menu 11 s before the release): the file was
  updated 0.2 s after the release and the launcher came back. A plain exit works too.

## 2026-12-19 - the launcher window's browser (launcher only, no game run)
- A new launcher profile in Edge signed itself in to the Windows user's Microsoft account and synced everything, saved passwords
  included. Profile settings alone (signin.allowed=false) do not stop it on a first start; the switches --allow-browser-signin=false,
  --disable-sync and the feature msImplicitSignin off do, and they also sign an existing profile out. The synced files stay behind
  after that, so prepareProfile() deletes them once (Local Storage, the launcher's own data, stays).
- Without Edge no window opened at all. Now: Edge, Chrome, Brave, Vivaldi, Chromium, else a tab in the default browser.
- Checked live with a fake game: Edge, Chrome and Brave (own window, no account, Exit closes it), no browser found (tab in the default
  browser), watchdog closing a Chrome window. Title screen rendered in a Firefox engine (Zen), nothing more there. Not run: Vivaldi, Chromium.

## 2026-12-19 - HUD weapon icons (real game)
- Every direct start showed Kilik's and Groh's weapon icon: the HUD draws it from WeaponSetting.style, which kept the recorded template's
  value (since 2026-11-24). directSetting() and Practice (direct_training.json) now set each fighter's own EFS_ name.
- two_launchers --overlay --mode ranked --netsim 40,8,1: Astaroth's axe and Voldo's claws shown after a stage change. Practice and
  created fighters have tests or the same code only, not looked at in the game. README pictures 22, 33 and 37 still show the old icons.
- Later the same day: icons also right in Practice (Sophitia, Nightmare), the watch view and an online fight (Mitsurugi, Azwel); README pictures
  22, 31, 32, 33, 37, 41, 42 and 43 retaken. 39 (Adjust HDR) still shows the old icons, very small.

## Pictures of every color and weapon on the select screen (2026-12-20)
- ui/look-pics: 110 outfits and 194 weapons of 29 fighters, shown above the Color / Weapon menu. Screenshots of the running game,
  allowed by the owner (game files themselves still never ship). Azwel has no weapon pictures: his only appear in an attack.
- How they were taken (HDR off, Practice on STG001, temporary Lua in the mod, removed again): all stage actors hidden, a spawned
  CameraActor as view target, LuxBattleManager:SetActorTickEnabled(false) freezes the fight (SetGamePaused and time dilation do
  not), WeaponMesh0 alone by SetHiddenInGame on the other meshes, "shot" (no HUD) once on black and once on green height fog;
  the difference is the transparency.
- Fixed: Practice did not write the chosen color and weapon into direct_training.json (online matches did), so the first ones
  could show. Seen right in the real game for every fighter after the fix.
- Fixed: Raphael has 7 weapons, not 8; the eighth had no mesh and he fought empty-handed.
- Checked in the launcher: Practice, fighter and dummy, color / weapon / confirm and back. Also in an online casual match against a test
  bot, from the packaged 0.3.10-alpha build. Not checked: a controller.

## The match search bar (2026-12-20, launcher)
- Its styles were lost with the select screen rewrite of 2026-12-04 (7fd84f8). It is a framed panel at the bottom right again, with the
  button hints above it.
- The lobby server forgets a search when the connection drops, the launcher did not know. Now it says "Reconnecting..." and queues again
  with the same choice. Checked with local server restarts: casual, No Holds Barred ranked, Esc while disconnected, and a match found
  afterwards. The match offer inside the bar was only looked at with made-up text.
- The short messages (toast) had lost their style in the same change: a framed panel at the top centre again, above the top bar.

## 2026-12-20 - loose ends: stand-in settings, bots --help, GitHub test runs (not released)
- Fake-game launcher (SC6_FAKE_GAME=1): Engine.ini, GameUserSettings.ini and hdr.json now live in `<its mod folder>/settings`
  (FakeGame.settingsFiles(), made on first use), so two_launchers.js and the bots never write the real PC's files.
  Test: fakegame.test.js "settings files stay in the stand-in's own mod folder". NOT yet run with two_launchers on Windows.
- tools/bots.js: --help / -h; an unknown option, a missing value or a non-number count/port stops with the help.
- .github/workflows/tests.yml: on every push and PR, Ubuntu: cargo test --workspace --release; server and bridge npm test
  (the bridge's e2e test needs target/release/conventus-server, built first). Release because mm_scale.rs's 1.5 s tick
  limit failed once in a debug build. Not run there: hook C tests, GGPO/lockstep scripts, two_launchers, bots, installer.
- Checked on Linux (Node 22, stable Rust): cargo 48/48, server 256/256, bridge 556/556.

## 2026-12-20 - commentary into OBS and into viewers' games (branch feature/obs-commentary, not run in the real game)
- Design: docs/superpowers/specs/2026-12-20-obs-commentary-design.md (from the tournament spec's OBS plugin and viewer-commentary
  sections). Server: tn.voice (one receiving Stream Tech, voice key), tn.rtc (signalling, Commentator <-> that Stream Tech only,
  16 KB, 60 per 10 s), sp.au (the mix, only for the set on stream, only to watchers with au:true in sp.sub, never to its players).
- Launcher: Commentary tab (mic, meter, mute, push to talk, Go on air / Receive commentary here, OBS pairing, Browser Source
  addresses), the watch column's Commentary on/off and volume (on at 70 % for viewers, off for the crew).
- Bridge: OBS plugin link on 127.0.0.1:7463 (6-digit pairing code, HMAC proofs both ways), obs-voice.html Browser Source fallback,
  sp.au out for the receiving launcher, and the viewer's queue that plays each packet when the replay reaches its frame.
- obs-plugin/: the native plugin (C, libobs). Built and loaded on Linux only (libobs 30.0.2, headless under Xvfb): paired with the
  real bridge and a voice came out of its source (obs-plugin/test/interop.mjs). Windows build steps in obs-plugin/README.md, untested.
- Tests: server/test/tournament.commentary.test.js, rust-server/core/tests/commentary.rs, bridge/test/commentary*.test.js, a viewer
  test in spectate.test.js. Not run: OBS on Windows, two PCs, a real microphone, WebRTC through real routers, the pages in a browser.

## 2026-12-20 - Button bindings and Button check (built, not run in the real game)
- Options > Controls: X Y A B LT LB RT RB each press one of A, B, K, G, A+B, B+K, A+K, A+B+K, G+A, G+K, B+G or nothing;
  "Left stick moves your fighter" switch; defaults are the game's own Xbox layout. Saved on this PC, sent to the bridge,
  which writes `sc6hook_binds.txt` (one line) for the DLL.
- DLL (hook/binds.inc.c): in lockstep and GGPO the local word's button bits (0xF) come from the bindings and the pads the
  game was given that frame; directions and the remote word stay as they were, so no netcode change. Stick off zeroes
  the left stick in the XInput reads during a battle only. No file or on=0: the game's own buttons.
- Lobby: Button check, a fightstick in the theme's colours lit by the Gamepad API through the same bindings, the lever,
  and lamps A B K G. Design: docs/superpowers/specs/2026-12-20-button-binds-design.md.
- Tested on Linux: hook/test_binds.c (gcc and clang), bridge/test/binds.test.js. Not run: the DLL built with MSVC, the game,
  a real controller or stick, the launcher page in a browser. To check in the game: that the game's own shortcut buttons
  send the same bits (A+B = 0x3), so the default layout feels exactly like the game's.

## 2026-12-20 - button bindings in the real game, launcher screens without scrolling (0.3.11-alpha)
- RB set to Nothing still gave Reversal Edge in Practice: Practice is the game's own Training mode (hook mode off), and the
  bindings were only applied in lockstep and GGPO. Now applied there too (binds_practice). With two controllers, a press the
  game gave to the dummy stays the dummy's (binds_not_ours).
- Also changed from the branch: keyboard attacks are kept (no bound pad button held for 250 ms = the game's own word); the
  bindings start off and switch on at the first change, so a layout set in the game's own Options is not overridden.
- Real game, trace build, Practice: RB=Nothing, 6 presses of 100 ms, 10 of 17 ms and RB+X: no B or G bit left; X = A,
  LB = A+B. Keyboard keys unchanged. With the bindings off, this PC's game sends LB = B+K (0x6) and LT = A+K (0x5), not
  the A+B and G+A the Controls tab starts from; not known whether that is the game's default or this PC's own setting.
- Real game, online, two_launchers --overlay --netsim 40,8,1 with an odd layout: every button as bound, 5 rematches and a
  character change, PASS. The opponent is the scripted peer, so "desync check: 0 equal, 0 different" proves nothing here.
- Crash on closing the game out of a Practice fight: seen twice with the new DLL (one recorded, 07:31:58), not in the single
  close with the old DLL, too few runs to compare. In the recorded one the game's script VM calls a null function (SoulcaliburVI.exe+f6a1af, UE4SS.dll on the stack, sc6hook.dll not). main.lua is the same as in
  0.3.10. Cause not found, not fixed.
- Launcher: no page scrolls. The main menu fits; Lobby browser, Friends, Leaderboard and Tournaments scroll inside their frame,
  above the button legend; the lobby's panels end above it too. Checked with 40-row lists at 7 window sizes, 1024x768 to
  3440x1440. Button check: the legend shows View = Close.
- Commentary and the OBS plugin ship in the code, but Tournaments are still closed in the launcher, so nobody reaches them.
- Launcher navigation: every screen starts on its first option (the main menu had none after login: the first item in the page
  was hidden); B / Esc highlights Menu / return, again or A / Enter goes back. Lobby: starts in the chat, LT / RT switch between
  chat, Looking to fight and Not searching (was LB / RB).

## 2026-12-20 - Health bar packs (built, not run in the real game)
- Options > Health bars: pick a pack, see each picture as Game | Pack, Apply (restarts the game, never in a match), Install,
  Export (.sc6bars), Delete, Make your own (a pack of the game's own health bar pictures to paint over), Open folder.
- The swap: the pack's PNGs are encoded into the game's own textures (same size and format, every mip rewritten in place,
  .uasset copied as is) and written into one plain v4 pak, Content\Paks\~mods\zzz_ConventusHealthBars_P.pak. Only this PC
  shows them. Rebuilt before a game start when the game files change; deleted by the uninstaller.
- Design and pack format: docs/superpowers/specs/2026-12-20-health-bar-packs-design.md. pak.js now also reads unencrypted paks.
- Tested on Linux: bridge/test/healthbars.test.js (21) with synthetic game files. Not run: the real game files (which
  textures are the bars), the game loading the ~mods pak, the launcher page in a browser.

## 2026-12-20 - Health bar packs in the real game (0.3.11-alpha)
- The fight HUD pictures are in Content/HUD/Cockpit/Images (38), not under Content/UI: the first version listed eight Libra of
  Soul map gauges instead. isBarPath takes those 38; packs may name any texture under UI/ or HUD/ (HUD/Announce/Texture holds
  the announcer lettering). CockpitBase is also a layout file's name: the picture wins.
- Real game: a pack with a pink frame, green and white striped life bars and a blue timer shield showed in Practice, exactly as
  painted. All 38 pictures rewritten without an error; unpainted ones stay within 28 of 255 per channel (DXT1).
- Going back to the game's own bars failed ("The game has its health bar file open"): Windows keeps the pak locked for a moment
  after the game closed. The swap now retries for up to 20 s. Real game again: pak removed, game started without it.
- Page: the picture list can be reached and scrolled with keys and pad, Apply is off when there is nothing to change, packs
  dropped into the folder show when the tab is opened, the message after Apply stays.
- Not run: a pack in an online match, a game update with a pack applied.

## 2026-12-20: the 19 health bar packs, Conventus Gilt in the real game
- All 19 packs install (76 pictures each, every size right, no game art reused) and every picture converts.
- Conventus Gilt played in a full simulated online match: frame, timer, round markers, soul count and the lettering
  (BATTLE, PERFECT) show. The match ran and reported normally.
- The health fill is tinted by the game: `M_LifeGauge` multiplies `VitalGauge` by a colour per health range (100 %: blue,
  30-100 %: light blue, 5-30 %: yellow, 0-5 %: orange). The game's own picture is grey, so a coloured fill comes out wrong.
- The packs recolour the soul gauge and effects through `recolor` rules in `bars.json`. This build does not know them and
  drops them, so the soul gauge keeps the game's look.
- Not run: the other 18 packs in a fight, the same match with HDR off (these captures exaggerate brightness).
- Same day, after adding `recolor` and `barColors` (M_LifeGauge's four colours, three copies each, rewritten in place) and
  with Duet's v2 packs: Conventus Gilt again, 3 simulated online matches (1 with HDR on, 2 off), all reported normally. Soul gauge and
  announcer effects take the pack's colours; the gauge still fills in order. The game also brightens `VitalGauge` (linear
  light ^0.52); with the correction the bar drawn as 217,164,65 shows as 216,163,51. Below 30 % it turns orange.
- Seen: the overlay's name plates and ping bar disappeared about a second into the last match and stayed away. The overlay hides
  while the game does not have the focus. The hook log shows typed keys (Shift, I, Space) reaching the game at 11:41:33 and mouse
  input at 11:41:34.3; the plates were gone by 11:41:35.4, so the PC's user had clicked another window. Focus changes themselves
  are not logged. Not changed.

## 2026-12-20 - The in-game overlay wears the health bar pack's look (Health Bars v3, Conventus Gilt)
- bars.json "playerName" and "theme" are read now (bridge/src/overlaystyle.js). Applying a pack writes healthbars\overlay.json; the DLL reads it when
  the game starts: colours, panel shape, corner marks, line width, fonts. No file = the overlay's own look, as before.
- Player names, ping bar, after-battle menu, Practice menu, spectator score bar and button legend all follow it. A letter the pack's font lacks is drawn in the usual font.
- Overlay no longer hides when the game loses the focus: it sits right above the game window (not above everything), and is topmost again once back in the game.
- Real game, two simulated matches (Sophitia, HDR off): PASS. Names, ping bar and bars in Gilt's look. Focus taken away for 7 s by a test window, and later
  for longer by the browser: names and ping stayed. Menus checked in test_overlay --look pictures for all 19 packs, not in the real game.
- One of about 780 screenshots, 2 s after the focus came back, shows the game's HUD half drawn (its own text too): taken for a capture tear, not seen again.

## 2026-12-20 - Crimson moon: the moon is a real full-moon photo (built, not run in the launcher)
- ui/moon.webp (1024 px, grey, sky see-through, 213 KB) is cut from a NASA full-moon photo (credited in the README) by
  tools/make_moon.py; scene.js draws it in place of the hand-painted face (seas, craters, rays, grain, blur and limb are
  gone), same place and size, over the same glow, now a neutral white. The first paint waits for the picture so the moon never pops in.
- Tested on Linux: bridge/test/sky.test.js 10/10; the scene painted in node (@napi-rs/canvas) at 1920 x 1080. Not run:
  the launcher page in a browser (the red glow and the menus over it).

## 2026-12-21 - Version 0.3.12-alpha; life bar marker over the fill, no light marks (health bar packs)
- 0.3.12-alpha holds the security review's fixes, the Practice reset and pad focus fixes and the health bar pack fixes
  (soul gauge arcs, life bar slant, timer digits, track ends, Gilt's brackets). The hook changed, so both players need it.
- Owner, after trying the packs: the thicker marker is in the right place, the lighter marks are not needed, and the marker
  should show above the fill. All 19 packs: the thin divider line in the track at the bar's split is gone, Gilt's and
  Frostglass's light stripes in the fill are gone, and each pack paints its own marker into `VitalGauge` where the game
  draws `VitalGaugeScale` (x 483 on the middle row, 0.70 px per row), so it shows on the fill and, once that part is empty,
  the game's own marker shows in the same place. P1's side is the same art mirrored by the game.
- Checked: the 19 packs install with no warnings; bridge/test/healthbars.test.js passes. Not run in the real game.
- Same day, owner: the guard state's big red panel behind the life bar "reads well but is a huge distraction when playing".
  All 19 packs: `GuardGauge00` is now a soft glow with no border, from the bar's edge out about as far as the corner
  decorations, like the game's own guard break glow. Not run in the real game.
- Same day, owner: a frame in the theme's colours around the weapon icon. The icon is `UI_Weapon_Icon_<id>` (48x48), with
  its frame drawn in. New bars.json key `iconFrame`: the launcher repaints the outer 4 px of every weapon icon in that colour
  when it builds the pack, from the player's own files. All 19 packs set it to their name plate's border colour.
  bridge/test/healthbars.test.js covers it. Not run in the real game.

## 2026-12-21 - Player profile page with 16 numbered themes; 5 accounts per network; Delete account
- Owner's plan: the server serves just a number on the profile that points to the right profile design. 16 themes
  (drawn from scratch after the game's title plates, `tools/profile_themes/`) ship in `ui/profile-themes/`, numbered
  1-16 (`docs/profile-themes.md`); the lobby server keeps `profileTheme` (number, 0/null = plain) and sends it with the
  profile, lobby members and friends. Clicking a name opens that player's full-page profile in their theme; right-click,
  the Menu key or Y opens View profile / Challenge / Add friend. Your own page has Edit profile (owner's ask). The offer
  card shows the opponent's plate. Other profiles: 30 lookups a minute; a player who blocked you shows as not found.
- Owner: at most 5 accounts per internet address, with a way to delete an account and make a new one. The server keeps
  a keyed hash (scrypt, secret `addrKey` in the accounts file) of the address each new account came from and refuses a
  6th (`too_many_accounts`); the 5-an-hour limit stays; the server's own PC is not limited (test bots). Accounts made
  before this have no hash and don't count. Options > Account > Delete account: a warning that it permanently erases
  the account (with the password), then "Are you sure?" whose Yes waits 10 seconds. Not allowed during a match or a
  running tournament. The name becomes free, the record, sessions and friend links go.
- Checked: server tests (profile-theme, account-cap) and the launcher's unit tests; not run in the real launcher.
- Same day: the rank pictures (drawn from scratch, `tools/rank_icons/`) replace the line emblems: the tier emblem
  (`ui/ranks/emblem/<tier>-128.png`) on the Home card, lobby members, the leaderboard, the match offer and the
  promotion line; the full badge with its stars (`ui/ranks/small/<tier>-<div>.png`) on profile pages. The large
  rank-up pictures (780x548) are not in the launcher: it has no rank-up screen yet.

## 2026-12-22 - Match start with input delay; fight timer digits; the game's win graphics hidden; new end-of-match menu
- Match start: with an input delay of 1-8 frames GGPO's first input is frame `delay`, and the hostile-packet check added
  after 0.3.11.1 refused any first frame but 0, so no online match linked. `MAX_FIRST_FRAME` = 16 now (hook/ggpo/PATCHES.md);
  `hook/test_ggpo_start.c` starts sessions with every delay and runs in each build. Never released broken.
- Fight timer: the game cuts `UI_BA_timecount` every 32 px (fitted on 10 real frames), not 31 as noted on 12-21; the
  packs' second digits were cut. `timerPitch` finds how a pack's strip is spaced, and the launcher re-spaces 31 px strips.
- After an online match the game's own graphics are scaled to nothing (`SetRenderScale`; this engine has no
  `SetRenderOpacity`): `BA_YouWin_C` / `BA_YouLose_C` and `WI_Versus_C` (HUD widgets, caught with NotifyOnNewObject), the
  Result screen (`RefDisplayResult` of the battle scene; `RefResultWindow` is something else), and `BPW_Subtitle_C` while
  the banner exists. Only in a battle that was linked (mode=ggpo); watching, Training and offline Versus are unchanged.
- The end-of-match menu: a red countdown bar that empties a pixel at a time on this PC's own clock (`left`, ms; only the
  changed columns are redrawn), both fighters with Ready / Choosing, the stage, notes, and what is being waited for.
- Checked in the real game (100 % render scale, HDR off, bots as opponents): three matches played to the KO, every digit
  of the timer, no banner / Result screen / closing line, the fighter and stage lists, a rematch (the intro line is back),
  watching side by side and fullscreen. No crash.
- Gamepad, keyboard and mouse on the tournament and news controls were not checked with a real pad.

## 2026-12-23 - Win and lose screens in the pack's look (Conventus Gilt)
- Owner: art for the game's YOU WIN / YOU LOSE banner and result screen that shows no info and sits with our overlay.
  Picture names and sizes from the owner's own dump (HUD/Announce/Texture, HUD/Result/Images).
- Banner: UI_BA_Win_back_blur / UI_BA_Lose_back_blur are soft glows of the pack's own lettering (the game's showed its
  own font); UI_BA_Win_Leaf (+_add) is a thin arc with the bars' slanted ticks and diamond studs in place of the laurel;
  UI_BA_Win_emit_01 (+_add) fewer, finer rays. The masks stay the game's.
- Result screen: the windows (ResultWindow, PM, RM, VSl, VSw) keep the game's rows and fade, repainted from the pack's
  panel to its frame colour, with a pack bracket in place of the corner flourish; ResultFilter / FilterUnder tinted from
  the panel; DashedLine in the frame colour; Housha a sparse ray burst; the Result emblem (ResultTitlePlt_01-04) is thin
  rings round the pack's timer plate shape; WinsIcon a small diamond; RankupEff and the points gauge in pack colours.
  Arcade-only pictures (BRAcPlt*, BRMedal*) are left as the game's.
- The other 18 packs get the same set in conventus-previews/win-lose/packs (not in the repo).
- Checked in the real game (installed 0.3.12-alpha package, 100 % render scale, HDR off, bots as opponents). With the hiding
  switched off for one run: the banner shows Gilt's own letters, the glow sits behind them and the arcs at the word's
  ends; the Result emblem, ray burst and windows show in the pack's colours. With the package as built: banner, Result
  screen and closing line hidden after an online match, then a rematch. Seen behind the end-of-match menu only: offline
  Versus and watching show the same pictures but were not opened.
- All 19 packs build against the game's files: 186 pictures each, every one of the 23 new names found once, none resized.
- The timer digits of all 19 packs now sit 32 px apart in the files themselves (they were 31), so launchers before 0.3.12, which
  do not correct it, show whole digits too. Checked by building every pack against the game's files, not in a fight.

## 2026-12-23 - Defender quarantined the starter: Conventus.exe is now the same file in every release (0.3.13-alpha)
- 0.3.12's installed `Conventus.exe` was quarantined on the owner's PC 37 minutes after installing (`Trojan:Script/Wacatac.B!ml`,
  a machine-learning verdict), with its shortcuts. The installer itself scanned clean, so a scan of only the installer misses this.
- Same source rebuilt: clean. The two files differ in 6 bytes, all time stamps: the verdict is on that exact file, not on the code.
- `installer/build.ps1`: compiled and linked with `/Brepro` (no time stamps), version information without a release number, hash
  pinned in `installer/starter.sha256`; then Defender scans the staged files and the installer, report only, and stops the build
  on a find (checked: it does flag the 0.3.12 starter). A verdict from Microsoft now holds for later releases too.
- Checked: two builds give the same file; double-click through Explorer with Defender's cloud on: ran, no alert; silent install over
  0.3.12: shortcuts back, settings kept. Not proof for later: Defender's cloud can still flag the new file, so submit it to Microsoft.
- Owner: check this before every release. `installer/check-defender.ps1` (run by `build.ps1`, and again by hand right before publishing)
  updates the definitions, then scans the staged files, the setup program and the server downloads; anything not passed stops it.
- Same evening, definitions 1.467.146.0: the 0.3.12 starter is no longer flagged (it was with 1.467.143.0), so the block was
  Microsoft's mistake and lasts only on PCs with the older definitions.

## 2026-12-23 - Every controller type, and button icons that follow the controller

- Cause of the wrong buttons in the launcher: browsers give a raw (DirectInput) button order for controllers they do not know.
  `ui/pads.js` is now the one place that reads controllers: known ones by vendor/product, others by a press-each-button setup.
- The mod reads non-XInput controllers itself (HID, `hook/padsdev.inc.c`) and shows each as an Xbox pad in a free slot, so bindings,
  menus and fights need nothing else; the game's own DirectInput reading of those is silenced (`hook/padsdi.inc.c`).
- Steam: a PS4 pad reaches the game as an Xbox pad (Steam Input) and the mod never sees the real one; no doubled input. The launcher
  sees the real one, so it writes `seen=` into `sc6hook_pads.txt` and the overlay takes its icons from that.
- Icons: `ui/icons/pad/{ps,ns,any}` drawn by `tools/art/make_pad_sets.py`; `any` marks the button's position.
- Checked in the real game (Practice, scale 100, HDR off) with ViGEm-simulated pads: PS4 (through Steam: d-pad, stick, Square, Cross,
  Options, Circle) and an unknown stick 1209:5c60 (the mod's own reader: guard, attack, menu); icons right for both.
- Not checked: real hardware; Bluetooth PS4 / PS5 / Switch reports (unit tests only); a PS4 pad with Steam Input off in the game;
  Switch icons in the game.

## 2026-12-23 - Launcher music: the Soul Edge track

- Menu music is `309_Gallery_BGM_SoulEdge` (first of its two recordings, 82.6 s, looped at the game's own points), decoded on the
  player's PC from their game files as before; nothing is shipped. It came with DLC3 (Character Creation Set A, app 874341): players
  without it, or before the mod has read the owned DLC once, hear the main menu theme.
- Checked: the launcher page loads the decoded track from a real game folder. Not listened to.

## 2026-12-23 - v0.3.15-alpha release checks

- `installer/build.ps1` ships only UE4SS's own mods and SC6NetplayProbe (a lab mod, SC6ReplayProbe, switched off, had been in the package).
- Final build installed over 0.3.15, started through Explorer from the installed starter with Defender on: no alert, 593 files as staged,
  game started, launcher music = the Soul Edge track. Owner confirmed music and own controllers on the build before (same code).

## 2026-12-23 - Crimson moon: the stage pictures' painterly look (built, not run in the launcher)
- The moon, the sky and the clouds get the brushwork of the stage pictures (and the rank icons): flat brush strokes,
  streaks, colour dabs, a faint warm / cool drift and the canvas weave lit from the upper left. All of it is worked out
  once when the scene is painted (start, theme change, resize); nothing new moves or is filtered per frame.
- `ui/moon-painted.webp` is the moon photo with the strokes baked in (`tools/art/paint_moon.py` from `ui/moon.webp`,
  which stays as the source). scene.js draws it as before: dimmed, gently blurred, in its halo.
- `ui/paint.js`: `kuwahara()` (the strokes) and `finish()` (streaks, dabs, drift, weave as one layer). The sky takes the
  layer in soft light, so the dark sky stays dark; the clouds take it atop, so they keep their shape. The clouds' strokes
  are at 40 % at the noise's own resolution, so the wisps stay. One layer per screen size, shared by sky and clouds.
- Kept: the wispy smoke clouds, the dimmer blurred moon in its halo, the clouds brightening only over the moon.
- Cost: about 0.3 to 0.5 s more for the one-time paint (measured in node at 1920 x 1080 and 3840 x 2160), nothing per frame.
  `PAINT` in scene.js sets the strength (1 = as on the stage pictures, 0 = off).

## 2026-12-23 - The painterly look on the fire glow and on Crest: Amber's page (built, not run in the launcher)
- `tools/art/painterly.py`: the stage pictures' brushwork for pictures made ahead of time (the rank icons' painterly(),
  with dabs, drift and weave lighter and darker in proportion so dark pictures stay dark). `paint_moon.py` uses it now;
  `ui/moon-painted.webp` rebuilt with it.
- Crimson moon fire glow: `ui/glow-paint.webp` (960 x 297, `tools/art/make_glow_paint.py`) is a still mask of brush
  dabs and strokes on `.crimson-glow`, intersected with its fade from the bottom. The colours drift beneath it as before.
  A mask goes with the layer on the graphics card: nothing more is painted per frame. 60-100 % (mostly 80-100 %), so the
  glow keeps its strength.
- Profile theme Crest: Amber (number 7): its page background gets the brushwork (`paint=True` in
  `tools/art/profile_themes/build.py`, nearly half the original kept so the crest stays clear). The other 15 themes
  rebuild to the same pixels; only `crest-amber/background.jpg` changed. The banner and plate are as before.

## 2026-12-23 - Painted clouds: no line where the drifting copies meet (checked in the launcher page in hidden Edge, 3840 x 2160)
- The painterly patch blurred the cloud tile on a canvas, which fades the tile's own edges, so a dark vertical line showed
  where its two copies meet and drifted across the sky. `strokeTile()` in `ui/paint.js` now does the strokes and the 0.5 px
  softening on the pixels, going round the tile's left and right edges. `bridge/test/sky.test.js` checks that the tile
  comes out the same wherever it is cut.
- Step in the clouds at the join: 1.43 with the patch, 1.04 now, 0.93 before the patch. 144 frames a second as before.

## 2026-12-23 - v0.3.16-alpha: the painted background

- 0.3.15 plus the painted moon, sky and clouds. Installed over 0.3.15 and started from the installed starter with Defender on: no alert,
  596 files as staged, game started.
- Mad Catz TE2 (0738:8480): Share and Options sent nothing while the stick's tournament lock was on, so the setup had saved neither. With
  the lock off both arrive as buttons 9 and 10. No code change; README says so.
- `tools/layout_check.js` ignores real controllers: one in use on the PC opened its setup over the login.

## 2026-12-24 - Game sound settings live in the real game (branch game-sound, not released)

- `hook/sound.inc.c`: levels per kind of sound, sound delay and headphone 3D sound, from `sc6hook_sound.txt` + `sc6hook_ears.mhr`, answer in
  `sc6hook_soundstate.txt`. Addresses and router layout: the lab entries of 2026-12-24 on branch audio-delay (voice mix call exe+0x9C52C -> 0xA6ABC,
  buffer length exe+0x4438268, "device changed" exe+0x4438264, output channels exe+0x4438272). Four pieces of game code are compared first.
- Offline Practice, six settings of 9 s with attacks, output level of the PC: default 0.111 usual / 0.246 loud; music 0: 0.023 / 0.270; effects and voices
  0: 0.119 / 0.148; back to default 0.120 / 0.258. Never silent, buffer 67 -> 33 -> 25 -> 67 ms, no "queue ran empty". One PC, not online yet.
- 10 minutes offline Practice at 33 ms with 3D sound (irc_1002), 404 attacks while the launcher's window check ran beside it: no "queue ran empty".

## 2026-12-24 - Texture filter, ground detail, and where the fighters' light comes from (branch textures, offline Practice, 1440p, scale 100)

- `r.MaxAnisotropy` applies live: 0 blurs the ground, 16 looked the same as the game's 8 on the Shrine. The game's textures use a sharp step between
  sizes only with anisotropy; no separate bilinear look was found, so Options has no Bilinear.
- Ground detail: bump strengths ("... Normal Intensity") of floor materials x2 (cap 8) or x3.5 (cap 12) on dynamic material instances. Ground detail
  measure in the Cave: 17.4 off, 28.1 strong with filter 16, 17.5 after switching off. Clear in the Cave, slight on Windswept Plains, not visible on
  the marble of Ostrheinsburg Castle. Saved as Strong before a stage loads it is applied after the load. 14 to 201 floor parts, 20 to 42 ms per search.
- `HeightRatio` (Shrine of Eurydice floor): 0.02 begins to double the lines, 0.08 smears them.
- Fighters: lit by the stage's lights (channel 0) and by 2 to 3 directional "CharaLight" lights per stage or round (channel 1 only, 3 to 5 strong).
  Those cause the pasted-on look on dark stages. At 35 % the fighters sit in Ostrheinsburg Castle, Astral Chaos and Cursed Moonlit Woods much
  better; at 0 they are nearly black on Astral Chaos. Black `MeshRimColor` / `RimLightColor` made no clear difference there (not read back).

## 2026-12-24 - Fighter lighting per stage: how the lights are told apart (branch textures, offline Practice)

- Ostrheinsburg's window light on the floor is the stage's `MainLight_R1` (directional, 2.5, casts shadows, channel 0): switched off, the pattern is gone.
  It reaches the fighters too; with their own lights at 25 % it shows on skirt and legs, more so with the main light at 160 %.
- Pictures without the game's HUD: every widget with `IsInViewport` set to render scale 0 (no opacity call in this engine), 16 widgets in Practice.
- One game session can go through many stages with the Practice menu's stage change: about 50 s a stage.
- Checked in the real game with the finished menu: saved values apply when the stage loads (Ostrheinsburg 25/160, Murakumo Night 0/200), live changes and going back to 100/100 match the pictures; a stage without a line is untouched.

## 2026-12-24 - Ground detail removed (owner's verdict)

- Raising the floors' bump strengths made the ground look muddy, so the option is gone. Better ground needs better textures, not stronger bumps.
  The owner's worst case is the bare earth of Windswept Plains (`MI_STG003_Ground`).

## 2026-12-24 - Swapping a stage texture works; which floor is which on Windswept Plains (offline Practice, 1440p, scale 100)

- A plain pak in `~mods` with a cooked texture (.uasset, .uexp, .ubulk) replaces the game's, also at a larger size: 1024 to 2048 with 12 mips, the five
  largest in the .ubulk. Besides the sizes, the skip offset and the lengths in the .uasset need the new values. PF_DXT1 and PF_BC5 tried.
- The arena floor is `STG003_BattleGround` with the material `MI_STG003_RockWall`: soil `Soil2_BC` + `Soil_NRM` (8 repeats), grass `Ground2_BC` +
  `Ground_NRM` (16 repeats), rock. `MI_STG003_Ground` (gravel and moss, 256) is only the land outside: new textures there changed nothing under the fighters.
- Which layer shows where: give each "Custom ... Color" of a dynamic material instance its own colour and take a picture.

## 2026-12-24 - Glowing eyes and weapons (offline Practice, 1440p, scale 100)

- Fighter and weapon materials carry glow colours (EmissionColor1 to 4, IrisEmission, EvilIrisEmission, ...). Three times the game's own number gives a
  soft bloom, 20 times is a blob. Set on a dynamic instance; put back exactly when switched off.
- Whole roster, one costume each, on Cursed Moonlit Woods: applied by itself to every newly loaded pair, off and on again without errors. Easy to see on
  Nightmare and Yoshimitsu (eyes), smaller on Cervantes (chest) and Inferno. Taki, Kilik, Groh, Zasalamel, Azwel, Geralt, Haohmaru and Hwangseo have glow
  colours too, but look the same in their normal stance. Not seen yet: Soul Charge and other forms (the simulated input did not start one).
- Windswept Plains: 4096 soil colour (BC1) and bump (BC5) load fine in the arena's soil slot (13 mips, 33 MB together).

## 2026-12-24 - Windswept Plains: grass, moss and rock textures too (offline Practice, 1440p, scale 100)

- Grass at 2048: blades 2 to 3 px wide melt into a flat felt at fight distance; blades about three times bigger, in clumps, read as grass.
- PF_DXT5 textures (`GroundMoss_BC`, `RockWall_BC`) also load at 2048. Their alpha channel is used: the new rock picture has none, so the game's own was enlarged.
- New moss and rock change next to nothing in a fight: they sit on the cliffs and the land outside, which the game blurs.
- Rock with its own transparency (height) layer: loads fine, no visible difference in a fight.

## 2026-12-24 - Arena floors of all stages (offline Practice, by hiding meshes)

- The floor under the fighters was proven on 18 more stages by hiding the ground mesh and seeing it vanish (Murakumo's mesh is too tall for that
  test, but it is the only ground mesh there). Evening and night variants were not visited.
  Read offline: the variants (`STG001_V`, `STG006_V`, `STG011_R_V`, `STG017_V`) ship only a map file, no meshes, materials or textures of their own.
- Two kinds: repeating surfaces blended by a mask (Sunken Desert Ruins, Snow-Capped Showdown, Cursed Moonlit Woods, Gairyu Isle, Murakumo, Motien Pass),
  and pictures painted to one mesh's exact shape (Kunpaetku, Astral Chaos, Indian Port, Ostrheinsburg, Shrine of Eurydice, the Cave Azure Horizon carvings).
- Shared, so one replacement changes several stages: `BattleFloor_01-07` (Cave Azure Horizon, Wicked Depths), the `STG011` bump maps, `stg014_moss01`,
  `stg014_build01_floor`, `rock02`, `stage_rock01`, `stage_rock02`.
- The add-on stages keep their textures under `Content/DLC/<nn>/Stage`, with names that do not start with `T_`.

## 2026-12-24: new ground textures, first three stages in the game
- Sunken Desert Ruins, Gairyu Isle and Kunpaetku load with larger replacement floors (offline Practice).
- A streamed texture under a NEW file name only loads its smallest mips, also when the name keeps the material's
  alphabetical order. Files that keep the game's own name stream normally. An own-named shine map at 1024 with every mip
  inside the .uexp (flag 0x48, no .ubulk) loaded; its full sharpness was not measured.
- Pointing a material instance at a new texture works by a same-length rename in its name table.
- Floor shine comes from the `_mr` texture: R metal, G roughness, B hollows. Gairyu Isle's mud was matte (G about 181).
  Changing the material number `specular` (0.07 to 0.4) made no visible difference there; `Roughness_Scale` does.
- Gairyu Isle's stage_rock01/02 are also used on Murakumo and Motien Pass; both checked with the new files, no damage seen.

## 2026-12-24: ground textures for stages 4 to 7, and proof of the size in use
- Snow-Capped Showdown, Cave Azure Horizon, Wicked Depths, Cursed Moonlit Woods, Silver Wolves' Haven and Motien Pass load with
  larger replacement floors (offline Practice, 1440p, scale 100).
- Size test on Sunken Desert Ruins: hard soil with every mip in its own colour. The 4096 mip is used, but only nearest the camera;
  2048 covers most of the arena at the fight camera, 1024 the far edge. Floors that repeat less often should use the 4096 mip more (not measured).
- Bump maps made mostly of fine grain look flat at the fight camera. Comparing the contrast after shrinking old and new to
  512/256/128 finds them before a game run; adding a blurred copy of the height brings the shapes back.

## 2026-12-24 - Stage floors 8 to 11 in the game

- Astral Chaos, Murakumo (day and night), Kaer Morhen and City Ruins load with the new floor textures in offline
  Practice. Murakumo's night version ships only a map file and picks up the new floor by itself.
- Kaer Morhen's fight floor is `T_STG012_BrickB`, City Ruins' is `stg014_concreteD`: a "wall" or "concrete" name can be
  the floor. Compare the layout and stone size with the original, not only average color and spread.
- Fine grain on stone faces looks noisy in a fight; keep it low and put the detail in shapes, joints and stains.

## 2026-12-24 - Firelight on Astral Chaos (offline Practice)

- The stage's real light (`MainLight`, directional, intensity 3, pale beige) already shines from the giant eye toward the fight camera. Turned
  fire orange (255,88,14) and 3.3 times as strong, it colours the floor and the ruins; the fighters hardly show it.
- The fighters are lit by `CharaLight01` and `CharaLight03` (lilac and blue). With 03 orange and 01 at 75 % they look lit by the fire.
- Colours change by writing R, G and B of `LightColor`, then `SetVisibility` off and on, as for the intensity. Checked: on, off (the game's own
  colours come back), a second camera angle, another stage in between, and the stage loaded again with the switch on.
- The stage's own `SpotLight_eye_red` lights are baked (static) and were not touched. A spawned light was not made to work: `SetMobility` is
  not callable from the mod.

## 2026-12-24 - Stage floors 12 and 13 in the game

- Grand Labyrinth and Indian Port load with the new floor textures in offline Practice (Grand Labyrinth together with the City Ruins pack: shared
  floor and rock).
- Round noise as "big shapes" looks like a golf ball on flat slabs, and stepped noise like a contour map. Long shallow creases, wide soft joints
  and worn patches that lie lower gave the slabs their shape back.

## 2026-12-24 - Stage colors for the fighter lights; what makes Nightmare dark (offline Practice)
- `fit <stage> <fighters %> <stage %> tint`: the strongest channel-1 light of each lighting set takes the stage's first color, the others the
  second (table TINT in main.lua, chosen from pictures of all 23 stages; Astral Chaos keeps Firelight). Intensity is scaled by the luminance of
  the old color over the new one. Read back on 5 stages (also the 3 sets of Ostrheinsburg and Wicked Depths): right colors, and the
  game's exact numbers after a reset.
- Nightmare stays dark with the main light's shadow off (`SetCastShadows(false)`) and with all our shading switches off: it is the dark metal,
  not self-shadowing. The stages' sky lights are black below the horizon (`bLowerHemisphereIsBlack`), Stationary; writing LowerHemisphereColor +
  `RecaptureSky()` changed nothing visible.
- Lighter shadows without HDR work through the post-process grading: `ColorContrastShadows` 0.8 with `ColorCorrectionShadowsMax` 0.25 looks natural;
  `ColorGammaShadows` 1.3 gets hazy, 1.6 flat grey. `FilmToe` 0.35 hardly shows. Not built.
- `K2_SetWorldRotation` on a Stationary light does nothing; after writing `Mobility = 2` it turns. A fighter light turned up (pitch 65) as fake
  bounce light is subtle at the suggested brightness. Not built.

## 2026-12-25 - Floor light, Lighter shadows, stage floors 14 to 16 (offline Practice)
- Built into Stage colors: the weaker fighter light takes the floor's color, doubled, and is turned up to pitch 65 (`Mobility = 2` first, then
  `K2_SetWorldRotation`). Putting rotation and Mobility back gives the exact old numbers (read back on 4 stages). 4 times as strong adds little.
- Built as a slider in Options > Lighting, off by default: Lighter shadows, `ColorContrastShadows` 1 down to 0.7 with `ColorCorrectionShadowsMax`
  0.25 on every post-process volume and camera. It does nothing while the HDR grade is on. At 100 % dark stages turn slightly grey.
- Ostrheinsburg Castle, Shrine of Eurydice and Faraway Meadow load with the new floor textures.
- Shapes traced from a worn picture take the scratches in with them and look like blobs in the game (Ostrheinsburg's center medallion). Inlays
  have to be drawn from straight lines and arcs, with the wear painted on top afterwards.

## 2026-12-25 - Ground textures built on the player's PC (Downloads window)
- `bridge/src/ground.js` puts a larger picture into the game's own texture package. All 16 stages come out byte for byte like the packs approved
  in the game (553 files). 1617 MB to download, 1863 MB installed.
- What moves in a bigger cooked Texture2D: the imported size, the platform data's size and end offset, every mip header, the .uasset's bulk data
  start (byte 169) and its one export's length.
- All 16 paks together in `~mods`, each with our own .json note inside, load in the real game (offline Practice, seen on Gairyu Isle and
  Ostrheinsburg Castle). Not tried there: a pak switched off by its name (`.pak.off`).

## 2026-12-25 - Frame interpolation (built, not run in the real game)
- Pictures at the screen's rate, the fight at 60: `hook/interp.inc.c`, `tools/interp_run.py`, design in `docs/design/specs/2026-12-25-frame-interpolation-design.md`.
  Off unless `sc6hook_interp.txt` is in the mod folder; offline only.
- Stand-in engine (`hook/test_interp_engine.c`): 120, 144 and 240 pictures a second with 60.0 fight frames, the same movement in every picture;
  camera, bones and component place put back; cuts shown as cuts; online, another battle's list and a lost component leave the game at its own pace;
  the probe finds the slots, the offsets (also with two bone arrays in turn) and the one-frame input wait.
- Still to be measured in the game: every [unproven] mark in the design.

## 2026-12-25 - Frame interpolation: first run in the real game (offline Versus, scale 100, HDR off)

- Off means off: without `sc6hook_interp.txt` no `interp:` line in sc6hook.log.
- Probe: Tick 77, GetMaxTickRate 78, RedrawViewports 130 confirmed (60 calls a second each). cam=410 bones=920 bidx=944 c2w=270; two bone arrays
  written in turn. A press waits one fight frame (GameTime-2), no second hidden wait (fetch to battle tick 0.00 ms).
- xf=84 (+0x1DA9FF0) and dyn=85 (+0x1DD56A0) of USkeletalMeshComponent, picked from 16 candidates by reading the exe.
- **"Engine at 120" stayed at 60.7**: `bUseFixedFrameRate` is true and `FixedFrameRate` 60, and the engine's limiter (exe+0x2189221) then ignores what
  GetMaxTickRate returns (bit 0x40 at engine+0x648, value at +0x64C). As built, the feature can't show more than 60 pictures a second. Whether the
  fight counts frames or time is therefore still open.
- **The list of parts holds only one fighter**: main.lua stops at 60, and those were 24 parts of LuxBattleChara_0 and 36 LuxTraceMeshActor (weapon
  trails). The other fighter was not in it and would stay at 60 while the first is blended.
- `hook/test_interp_engine.c` line 154 fails on Windows only because the report has CRLF line ends; with CRLF in the test everything passes.
- Pacing, by simulation and stand-in: pictures that take 14 to 16.6 ms slow the fight to 54 to 60 a second at 144 and 165 Hz; 120 and 240 stay at 60.

## 2026-12-25 - Frame interpolation works in the real game (offline Versus, 1440p, scale 100, HDR off, 120 asked)

- Fixed since the entry above: the fixed-rate switch (engine+0x648 bit 0x40) is off from our GetMaxTickRate answer to the start of the next tick, then back
  (the Lua read `true` each time); weapon trails are not listed, so both fighters are (24 + 23 parts); one late fight frame is caught up
  instead of dropped; a changed input wait is forgotten when another log lies at that address; the judge looks at every block and at blended pictures.
- **The fight counts frames, not time**: engine at 120 gave 120.7 fight steps a second. So Tick must stay at 60 a second, as this feature does.
- 120 without blending, and blending of camera, bones and everything: 118.1 to 119.5 pictures and 59.6 to 60.1 fight steps a second, 99 to 100 % blended, no fault, no
  crash. An extra picture costs the game thread 0.23 ms. One block fell to 36 steps: a round ended and the next one's intro ran.
- About once a second one engine tick takes 17 to 20 ms and a picture is late (4 to 7 a 5 s block). The untouched game has such ticks too (max 20 ms);
  at 60 it hardly shows. Cause not looked for.
- Not proven yet: the look in motion, the unchanged fight (`proof`), 144 Hz, higher render scales, `lead`, Practice.

## 2026-12-25 - The late picture every second was our own mod (real game, scale 100, HDR off)

- Cause: the Faraway Meadow grass check ran `StaticFindObject` for its tile once a second on every stage. Where the tile does not exist the search
  takes 16 to 20 ms on the game thread. Timed per loop: it matched the slow engine ticks one for one, with no input, with input and with window focus calls.
- Fix: the check asks the launcher object for the stage code first and searches on STG015 only (never during the boot scenes).
- Offline Practice after it, per 5 s block, after the first block of each mode (switching on costs one 17 ms gap): at 120, gap 8.33 ms, standard deviation
  0.01 to 0.11 (before: about 1.1), largest 8.8 but for two of 10.1 and 10.2 on Faraway Meadow; 119.9 to 120.1 pictures, fight 60. At 144: 144.0 pictures, gap 6.94,
  largest 9.3, no missed slot. All pictures blended. Faraway Meadow still gets its grass (start tile 00, 37 patches).
- Left: in Practice the menu loop takes 4 to 7 ms once a second. Not the battle manager search in `writeState` (taken out as a test: no change). Suspected, not
  proven: the first read of `sc6probe_pm.txt` after the bridge writes its heartbeat.
- Online, read in the code only: each PC sets its own GGPO delay from its own ping reading and changes it per round (`gadapt`), so the two sides can differ.

## 2026-12-25 - Blended pictures in a GGPO match (real game against a scripted peer, one PC, scale 100, HDR off)

- `mode=blend lead=1` with GGPO through a relay of 40 ms each way, 10 ms jitter, 2 % loss (ping 83 to 104 ms), delay 2, Azure Coast. 105 s, no crash, no fault.
- 120: 119.9 to 120.1 pictures a second, gap 8.33 ms, usual blocks at most 8.6 to 9.9. 144: 144.0 pictures, gap 6.94, usual blocks at most 7.0 to 7.4, one 13.2.
  99 to 100 % of the pictures blended. Switching on or changing the rate costs one gap of 17 ms.
- 280 rollbacks (deepest 5), 10358 input checks good, 0 bad. The input wait stayed at the game's own two frames although `lead=1` was asked.
- Two longer gaps: 50 ms at the first round change (the round barrier waited 47 ms for the peer; 47 ms without the feature too) and one of 41 ms about
  8 s after the change to 144, cause not known.
- Not shown: GGPO asked for no time-sync wait in the blended run (200 ms in the plain one), so losing time that way is proven by the stand-in only.
  Per-frame checksums against a plain run say nothing: they differ from frame 0 on, before blending was on, so the two launches did not start alike.
- Ranked's shared delay did not run here: the harness has no bridges.

## 2026-12-25 - Frame interpolation: the open points of the GGPO test (real game, one PC, scale 100, HDR off)

- **The game did not close after an online match: our overlay took the request.** `taskkill` asks the topmost visible window only; with the connection
  HUD or a menu up that is the DLL's overlay window, which closed itself, and the game never heard of it (seen in the window's messages: nothing on the
  first request, WM_CLOSE on the second). Not the interpolation: also without it. Now the overlay and the fade window pass WM_CLOSE on to the game and
  stay. `test_overlay` failed before, passes now. Real game: closed 2 s after the request on the win screen (before: still open after 66 s).
- **The gap at a round change**: the wait for the peer's input sat inside the engine tick. Now the schedule asks first (`gg_hold`, through the new
  `ggpo_get_received_frame`, which receives but does not act), draws more pictures meanwhile and gives the time up. 144 with a scripted peer: held for 2 slots at
  round 0 -> 1, the barrier then waited 0 ms, longest gap 8.6 ms. The same at the prediction limit. At most 1 s, then the old wait with its time limits.
- **The 17 ms gap on switching on or changing the rate**: the schedule goes on from the last tick. Rate change 120 to 144 in a match: longest gap 8.8 ms.
- **The late picture around a KO** (25 to 27 ms): the engine tick that starts the KO replay, 1.4 to 2.8 s after the KO. Every sample of the game thread was in the
  game's own code; the battle step took 0.3 ms, no wait for the peer; the same without the feature. Left alone. One in the ranked run came at the KO itself
  (tick 26.7 ms, battle step 2.2, no wait) and was not sampled; nor was the 41 ms one of the earlier run. Late pictures are now logged with their parts
  (`interp: LATE picture`, at most 60 a session).
- **The fight stays the same**: `interp_run.py proof --hz 120`: 3 replays, 301 of 301 checksums equal each, 1788 blended pictures during them. PASS.
- **Ranked, whole path** (`two_launchers.js --auto --mode ranked --netsim 40,10,2`, own lobby, two bridges, blending 120 then 144): PASS. Ping 93, both control
  files `gdelay=3`, "agreed and locked" on both sides, result reported the same by both.
- **Time sync in the real game**: the peer paused 150 ms every 600 frames (`SC6_PEER_PAUSE`, new in `test_ggpo peer`). GGPO asked for 300 ms in all; the fight ran at
  57.6 to 59.8 steps a second for it, longest gap 8.9 ms but for one of 13.0 and the KO one.
- The feature needs a rate above 61: a `gate hz=60` run measures the game without it.
- Still open: two real PCs, and how it looks and feels to a player.

## Performance with everything on, and the launcher's Smoother motion switch (2026-12-25)
- Options > Game > Smoother motion writes `sc6hook_interp.txt` (`mode=blend`, no `hz`: the screen's own rate; no `lead`), off deletes it.
- Real game, RTX 3080, 2560x1440 at 144 Hz, render scale 100, HDR off, driver 621.47; all graphics options on, texture filter 16x, lighter
  shadows 100, suggested stage lighting, ground texture paks, headphone 3D sound with 33 ms delay. Practice, 20 s a stage: Astral Chaos, Faraway
  Meadow, Ostrheinsburg Castle, Gairyu Isle, Motien Pass Ruins. 144.0 pictures and 60.0 fight steps a second, all blended, no late picture,
  longest gap 9.3 ms. Graphics card 32-40 % at 60, 42-62 % at 144 (highest 67 %), at most 3.0 GB, 110-125 W against 250-335 W, 73 C.
- Ranked match over the simulated line (40 ms one way, 10 ms jitter, 2 % loss), both agreed on delay 3: 144 pictures a second, 718 rollbacks (deepest 7),
  two late pictures: 30 ms at a KO, 38 ms after the match was over. Highest load 65 %.

## Four fixes from the check of the whole mod (2026-12-25)
- Ranked: an opponent whose launcher links but never names its input delay left the match waiting without a word until the lobby's 30 s link
  limit. The bridge now gives up after its own link limit (20 s) and says why; an answer with a broken time stamp is no ping reading any more.
- Package: the UE4SS reload key (Ctrl+R), the game console and the data dump keys are off for players; `build.ps1` stops if one is on. Real
  game with the package's `mods.txt` and `UE4SS-settings.ini`: main menu, Practice on Astral Chaos, every graphics option and 144 pictures a second as before.
- Uninstaller: also deletes the launcher's `downloads` folder (unfinished packs and pictures); installed themes and health bars stay.
- `sc6probe_interp_map.txt`: names cut at 48 characters, so the longest list fits the DLL's 16 KB.

## Smoother motion: "Fatal error!" when leaving a fight (2026-12-25, owner's report, real game)
- Reproduced in offline Practice: leaving with Smoother motion on crashed the game about 2 s later; with it off, 2 exits without a crash. Memory
  dump: access violation reading 0x10 in UE4SS.dll, called from our Lua on the game thread.
- Cause: while a battle is taken down, `BattleFrameInputLog` is empty. UE4SS hands out an object with address 0 for it; 0 is true in Lua, so
  `if not il` let it through and `:GetClass()` read address 0x10. `pcall` cannot catch that. main.lua now asks `IsValid` first.
- After the fix: 4 exits in a row with Smoother motion on, no crash.
- `two_launchers.js --overlay --mode ranked --netsim 40,8,1` with Smoother motion on: PASS (match, 4 rematches, stage change, fighter change,
  countdown, back to the main menu), no crash.
- Rule: never call `GetClass`, `GetFName`, ... on a property's object without `valid()`; an address is no check.

## HDR: hues of whole stages were wrong (2026-12-26, owner's report, real game, 27GL850)
- Measured with the desktop captured in floating point (`ffmpeg ddagrab output_fmt=rgbaf16`), 8 stages in Practice, HDR off and on. With HDR on,
  orange turned red and yellow-green and blue turned teal, with Stage colors on or off: not the fighter lights, the whole picture.
- Cause: `r.HDR.Display.ColorGamut 0` (Rec.709). The game's colors go beyond it (red came out negative in Cursed Moonlit Woods) and change hue.
  All five values tried: 2 (BT.2020) and 4 (ACEScg) come close to the HDR-off hues, 1 only part of the way, 3 is too pale. The cvar works at runtime.
- Now 2, in Engine.ini and set by main.lua. The old saturation values had made up for the wrong range: 1.00 is the new default and saved profiles
  go to 1.00 once (`gamut: 2` in hdr.json); 0.87 is pale and 1.15 too strong with the new range. The other sliders are kept.
- Colors can't match exactly: HDR keeps bright fire orange where the normal picture clips to yellow. Indian Port is a little paler than with HDR off.
- Only the 1000-nit curve was checked, not the LG TV (2000).

## HDR: new defaults for the 1000-nit curve (2026-12-26, tuned by the owner in the running game, 27GL850)
- With the wide color range: saturation 1.07, contrast 1.01, mid-tones 1.02, brightness 1.12, highlights 0.69, shadows 1.24, HUD 1.50. This also
  fixed Replica Kaer Morhen being too dark; its stage light stayed at 100 %. Saved profiles keep their own values.
- The defaults for the 2000-nit curve are unchanged and not tuned again for the wide range.

## 2026-12-26 - Crimson moon: the whole background painted in oils
- The filtered moon photo kept all its craters and looked more detailed, and speckled, beside the soft sky and clouds.
- `tools/art/paint_moon.py` now paints it with real strokes (`tools/art/oil.py`: three brushes, broad to fine; the finer
  ones only where the picture still differs from the photo), following the shapes, with bristle ridges lit from the upper
  left. The seas and bright areas stay, craters and specks are gone. scene.js blurs it less, so the strokes show.
- `ui/paint.js` `oil()` paints the sky (round the moon near it, in long waves further out) and the clouds the same way,
  once when the scene is painted; it replaces the Kuwahara filter. The clouds' tile still repeats across. Stars and moon
  go on top of the painted sky; the canvas weave stays over everything.
- `ui/glow-paint.webp` (the fire glow's still mask) is made of the same strokes. Nothing new per frame.

## 2026-12-26 - HDR: Adjust in Practice checked in the real game
- HDR on, 1000 nit curve, 100 % render scale, one run: Adjust in Practice opened Practice on Replica Kaer Morhen with
  Nightmare against Inferno; Done went back to the game's main menu; the game closed without an error.
- Not covered: moving the sliders during the run, and the way back to Options in the launcher's own window.

## 2026-12-26 - Smoother motion: look approved by the owner
- The built `hook/out/sc6hook.dll` with frame interpolation is committed from here on. Still open: a two-PC online match.

## 2026-12-26 - Performance panel in fights (Options > Advanced > Troubleshooting)
- `hook/perf.inc.c` counts pictures at the battle tick, or at the engine tick while Smoother motion runs; no graphics function
  is hooked. Off until `sc6hook_perf.txt` exists. It only reads. New numbers twice a second repaint only the panel's corner.
- Input delay = InputLog.InputDelay (1 offline) + the GGPO delay in a match. Not in it: controller, graphics card, screen.
- Real game, Practice, Astral Chaos, 100 % scale, HDR off: 60 FPS 16.7 ms max 21.2; with Smoother motion 144 FPS 6.9 ms max 7.2, and
  `interp:` counted 144.0 a second and 6.944 ms by itself. Off: the panel went within 1.5 s.
- Not seen yet: the panel in an online match, and Practice's network delay setting.
- Launcher: d-pad / arrow keys measure a switch as its whole row; Down from the Troubleshooting tab used to skip the switches.

## 2026-12-26 - Performance panel: a switch for each number, smaller, clearer labels
- `sc6hook_perf.txt` now names the numbers (`fps ms slow delay`); no file or no name = no panel. Changes apply in mid-fight.
- Real game, same setup as above: all four, only FPS and input delay, and off. 60 FPS slowest 21.1 ms; Smoother motion 144 FPS slowest 7.0 ms.

## 2026-12-26 - Performance panel: look approved by the owner
- The rebuilt `hook/out/sc6hook.dll` is committed.

## 2026-12-26 - Test bots fought by the game's own CPU (real game)
- A Versus battle takes a CPU side: versus type (`InVersusType`, ELuxUIBattleVersusType) PvC 1 = right side, CvP 2 = left side. The
  link, GGPO session, HUD, result, after-battle overlay and rematch in place all work as in a match between two people.
- `BattleManager.BattleAICustomizer` exists in Versus too: `SetAIPlayerIndex(0/1)`, `SetDifficulty`, `SetTendency`, `ApplySetting()`.
  Read back with `LuxBattleDataProvider:GetPlayerInfo` (EPI_CpuRankLevel / WazaLevel / Personality): difficulty 1-5 gives rank and
  waza level 1-5; tendency 0-4 gives personality 1, 3, 6, 9, 29. A fresh Versus battle has 0 / 0 / 0.
- The level survives a rematch in place. A battle loaded anew can get a manager at the old one's address and starts at 0 / 0 / 0
  again, so the mod sets it at the start of every round.
- Only for an opponent named `bot_<Level>_<n>` on a lobby on this PC (`bridge/src/cpubot.js`); on any other lobby nothing changes.
- Checked: Casual; a Ranked set with four rematches, a stage and a character change (CPU left); Ranked, then a 4-player tournament
  against conventus-testing `tools/bots.js`.
- The CPU does not go through the input log, so a spectator's replay of such a match shows its fighter standing still, and the
  bots do not test rollback under real play.

## 2026-12-26 - A Ranked offer brought the game's menu over the launcher
- Owner report: finding a Ranked match showed the game's menu and hid the launcher. Log: `match offer` at 08:35:48.841, then
  the hook's `window: show` at 08:35:48.927 with the game on its main menu.
- Cause: `showOffer` always brought the game forward, from the time when a search waited in Training. The launcher no longer
  opens Training for a search; its `ranked-search` request was still sent and always failed (no fighters given).
- Now the game shows the offer only when it is already on screen (the player is in Practice); otherwise the launcher's own
  offer box does. The leftover `ranked-search` request is gone. Unit tests only; not yet seen again in the real game.

## 2026-12-26 - A Ranked search runs in Practice
- Flow: Search filters window, fighter, stage, Practice (packet 19 flag 8 = searching: turning compass at the bottom edge). The search
  starts when Practice is on the screen, pauses with the Practice menu, and has a Stop search / Start search row.
- Accept locks the fighter and stage chosen before and goes from Practice to the fight through the main menu, behind the VS screen.
  The announcer lines are taken from the game's own `VO_CMN.acb` (`NAR_CHANAME_*`, `NAR_STAGEINTRO_*`) at first start.
- Checked in the real game against the test bots on the older lobby server code, render scale 100 %, HDR off: decline, then searching again;
  pause, stop and start; two accepted matches fought to the end; Leave after a match; Exit to launcher after a decline. The same
  game process all through (no restart), and back on Ranked with the focus on the mode that opened it.
- Not checked: how the announcer sounds beside the music (the clips were started in order; nobody listened), the fair stage draw on
  the real lobby server (it needs the server update), two PCs.
- Owner report the same day, open: the camera jumps back and forth near a wall. Recorded the camera once per fight step in Practice on
  Motien Pass Ruins, Grand Labyrinth and Shrine of Eurydice with Smoother motion's blending on and off: no back-and-forth in either. Motien Pass
  Ruins and Grand Labyrinth showed no wall near the fighters, so this does not rule out a wall, another stage or an online match.

## 2026-12-26 - The camera jump near a wall: rollback pulls the camera back (measured, not fixed)
- Owner report: a left-right jerk while one fighter lay near a wall and was hit, not in the replay. The two bot matches on screen that
  morning had 199 and 490 rollbacks; the owner's own bot matches had 0.
- Two bot matches on Shrine of Eurydice with a lab DLL: the camera once per fight step, and in alternating 600-frame blocks an extra 3-frame rollback every
  6 frames with unchanged inputs (natural rollbacks came on top, up to 7 frames). The owner saw the jerk during the first one.
- On the picture after a rollback the camera moved against its own motion in 27.4 % of the steps (median 5.5 cm) with Smoother motion on, and
  27.3 % (6.9 cm) with it off and its engine hooks removed; 2.3 % and 1.9 % with no rollback near. Fighters: 1 to 5 %.
- So it is not Smoother motion or the extra pictures. The likely mechanism, not proven: the snapshot holds the camera's own state (stream
  0x134FC..0x13734, masked out of the checksum), a rollback restores the old one, and the re-simulated steps do not bring it all the way back.
- This corrects the open report in the entry "A Ranked search runs in Practice": Practice has no rollback, so it could not show it there.

## 2026-12-26 - The camera keeps its place through a rollback (hook/camkeep.inc.c)
- Corrects the entry before this one: the camera is not at stream 0x134FC..0x13734. Those offsets hold for one match-up only (the stream before
  them changes length). The camera is the controller at *(exe+0x470DF28): 15 slots of H_CameraFunc objects (list +0x90, slots +0x270; kinds Game,
  EBV, Attention, Free, PlayerWatch, Stare, Stay, Great, Motion). Saver exe+0x321750, loader exe+0x321A30, both (mgr, stream, table of the
  fighters' memory). Each object: angles +0x50, focus +0x60, distance +0x70. Controller +0xB0 is the shake offset, not the focus.
- Two first versions kept byte ranges at wrong addresses (exe+0x4844170, exe+0x48545A8) and did nothing for the jerk in two matches.
- Now: the controller is saved with the game's own routine before the snapshot is loaded and loaded again after the replayed steps, before the
  newest one. Not when other cameras run after the re-sim or one is more than 0.5 (m, rad) away: then the re-simulated camera stays. Off if the
  game's code is not the expected one.
- Real game, Shrine of Eurydice, a forced 3-frame rollback every 6 frames, the fix off / on in alternating 600-frame blocks:
  - match 1 (cut check still on the wrong field): backward steps on the picture after a rollback 38.2 % off, 4.0 % on with Smoother motion;
    29.5 % off, 4.9 % on without.
  - match 2 (final code, Smoother motion off): steps back over 2 cm 27..64 % per block off, 0..3 % on; median 6.2 cm off, 1.0 cm on. Steps of about
    1 cm remain (two of four blocks: 39 % and 48 %). The cut check put the kept camera aside in 21 of 1739 rollbacks; it was not checked by eye.
- OPEN, fight data after a rollback with unchanged inputs (match 2, stream compared with the first run, camera controller left out): fighter data
  differs in up to 3.0 % of 1430 re-simulated frames with the fix off and 4.7 % of 1257 on, in groups of 3 frames (about 14 and 20 rollbacks). So it
  was there without the fix; whether the fix adds to it is not settled. Match 1: 0 of 86.
- OPEN: the checksum mask (hook/rbmask.h) has fixed stream offsets, so in other match-ups the camera and other cosmetic data are not masked and the
  live desync check can log differences between two equal fights.
- Stand-in two-PC test: 1488 of 1488 checksums equal (the stand-in has no camera, the fix is off there). hook/test_camkeep.c: all pass.

## 2026-12-26 - Why a replayed step can differ: input state the snapshot misses (read from the exe, not fixed yet)
- Corrects the entry before this one: "in groups of 3 frames (about 14 and 20 rollbacks)" was a guess from the counts; the recorder kept no
  frame numbers.
- Recording of match 2: the fields that differ most among the fighter's logic are player 1's input: held +0x2150 (65 of 1430 off, 106 of 1257 on), held
  before +0x2154, pressed +0x2158 (32, 47). Player 2, whose pad was idle, never differs there. So replayed steps got other input for the same log.
- CONFIRMED in the code: manager +0x1498 is a pointer to the previous held bits (0x3FCDCE: rcx = [mgr+0x1498], prev = [rcx+4*player], pressed =
  (prev ^ new) & new). rb_tick_copy copies 0x1488..0x14A8, so it keeps the pointer and not the bits. The first replayed step compares with the
  newest frame's bits: a press on that step can be lost, or a held button can count as pressed.
- That step reads log record GameTime-1 (0x3FCDC3), so it is the press one frame before the corrected frame that is at risk.
- LIKELY: an input delay ring per player (0x485E750, 61 entries of {held, pressed}, counter 0x485EB20 + 4*player, delay 0x470DED0 + 4*player; used in
  0x312615) is not saved; it ends where the saved RNG block begins. It matters only with a delay above 0, a value not read yet. The first bug alone does
  not explain the held bits.
- Also not saved: the tick's countdowns +0x1468 / +0x146C that mute input. They run once per tick call, so a split re-sim runs them too fast.
- The fight reads the camera in one place that can matter: 0x38F600 (who is left on the picture) answers move script variable 0x2329 (0x376547). The
  camera is not moved by replayed steps and is not the same on two PCs. Effect not measured, with or without camkeep.
- Why the older tests passed: rbdet scripts kept the input neutral around the save, and the stand-in game has none of this.
- Correction to the entry above: a step reads log record GameTime-2, not GameTime-1: 0x3FCDC3 takes GameTime-1 and 0x3F0720 takes off InputLog.InputDelay
  (+0x390 = 1). That agrees with the measured GameTime-2. The press at risk is two frames before the corrected frame. No direct write to the ring's
  delay (0x470DED0) was found in the exe, so it may be 0 and the ring harmless: read it in the game first.

## 2026-12-26 - The input state now survives a rollback; the match against a bot could not test it
- hook/padkeep.inc.c: a snapshot also saves and restores the previous held bits (+0x1498 contents), the previous step's input (+0x14B8 contents) and
  the countdowns +0x1468 / +0x146C. Array sizes other than expected or a bad pointer: nothing written, the save or load fails as before.
- hook/test_padkeep.c: 6 checks, 5 of them fail with an empty fix. Full C build and tests OK; two-PC stand-in: 1488 of 1488 checksums equal (it has none of
  this state, so it only shows that nothing broke).
- Real game, one No Holds Barred match against a bot, fix off / on per 300 frames, 3-frame rollbacks forced: 953 compared rollbacks, savefail=0,
  fillfail=0. THE EFFECT OF THE FIX IS NOT MEASURED: our side was idle and the bot's network input is a constant filler (0x800 / 0x801), so there was
  no press to lose. The saved held bits were equal in all 2859 compared frames.
- Corrects the entry "Why a replayed step can differ": the differing input there was not evidence for the lost press. A bot's fighter is played by this
  PC's own CPU player, which does not go through the input log. The differing input fields were on the bot's side in both recordings.
- Fighters differed in 44 of 483 rollbacks with the fix off, 59 of 470 on. In 56 of these 103 the CPU side's current input is the first field that differs. LIKELY
  the CPU player's own state is not in the snapshot, so it decides anew in the replay. That touches bot matches only. The other 47 are not explained.
- Player 2's fighter data starts near stream +0x8B14 in this match, not +0x8AF8.
- The input delay ring has delay 0 for both players in this match, so it changes nothing there; not added to the fix.
- Not explained: a block near stream +0x13388 (before the camera section) differs for long stretches, also while both fighters are equal.
- Camera and the left / right test: still not measured.
- Next test needs two human sides with real presses.

## 2026-12-26 - A lost press after a rollback, measured in the real game
- Recorder copy only: no CPU player, both fighters pressed scripted buttons (a new move every 7 frames), a 3-frame rollback forced every 6 frames with
  unchanged inputs, so every replayed frame should equal the first run. Input fix (padkeep) off / on per 300 frames.
- Rounds 1-3, fighters' data differ: fix off 739 of 1170 replayed frames (63 %), fix on 3 of 1164 (0.3 %, one rollback). The fix works.
- Rounds 4-5 do not count: the launcher's bot file (sc6probe_cpu.txt) made the mod hand player 2 to the CPU again. Fighters differ there with the fix on
  too (70 of 726 frames), all with player 2's own input or later: the CPU player decides anew in a replay. Bot matches only.
- The one rollback left (frame 2220, camera fix on): player 2's left / right flag (+0x16E4) turned one frame later in the replay. LIKELY the camera side test
  (0x38F600). One case does not show whether the camera fix makes it more or less likely.
- The rate is for constant pressing and forced rollbacks, not for a normal online match. A two-PC match is still to be done.
- Input delay ring: delay 0 for both players again.

## 2026-12-26 - The whole camera goes into the snapshot (hook/camstate.inc.c); camkeep is gone
- Corrects two entries above ("the camera is not moved by replayed steps"): it is. Read from the exe: every step, also a replayed one, runs the
  fighters' input and side logic first, then the camera functions, then the camera director's update (exe+0x31EA50). The side test exe+0x38F600 reads
  the eye at the director (exe+0x470E9F0) +0x30 / +0x38, so it uses the eye of the step before.
- Cause of the jerk near a wall: the game's own save leaves out the director (eye, blend, running cameras) and part of the camera objects, and its loader
  sets those parts to start values. The replay went on from a camera that was some frames ahead or half reset.
- Now each snapshot keeps the director, the camera manager (exe+0x470ED50) and its 16 objects as raw bytes and puts them back after the game's
  loader (11 us to save). Director +0x354 / +0x358 (zoom, set by the engine side) is left alone. Other game code than expected: nothing is written and the log
  says so.
- camkeep.inc.c is removed: it put the camera of the picture back into data the fight reads, so two PCs could have differed.
- Real game, Shrine of Eurydice, a 3-frame rollback forced every 6 frames, fighters more than 9 m from the centre (the jerk only exists there), camera
  steps back by more than 2 cm on a rollback frame:
  - no fix 36 of 39 (92 %), old fix 1 of 6, new fix 1 of 10 (one match, modes alternating every 240 frames);
  - new fix always on, second match: 1 of 128 (0.8 %). Frames without a rollback: 2.1 % of 939, the game's own hit shake.
  - new fix always on, the owner playing by pad against a bot: 1 of 58 (1.7 %); without a rollback 11 of 226 (4.9 %).
- Two matches with scripted presses and unchanged inputs: the camera objects differed after the replay in 828 of 831 and 417 of 417 frames with no fix, in 2 of
  726 and 0 of 456 with the new one. The fighters' data was equal apart from three frames right after a wrong-guess block (the test's own doing).
- The side test itself: the eye before and after the restore gave the same side in every load checked (over 6000 loads in six matches). So the one turned
  side flag of the entry above was not reproduced, and its cause stays LIKELY.
- OPEN, not the camera: in one match-up about 30 values at player 2's fighter data +0x4E64 differ in 3.8 % (no fix), 6.3 % (old) and 4.0 % (new) of the
  rollbacks with unchanged inputs. Not looked into.
- Recorder fault: columns 3 and 4 of the earlier keep-run files are garbage (fabsf without math.h). No entry used them.
- hook/test_camstate.c: 11 checks, 9 fail with an empty fix. Not tested: a match between two PCs.

## 2026-12-26 - Crimson moon: the sky is painted stroke by stroke and never stands still; the announcer on the title screen
- The painted look was a finish over fixed cloud shapes that only slid sideways. `ui/living-sky.js` (WebGL2) replaces it: a small soft
  picture of the scene (sky, moon, clouds that roll and change shape, red horizon), about 31,700 brush strokes laid over it, broad to fine, each
  following the shapes, carried by the wind and painted over in turn, then light on the paint's ridges. Shooting stars pass behind the clouds.
- 30 pictures a second at up to 1920 wide; stops while the game is in front or the page is hidden. Checked in hidden Edge on an RTX 3080 only:
  page 145 fps at 2560 x 1440. The driver prepares the programs once (about 3 s, beside the page; page work 0.14 s). Not measured on a weak graphics card.
- No WebGL2, or the graphics card is lost: the still painting as before (code path not tried). No motion wanted: one still picture.
- The embers were still there (34 visible) but 2-4 px wide at 2560 x 1440, so they were lost on the painted sky: larger, brighter, 85 instead of 70.
- "Soul Calibur VI", then "The legend will never die", once per launcher start when the game has loaded and the title screen shows: cues NAR_TITLE_02
  and NAR_TITLE_12 of VO_CMN.acb (words told by the owner), decoded into the music cache (stamp v6, so it is made again once). Not yet heard in the
  real launcher.

## 2026-12-26 - Living sky: the strokes no longer spin
- Seen by the owner: strokes turned in place like wheels, most at the clouds' moonlit edges. Two causes: each stroke was aimed anew every picture at the
  light under it (and turned end for end where the angle wraps), and the cloud heads moved on small circles.
- Each stroke now has a memory (32-bit float textures, two in turn): laid down along the shapes and curved to the strokes at its ends, it keeps that, rides
  on its cloud round the moon, leans at most 2 degrees a second, and its paint blends slowly. New strokes over old ones make the change. The heads
  swell, sink and wander at uneven paces. Strokes stay 13-26 s instead of 8-18 s.
- Pictures one second apart, old and new, compared by eye: the same strokes stay recognisable now. Needs EXT_color_buffer_float; without it the
  still painting shows.

## 2026-12-26 - Living sky: calmer, strokes melt in and out
- Owner: strokes popped and flickered (moonlit edges, clouds, sky round the moon) and it was too busy. The strokes were wiped on within about 2 s, about 2,000
  a second.
- The sky's time runs at 0.45 of real time and stands still while nothing is painted; strokes stay 34-46 s of it (about 75-100 s real) and fade in and out
  over about a fifth of that each. The broad strokes stay in place, the next size rides at half speed: with all of them riding, clouds left bare smooth patches.
- Half a second apart at 1920x1080, pixels changing by more than 16 of 255, before / now: moonlit edge 14.1 / 6.5 %, clouds 5.4 / 1.5 %, sky by the moon
  2.3 / 0.1 %. The clouds are in other shapes in the two runs, so this is a rough comparison.

## 2026-12-26 - Pictures with the painted sky
- 42 launcher pictures in docs/images retaken at 2560x1440 (made-up players, stand-in game). Still from before: the pictures taken in the real game, among
  them 39-hdr-adjust with the old background at its edge, and the profile pages, which have a background of their own.
- Installer side picture and the Steam library pictures (cover, wide, hero) made from two pictures of ui/living-sky.js (installer/art) by
  installer/make_wizard_art.py, which writes the Steam ones as well.
- Then from the real game (offline Practice, 100 % scale; 3 starts): 39-hdr-adjust (HDR on, Kaer Morhen, default values), 64 / 65 Astral Chaos as the game
  draws it and with every lighting switch, the suggested fighter lighting and the ground pack on (HUD hidden by a test-only line in main.lua). 66 performance panel is from the panel test earlier the same day.
- New icon from the painted moon and sky (installer/make_icon.py), smaller sizes drawn with a thicker ring and star. It ships as app\Conventus.ico for the
  shortcuts, the Steam entry and the uninstall entry. Conventus.exe keeps its first icon (installer/starter.ico), so its hash stays the one in starter.sha256.
- Steam artwork: the logo now has the whole title. steamshortcut.js copies the artwork over an entry that is there already even when Steam is open and
  the player does not want it closed; before, the old pictures stayed.

## 2026-12-26 - Upload of 0.3.18-alpha prepared
- 65-astral-all-on now shows lighting only, on the game's own floor: the Astral Chaos ground pack stays out of the first download.
- Ground packs for the release "downloads": 10 stages (828 MB). Left out until their carved floors are drawn anew: Kunpaetku, Cave Azure Horizon and Wicked
  Depths, Astral Chaos, Indian Port, Ostrheinsburg Castle, Grand Labyrinth.
- Lobby server built as 0.3.18-alpha (draws the stage from both players' choices, no announcements). NETCODE stays 1: 0.3.16 and 0.3.18 can still play each other, but a ranked
  match between them has no agreed input delay. `--min-version 0.3.18-alpha` on the public lobby keeps the older ones out.

## 2026-12-27 - Closing the game and Steam Cloud
- Every close from the launcher's menus was a kill: `taskkill` without /F only reaches visible windows, and the launcher keeps the game's window hidden. After 10 s
  the launcher forced it (Steam's gameprocess_log: exit code 1, 338 of them against 308 with code 0). WM_CLOSE sent to the hidden UnrealWindow itself ends the
  game in 3.3-3.6 s with exit code 0 (3 closes from the main menu, bridge/src/closegame.js). The watchdog uses the same.
- A restart (health bars, settings, HDR) started the game again within a second: Steam cancelled its upload ("Job Canceled"). The launcher now waits for "Upload complete" in
  Steam's own cloud_log.txt, at most 15 s (seen: 3.7 s after the close).
- Not ours: single files still end in "failed to issue", also after a clean close. All of them go to Steam's two Amazon hosts (dualstack: they have IPv6 addresses too), none to the
  Microsoft host. This PC has no IPv6 route; that Steam tries IPv6 there is a guess. The next close sends those files again.

## 2026-12-27 - Public lobby: official launcher only, chat for players, flood limits
- Launcher proof: hello carries a random nonce, the launcher answers HMAC-SHA256(key, nonce) (bridge/src/launcherproof.js, hub launcher_keys). The key is in installer/launcher.key (never
  committed); build.ps1 mixes it with a hash of the staged files into launcher.seal, so a changed file gives a wrong key. The source is public and the key is on every player's PC in
  the end: this keeps forks and edited launchers out, not someone who takes the program apart. Checked with the staged package: right key logs in, another key is refused.
- Chat: refused ("no_game") until the account's launcher has reported the game running, or the account has games on record. Kept with the account as hasGame.
- Flood limits in rust-server/server/src/limits.rs. Unproven connections older than 10 s are closed when there are more than 200 of them.
- The key and the chat rule are off unless set (SC6_LAUNCHER_KEY, SC6_CHAT_NEEDS_GAME), so private servers take any launcher.

## 2026-12-27 - Bright Astral Chaos on a screen without HDR: not reproduced; HDR pictures in the launcher window
- Report: far too bright on an older non-HDR monitor, some lighting options on (which ones is not known). Real game here, offline Practice, HDR off in the game, 100 % scale,
  one picture per setting (moving background, so a few percent is noise). Mean brightness of the picture, 0-255: own look 57-58, Firelight 59, Glow 58, bounce 60, shadow options 58,
  all switches with the suggested stage lighting 58, Lighter shadows at 100 % 68, that with everything on 66. Blown-out areas stay at 4-5 % in all of them.
- So Lighter shadows is the only one that clearly brightens (about a fifth), and none makes the stage "super bright" here. HDR values are not the cause by the code: the live line and Engine.ini
  are only on when Windows reports HDR for that screen. The monitor itself is the likely rest (not proven). There is no option that darkens the picture without HDR.
- HDR pictures in an Edge app window, measured with ddagrab (scRGB) on the 27GL850 with Windows HDR on: a PQ AVIF is tone-mapped by Edge (80 / 203 / 500 / 1000 nits came out as 46 / 68 / 95 / 121),
  so picture files mislead. A WebGPU canvas (rgba16float, toneMapping "extended") is exact: 80 / 203 / 350 / 450 came out as 80 / 203 / 350 / 449. Values are relative to Windows' SDR white
  (228 nits there), which the page must be told.

## 2026-12-27 - Brightness without HDR, and the picture setup for a new screen
- Brightness: the mod multiplies ColorGain.W on every post-process volume and camera ("bright 40-130" in sc6probe_gfx.txt, own values kept and put back, nothing while HDR is on).
  Seen in the real game at 70 / 40 / 130 %, alone and with Lighter shadows; it applies while the fight runs.
- The setup's pictures are not finished screenshots: they hold the light of the scene (AP1, 8-bit log), and ui/picture-tone.js applies the engine's grading and curve live on the graphics card
  (UE4 film curve without HDR, ACES 1000 / 2000 nits with it). Made with conventus-testing/tools/screen-pics from offline Practice on Replica Kaer Morhen and Astral Chaos.
- The mod sets each HDR value on the colours and on the whole (X, Y, Z and W), so in the engine every HDR slider counts squared: 1.12 is a gain of 1.25. Models without the square do not fit.
- Checked on the 27GL850 (ddagrab, scRGB), the launcher's shader against the real game with the same settings. Kaer Morhen: median -0.11 to +0.08 stops over 7 settings, typical difference
  0.14-0.27. Astral Chaos: median -0.07 to +0.10, but the fire never stands still, so single points differ by about a stop and only the overall level is compared.
- Windows' SDR white asked with DisplayConfigGetDeviceInfo type 11: 228 nits, the same as measured. Takes about 1 s through PowerShell.
- Not checked: a real older monitor without HDR, and an HDR screen other than the 27GL850.

## 2026-12-27 - Default look: Moonlit, painted
- The default theme is midnight blue with silver-blue lines and softer gold (ui/themes.js MOONLIT). The old default stays as "Gilt". The overlay's own colours and the shipped health bar pack's
  "theme" and name plate carry the same values; the pack's pictures are unchanged. The installer's background follows.
- Brush strokes (tools/art/make_strokes.py): buttons and menu bars are one grey picture blended (soft-light) with the theme's colour and masked by its alpha, in a ::before under the words,
  so the words are never masked. Short dabs like the sky's looked like cobbles at button size; long pulls with bristle lines read as paint.
- The trim around windows is a border-image in the default gold; ui/look.js tints it on a canvas for another theme. Scrolling lists carry it on their own border (pseudo-elements would scroll).
- New theme setting "Button look" (plain / brush strokes), plain when a theme does not say: players' own themes look as before.
- Names on the watch bar and the VS screen are gold. Text filled through background-clip needs text-shadow: none, or the inherited outline covers the fill.
- A highlighted control is a brighter blue with gold words and a gold brushed edge, never red; at rest its words are white. Gold plates keep dark words. The in-game rows follow (selected row
  rgb 56,78,138, gold words). Checked by focusing 527 controls over the screens the layout check opens: every highlighted button, tab, menu item and switch row had gold words.
- VS screen: the names sit on a brush stroke above the portraits, so no picture or frame line runs through the letters.
- Checked: layout check at 1280x720 and 1920x1080, VS screen and a stand-in watch view in Edge. Not checked: the overlay's new colours in the real game.

## 2026-12-27 - VS screen: clouds part instead of fire, and a wet floor
- ui/vs-clouds.js replaces vs-fire.js: two painted cloud banks (tools/art/make_vs_clouds.py, the launcher sky's cloud shapes and colours ported to numpy and stroked over), drawn four times on a 2D canvas,
  part over 2.5 s; fighters at 420 / 640 ms, the VS at 1.1 s. The names' burnt edge (vs-char.js) is gone with the fire. A synthesized wind replaces the whoosh there; the challenger banner still burns.
- The mirror is CSS -webkit-box-reflect (Edge has it). Its mask is laid over the element before it is turned over, so the mask picture is upside down: opaque at the bottom.
- Checked in Edge at 1920x1080, 1280x720, 2560x1080 and 1024x768 with eight fighters. The spectators' VS screen gets the floor but keeps its zoom-out.

## 2026-12-27 - In-game menus painted, Conventus Moonlit health bars, one highlight at a time
- Overlay: rows are brush strokes and the panels' trim is a brushed gold line, drawn into the finished pixels (hook/overlay.inc.c ov_finish) after GDI and before the see-through colours are turned
  into alpha. Only square panels, and only when the look asks for it (overlay.json "paint"): other packs' panels stay as they were. Names in the score bar without a pack are gold, not red.
- Health bar pack "Conventus Moonlit" (tools/art/make_moon_bars.py): the Conventus Gilt pictures recoloured and restroked, with the launcher's own moon and clouds. The launcher puts it in the
  list once, not chosen; deleted, it stays away.
- Highlight: body.pad-nav now means "pad or arrow keys steer" and is on from the start; body.pad-used says it is the pad (hints). While the mouse steers, the focus follows it (ui/input-mode.js), so a
  control lit up earlier goes dark. Not in the gallery, where the focused tile is the chosen one, nor while a text field is being typed in. Checked in Edge with real mouse and key events: one control lit at every step.

## 2026-12-27 - Options for a controller, dropdown lists, spectator chat
- Options pages and Fighter lighting per stage are one list (.opt-list): left / right step a dropdown or slider at once (ui/value-edit.js), up / down move on. A held direction repeats (0.38 s, then
  every 0.11 s; a slider every 0.045 s after 1.4 s). Before, the pad had no repeat and a value had to be entered with A. Colours in the theme editor still are, they have a slider beside them.
- A dropdown with data-confirm (Screen: the game restarts) only shows the next choice; A picks it, leaving puts the old one back.
- Dropdown lists are drawn in the page (appearance: base-select, Edge 135+) in the theme's colours. Tested by opening all 25 and picking from them with mouse events at 1024x768, 1280x720, 1366x768,
  1600x900, 1920x1080, 2560x1080 and 2560x1440: all inside the window, no cut-off names. Esc did not close an open list, because the launcher's own keys took it; an open list now keeps its keys.
- Spectator chat: side by side, the score bar moves above the game and the chat started at the window's top edge, under the painted trim. It now keeps 14 px clear, and long words and links wrap.
- Checked with a simulated pad in Edge: down reaches every setting on every tab. Not checked: a real controller, and lists on an Edge older than 135.
- Seen in the real game (Practice, Sophitia against Nightmare, Astral Chaos, render scale 100, HDR off): the painted Practice menu and the Conventus Moonlit bars draw as in the test pictures. Online and after-battle menus were only seen in test pictures.

## 2026-12-27 - The creator's test stage (STG013) loads as a normal stage
- Scene `creation_battle` uses /Game/Stage/STG013. Practice on STG013 (Sophitia against Nightmare) opened, drew and closed normally: a mosaic floor by the sea with broken columns and cliffs.
  It is missing from the launcher's list only because the game has no name for it (main.lua leaves out names that are still an *ID_...*); the bridge and the server already accept the code.
  Not checked: ring edges, a match between two PCs, stage music, the select-screen picture (the game may have none).

## 2026-12-27 - Conventus Moonlit is the default health bar pack
- DEFAULT_PACK is Moonlit, Gilt ships beside it. A new player starts with Moonlit. A player from before keeps the bars that are on (the launcher cannot tell "Gilt because it was the default" from "Gilt by choice")
  and finds Moonlit in the list; a Gilt they deleted is not put back.
- STG013's own files: levels for day, evening and night (STG013_Day / _Eve / _Ngt, each with sky, lighting and water), parts called BattleFloor, Hashira (pillar), Tower, Mountains, Water. No display name anywhere.

## 2026-12-27 - Ruins of the Creators (STG013): a playable stage, its light changes every round
- The creator's test stage is in the stage list under a name of our own (main.lua gives it one, the game has none). Picture, arena shape and the two lighting pictures are ours (tools/art/make_ruins.py).
- Day / evening / night: STG013 lists its Eve and Ngt levels (LevelStreamingKismet, BGBase + BGVFX + Lighting) but has no level script to load them. main.lua sets bShouldBeLoaded on them in the intro
  (hidden) and at each round's start sets bShouldBeVisible on one set, then hides the old one once the new one is visible. Chosen by BattleTickInfo.InputRound: 0 day, 1 evening, 2 night, 3 day...
- Real game, offline match started like a launcher match, Sophitia (idle) against the game's CPU as Nightmare, render scale 100, HDR off: day, evening, night on rounds 1-3, the new light is there when the round is
  announced; the same on all four runs, no errors. The fighter lights follow (TINT has a set of colours for evening and night). 60 fps on the counter in the pictures.
  Not checked: a match between two PCs (both go by the round number, nothing is sent), round 4 and later, a rematch without reloading the stage, HDR.
- Arena shapes come from Content/Battle/stage/STGxxx_Hit.hit: count at 0x2C, that many 64-byte triangles at the file's end (three corners x, y, z + a flag word each, then normal + distance). First flag word c1030030 / a1030030 = open edge
  (a fighter can go over it), the others with height = walls. Checked against the game's own shape pictures (hexagon with two walls, the plain rectangles). STG013: an octagon 19.6 x 18.8 units, walls at the four
  corner columns and along the rock side, the other three sides open.

## 2026-12-27 - Ruins of the Creators: Gairyu Isle's seagulls; overgrown textures (lab, not shipped)
- Gulls: the game's own BP_Seagull (3) and BP_ReservableTargetPoint (3 perches: two sea columns, one rock) plus the flock STG016_Seagull_01, spawned by main.lua. They stand at the arena's front
  edge and fly to the perches when a fighter comes near. Fresh ones each round, hidden at night (Gairyu Isle has none at night either). All of it is in pakchunk0. Looks only.
- LoadAsset needs `BP_Seagull.BP_Seagull`, not `..._C`: that name exists only once the package is loaded. The gull's own RoundStart(round, false) sent them to 0,0,0, so they are spawned anew instead.
- Real game: Practice (fly to the perches, positions read back) and one offline match over 3 rounds (day, evening, night), no errors. Not checked: two PCs, a rematch, how long loading takes.
- "Fatal error" once when closing the game out of Practice, with a lab build of the gulls (owner saw it). Access violation at SoulcaliburVI.exe+f6a1a9, UE4SS and sc6hook not in the frames read: next to the
  crash of 2026-12-20 (+f6a1af), which is older than the gulls. After it 8 closes of Practice, 4 with and 4 without gulls, and 4 more with the final or near-final gulls: no crash. Cause still not found.
- Textures: 8 of the stage's sets repainted from the player's own game files (moss in six colours, cracks, ivy placed by the models' shapes; floor 2048, towers 4096). Tested as a plain pak in ~mods, removed after.
  They hold parts of the game's pictures, so they cannot be shipped or committed as they are.

## 2026-12-27 - Ruins of the Creators overgrown, as a download without the game's pictures
- New kind of ground pack (.sc6ground format 2, bridge/src/groundlayers.js): per texture two parts of our own, finished = game picture * mul + add. The launcher takes the picture from the player's
  game files (top size is in the .ubulk), scales it up, lays ours on, writes DXT1 / DXT5 / BC5 with all sizes. The pak then is a normal format 1 pak, so the rebuild after a game update is unchanged.
- The moss no longer follows the carvings in the game's pictures (that would have put their outlines into our file); where it grows comes from noise and the shape of the models.
- 24 textures: 51 MB to download, 111 MB on the drive, built in 17 s, longest pause 0.11 s. Real game: Practice and 3 rounds, looks like the lab version, 59-60 fps on the counter.
- The list calls it "ground-layers": launchers up to 0.3.18 do not know that type and leave it out. As "ground" it would have stopped their whole ground download with an error.
- Not checked: the download from the release page itself (nothing uploaded), switching it on and off in the launcher, HDR.

## 2026-12-27 - Ring outs on Ruins of the Creators, left and right side
- Why there were none: every side of STG013_Hit.hit is type 300003c1 (nobody passes, launched or not). Stages with ring outs use 300003a1 there, and a plane of type 300003a0 0.5 below the floor (300003c0 further down).
- bridge/src/ringedge.js reads the file from the player's own game, turns the 12 triangles beside the starting spots into 300003a1 and STG013's low plane (300003c0 at -3) into 300003a0 at -0.5, and writes it as
  STG013_Open.hit into ~mods/zzz_ConventusRingEdge_P.pak before a game start (0.7 s, once per game version). The result must have one known sha256. The stairs side (STG013_Step at 5, -1265) and the rocks stay closed.
- Which file a fight loads is in the asset SP_013 (LuxStageAssetPaths, RawAssets[1].Path). main.lua loads it on the main menu, has the DLL keep it in memory (sc6hook_keep, root flag), and sets the path: the game's own
  in every Creation* scene, ours elsewhere. The game's own file is never replaced.
- Online: the fight reads this file, so both need it. The launcher says ruins: true in cs.lock only when the running game reported the open file (sc6probe_edge.txt); the server draws another stage unless both did.
- Real game, Nightmare against a standing Sophitia. Practice: running into the edge stops at 926 cm; stop, then down-forward + B at the edge: over it, RING OUT, 2 of 2 in one run (the same move on STG010, a stage with ring outs,
  as a control). Weak hits and moves out of a run do not send anybody over on either stage. Mock Battle in Character Creation: log says STG013_Hit.hit, launched at the edge the dummy comes down inside it.
- Not checked: the left side in the game (same data, mirrored), an online match on this stage, a rematch, Practice after Character Creation in one session.

## 2026-12-27 - Fighter lighting: the right picture follows the sliders
- Per stage four pictures of one frozen moment, from the game: its own look, fighter lights 0, that with stage light 200 %, fighter lights in the stage's colors. ui/stage-light.js mixes them as light
  (gamma 2.2): dark + fighters * (lit - dark) + (stage - 1) * (sun - dark). Astral Chaos has dark and sun twice, since its color switch is Firelight, which changes the stage as well.
- Checked against a real picture at 50 % / 130 % / colors on: Snow-Capped Showdown differs by 4.8 of 255 on average (own look against that setting: 15.5). An approximation: the game's exposure and glow are not linear.
- Taken in Practice, HUD off, game paused, skeletons frozen (bPauseAnims + bNoSkeletonUpdate; the pause alone lets hair, cloth and the idle pose move). Some stages' cameras still drift a few pixels (Astral Chaos up to 32):
  the pictures are laid over each other by their matching points.
- The overlay's d-pad cross: a see-through arm over the overlay's key colour shows that colour (magenta). Its arms are drawn on solid dark instead.

## 2026-12-27 - Crash: Gairyu Isle after Ruins of the Creators in one session (fixed)
- "Missing Dependency, request for BP_ReservableTargetPoint_C but it hasn't been created yet" (AsyncLoading.cpp 3013). Every time Gairyu Isle loaded after Ruins of the Creators: main.lua had loaded Gairyu Isle's gulls there.
  Most likely the game drops such objects after the stage but still counts their packages as loaded. Never in a release: the gulls are newer than 0.3.18-alpha.
- Fix: the two gull classes and the flock stay loaded until the game closes (keepLoaded in main.lua, sc6hook_keep in the DLL). If the DLL cannot do that, no gulls are loaded.
- Real game, one session each: Ruins, Gairyu = crash before the fix; Ruins, Gairyu, Ruins, Gairyu and Gairyu, Ruins, Gairyu = fine after it. Rule: whatever the mod loads from another stage has to be kept.

## 2026-12-27 - The menus over the game take the launcher's keys
- W A S D move, K / L pages, Enter select, Backspace or Esc back (pm_menu_key in practice.inc.c); the arrows, Q and E do nothing there, as in the launcher. Tab still opens the Practice menu. Backspace also leaves fullscreen when spectating.
- Checked with test_practice and a drawn picture of the prompts, not with a keyboard in the game.

## 2026-12-27 - Keyboard: everything under the left hand
- Launcher and the menus over the game: W A S D move, Q / E tabs (pages), Z / C sections or lobby windows, Space select, Tab back. Replaces K / L, < / > and Backspace of earlier the same day; Enter and Esc still work.
- In a text field the keys type: up / down or Tab leave it, Esc goes back. Tab held down goes back one step only. Tab opens the Practice menu when it is closed, and switches side by side / fullscreen when spectating.
- Checked with real key events in a test launcher (menus, Options tabs and sections, a window, a switch, the fighter grid, lobby windows, typing), and test_practice for the menus over the game; not with a keyboard in the game.

## 2026-12-27 - Closing screen, new menu music, menus fade in
- Menu music: `405_Gallery_BGM_SoulCalibur2` for owners of DLC5 (874343), then the Soul Edge track (DLC3), then the main menu theme (dlc.js musicTrack). Closing screen: `410_Gallery_BGM_SoulCalibur2`, same DLC; without it the menu track plays on and fades out. Both are read on the player's PC. Each gallery file holds two different recordings of one track; the game calls them (1) and (2), and the launcher plays (1), the first in the file.
- Exit: the page shows ui/goodbye.js (random fighters, one after another: each plays once and fades into the next over 0.5 s; a shuffled list in localStorage lasts over many exits, so all 29 come before one comes again) and sends `quit` with `hold` 4000. The bridge closes the game, waits for both, sends `bye`, and closes the window after the 1 s fade of picture and music.
- The 29 clips (ui/goodbye) are our own recordings of the looping time-up poses with the scenery hidden, cut out: the empty space is 0-1 of 255 and even black cloth is above that, so all of it is body, except where brightness fades gently into the empty space (a glow), which becomes see-through light. An earlier way (bloom fitted and taken off, dark smooth parts keyed by brightness) made legs and hair see-through for single frames. Edges are steadied along the optical flow, the camera's own drift is taken out where there was some. The recorder missed 1-4 % of the frames: cut in real time (fps=60), not by counting frames, or the pose starts late and runs into the next. VP9 with alpha.
- The fighters stand in the scene's moonlight by an SVG filter (index.html #moonlight): a curve per channel, not a plain factor, which washed out the contrast. Inferno is fire and has none.
- Spoken line on Exit: cue CHR_030_080_D_20_V064 (DLC/04, E_VO_SV_030_080.acb, English, 3.7 s), decoded on the player's PC, once, for owners of DLC4 (874340) only, over the closing track that fades in over 2.5 s.
- Launcher screens, tabs and popups fade in over 0.22 s, the menus over the game over 0.18 s (ov_fade). The health bars do not fade: a fight starts under them.
- Fighters stand on their feet (goodbye.js FEET), since a spear's tip can hang lower than they do.
- Checked in a test launcher in a real Edge window (126-135 fps, clips fade into each other) and with test_overlay_safety; not yet in the game. Old failures, not from this: test_overlay_safety "score bar" and test_perf line 76 still expect the square frame from before the painted trim.

## 2026-12-27 - Customized Nightmare's cramped claw (game bug; fix as a separate pak, not part of Conventus)
- Cause: default Nightmare uses his own skeleton (`r_all_011.nmd`; right thumb, index and middle finger bones 0.18 long). Every customized male
  fighter starts from `c_nude_001_m.nmd` (0.053-0.069). The game sorts a customized fighter's bone files by path (exe RVA 0x439250): shared body,
  03_Face, 01_Nude, others, 19_Regular; a bone that is already there stays, so the claw's own bones (`inner_r011_m_H_Chest.nmd`) are ignored.
- Fix (`zzz_NightmareClawFix_P.pak`, 39 KB): a copy of the shared body with the claw's 10 right-hand bones, named so that its path contains
  `c_nude_001_m.nmd` (sorted into the first group), used only by `r_011_CreationInner` and `r_111_CreationInner`.
- Real game, Practice, distance between the finger bones in cm (thumb / index / middle): default 16.1 / 16.1 / 16.1; saved copy 4.7 / 5.4 / 6.2;
  saved copy with the pak 16.1 / 16.1 / 16.1, both costume colours. Other fighters' hands unchanged. Not tested: online, and the customizer's own screen.
- Now part of Conventus too (bridge/src/clawfix.js): made on the player's PC before a game start as `~mods/zzz_ConventusClaw_P.pak`, only when the result has the known sha256; same bytes as the tested pak.
- Hit data (`atkhit`, `bodyhit`, `yararehit` 011) names main body bones and the weapon only, no finger bones. Two-launcher casual match with the saved Nightmare on both sides (A = real game,
  B = simulated PC): both built ok, 9474 frames, same winner on both. PASS. Two real games against each other, or only one side with the fix: not tested.

## 2026-12-27 - Crash: Edit in the character creator after a match (fixed)
- Pressing Edit on a saved fighter crashed the game (UE4SS.dll+2be607, reading 0x18), 3 of 3 times with the last match's override.txt still in the mod folder. Edit makes a LuxBattlePlayerSetup, which main.lua took for a
  match being loaded, so its loading-time override started to work on the shared LuxBattleSetup.
- Fix: that override stands down while a scene named Creation* is current. Same press after it: the editor opens, no crash (1 run). Not checked: the Mock Battle.

## 2026-12-27 - The character creator's menus in the launcher's look
- Its menus are all made of about 47 small shared pictures (UI/MenuElement/{Panels,Fundamentals,MenuWindow}); replacing those re-dresses every page, while the game keeps running the menus, lists, saving and locks. Our own
  pictures (tools/art/make_creator_ui.py, nothing from the game in them) go through the health bar pak builder: bridge/src/creatorui.js, `~mods/zzz_ConventusCreator_P.pak`, 20 MB, made before a game start.
- Seen in the real game: created characters, its Edit menu, home, weapon / style, equipment list and grid, colours. Not looked at: photo, stickers, comments, name entry, Mock Battle. The same pictures also dress other game menus (such as the move list): not looked at.
- Text colours, fonts and the button prompts are still the game's.

## 2026-12-27 - Character creator: the main menu's lettering, rows and prompts; stickers, comments, sharing and licenses out
- main.lua (block at the end, only while a Creation* scene is current): headings in Cinzel Decorative, other text in the game's serif (Font_00, the one the launcher shows), white, gold when lit; titles gold with a dark shadow. Cinzel
  has no way into the game by itself: our pak puts it in the place of the engine's RobotoTiny, which this game never shows. Texts with letters outside the western set keep the game's serif.
- The prompts are textures (UI/Resource/UIImageTag/Win64/image_tag_*): drawn from the launcher's own icons and put in the same pak. They show in every game menu that has prompts.
- window_normal (the Mock Battle's pause menu) is a linear picture: painted normally it comes out much too bright.
- Taken out: battle comments (home entry 4) and stickers (DecorMenuTab_2) are hidden; the light still stops on a hidden entry, so the script presses the same direction once more (the key just used, or LB / RB for a pad).
  Share Over Network and Player Licenses: prompts hidden, and while the list of created characters is open the DLL keeps Y and Start from the game, and every key but the ones for moving, select, back and tabs.
- The game's own keys, found by pressing them: H or Enter select, J or Backspace back, K / L tabs, Tab = Start.
- Mock Battle: its name plates showed the last Conventus match's fighters (override.txt); fixed, they show the game's own names.
- Seen in the real game: created characters, Edit, home, weapon / style, body, equipment list and grid, colours with the picker, picture page, submenu, Mock Battle and its two first pause pages; by pad and by keyboard.
  Not looked at: name entry, a new character from an empty slot, the move list and other game menus with the same pictures, other languages.

## 2026-12-27 - Character creator: the list of created characters as two cards; crash on leaving fixed
- The list and the details are two separate cards with the launcher's own window trim (ui/stroke-frame.webp cut in nine, as style.css does). The name is the card's heading, each label and its value share a line (longer texts shrink
  to 75 %, below that they keep the game's two lines). The open tab is lit paint with gold letters; empty slots are night blue. The game makes a new window each time the list opens, so the places are set again then.
- Crash: leaving the creator after an Edit, with an override.txt of an earlier match in the mod folder (UE4SS.dll+2be607 reading 0x18, the same place as the Edit crash). The override stood down inside the creator only; the setups Edit
  had made still counted as "a match is being picked", so at the main menu it put the old match's fighters on an empty LuxBattleSetup. Fix: that count goes back to 0 when the creator is left.
- Real game: 1 crash before the fix; after it 2 exits after an Edit without one, and in one of them Practice started afterwards with the right two fighters.

## 2026-12-27 - Crash: a wall hit on Ruins of the Creators (fixed before 0.3.19)
- Two-launcher casual match, third rematch, round 3: access violation in the game's own code, SoulcaliburVI.exe+0x429327, read from 0x398. A key press at that moment had nothing to do with it.
- 0x4291a0 is LuxBattleStageActorManager's handler for a hit against a wall. It goes through StageActorList (+0x388) without a check for empty entries (BarrierActorList and BreakableWallActorList are checked).
- BP_Seagull is a LuxStageActorBase. The game collects those actors at every round start; the mod then destroyed the gulls and spawned new ones, and the engine's next clean-up emptied three places of the list.
  Seen in the real game before the fix: `EMPTY, EMPTY, EMPTY` from round 2-3 on, also in a first match.
- Fix (main.lua, putOut): the new gulls are written into the old ones' places first, then the old ones are destroyed; one that cannot be replaced is only hidden.
- Real game after the fix: five matches on the stage in one session (4 rematches), clean-up forced every 12 s, no empty place in any of the manager's lists, then a stage change; no crash.
- Rule: never destroy an actor of a game class that registers itself (LuxStageActorBase) without taking it out of the manager's lists.

## 2026-12-27 - The fight timer: sharp and big (0.3.19)
- `CockpitBase_C` draws the timer with `timer_two_digits` (left -29) and `timer_one_digit` (left -4), each 32 x 42 at top 129 round the middle, and
  `timer_infinity` 50 x 30. `M_TimeCount` cuts the strip by proportion, so a 960 x 126 strip works: `growTexture` makes room in the package.
- Conventus Moonlit: new digits from the launcher's own letters (the old 4 and 8 had lines where the font's strokes cross), a thin dark edge, and
  `timerScale` 1.55 in bars.json; the launcher writes `sc6probe_timer.txt`, main.lua enlarges the digits and sets them side by side.
- Seen in the real game at 2560 x 1440: Practice (endless sign) and a casual match, rounds 1 and 2, digits 0 1 2 4 5 6 8 9.

## 2026-12-28 - Character creator offline; its colours calmer; created fighters' pictures no longer dark
- While a Creation* scene is up the game's own network calls (connect, send, getaddrinfo, gethostbyname, HttpSendRequestW in its import table) are refused for every address outside this PC (hook/netoff.inc.c, kept alive by
  main.lua every 80 ms, over 3 s after the last call). Before this only the Y / Start buttons of the list were held back. Seen in the real game: opening the creator made three send calls, all refused; the list, its two tabs and
  the slot menu work. Not tried: the sharing page itself, making a new fighter while offline. The mod's, Steam's and the launcher's connections are in other modules and not touched.
- The pictures of created fighters (creations/<i>.thumb) are linear light; the launcher showed them unconverted. Now sRGB in tiles, VS picture and the small one the opponent gets.
- Creator look: names of values pale blue, the open tab a plain darker blue without the gold frame, main menu rows darker at rest. Gold: page title, frames, the highlighted item.
- Launcher: the menu music gives way in both watch views too (it only knew the window state "show"); an "unknown" answer of a server is told as a version mismatch with what to do; the main button and the chosen tab are blue at rest.
  Not checked in a real watched fight: the music.

## 2026-12-28 - Practice: the game's move list, lessons and controls in our look; long stage names in full
- The move list's window is two pictures (DLC/13/UI/texture/UI_CL_Icon/CL_Controller_Frame and CL_List_Frame, 851 high; the older 804 high ones of the same name under MenuWindow are not shown and are left alone). Ours: two cards with
  the launcher's trim. The creator's lettering code now also runs while one of these lists is open in Practice (only texts of Lux* widgets, so the training info stays as it is). Seen in the real game: move list, two of its pages, by
  keyboard. Not looked at with the new lettering: Combat lessons, Controls.
- Practice menu: the open page is white (gold is the lit row's); a long value may reach left as far as its label.

## 2026-12-28 - Stage lighting pictures retaken: fighters no longer doubled
- The launcher mixes each preview from three shots (dark, sun, tint). In the old set the fighters stood up to 4 px (at 880 wide) apart between them, which looked like motion blur; each single shot was sharp. The game was paused, but
  the pose still shifts once, shortly after the pause, when the lights are first switched; Nightmare can also flip between a few poses. So: pause, go through all the light settings once, then shoot, and repeat each shot until both fighters match
  the first one (optical flow, up to 25 tries). Dark against tint reads 1-2.6 px on the darkest stages from the light alone; those were judged by eye.
- Lining the old shots up with optical flow was tried first: bodies fine, sword edges wavy. Not used.

## 2026-12-28 - Practice: Combat lessons and Controls seen in our lettering
- Both looked at in the real game. The lesson names were too long for the wider lettering; a render scale does not help (the text is cut before it is scaled), so the list's font size follows its longest name, one size for the whole list.

## 2026-12-28 - Character Creation stands in the ruins by night
- The Creation level lists STG013's Day, Eve and Ngt sets (BGBase + Lighting), all loaded, only Day visible, plus ChromaKey and CreationPhotoLight. main.lua shows Ngt, then hides Day, and gives the night's three fighter lights
  (CharaLight1-3, channel 1) the day's intensity and colour, so skin and costume colours stay readable. If the game shows Eve or ChromaKey itself, Ngt is hidden.
- Real game: slot list, home, Take Picture with a pose list and its preview, another character, Mock Battle (its own scene, stays on day). No errors. Not checked: saving a new picture, coming back from Mock Battle, the plain backdrop.

## 2026-12-28: leaving Character Creation, and the game's loading icon

- Owner's test of 0.3.20-alpha: the game's loading screen showed before the launcher came back from Character Creation.
  Cause: the bridge waited for the scene name to change, which happens after the loading screen (log: ChangeScene("mainmenu")
  at 12:45:24.58, new scene at 12:45:26.13). Now the DLL's ChangeScene detour writes `sc6hook_creator_left.txt` when the
  creator's scene asks for the main menu, and the bridge's fast watch hides the game on it. A note from an earlier visit is
  removed when the creator opens. Mock Battle goes to another scene and is not affected.
- Real game: ChangeScene 12:53:04.77, window hidden 12:53:05.44, main menu 12:53:07.08. Seen from the log, not filmed.
- The game's loading icon (a clock, `Common/Loading/texture/UI_LD_*`) is our compass: rings on the dial, the star on the hand
  the game turns; the other hands and the small dial are empty. Made by `tools/art/make_creator_ui.py`, in the creator's pak.
  Seen turning in the real game while a Mock Battle loads.
