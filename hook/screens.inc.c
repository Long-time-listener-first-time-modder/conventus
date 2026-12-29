/* SPDX-License-Identifier: MIT */
/* The PC's screens and the screen the game runs on (HDR output design 2026-12-18; included by sc6hook.c, the pure
 * part tested by test_screens.c with SCREENS_PURE).
 * <mod>\sc6hook_screens.txt, UTF-8, one line per active output, read by bridge/src/hdr.js parseScreens():
 *   device \t name \t edid (manufacturer:product, hex) \t hdr 0|1 \t peak nits \t left \t top \t right \t bottom \t primary 0|1
 * hdr = Windows HDR is on for that screen (DXGI colour space G2084/P2020); peak = IDXGIOutput6 MaxLuminance.
 * <mod>\sc6hook_screen.txt = the chosen device (\\.\DISPLAYn); missing, empty or unknown = the Windows main screen. */

typedef struct {
    char device[32];          /* GDI name, \\.\DISPLAYn */
    char name[64];            /* the monitor's friendly name, UTF-8 */
    unsigned short mfg, prod; /* EDID ids */
    int hdr, peak;
    RECT r;                   /* desktop rectangle */
    int primary;
    HMONITOR mon;
} ScreenInfo;

/* one sc6hook_screens.txt line; the length, or -1 when it does not fit */
static int screens_line(char *out, size_t n, const ScreenInfo *s) {
    int k = _snprintf_s(out, n, _TRUNCATE, "%s\t%s\t%04X:%04X\t%d\t%d\t%ld\t%ld\t%ld\t%ld\t%d\n", s->device, s->name,
                        s->mfg, s->prod, s->hdr ? 1 : 0, s->peak, s->r.left, s->r.top, s->r.right, s->r.bottom, s->primary ? 1 : 0);
    return k < 0 ? -1 : k;
}

/* the chosen screen's index; not found / no choice -> the main screen (else the first); empty list -> -1 */
static int screen_pick(const ScreenInfo *list, int count, const char *device) {
    if (count <= 0) return -1;
    int primary = 0;
    for (int i = 0; i < count; i++) {
        if (device && *device && !strcmp(list[i].device, device)) return i;
        if (list[i].primary) primary = i;
    }
    return primary;
}

#ifndef SCREENS_PURE
#include <dxgi1_6.h>
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "dxguid.lib")

#define SCREENS_MAX 8
static ScreenInfo g_screens[SCREENS_MAX];
static int g_screen_count;
static ULONGLONG g_screens_last, g_screens_full;
static IDXGIFactory1 *g_screens_factory;   /* of the last scan: IsCurrent() turns false when a screen or its HDR changes */

/* DXGI outputs (rectangle, HDR, peak) joined to DisplayConfig (friendly name, EDID ids) by the GDI device name */
static int screens_enum(ScreenInfo *out, int max) {
    UINT32 np = 0, nm = 0; DISPLAYCONFIG_PATH_INFO paths[16]; DISPLAYCONFIG_MODE_INFO modes[32];
    if (GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &np, &nm) || np > 16 || nm > 32 ||
        QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &np, paths, &nm, modes, NULL)) np = 0;
    IDXGIFactory1 *f = NULL; int count = 0;
    if (FAILED(CreateDXGIFactory1(&IID_IDXGIFactory1, (void **)&f))) return 0;
    IDXGIAdapter1 *a;
    for (UINT ai = 0; f->lpVtbl->EnumAdapters1(f, ai, &a) == S_OK; ai++) {
        IDXGIOutput *o;
        for (UINT oi = 0; a->lpVtbl->EnumOutputs(a, oi, &o) == S_OK; oi++) {
            DXGI_OUTPUT_DESC d; IDXGIOutput6 *o6 = NULL;
            if (count < max && o->lpVtbl->GetDesc(o, &d) == S_OK && d.AttachedToDesktop) {
                ScreenInfo *s = &out[count]; memset(s, 0, sizeof(*s));
                WideCharToMultiByte(CP_UTF8, 0, d.DeviceName, -1, s->device, sizeof(s->device), NULL, NULL);
                s->r = d.DesktopCoordinates; s->mon = d.Monitor;
                MONITORINFO mi; mi.cbSize = sizeof(mi);
                s->primary = GetMonitorInfoW(d.Monitor, &mi) && (mi.dwFlags & MONITORINFOF_PRIMARY);
                if (SUCCEEDED(o->lpVtbl->QueryInterface(o, &IID_IDXGIOutput6, (void **)&o6))) {
                    DXGI_OUTPUT_DESC1 d1;
                    if (o6->lpVtbl->GetDesc1(o6, &d1) == S_OK) {
                        s->hdr = d1.ColorSpace == DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020;
                        s->peak = (int)(d1.MaxLuminance + 0.5f);
                    }
                    o6->lpVtbl->Release(o6);
                }
                for (UINT32 i = 0; i < np; i++) {
                    DISPLAYCONFIG_SOURCE_DEVICE_NAME sn = { { DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, sizeof(sn), paths[i].sourceInfo.adapterId, paths[i].sourceInfo.id } };
                    if (DisplayConfigGetDeviceInfo(&sn.header) || wcscmp(sn.viewGdiDeviceName, d.DeviceName)) continue;
                    DISPLAYCONFIG_TARGET_DEVICE_NAME tn = { { DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, sizeof(tn), paths[i].targetInfo.adapterId, paths[i].targetInfo.id } };
                    if (DisplayConfigGetDeviceInfo(&tn.header)) continue;
                    WideCharToMultiByte(CP_UTF8, 0, tn.monitorFriendlyDeviceName, -1, s->name, sizeof(s->name), NULL, NULL);
                    for (char *c = s->name; *c; c++) if (*c == '\t' || *c == '\n' || *c == '\r') *c = ' ';
                    s->mfg = tn.edidManufactureId; s->prod = tn.edidProductCodeId;
                    break;
                }
                if (!s->name[0]) strcpy_s(s->name, sizeof(s->name), s->device);
                count++;
            }
            o->lpVtbl->Release(o);
        }
        a->lpVtbl->Release(a);
    }
    if (g_screens_factory) g_screens_factory->lpVtbl->Release(g_screens_factory);
    g_screens_factory = f;
    return count;
}

/* at start, then every 5 s: rewrite sc6hook_screens.txt when it changed (first game instance only). The scan itself can
 * stall on some drivers: it runs only when DXGI says something changed, else once a minute and never in a battle. */
static void screens_poll(void) {
    static char last[2048];
    if (g_inst != 0) return;
    ULONGLONG now = GetTickCount64();
    if (g_screens_last && now - g_screens_last < 5000) return;
    g_screens_last = now;
    if (g_screens_factory && g_screens_factory->lpVtbl->IsCurrent(g_screens_factory) && (g_inputlog || now - g_screens_full < 60000)) return;
    g_screens_full = now;
    g_screen_count = screens_enum(g_screens, SCREENS_MAX);
    char text[2048] = ""; size_t len = 0;
    for (int i = 0; i < g_screen_count; i++) {
        int k = screens_line(text + len, sizeof(text) - len, &g_screens[i]);
        if (k < 0) break;
        len += (size_t)k;
    }
    if (!strcmp(text, last)) return;
    wchar_t p[MAX_PATH], t[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_screens.txt", g_dir); swprintf(t, MAX_PATH, L"%ls.tmp", p);
    FILE *f = _wfopen(t, L"wb");
    if (!f) return;
    fwrite(text, 1, len, f); fclose(f);
    if (MoveFileExW(t, p, MOVEFILE_REPLACE_EXISTING)) { strcpy_s(last, sizeof(last), text); hlog("screens: %d listed", g_screen_count); }
}

/* the chosen device from sc6hook_screen.txt; 0 = no choice (the game keeps Windows' placement) */
static int screen_choice(char *device, size_t n) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_screen.txt", g_dir);
    FILE *f = _wfopen(p, L"r"); device[0] = 0;
    if (!f) return 0;
    if (!fgets(device, (int)n, f)) device[0] = 0;
    fclose(f);
    for (char *e = device + strlen(device); e > device && (e[-1] == '\n' || e[-1] == '\r' || e[-1] == ' '); ) *--e = 0;
    return device[0] != 0;
}

/* the monitor the game window belongs on: the chosen screen (unplugged -> the main screen), else the window's own */
static int screen_monitor(HWND h, MONITORINFO *mi) {
    char dev[32]; mi->cbSize = sizeof(*mi);
    if (g_inst == 0 && screen_choice(dev, sizeof(dev))) {
        int i = screen_pick(g_screens, g_screen_count, dev);
        if (i >= 0 && GetMonitorInfoW(g_screens[i].mon, mi)) return 1;
    }
    return GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), mi) != 0;
}
#endif
