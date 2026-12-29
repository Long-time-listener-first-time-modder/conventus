@echo off
@rem SPDX-License-Identifier: MIT
rem Build GGPO (pond3r/ggpo, MIT, vendored in hook\ggpo, see ggpo\PATCHES.md) as a static library for sc6hook.dll.
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
cd /d "%~dp0"
set G=ggpo
if not exist out\ggpo mkdir out\ggpo
cl /nologo /c /O2 /MT /EHsc /W3 /D_WINDOWS /D_CRT_SECURE_NO_WARNINGS /D_WINSOCK_DEPRECATED_NO_WARNINGS /I%G% %G%\main.cpp %G%\bitvector.cpp %G%\game_input.cpp %G%\input_queue.cpp %G%\log.cpp %G%\poll.cpp %G%\sync.cpp %G%\timesync.cpp %G%\platform_windows.cpp %G%\network\udp.cpp %G%\network\udp_proto.cpp %G%\backends\p2p.cpp %G%\backends\synctest.cpp %G%\backends\spectator.cpp /Foout\ggpo\ || exit /b 1
lib /nologo /OUT:out\ggpo.lib out\ggpo\*.obj || exit /b 1
echo GGPO OK
