# SPDX-License-Identifier: MIT
# Release check: does Windows Defender pass everything a player gets? Report only, nothing is quarantined.
#   .\installer\check-defender.ps1 [-Version 0.3.17-alpha]
# build.ps1 runs it. Run it AGAIN right before publishing: Defender's cloud can flag a file later (0.3.12's starter was
# quarantined 37 minutes after installing). It scans the staged files (what gets installed, not only the setup program),
# the setup program and the server downloads, with today's definitions, and lists any Conventus alert on this PC.
param([string] $Version = '', [string[]] $Path = @())
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) { $Version = ([regex]::Match((Get-Content (Join-Path $root 'bridge\src\config.js') -Raw), "VERSION = '([^']+)'")).Groups[1].Value }
$mp = Get-ChildItem "$env:ProgramData\Microsoft\Windows Defender\Platform\*\MpCmdRun.exe" -ErrorAction SilentlyContinue | Sort-Object FullName | Select-Object -Last 1 -ExpandProperty FullName
if (-not $mp) { $mp = "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" }
if (-not $Path) {
  $stage = Join-Path $PSScriptRoot 'out\stage'
  $built = (Get-Content (Join-Path $stage 'app\version.txt') -Raw).Trim()
  if ($built -ne $Version) { throw "installer\out\stage holds $built, not ${Version}: build it first" }
  $Path = @($stage)
  $setup = Join-Path $PSScriptRoot "out\Conventus-Setup-$Version.exe"
  if (Test-Path $setup) { $Path += $setup } else { Write-Host "note: no setup program for $Version yet" }
  $Path += @(Get-ChildItem (Join-Path $root 'dist') -Filter "conventus-server-$Version-*" -File -ErrorAction SilentlyContinue | ForEach-Object FullName)
}
& $mp -SignatureUpdate | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Host 'note: Defender could not update its definitions; scanning with the present ones' }
$bad = 0
foreach ($f in $Path) {
  $o = & $mp -Scan -ScanType 3 -File $f -DisableRemediation 2>&1 | Out-String
  if ($o -match 'found no threats') { Write-Host "passed   $f" } else { $bad++; Write-Host "FLAGGED  $f`n$o" }
}
$seen = @(Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { ($_.Resources -join ' ') -match 'Conventus|SC6Netplay' -and $_.InitialDetectionTime -gt (Get-Date).AddDays(-7) })
foreach ($d in $seen) { Write-Host "note: Defender alert on this PC $($d.InitialDetectionTime): $($d.Resources[0])" }
if ($bad) { throw "Defender flagged $bad item(s): do not publish. Submit the file to Microsoft as a false positive first." }
Write-Host "Defender check passed for $Version"
