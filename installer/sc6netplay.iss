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
AppName=SC6 Netplay
AppVersion={#AppVersion}
AppPublisher=SC6 Netplay (community, pre-alpha)
DefaultDirName={localappdata}\SC6Netplay
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputBaseFilename=SC6Netplay-Setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=SC6 Netplay (pre-alpha)
UninstallDisplayIcon={app}\app\SC6Netplay.exe
CloseApplications=no

[Files]
Source: "{#Stage}\app\*"; DestDir: "{app}\app"; Flags: recursesubdirs createallsubdirs ignoreversion
Source: "{#Stage}\game\*"; DestDir: "{code:GameDir}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\SC6 Netplay"; Filename: "{app}\app\SC6Netplay.exe"; WorkingDir: "{app}\app"
Name: "{autodesktop}\SC6 Netplay"; Filename: "{app}\app\SC6Netplay.exe"; WorkingDir: "{app}\app"

[Run]
Filename: "{app}\app\SC6Netplay.exe"; Description: "Start SC6 Netplay"; Flags: postinstall nowait skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\logs"
Type: filesandordirs; Name: "{app}\launcher"
Type: files; Name: "{app}\gamedir.txt"

[Code]
var
  GamePage: TInputDirWizardPage;
  Warnings: String;
  UninstGameDir: String;

function SizeOf64(f: String): Int64;
var h: Int64;
begin
  if not FileSize64(f, h) then h := -1;
  Result := h;
end;

function SteamGameDir(): String;
var steam, vdf, lib, cand: String; raw: AnsiString; p, q: Integer;
begin
  Result := '';
  if not RegQueryStringValue(HKCU, 'Software\Valve\Steam', 'SteamPath', steam) then exit;
  StringChangeEx(steam, '/', '\', True);
  if LoadStringFromFile(steam + '\steamapps\libraryfolders.vdf', raw) then vdf := String(raw) else vdf := '';
  vdf := '"path" "' + steam + '"' + #10 + vdf;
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

function GameDir(Param: String): String;
var raw: AnsiString;
begin
  if GamePage <> nil then Result := GamePage.Values[0]
  else if LoadStringFromFile(ExpandConstant('{app}\gamedir.txt'), raw) then Result := String(raw)
  else Result := '';
  Result := Trim(Result);
end;

function GameRunning(): Boolean;
var loc, svc, res: Variant;
begin
  Result := False;
  try
    loc := CreateOleObject('WbemScripting.SWbemLocator');
    svc := loc.ConnectServer('.', 'root\CIMV2');
    res := svc.ExecQuery('SELECT ProcessId FROM Win32_Process WHERE Name = ''SoulcaliburVI.exe''');
    Result := res.Count > 0;
  except
  end;
end;

const DISPLAY = 'SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}';

procedure CheckSystem();
var keys: TArrayOfString; i: Integer; desc: String; v: Cardinal;
begin
  Warnings := '';
  if RegGetSubkeyNames(HKLM, DISPLAY, keys) then
    for i := 0 to GetArrayLength(keys) - 1 do
      if RegQueryStringValue(HKLM, DISPLAY + '\' + keys[i], 'DriverDesc', desc) and (Pos('VIRTUAL', Uppercase(desc)) > 0) then
        Warnings := Warnings + '- A virtual display adapter is installed (' + desc + '). It can make the launcher draw without the graphics card (choppy background). Streaming tools add these.' + #13#10;
  if RegQueryDWordValue(HKLM, 'SOFTWARE\Policies\Microsoft\Edge', 'HardwareAccelerationModeEnabled', v) and (v = 0) then
    Warnings := Warnings + '- A Windows policy turns off hardware acceleration for Microsoft Edge (often left by "debloat" tools). The launcher window will be choppy.' + #13#10;
  if RegQueryDWordValue(HKLM, 'SOFTWARE\Policies\Google\Chrome', 'HardwareAccelerationModeEnabled', v) and (v = 0) then
    Warnings := Warnings + '- A Windows policy turns off hardware acceleration for Google Chrome.' + #13#10;
end;

procedure InitializeWizard();
begin
  GamePage := CreateInputDirPage(wpWelcome, 'SOULCALIBUR VI', 'Where is the game installed?',
    'Setup puts the mod loader (UE4SS) and the SC6 Netplay mod next to SoulcaliburVI.exe. Any file it replaces is backed up and put back when you uninstall.',
    False, '');
  GamePage.Add('Folder that contains SoulcaliburVI.exe:');
  GamePage.Values[0] := SteamGameDir();
  CheckSystem();
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var dir: String;
begin
  Result := True;
  if CurPageID = GamePage.ID then begin
    dir := GamePage.Values[0];
    if not FileExists(dir + '\SoulcaliburVI.exe') then begin
      MsgBox('SoulcaliburVI.exe is not in this folder. Pick ...\SoulcaliburVI\SoulcaliburVI\Binaries\Win64.', mbError, MB_OK);
      Result := False; exit;
    end;
    if not SaveStringToFile(dir + '\sc6netplay_write_test.tmp', 'x', False) then begin
      MsgBox('Setup cannot write to the game folder. Close setup, then run it again with "Run as administrator".', mbError, MB_OK);
      Result := False; exit;
    end;
    DeleteFile(dir + '\sc6netplay_write_test.tmp');
    if GameRunning() then
      if MsgBox('SOULCALIBUR VI is running. Close the game first, then press OK.', mbInformation, MB_OKCANCEL) = IDCANCEL then begin Result := False; exit; end;
    if FileExists(dir + '\dwmapi.dll') and (SizeOf64(dir + '\dwmapi.dll') <> {#DwmapiSize}) then
      if MsgBox('Another mod loader (dwmapi.dll) is installed in the game folder. Replace it? A backup is kept and put back when you uninstall SC6 Netplay.',
                mbConfirmation, MB_YESNO) = IDNO then begin Result := False; exit; end;
    if Warnings <> '' then
      MsgBox('Setup will continue, but please note:' + #13#10#13#10 + Warnings, mbInformation, MB_OK);
  end;
end;

procedure Backup(dir: String);
var rc: Integer; bk: String;
begin
  bk := ExpandConstant('{app}\backup\game');
  if DirExists(bk) then exit;   // an upgrade over an earlier install: keep the original (pre-SC6 Netplay) backup
  ForceDirectories(bk);
  if FileExists(dir + '\dwmapi.dll') then FileCopy(dir + '\dwmapi.dll', bk + '\dwmapi.dll', False);
  if DirExists(dir + '\ue4ss') then
    Exec(ExpandConstant('{sys}\robocopy.exe'), '"' + dir + '\ue4ss" "' + bk + '\ue4ss" /E /NFL /NDL /NJH /NJS /NP', '', SW_HIDE, ewWaitUntilTerminated, rc);
  SaveStringToFile(ExpandConstant('{app}\backup\manifest.txt'), 'game folder: ' + dir + #13#10, False);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssInstall then begin
    ForceDirectories(ExpandConstant('{app}'));
    SaveStringToFile(ExpandConstant('{app}\gamedir.txt'), GameDir(''), False);
    Backup(GameDir(''));
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var dir, bk: String; rc: Integer;
begin
  // usUninstall: remember the game folder (gamedir.txt goes with the app files);
  // usPostUninstall: Inno has removed what it installed - clear the rest of ours, then put the originals back
  if CurUninstallStep = usUninstall then UninstGameDir := GameDir('');
  if CurUninstallStep = usPostUninstall then begin
    dir := UninstGameDir;
    bk := ExpandConstant('{app}\backup\game');
    if (dir <> '') and FileExists(dir + '\SoulcaliburVI.exe') then begin
      if DirExists(dir + '\ue4ss') then DelTree(dir + '\ue4ss', True, True, True);
      if FileExists(dir + '\dwmapi.dll') then DeleteFile(dir + '\dwmapi.dll');
      if FileExists(bk + '\dwmapi.dll') then FileCopy(bk + '\dwmapi.dll', dir + '\dwmapi.dll', False);
      if DirExists(bk + '\ue4ss') then
        Exec(ExpandConstant('{sys}\robocopy.exe'), '"' + bk + '\ue4ss" "' + dir + '\ue4ss" /E /NFL /NDL /NJH /NJS /NP', '', SW_HIDE, ewWaitUntilTerminated, rc);
    end;
    DelTree(ExpandConstant('{app}\backup'), True, True, True);
    RemoveDir(ExpandConstant('{app}'));
  end;
end;
