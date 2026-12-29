@echo off
@rem SPDX-License-Identifier: MIT
rem Starts the Conventus lobby server from the newest code in this folder.
rem Stops the lobby that is running from this folder, rebuilds it, then runs it in this window
rem (lobby 7460, matches 7461 UDP). Accounts stay in rust-server\target\release\data.
title Conventus lobby
cd /d "%~dp0rust-server"
set "EXE=%~dp0rust-server\target\release\conventus-server.exe"

echo Stopping the running lobby (if any)...
powershell -NoProfile -Command "Get-Process conventus-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:EXE } | Stop-Process -Force"
timeout /t 1 /nobreak >nul

echo Building the newest lobby...
cargo build --release -p conventus-server
if errorlevel 1 (
  echo.
  echo Build failed. The lobby was not started.
  pause
  exit /b 1
)

echo.
echo Lobby running. Close this window to stop it.
"%EXE%" --port 7460 --udp-port 7461
echo.
echo The lobby stopped.
pause
