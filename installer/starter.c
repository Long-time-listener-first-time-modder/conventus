/* SPDX-License-Identifier: MIT */
/* Conventus.exe - starts the launcher (bundled node.exe + bridge\src\launcher.js) without a console window.
 * Installed next to node\ and bridge\ in %LOCALAPPDATA%\SC6Netplay\app. Build: installer\build.ps1 (MSVC cl). */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>

int WINAPI wWinMain(HINSTANCE hi, HINSTANCE hp, PWSTR cmd, int show) {
    (void)hi; (void)hp; (void)cmd; (void)show;
    wchar_t dir[MAX_PATH], node[MAX_PATH], line[MAX_PATH * 2];
    DWORD n = GetModuleFileNameW(NULL, dir, MAX_PATH);
    if (!n || n >= MAX_PATH) return 1;
    wchar_t *slash = wcsrchr(dir, L'\\');
    if (!slash) return 1;
    *slash = 0;
    swprintf(node, MAX_PATH, L"%s\\node\\node.exe", dir);
    swprintf(line, MAX_PATH * 2, L"\"%s\" \"%s\\bridge\\src\\launcher.js\"", node, dir);
    STARTUPINFOW si = { sizeof si };
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(node, line, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, dir, &si, &pi)) {
        MessageBoxW(NULL, L"Conventus could not start (node\\node.exe missing?). Please reinstall.", L"Conventus", MB_ICONERROR);
        return 1;
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 0;
}
