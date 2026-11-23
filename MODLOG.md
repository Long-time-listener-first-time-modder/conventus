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
