# SPDX-License-Identifier: MIT
# Builds the pre-alpha tester package (pre-alpha installer design 2026-11-26).
#   .\installer\build.ps1 [-Lobby wss://conventus-sc6.duckdns.org/ws] [-NodeExe C:\path\node.exe] [-GameDir <...\Binaries\Win64>] [-NoSetup]
# Stages installer\out\stage\{app,game} and, unless -NoSetup, compiles installer\out\Conventus-Setup-<version>.exe
# with Inno Setup (ISCC.exe). UE4SS and the mod's DLL are taken from this PC's working game install.
param(
  [string] $Lobby = 'wss://conventus-sc6.duckdns.org/ws',   # default: the public Conventus lobby
  [string] $NodeExe = (Get-Command node -ErrorAction Stop).Source,
  [string] $GameDir = '',
  [switch] $NoSetup
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $PSScriptRoot 'out'
$stage = Join-Path $out 'stage'
$app = Join-Path $stage 'app'
$game = Join-Path $stage 'game'
$version = ([regex]::Match((Get-Content (Join-Path $root 'bridge\src\config.js') -Raw), "VERSION = '([^']+)'")).Groups[1].Value
if (-not $version) { throw 'VERSION not found in bridge\src\config.js' }

if (-not $GameDir) {
  $steam = (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -Name SteamPath).SteamPath
  $vdf = Get-Content (Join-Path $steam 'steamapps\libraryfolders.vdf') -Raw
  $libs = [regex]::Matches($vdf, '"path"\s+"([^"]+)"') | ForEach-Object { $_.Groups[1].Value -replace '\\\\', '\' }
  $lib = $libs | Where-Object { Test-Path (Join-Path $_ 'steamapps\appmanifest_544750.acf') } | Select-Object -First 1
  if (-not $lib) { throw 'SOULCALIBUR VI not found in any Steam library; pass -GameDir' }
  $GameDir = Join-Path $lib 'steamapps\common\SoulcaliburVI\SoulcaliburVI\Binaries\Win64'
}
$ue = Join-Path $GameDir 'ue4ss'
if (-not (Test-Path (Join-Path $GameDir 'dwmapi.dll')) -or -not (Test-Path (Join-Path $ue 'UE4SS.dll'))) { throw "No working UE4SS in $GameDir" }

Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $app, $game | Out-Null

# ---- starter exe (no console window) ----
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$exe = Join-Path $app 'Conventus.exe'
cmd /c "`"$vcvars`" >nul && rc /nologo /fo `"$out\conventus.res`" `"$PSScriptRoot\conventus.rc`" && cl /nologo /W4 /O2 /MT /Brepro /DUNICODE /D_UNICODE `"$PSScriptRoot\starter.c`" `"$out\conventus.res`" /Fe:`"$exe`" /Fo:`"$out\\`" /link /NOLOGO /Brepro /SUBSYSTEM:WINDOWS user32.lib"
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $exe)) { throw 'starter build failed' }

# The same file in every release (no time stamps, no release number): Defender and SmartScreen judge the exact file, so
# one that Microsoft has cleared stays cleared. A new hash (starter changed, other compiler) needs a new submission.
$want = (Get-Content (Join-Path $PSScriptRoot 'starter.sha256') -Raw).Trim()
$got = (Get-FileHash $exe).Hash
if ($got -ne $want) { throw "Conventus.exe is not the known starter: $got. If that is meant, put it in installer\starter.sha256 and submit the file to Microsoft." }

# ---- app: node runtime + launcher ----
New-Item -ItemType Directory -Force (Join-Path $app 'node') | Out-Null
Copy-Item $NodeExe (Join-Path $app 'node\node.exe')
New-Item -ItemType Directory -Force (Join-Path $app 'bridge\node_modules'), (Join-Path $app 'server\src'), (Join-Path $app 'game\ue4ss\SC6NetplayProbe') | Out-Null
Copy-Item (Join-Path $root 'bridge\src') (Join-Path $app 'bridge\src') -Recurse
Copy-Item (Join-Path $root 'bridge\package.json') (Join-Path $app 'bridge')
Copy-Item (Join-Path $root 'bridge\node_modules\ws') (Join-Path $app 'bridge\node_modules\ws') -Recurse
Copy-Item (Join-Path $root 'ui') (Join-Path $app 'ui') -Recurse
Copy-Item (Join-Path $PSScriptRoot 'conventus.ico') (Join-Path $app 'Conventus.ico')   # shortcuts and the Steam entry; the starter keeps its own
Copy-Item (Join-Path $PSScriptRoot 'steam-art') (Join-Path $app 'steam-art') -Recurse   # Steam library artwork (Georgia lettering, no game font)
Copy-Item (Join-Path $root 'server\src\roster.js') (Join-Path $app 'server\src')
Copy-Item (Join-Path $root 'game\ue4ss\SC6NetplayProbe\direct_versus.json') (Join-Path $app 'game\ue4ss\SC6NetplayProbe')
Copy-Item (Join-Path $root 'game\ue4ss\SC6NetplayProbe\direct_training.json') (Join-Path $app 'game\ue4ss\SC6NetplayProbe')
# Options > Help > Test match: the scripted GGPO opponent and its relay (bridge\src\practice.js)
$peer = Join-Path $root 'hook\out\test_ggpo.exe'
if (-not (Test-Path $peer)) { throw 'hook\out\test_ggpo.exe is missing: run hook\build.bat first' }
New-Item -ItemType Directory -Force (Join-Path $app 'hook\out') | Out-Null
Copy-Item $peer (Join-Path $app 'hook\out')
# version guard (bridge\src\versionguard.js): the launcher's own copy of the mod files, same paths as in the repo; the
# launcher puts them back into the game folder when they are from another build
New-Item -ItemType Directory -Force (Join-Path $app 'game\ue4ss\SC6NetplayProbe\Scripts') | Out-Null
Copy-Item (Join-Path $root 'hook\out\sc6hook.dll') (Join-Path $app 'hook\out')
Copy-Item (Join-Path $root 'game\ue4ss\SC6NetplayProbe\Scripts\main.lua') (Join-Path $app 'game\ue4ss\SC6NetplayProbe\Scripts')
$utf8 = New-Object System.Text.UTF8Encoding $false   # no BOM (Windows PowerShell 5.1 would write one)
[IO.File]::WriteAllText((Join-Path $app 'config.json'), (@{ lobby = $Lobby } | ConvertTo-Json), $utf8)
Set-Content (Join-Path $app 'version.txt') $version -Encoding ascii
# the official launcher's proof for the public server (bridge\src\launcherproof.js); installer\launcher.key is never committed
$key = Join-Path $PSScriptRoot 'launcher.key'
if (Test-Path $key) {
  & $NodeExe (Join-Path $PSScriptRoot 'seal.mjs') $app $key
  if ($LASTEXITCODE) { throw 'could not seal the launcher' }
} else { Write-Warning 'no installer\launcher.key: this build cannot join the public server' }

# ---- game folder: UE4SS (this PC's working build, player settings) + the mod ----
Copy-Item (Join-Path $GameDir 'dwmapi.dll') $game
$gue = Join-Path $game 'ue4ss'
New-Item -ItemType Directory -Force $gue | Out-Null
foreach ($f in 'UE4SS.dll', 'UE4SS-settings.ini', 'LICENSE') { Copy-Item (Join-Path $ue $f) $gue }
if (Test-Path (Join-Path $ue 'UE4SS_SDK_Backends')) { Copy-Item (Join-Path $ue 'UE4SS_SDK_Backends') $gue -Recurse }
$ini = Join-Path $gue 'UE4SS-settings.ini'
[IO.File]::WriteAllLines($ini, [string[]]((Get-Content $ini) -replace '^(ConsoleEnabled|GuiConsoleEnabled|GuiConsoleVisible|EnableHotReloadSystem|EnableAutoReloadingLuaMods)\s*=.*$', '$1 = 0'), $utf8)
$mods = Join-Path $gue 'Mods'
# developer mods stay off for players: the game console (F10), and keys that dump the game's data. Ctrl+R (reload every mod) is off above
$devMods = 'ConsoleCommandsMod|ConsoleEnablerMod|CheatManagerEnablerMod|Keybinds'
New-Item -ItemType Directory -Force $mods | Out-Null
Get-ChildItem (Join-Path $ue 'Mods') -Directory | Where-Object Name -notlike 'SC6*' | ForEach-Object { Copy-Item $_.FullName $mods -Recurse }
[IO.File]::WriteAllLines((Join-Path $mods 'mods.txt'), [string[]](Get-Content (Join-Path $ue 'Mods\mods.txt') | Where-Object { $_ -notmatch '^SC6' -or $_ -match '^SC6NetplayProbe\b' } |
  ForEach-Object { $_ -replace "^($devMods)\s*:.*$", '$1 : 0' }), $utf8)   # lab mods stay on this PC
$probe = Join-Path $mods 'SC6NetplayProbe'
New-Item -ItemType Directory -Force (Join-Path $probe 'Scripts') | Out-Null
Copy-Item (Join-Path $root 'game\ue4ss\SC6NetplayProbe\Scripts\main.lua') (Join-Path $probe 'Scripts')
Copy-Item (Join-Path $root 'game\ue4ss\SC6NetplayProbe\direct_versus.json') $probe
Copy-Item (Join-Path $root 'game\ue4ss\SC6NetplayProbe\direct_training.json') $probe
Copy-Item (Join-Path $root 'hook\out\sc6hook.dll') $probe
Get-ChildItem $game -Recurse -Include *.log, *.bak*, imgui.ini | Remove-Item -Force

if ((Get-Content $ini) -match '^EnableHotReloadSystem\s*=\s*1' -or (Get-Content (Join-Path $mods 'mods.txt')) -match "^($devMods)\s*:\s*1" -or (Get-ChildItem $mods -Recurse -Filter enabled.txt)) {
  throw 'a UE4SS developer mod or its reload key is still on in the package'
}
Write-Host "staged $version in $stage"
if ($NoSetup) { return }
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 (ISCC.exe) not found; install it or use -NoSetup' }
& $iscc "/DAppVersion=$version" "/DStage=$stage" "/O$out" (Join-Path $PSScriptRoot 'sc6netplay.iss')
if ($LASTEXITCODE -ne 0) { throw 'ISCC failed' }

# ---- Defender: stops here if anything a player gets is flagged. Run the same script again right before publishing ----
& (Join-Path $PSScriptRoot 'check-defender.ps1') -Version $version
