@echo off
@rem SPDX-License-Identifier: MIT
rem Build sc6hook.dll and the stand-in test host with MSVC (x64).
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
cd /d "%~dp0"
if not exist out mkdir out
rem ggpo.lib is rebuilt every time: a stale library from older GGPO sources would be linked silently
call "%~dp0build_ggpo.bat" || exit /b 1
cl /nologo /W4 /O2 /LD /MT sc6hook.c /Fe:out\sc6hook.dll /Fo:out\ /link /NOLOGO out\ggpo.lib || exit /b 1
cl /nologo /W4 /O2 /MT test_host.c /Fe:out\test_host.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_net.c /Fe:out\test_net.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_rblab.c /Fe:out\test_rblab.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_ggpo.c /Fe:out\test_ggpo.exe /Fo:out\ /link /NOLOGO out\ggpo.lib || exit /b 1
cl /nologo /W4 /O2 /MT test_overlay.c /Fe:out\test_overlay.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_replay.c /Fe:out\test_replay.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_ggpo_hostile.c /Fe:out\test_ggpo_hostile.exe /Fo:out\ /link /NOLOGO out\ggpo.lib || exit /b 1
cl /nologo /W4 /O2 /MT test_ggpo_bind.c /Fe:out\test_ggpo_bind.exe /Fo:out\ /link /NOLOGO out\ggpo.lib || exit /b 1
cl /nologo /W4 /O2 /MT test_ggpo_start.c /Fe:out\test_ggpo_start.exe /Fo:out\ /link /NOLOGO out\ggpo.lib || exit /b 1
out\test_ggpo_start.exe || exit /b 1
out\test_ggpo_hostile.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_camstate.c /Fe:out\test_camstate.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_camstate.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_padkeep.c /Fe:out\test_padkeep.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_padkeep.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_ctl.c /Fe:out\test_ctl.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_overlay_safety.c /Fe:out\test_overlay_safety.exe /Fo:out\ /link /NOLOGO || exit /b 1
cl /nologo /W4 /O2 /MT test_creation.c /Fe:out\test_creation.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_creation.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_dock.c /Fe:out\test_dock.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_dock.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_screens.c /Fe:out\test_screens.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_screens.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_uicmd.c /Fe:out\test_uicmd.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_uicmd.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_practice.c /Fe:out\test_practice.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_practice.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_netoff.c /Fe:out\test_netoff.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_netoff.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_binds.c /Fe:out\test_binds.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_binds.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_pads.c /Fe:out\test_pads.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_pads.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_sound.c /Fe:out\test_sound.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_sound.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_perf.c /Fe:out\test_perf.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_perf.exe || exit /b 1
cl /nologo /W4 /O2 /MT test_interp.c /Fe:out\test_interp.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_interp.exe || exit /b 1
rem takes about 95 s (real time: it watches a stand-in game run at 120, 144 and 240 pictures a second)
cl /nologo /W4 /O2 /MT test_interp_engine.c /Fe:out\test_interp_engine.exe /Fo:out\ /link /NOLOGO || exit /b 1
out\test_interp_engine.exe || exit /b 1
echo BUILD OK
