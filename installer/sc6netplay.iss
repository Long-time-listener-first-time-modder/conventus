; SPDX-License-Identifier: MIT
; SC6 Netplay pre-alpha installer (pre-alpha installer design 2026-11-26). Built by installer\build.ps1:
;   ISCC /DAppVersion=<v> /DStage=<installer\out\stage> /O<out> sc6netplay.iss
; Installs the launcher to %LOCALAPPDATA%\SC6Netplay\app and UE4SS + the mod into the game's Binaries\Win64.
; Every game-folder file it would replace is backed up first and restored on uninstall.
#ifndef AppVersion
  #define AppVersion "0.0.0-dev"
#endif
#ifndef Stage
  #define Stage "out\stage"
#endif
#define DwmapiSize FileSize(Stage + "\game\dwmapi.dll")

[Setup]
AppId={{6C3E2B1A-5A0D-4C8E-9B1E-3C6E7A1D0F42}
AppName=Conventus
AppVersion={#AppVersion}
AppPublisher=Conventus (community, pre-alpha)
DefaultDirName={localappdata}\SC6Netplay
DisableDirPage=yes
; the welcome page shows the crimson-moon side art first (Inno hides it by default)
DisableWelcomePage=no
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputBaseFilename=Conventus-Setup-{#AppVersion}
SetupIconFile=conventus.ico
; the launcher's look: own artwork (installer\make_wizard_art.py), crimson moon, gold-outlined white lettering
WizardImageFile=wizard.bmp,wizard-192.bmp,wizard-246.bmp,wizard-328.bmp
WizardSmallImageFile=wizard-small.bmp,wizard-small-64.bmp,wizard-small-83.bmp,wizard-small-110.bmp
Compression=lzma2/max
SolidCompression=yes
; forced dark style tinted to the launcher's night-blue panels (ui/themes.js MOONLIT); headings gold in [Code] ThemeWizard
WizardStyle=modern dark
WizardBackColor=#0a1129
WizardImageBackColor=#0a1129
UninstallDisplayName=Conventus (pre-alpha)
UninstallDisplayIcon={app}\app\Conventus.ico
CloseApplications=no

[Tasks]
Name: "steamlib"; Description: "Add to my Steam library as ""SOULCALIBUR VI: Conventus Mod"" (sits right under the game)"

[Files]
Source: "{#Stage}\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Stage}\game\*"; DestDir: "{code:GameDir}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
; the icon is a file of its own: Conventus.exe stays the same file in every release (starter.sha256)
Name: "{autoprograms}\Conventus"; Filename: "{app}\app\Conventus.exe"; WorkingDir: "{app}\app"; IconFilename: "{app}\app\Conventus.ico"
Name: "{autodesktop}\Conventus"; Filename: "{app}\app\Conventus.exe"; WorkingDir: "{app}\app"; IconFilename: "{app}\app\Conventus.ico"

[Run]
Filename: "{app}\app\Conventus.exe"; Description: "Start Conventus"; Flags: postinstall nowait skipifsilent

[InstallDelete]
; builds before the rename (SC6 Netplay): old shortcuts and starter
Type: files; Name: "{autoprograms}\SC6 Netplay.lnk"
Type: files; Name: "{autodesktop}\SC6 Netplay.lnk"
Type: files; Name: "{app}\app\SC6Netplay.exe"

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\logs"
Type: filesandordirs; Name: "{app}\launcher"
; downloaded packs on their way in, and their pictures (bridge/src/downloads-agent.js); installed themes and health bars stay
Type: filesandordirs; Name: "{app}\downloads"
Type: files; Name: "{app}\gamedir.txt"

[Code]
var
  GamePage: TInputDirWizardPage;
  FirstRunPage: TWizardPage;
  FirstRunStatus: TNewStaticText;
  Warnings: String;
  UninstGameDir: String;

const
  DISPLAY = 'SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}';

function SizeOf64(f: String): Int64;
var h: Int64;
begin
  if not FileSize64(f, h) then h := -1;
  Result := h;
end;

function BackupDir(): String;
begin
  Result := ExpandConstant('{localappdata}\SC6Netplay\backup');
end;

function SteamGameDir(): String;
var steam, vdf, lib, cand: String; lines: TArrayOfString; i, p, q: Integer;
begin
  Result := '';
  if not RegQueryStringValue(HKCU, 'Software\Valve\Steam', 'SteamPath', steam) then exit;
  StringChangeEx(steam, '/', '\', True);
  vdf := '"path" "' + steam + '"' + #10;
  if LoadStringsFromFile(steam + '\steamapps\libraryfolders.vdf', lines) then
    for i := 0 to GetArrayLength(lines) - 1 do vdf := vdf + lines[i] + #10;
  p := Pos('"path"', vdf);
  while p > 0 do begin
    vdf := Copy(vdf, p + 6, Length(vdf));
    p := Pos('"', vdf); vdf := Copy(vdf, p + 1, Length(vdf));
    q := Pos('"', vdf); lib := Copy(vdf, 1, q - 1); vdf := Copy(vdf, q + 1, Length(vdf));
    StringChangeEx(lib, '\\', '\', True);
    cand := lib + '\steamapps\common\SoulcaliburVI\SoulcaliburVI\Binaries\Win64';
    if FileExists(lib + '\steamapps\appmanifest_544750.acf') and FileExists(cand + '\SoulcaliburVI.exe') then begin
      Result := cand; exit;
    end;
    p := Pos('"path"', vdf);
  end;
end;

{ the game folder: from the wizard page while installing, from gamedir.txt (UTF-8) when uninstalling }
function GameDir(Param: String): String;
var lines: TArrayOfString;
begin
  Result := '';
  if GamePage <> nil then Result := GamePage.Values[0]
  else if LoadStringsFromFile(ExpandConstant('{app}\gamedir.txt'), lines) and (GetArrayLength(lines) > 0) then Result := lines[0];
  Result := Trim(Result);
end;

function ProcessRunning(wql: String): Boolean;
var loc, svc, res: Variant;
begin
  Result := False;
  try
    loc := CreateOleObject('WbemScripting.SWbemLocator');
    svc := loc.ConnectServer('.', 'root\CIMV2');
    res := svc.ExecQuery(wql);
    Result := res.Count > 0;
  except
  end;
end;

function GameRunning(): Boolean;
begin
  Result := ProcessRunning('SELECT ProcessId FROM Win32_Process WHERE Name = ''SoulcaliburVI.exe''');
end;

function LauncherRunning(): Boolean;
begin
  Result := ProcessRunning('SELECT ProcessId FROM Win32_Process WHERE Name = ''node.exe'' AND ExecutablePath LIKE ''%SC6Netplay%app%node%''');
end;

{ a Chromium browser shows the launcher in its own window: the same list as bridge/src/appwindow.js }
function InBrowserFolders(exe: String): Boolean;
begin
  Result := FileExists(ExpandConstant('{commonpf32}\') + exe) or FileExists(ExpandConstant('{localappdata}\') + exe) or
    (IsWin64 and FileExists(ExpandConstant('{commonpf64}\') + exe));
end;

function AppWindowBrowser(): Boolean;
begin
  Result := InBrowserFolders('Microsoft\Edge\Application\msedge.exe') or InBrowserFolders('Google\Chrome\Application\chrome.exe') or
    InBrowserFolders('BraveSoftware\Brave-Browser\Application\brave.exe') or InBrowserFolders('Vivaldi\Application\vivaldi.exe') or
    InBrowserFolders('Chromium\Application\chrome.exe');
end;

procedure CheckSystem();
var keys: TArrayOfString; i: Integer; desc: String; v: Cardinal;
begin
  Warnings := '';
  if not AppWindowBrowser() then
    Warnings := Warnings + '- Edge, Chrome, Brave, Vivaldi or Chromium was not found. The launcher will open as a tab in your default browser (F11 for full screen). With one of them it gets its own full-screen window.' + #13#10;
  if RegGetSubkeyNames(HKLM, DISPLAY, keys) then
    for i := 0 to GetArrayLength(keys) - 1 do
      if RegQueryStringValue(HKLM, DISPLAY + '\' + keys[i], 'DriverDesc', desc) and (Pos('VIRTUAL', Uppercase(desc)) > 0) then
        Warnings := Warnings + '- A virtual display adapter is installed (' + desc + '). It can make the launcher draw without the graphics card (choppy background). Streaming tools add these.' + #13#10;
  if RegQueryDWordValue(HKLM, 'SOFTWARE\Policies\Microsoft\Edge', 'HardwareAccelerationModeEnabled', v) and (v = 0) then
    Warnings := Warnings + '- A Windows policy turns off hardware acceleration for Microsoft Edge (often left by "debloat" tools). The launcher window will be choppy.' + #13#10;
  if RegQueryDWordValue(HKLM, 'SOFTWARE\Policies\Google\Chrome', 'HardwareAccelerationModeEnabled', v) and (v = 0) then
    Warnings := Warnings + '- A Windows policy turns off hardware acceleration for Google Chrome.' + #13#10;
end;

{ SOULCALIBUR VI writes SaveGames\<id>\GAME.sav once it has reached its main menu: before that, its first-start screens
  (which the player must go through and accept themselves) would block the launcher's first match }
function GameSaveExists(): Boolean;
var r: TFindRec; base: String;
begin
  Result := False;
  base := AddBackslash(ExpandConstant('{param:SAVEGAMES|{localappdata}\SoulcaliburVI\Saved\SaveGames}'));   { /SAVEGAMES=<dir>: tests }
  if FindFirst(base + '*', r) then
    try
      repeat
        if (r.Name <> '.') and (r.Name <> '..') and FileExists(base + r.Name + '\GAME.sav') then begin Result := True; break; end;
      until not FindNext(r);
    finally
      FindClose(r);
    end;
end;

procedure UpdateFirstRunStatus();
begin
  if GameSaveExists() then
    FirstRunStatus.Caption := 'Found: the game has reached its main menu on this PC. Close the game, then press Next.'
  else
    FirstRunStatus.Caption := 'Not found yet. Start the game, reach the main menu, quit, then press Check again.';
end;

procedure StartGameClick(Sender: TObject);
var rc: Integer;
begin
  ShellExec('open', 'steam://rungameid/544750', '', '', SW_SHOWNORMAL, ewNoWait, rc);
end;

procedure CheckAgainClick(Sender: TObject);
begin
  UpdateFirstRunStatus();
end;

procedure CreateFirstRunPage();
var body: TNewStaticText; b: TNewButton;
begin
  FirstRunPage := CreateCustomPage(GamePage.ID, 'Start the game once first', 'SOULCALIBUR VI has not reached its main menu on this PC yet.');
  body := TNewStaticText.Create(FirstRunPage);
  body.Parent := FirstRunPage.Surface; body.WordWrap := True; body.Width := FirstRunPage.SurfaceWidth;
  body.Caption := 'Conventus starts matches from the game''s main menu. A new install first shows the game''s own start screens (terms, settings), which you must go through yourself.' + #13#10#13#10 +
    '1. Press Start the game (it opens through Steam).' + #13#10 +
    '2. Go through the start screens until you reach the main menu.' + #13#10 +
    '3. Quit the game, then press Check again.';
  b := TNewButton.Create(FirstRunPage);
  b.Parent := FirstRunPage.Surface; b.Caption := 'Start the game'; b.Top := body.Top + body.Height + ScaleY(16);
  b.Width := ScaleX(140); b.Height := ScaleY(26); b.OnClick := @StartGameClick;
  b := TNewButton.Create(FirstRunPage);
  b.Parent := FirstRunPage.Surface; b.Caption := 'Check again'; b.Top := body.Top + body.Height + ScaleY(16);
  b.Left := ScaleX(152); b.Width := ScaleX(140); b.Height := ScaleY(26); b.OnClick := @CheckAgainClick;
  FirstRunStatus := TNewStaticText.Create(FirstRunPage);
  FirstRunStatus.Parent := FirstRunPage.Surface; FirstRunStatus.WordWrap := True; FirstRunStatus.Width := FirstRunPage.SurfaceWidth;
  FirstRunStatus.Top := b.Top + b.Height + ScaleY(16); FirstRunStatus.Font.Style := [fsBold];
end;

{ the launcher's colours (ui/style.css): the dark style paints lacquer backgrounds and dark controls; these labels drop
  the style's font colour (seFont) so they can take gilt headings, vellum body text and dim vellum descriptions }
procedure Tint(c: TControl; colour: String; bold: Boolean);
begin
  c.StyleElements := c.StyleElements - [seFont];
  if c is TNewStaticText then begin
    TNewStaticText(c).Font.Color := StrToColor(colour);
    if bold then TNewStaticText(c).Font.Style := [fsBold];
  end;
end;

procedure TintTexts(c: TControl);
var i: Integer;
begin
  if c is TNewStaticText then Tint(c, '#ece3cc', False);
  if c is TWinControl then
    for i := 0 to TWinControl(c).ControlCount - 1 do TintTexts(TWinControl(c).Controls[i]);
end;

procedure ThemeWizard();
begin
  TintTexts(WizardForm.InnerNotebook);
  TintTexts(WizardForm.OuterNotebook);
  Tint(WizardForm.PageNameLabel, '#e6c36f', True);
  Tint(WizardForm.PageDescriptionLabel, '#a99f88', False);
  Tint(WizardForm.WelcomeLabel1, '#e6c36f', True);
  Tint(WizardForm.FinishedHeadingLabel, '#e6c36f', True);
  Tint(FirstRunStatus, '#e6c36f', True);
end;

procedure InitializeWizard();
begin
  GamePage := CreateInputDirPage(wpWelcome, 'SOULCALIBUR VI', 'Where is the game installed?',
    'Setup puts the mod loader (UE4SS) and the Conventus mod next to SoulcaliburVI.exe. Any file it replaces is backed up and put back when you uninstall.',
    False, '');
  GamePage.Add('Folder that contains SoulcaliburVI.exe:');
  GamePage.Values[0] := SteamGameDir();
  CreateFirstRunPage();
  CheckSystem();
  ThemeWizard();
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = FirstRunPage.ID) and GameSaveExists();
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = FirstRunPage.ID then UpdateFirstRunStatus();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var dir: String;
begin
  Result := True;
  if CurPageID = GamePage.ID then begin
    dir := GamePage.Values[0];
    if not FileExists(dir + '\SoulcaliburVI.exe') then begin
      SuppressibleMsgBox('SoulcaliburVI.exe is not in this folder. Pick ...\SoulcaliburVI\SoulcaliburVI\Binaries\Win64.', mbError, MB_OK, IDOK);
      Result := False; exit;
    end;
    if not SaveStringToFile(dir + '\sc6netplay_write_test.tmp', 'x', False) then begin
      SuppressibleMsgBox('Setup cannot write to the game folder. Close setup, then run it again with "Run as administrator".', mbError, MB_OK, IDOK);
      Result := False; exit;
    end;
    DeleteFile(dir + '\sc6netplay_write_test.tmp');
    while GameRunning() do
      if SuppressibleMsgBox('SOULCALIBUR VI is running. Close the game, then press OK.', mbInformation, MB_OKCANCEL, IDCANCEL) = IDCANCEL then begin Result := False; exit; end;
    { an existing mod loader that is not an earlier SC6 Netplay install: ask before replacing it }
    { /REPLACEUE4SS=1 answers yes without asking (unattended tests); a silent install otherwise answers no }
    if not DirExists(BackupDir() + '\game') and (ExpandConstant('{param:REPLACEUE4SS|0}') <> '1') then
      if FileExists(dir + '\ue4ss\UE4SS.dll') or (FileExists(dir + '\dwmapi.dll') and (SizeOf64(dir + '\dwmapi.dll') <> {#DwmapiSize})) then
        if SuppressibleMsgBox('A mod loader (UE4SS / dwmapi.dll) is already installed in the game folder, maybe with other mods.' + #13#10#13#10 +
                  'Setup replaces the loader, its settings and its mod list, and adds Conventus. Your other UE4SS mods stay switched off while Conventus is installed.' + #13#10#13#10 +
                  'All your files are backed up and put back when you uninstall Conventus. Continue?', mbConfirmation, MB_YESNO, IDNO) = IDNO then begin Result := False; exit; end;
    if Warnings <> '' then
      SuppressibleMsgBox('Setup will continue, but please note:' + #13#10#13#10 + Warnings, mbInformation, MB_OK, IDOK);
  end;
  if CurPageID = FirstRunPage.ID then begin
    if not GameSaveExists() then
      if SuppressibleMsgBox('The game has not reached its main menu on this PC yet, so your first Conventus match may not start.' + #13#10#13#10 +
                'Install anyway?', mbConfirmation, MB_YESNO, IDYES) = IDNO then begin Result := False; exit; end;
    while GameRunning() do
      if SuppressibleMsgBox('SOULCALIBUR VI is running. Close the game, then press OK.', mbInformation, MB_OKCANCEL, IDCANCEL) = IDCANCEL then begin Result := False; exit; end;
  end;
end;

{ before any file is copied: remember the game folder (UTF-8) and back up what we will replace; a failed backup stops setup }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var dir, bk: String; rc: Integer; lines: TArrayOfString;
begin
  Result := '';
  dir := GameDir('');
  ForceDirectories(ExpandConstant('{app}'));
  SetArrayLength(lines, 1); lines[0] := dir;
  if not SaveStringsToUTF8File(ExpandConstant('{app}\gamedir.txt'), lines, False) then begin Result := 'Could not write ' + ExpandConstant('{app}\gamedir.txt'); exit; end;
  bk := BackupDir() + '\game';
  if DirExists(bk) then exit;   { an upgrade: keep the original (pre-SC6 Netplay) backup }
  ForceDirectories(bk);
  if FileExists(dir + '\dwmapi.dll') then
    if not FileCopy(dir + '\dwmapi.dll', bk + '\dwmapi.dll', False) then begin Result := 'Could not back up dwmapi.dll'; DelTree(bk, True, True, True); exit; end;
  if DirExists(dir + '\ue4ss') then begin
    if not Exec(ExpandConstant('{sys}\robocopy.exe'), '"' + dir + '\ue4ss" "' + bk + '\ue4ss" /E /NFL /NDL /NJH /NJS /NP', '', SW_HIDE, ewWaitUntilTerminated, rc) or (rc >= 8) then begin
      Result := 'Could not back up the game''s ue4ss folder (robocopy ' + IntToStr(rc) + ')'; DelTree(bk, True, True, True); exit;
    end;
  end;
  SaveStringToFile(BackupDir() + '\manifest.txt', 'game folder: ' + dir + #13#10, False);
end;

function InitializeUninstall(): Boolean;
begin
  Result := True;
  while GameRunning() or LauncherRunning() do
    if SuppressibleMsgBox('Close SOULCALIBUR VI and the Conventus launcher first, then press OK.', mbInformation, MB_OKCANCEL, IDCANCEL) = IDCANCEL then begin
      Result := False; exit;
    end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var dir, bk: String; rc: Integer; ok: Boolean;
begin
  { usUninstall: remember the game folder (gamedir.txt goes with the app files).
    usPostUninstall: Inno has removed exactly the files it installed (files the player added since stay). Our mod's
    runtime files go, then the originals come back. The backup is deleted only after a restore that worked. }
  if CurUninstallStep = usUninstall then UninstGameDir := GameDir('');
  if CurUninstallStep = usPostUninstall then begin
    dir := UninstGameDir;
    bk := BackupDir() + '\game';
    ok := (dir <> '') and FileExists(dir + '\SoulcaliburVI.exe');
    if ok then begin
      DelTree(dir + '\ue4ss\Mods\SC6NetplayProbe', True, True, True);
      DeleteFile(dir + '\ue4ss\UE4SS.log');
      DeleteFile(dir + '\..\..\Content\Paks\~mods\zzz_ConventusHealthBars_P.pak');   { the launcher's health bar pack (bridge/src/healthbars.js) }
      DeleteFile(dir + '\..\..\Content\Paks\~mods\zzz_ConventusRingEdge_P.pak');   { ring outs on Ruins of the Creators (bridge/src/ringedge.js) }
      DeleteFile(dir + '\..\..\Content\Paks\~mods\zzz_ConventusClaw_P.pak');   { customized Nightmare's claw (bridge/src/clawfix.js) }
      DeleteFile(dir + '\..\..\Content\Paks\~mods\zzz_ConventusCreator_P.pak');   { the character creator's look (bridge/src/creatorui.js) }
      DelTree(dir + '\..\..\Content\Paks\~mods\zzz_ConventusGround_*', False, True, False);   { the downloaded ground textures (bridge/src/ground.js) }
      if FileExists(bk + '\dwmapi.dll') then ok := FileCopy(bk + '\dwmapi.dll', dir + '\dwmapi.dll', False);
      if ok and DirExists(bk + '\ue4ss') then
        ok := Exec(ExpandConstant('{sys}\robocopy.exe'), '"' + bk + '\ue4ss" "' + dir + '\ue4ss" /E /NFL /NDL /NJH /NJS /NP', '', SW_HIDE, ewWaitUntilTerminated, rc) and (rc < 8);
    end;
    if ok or not DirExists(bk) then begin
      DelTree(BackupDir(), True, True, True);
      RemoveDir(ExpandConstant('{app}'));
    end else
      SuppressibleMsgBox('Conventus could not put your original game files back automatically.' + #13#10#13#10 +
        'They are kept in:' + #13#10 + bk + #13#10#13#10 + 'Copy dwmapi.dll and the ue4ss folder from there into the game''s Binaries\Win64 folder.', mbError, MB_OK, IDOK);
  end;
end;

// "Add to Steam library" task: bridge\src\steamshortcut.js edits Steam's shortcuts.vdf, which only works while Steam is
// closed (exit code 3 = Steam running, 4 = no Steam account)
procedure AddToSteam;
var Node, Params: String; Code: Integer;
begin
  Node := ExpandConstant('{app}\app\node\node.exe');
  Params := '"' + ExpandConstant('{app}\app\bridge\src\steamshortcut.js') + '" --exe "' + ExpandConstant('{app}\app\Conventus.exe') + '" --icon "' + ExpandConstant('{app}\app\Conventus.ico') + '" --art "' + ExpandConstant('{app}\app\steam-art') + '"';
  if not Exec(Node, Params, '', SW_HIDE, ewWaitUntilTerminated, Code) then Exit;
  if Code = 3 then begin
    if SuppressibleMsgBox('Steam has to close for a moment to add Conventus to your library. It opens again by itself.' + #13#10#13#10 +
      'If SOULCALIBUR VI is running, it closes too. Close Steam now?', mbConfirmation, MB_YESNO, IDYES) = IDYES then
      Exec(Node, Params + ' --close-steam', '', SW_HIDE, ewWaitUntilTerminated, Code)
    else begin
      MsgBox('Conventus was not added to Steam. Run the installer again with Steam closed to add it.', mbInformation, MB_OK);
      Exit;
    end;
  end;
  if Code = 4 then MsgBox('No Steam account was found on this PC, so Conventus was not added to Steam.', mbInformation, MB_OK)
  else if Code <> 0 then MsgBox('Conventus could not be added to Steam (error ' + IntToStr(Code) + ').', mbInformation, MB_OK);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and WizardIsTaskSelected('steamlib') then AddToSteam;
end;
