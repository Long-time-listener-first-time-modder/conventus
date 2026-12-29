# SPDX-License-Identifier: MIT
# Builds the Conventus lobby server release archives into dist/:
#   conventus-server-<ver>-windows-x64.zip     (conventus-server.exe, example settings, HOSTING.md)
#   conventus-server-<ver>-linux-x64.tar.gz    (static musl binary, example settings, systemd unit, HOSTING.md)
# Linux needs cargo-zigbuild (pip install ziglang; cargo install cargo-zigbuild) or Docker; it is skipped otherwise.
param([switch]$SkipLinux)
$ErrorActionPreference = 'Stop'
$env:PATH = "$HOME/.cargo/bin" + [IO.Path]::PathSeparator + $env:PATH
$here = $PSScriptRoot
# keep this PC's user folder and paths out of the shipped binaries
$env:CARGO_ENCODED_RUSTFLAGS = @("--remap-path-prefix=$HOME=/home", "--remap-path-prefix=$(Split-Path $here)=/src") -join [char]0x1f
$root = Split-Path $here
$ver = (Select-String -Path (Join-Path $here 'Cargo.toml') -Pattern '^version = "(.+)"').Matches[0].Groups[1].Value
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null

function Stage($name, $bin, $extra) {
  $dir = Join-Path $dist $name
  Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force $dir | Out-Null
  Copy-Item $bin $dir
  Copy-Item (Join-Path $here 'conventus-server.example.toml') $dir
  Copy-Item (Join-Path $root 'docs/server-setup.md') (Join-Path $dir 'HOSTING.md')
  foreach ($e in $extra) { Copy-Item $e $dir }
  return $dir
}

Push-Location $here
try {
  cargo build --release -p conventus-server --target x86_64-pc-windows-msvc
  if ($LASTEXITCODE) { throw 'windows build failed' }
  $name = "conventus-server-$ver-windows-x64"
  $dir = Stage $name 'target/x86_64-pc-windows-msvc/release/conventus-server.exe' @()
  Compress-Archive -Path "$dir/*" -DestinationPath (Join-Path $dist "$name.zip") -Force
  Remove-Item -Recurse -Force $dir
  Write-Host "built dist/$name.zip"

  if (-not $SkipLinux) {
    $linux = 'target/x86_64-unknown-linux-musl/release/conventus-server'
    # zig from `pip install ziglang` is not on PATH: point cargo-zigbuild at it
    if (-not (Get-Command zig -ErrorAction SilentlyContinue) -and -not $env:CARGO_ZIGBUILD_ZIG_PATH) {
      $zig = python -c "import ziglang,os;print(os.path.join(os.path.dirname(ziglang.__file__),'zig.exe' if os.name=='nt' else 'zig'))" 2>$null
      if ($zig -and (Test-Path $zig)) { $env:CARGO_ZIGBUILD_ZIG_PATH = $zig }
    }
    if (Get-Command cargo-zigbuild -ErrorAction SilentlyContinue) {
      cargo zigbuild --release -p conventus-server --target x86_64-unknown-linux-musl
      if ($LASTEXITCODE) { throw 'linux build failed' }
    } elseif (Get-Command docker -ErrorAction SilentlyContinue) {
      docker build -t conventus-server-build -f Dockerfile --target build $root
      if ($LASTEXITCODE) { throw 'docker build failed' }
      New-Item -ItemType Directory -Force (Split-Path $linux) | Out-Null
      $cid = docker create conventus-server-build
      docker cp "${cid}:/src/rust-server/target/release/conventus-server" $linux
      docker rm $cid | Out-Null
    } else {
      Write-Warning 'Linux archive skipped: install cargo-zigbuild (pip install ziglang; cargo install cargo-zigbuild) or Docker.'
      return
    }
    $name = "conventus-server-$ver-linux-x64"
    $dir = Stage $name $linux @((Join-Path $root 'deploy/sc6netplay.service'))
    # Python's tarfile (not Windows tar) so the binary keeps its execute bit
    $py = @'
import sys, tarfile, os
dist, name = sys.argv[1], sys.argv[2]
def fix(ti):
    ti.uid = ti.gid = 0; ti.uname = ti.gname = 'root'
    ti.mode = 0o755 if ti.isdir() or ti.name.endswith('/conventus-server') else 0o644
    return ti
with tarfile.open(os.path.join(dist, name + '.tar.gz'), 'w:gz') as t:
    t.add(os.path.join(dist, name), arcname=name, filter=fix)
'@
    python -c $py $dist $name
    if ($LASTEXITCODE) { throw 'tarball failed' }
    Remove-Item -Recurse -Force $dir
    Write-Host "built dist/$name.tar.gz"
  }
} finally { Pop-Location }
