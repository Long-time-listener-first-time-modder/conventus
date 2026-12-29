/* SPDX-License-Identifier: MIT */
/* test_padsdev.exe <folder with sc6hook_pads.txt> [seconds] - prints what the DLL would give the game for every non-Xbox
 * controller on this PC, as it changes. Needs a controller (or tools' simulated one); not part of the build's checks. */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <stdarg.h>
#include <string.h>
#include <share.h>
static wchar_t g_dir[MAX_PATH];
static void hlog(const char *f, ...) { va_list a; va_start(a, f); vprintf(f, a); va_end(a); printf("\n"); fflush(stdout); }
static int pd_real(DWORD i) { return i == 0; }               /* as with one Xbox pad on the PC */
static void pd_new(void) {}
#include "pads.inc.c"
#include "padsdev.inc.c"
int wmain(int c, wchar_t **v) {
    PadX l[4], x; DWORD p; memset(l, 0, sizeof(l));
    wcscpy_s(g_dir, MAX_PATH, c > 1 ? v[1] : L".");
    CreateThread(NULL, 0, pads_thread, NULL, 0, NULL);
    for (ULONGLONG end = GetTickCount64() + (c > 2 ? _wtoi(v[2]) : 10) * 1000ull; GetTickCount64() < end; Sleep(1)) for (DWORD i = 0; i < 4; i++)
        if (pd_get(i, &x, &p) && memcmp(&x, &l[i], sizeof(x))) { l[i] = x; printf("pad %lu buttons %04x lt %d rt %d L %d %d R %d %d\n", i, x.buttons, x.lt, x.rt, x.lx, x.ly, x.rx, x.ry); fflush(stdout); }
    return 0;
}
