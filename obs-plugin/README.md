# Conventus OBS plugin

Each tournament commentator as their own OBS audio source, from the Stream Tech's Conventus launcher.
Design: `../docs/superpowers/specs/2026-12-20-obs-commentary-design.md`.

## Use it

1. In the launcher: Tournament > the tournament > **Commentary** tab > **Receive commentary here** (Stream Tech only),
   then **Pair the OBS plugin**. A 6-digit code shows for 5 minutes.
2. In OBS: Tools > **Conventus: add commentator sources**. Not paired yet: a "Conventus: commentator 1" source is added
   and its properties open; type the code in **Pairing code** (pairing starts at the 6th digit), press **Refresh**:
   the status line says "Connected".
3. Once commentators are on air, Tools > **Conventus: add commentator sources** again adds "Conventus: *name*" for each
   one in the current scene. Or add a **Conventus commentator** source by hand and pick the commentator (slot 1-8).
4. Each source has OBS's own fader, filters and Advanced Audio Properties (Sync Offset). The launcher's Commentary tab
   shows "In OBS" beside each commentator whose source is live.

The pairing is kept in OBS's plugin config folder (`conventus-obs/pairing.json`). "Forget OBS pairings" in the launcher
unpairs it; the plugin then asks for a new code.

## Build on Windows (not tried yet)

Needs Visual Studio 2022 (Desktop C++), CMake 3.28+, Git, and the OBS Studio source at the version of the OBS you run
(Help > About in OBS, for example 31.0.0).

    git clone --recursive --branch 31.0.0 https://github.com/obsproject/obs-studio
    cd obs-studio
    cmake --preset windows-x64
    cmake --build build_x64 --config Release --target libobs obs-frontend-api

Then this plugin, pointing at that build (the folders that hold `libobsConfig.cmake` and `obs-frontend-apiConfig.cmake`;
search `build_x64` for them if they are elsewhere in your OBS version):

    cmake -S obs-plugin -B obs-plugin\build -G "Visual Studio 17 2022" -A x64 ^
      -Dlibobs_DIR=C:\path\to\obs-studio\build_x64\libobs ^
      -Dobs-frontend-api_DIR=C:\path\to\obs-studio\build_x64\UI\obs-frontend-api
    cmake --build obs-plugin\build --config Release

Install (OBS closed): copy `obs-plugin\build\Release\conventus-obs.dll` to
`C:\Program Files\obs-studio\obs-plugins\64bit\` and the `obs-plugin\data` folder's contents to
`C:\Program Files\obs-studio\data\obs-plugins\conventus-obs\`. OBS's log (Help > Log Files) shows
`[conventus] loaded (launcher link 127.0.0.1:7463)`.

## Check it on Linux (what was run)

    sudo apt install libobs-dev xvfb
    cmake -S obs-plugin -B /tmp/cvbuild -DCMAKE_BUILD_TYPE=Release && cmake --build /tmp/cvbuild
    /tmp/cvbuild/cv-link-test selftest                      # SHA-256 / HMAC (RFC 4231) and the JSON reader
    gcc -O2 -o /tmp/obs_host obs-plugin/test/obs_host.c -I/usr/include/obs -lobs
    Xvfb :99 & DISPLAY=:99 node obs-plugin/test/interop.mjs /tmp/cvbuild/cv-link-test /tmp/obs_host /tmp/cvbuild/conventus-obs.so

`interop.mjs` starts a real launcher bridge, pairs the link with a code, comes back with the saved pairing (proofs both
ways), is refused with a wrong secret or code, and loads the built plugin into a headless libobs: a commentator's voice
has to come out of its source.

## The link

TCP 127.0.0.1:7463 (`SC6_OBS_PORT` moves it, set the same for the launcher and OBS). Frames, pairing and proofs are
described at the top of `bridge/src/commentary.js`. The plugin never sends audio or text into the launcher; it sends
only which sources exist and their levels.
