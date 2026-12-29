/* SPDX-License-Identifier: MIT */
/* padsdev.inc.c - finds and reads the controllers of pads.inc.c on one thread of its own, #included by sc6hook.c and
 * test_padsdev.c. The game's threads only copy the last state. Devices are looked for when Windows reports a change (or the
 * launcher's file changes), never on a timer. Needs hlog(), g_dir, pd_real(slot): a real XInput pad sits there, and pd_new(): a slot came or went. */
#include <share.h>
#include <setupapi.h>
#include <hidsdi.h>
#include <cfgmgr32.h>
#pragma comment(lib, "setupapi.lib")
#pragma comment(lib, "hid.lib")
#pragma comment(lib, "cfgmgr32.lib")

#define PD_MAX 4
#define PD_MAPS 96
typedef struct {
    HANDLE h; OVERLAPPED ov; wchar_t path[300]; uint16_t vid, pid; PadMap map; PHIDP_PREPARSED_DATA pp;
    HIDP_VALUE_CAPS axis[PADS_AXES]; uint8_t has[PADS_AXES]; uint8_t buf[600]; ULONG len; PadRaw raw; int slot;
} PadDev;
static PadDev g_pd[PD_MAX];                       /* the reader thread's own */
static PadMap g_pd_maps[PD_MAPS]; static int g_pd_nmaps;
static SRWLOCK g_pd_lock = SRWLOCK_INIT;          /* the three below: written by the reader, copied by the game's threads */
static PadX g_pd_x[4]; static LONG g_pd_on[4]; static DWORD g_pd_packet[4];
static uint32_t g_pd_ids[PD_MAX];                 /* pid << 16 | vid of the open devices, as in DirectInput's product GUID */
static HANDLE g_pd_kick;
static volatile LONG g_pd_pick = PIF_AUTO, g_pd_last, g_pd_seen;   /* the player's choice of button icons; the family of the controller pressed last */
static int pd_family(void) { LONG p = g_pd_pick; return (int)(p == PIF_AUTO ? g_pd_last : p); }
static void pd_real_used(void) { InterlockedExchange(&g_pd_last, g_pd_seen); }        /* an Xbox pad, or what Steam shows as one */

static int pd_get(DWORD slot, PadX *x, DWORD *packet) {
    int on = 0;
    if (slot >= 4) return 0;
    AcquireSRWLockShared(&g_pd_lock);
    if (g_pd_on[slot]) { *x = g_pd_x[slot]; *packet = g_pd_packet[slot]; on = 1; }
    ReleaseSRWLockShared(&g_pd_lock);
    return on;
}
static int pd_owns(uint32_t id) { int r = 0; AcquireSRWLockShared(&g_pd_lock); for (int i = 0; i < PD_MAX; i++) if (id && g_pd_ids[i] == id) r = 1; ReleaseSRWLockShared(&g_pd_lock); return r; }

static void pd_publish(PadDev *d) {
    PadX x; pads_xinput(&d->map, &d->raw, &x);
    if (d->slot < 0) return;
    AcquireSRWLockExclusive(&g_pd_lock);
    if (memcmp(&x, &g_pd_x[d->slot], sizeof(x))) { if (x.buttons & ~g_pd_x[d->slot].buttons) InterlockedExchange(&g_pd_last, d->map.family); g_pd_x[d->slot] = x; g_pd_packet[d->slot]++; }
    ReleaseSRWLockExclusive(&g_pd_lock);
}
static void pd_close(PadDev *d) {
    if (!d->h) return;
    hlog("pads: %04x:%04x gone", d->vid, d->pid);
    CancelIoEx(d->h, &d->ov); { DWORD n; GetOverlappedResult(d->h, &d->ov, &n, TRUE); }
    CloseHandle(d->h); CloseHandle(d->ov.hEvent); if (d->pp) HidD_FreePreparsedData(d->pp);
    memset(d, 0, sizeof(*d));
}
static int pd_read(PadDev *d) {                   /* asks for the next report; 0 = the controller is gone */
    ResetEvent(d->ov.hEvent);
    return ReadFile(d->h, d->buf, d->len, NULL, &d->ov) || GetLastError() == ERROR_IO_PENDING;
}
static void pd_report(PadDev *d, DWORD n) {
    if (!pads_special(d->vid, d->buf, (int)n, &d->raw)) {
        USAGE u[64]; ULONG c = 64, v; int known = 0; PadRaw r = d->raw;
        if (HidP_GetUsages(HidP_Input, 9, 0, u, &c, d->pp, (PCHAR)d->buf, n) == HIDP_STATUS_SUCCESS) {
            r.buttons = 0; known = 1;
            for (ULONG i = 0; i < c; i++) if (u[i] >= 1 && u[i] <= 32) r.buttons |= 1u << (u[i] - 1);
        }
        for (int i = 0; i < PADS_AXES; i++) if (d->has[i]) {
            HIDP_VALUE_CAPS *a = &d->axis[i]; LONG lo = a->LogicalMin, hi = a->LogicalMax;
            if (hi <= lo) { lo = 0; hi = a->BitSize >= 31 ? 0x7fffffff : (1L << a->BitSize) - 1; }     /* a maximum written as -1 */
            if (HidP_GetUsageValue(HidP_Input, 1, 0, (USAGE)(0x30 + i), &v, d->pp, (PCHAR)d->buf, n) != HIDP_STATUS_SUCCESS) continue;
            LONG s = (LONG)v; if (lo < 0 && a->BitSize < 32 && (v >> (a->BitSize - 1)) & 1) s = (LONG)(v | ~0ul << a->BitSize);
            r.axis[i] = pads_norm(s, lo, hi); known = 1;
        }
        if (!known) return;
        d->raw = r;
    }
    pd_publish(d);
}
static void pd_open(const wchar_t *path) {
    wchar_t low[300]; HIDD_ATTRIBUTES at; HIDP_CAPS caps; PadDev *d = NULL; const PadMap *m = NULL;
    wcsncpy_s(low, 300, path, _TRUNCATE); _wcslwr_s(low, 300);
    if (wcsstr(low, L"ig_")) return;                                           /* an XInput pad: the game has it already */
    for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h && !wcscmp(g_pd[i].path, low)) return;
    for (int i = PD_MAX - 1; i >= 0; i--) if (!g_pd[i].h) d = &g_pd[i];
    if (!d) return;
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, FILE_FLAG_OVERLAPPED, NULL);
    if (h == INVALID_HANDLE_VALUE) return;
    at.Size = sizeof(at); PHIDP_PREPARSED_DATA pp = NULL;
    if (HidD_GetAttributes(h, &at)) for (int i = 0; i < g_pd_nmaps; i++) if (g_pd_maps[i].vid == at.VendorID && g_pd_maps[i].pid == at.ProductID) m = &g_pd_maps[i];
    if (!m || !HidD_GetPreparsedData(h, &pp) || HidP_GetCaps(pp, &caps) != HIDP_STATUS_SUCCESS || caps.UsagePage != 1
        || (caps.Usage != 4 && caps.Usage != 5 && caps.Usage != 8) || caps.InputReportByteLength > sizeof(d->buf)) {
        if (pp) HidD_FreePreparsedData(pp);
        CloseHandle(h); return;
    }
    memset(d, 0, sizeof(*d));
    d->h = h; d->pp = pp; d->vid = at.VendorID; d->pid = at.ProductID; d->map = *m; d->len = caps.InputReportByteLength; d->slot = -1;
    wcscpy_s(d->path, 300, low); pads_rest(&d->raw);
    HIDP_VALUE_CAPS vc[64]; USHORT nv = 64;
    if (caps.NumberInputValueCaps && HidP_GetValueCaps(HidP_Input, vc, &nv, pp) == HIDP_STATUS_SUCCESS)
        for (int i = 0; i < nv; i++) if (vc[i].UsagePage == 1) {
            int a = vc[i].IsRange ? vc[i].Range.UsageMin : vc[i].NotRange.Usage, b = vc[i].IsRange ? vc[i].Range.UsageMax : a;
            for (int u = a; u <= b; u++) if (u >= 0x30 && u < 0x30 + PADS_AXES && !d->has[u - 0x30]) { d->axis[u - 0x30] = vc[i]; d->has[u - 0x30] = 1; }
        }
    d->ov.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
    hlog("pads: %04x:%04x opened (%d byte reports)", d->vid, d->pid, (int)d->len);
    if (!pd_read(d)) pd_close(d);
}
/* Every controller keeps its slot; a new one, or one whose slot a real Xbox pad has taken, gets the first free one. */
static void pd_slots(void) {
    static int had; int now = 0;
    int used[4]; for (DWORD i = 0; i < 4; i++) used[i] = pd_real(i);
    for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h && g_pd[i].slot >= 0) { if (used[g_pd[i].slot]) g_pd[i].slot = -1; else used[g_pd[i].slot] = 1; }
    for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h && g_pd[i].slot < 0) for (int s = 0; s < 4; s++) if (!used[s]) { used[s] = 1; g_pd[i].slot = s; hlog("pads: %04x:%04x is controller %d", g_pd[i].vid, g_pd[i].pid, s); break; }
    AcquireSRWLockExclusive(&g_pd_lock);
    for (int s = 0; s < 4; s++) { g_pd_on[s] = 0; for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h && g_pd[i].slot == s) g_pd_on[s] = 1; if (!g_pd_on[s]) memset(&g_pd_x[s], 0, sizeof(PadX)); }
    for (int i = 0; i < PD_MAX; i++) g_pd_ids[i] = g_pd[i].h ? (uint32_t)g_pd[i].pid << 16 | g_pd[i].vid : 0;
    for (int s = 0; s < 4; s++) if (g_pd_on[s]) now |= 1 << s;
    ReleaseSRWLockExclusive(&g_pd_lock);
    for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h) pd_publish(&g_pd[i]);
    if (now != had) { had = now; pd_new(); }
}
static void pd_scan(void) {
    GUID g; HidD_GetHidGuid(&g);
    HDEVINFO s = SetupDiGetClassDevsW(&g, NULL, NULL, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
    if (s != INVALID_HANDLE_VALUE) {
        SP_DEVICE_INTERFACE_DATA id; id.cbSize = sizeof(id);
        for (DWORD i = 0; SetupDiEnumDeviceInterfaces(s, NULL, &g, i, &id); i++) {
            union { SP_DEVICE_INTERFACE_DETAIL_DATA_W d; uint8_t b[1200]; } u; u.d.cbSize = sizeof(u.d);
            if (SetupDiGetDeviceInterfaceDetailW(s, &id, &u.d, sizeof(u), NULL, NULL)) pd_open(u.d.DevicePath);
        }
        SetupDiDestroyDeviceInfoList(s);
    }
    pd_slots();
}
/* the launcher's file; 1 = it changed */
static int pd_file(void) {
    static FILETIME last; WIN32_FILE_ATTRIBUTE_DATA a; wchar_t p[MAX_PATH]; char line[400];
    swprintf(p, MAX_PATH, L"%ls\\sc6hook_pads.txt", g_dir);
    if (!GetFileAttributesExW(p, GetFileExInfoStandard, &a) || !CompareFileTime(&a.ftLastWriteTime, &last)) return 0;
    FILE *f = _wfsopen(p, L"r", _SH_DENYNO); if (!f) return 0;
    last = a.ftLastWriteTime; g_pd_nmaps = 0;
    while (g_pd_nmaps < PD_MAPS && fgets(line, sizeof(line), f)) if (pads_family(line, "icons=") >= 0) InterlockedExchange(&g_pd_pick, pads_family(line, "icons="));
        else if (pads_family(line, "seen=") >= 0 && pads_family(line, "seen=") < PIF_AUTO) InterlockedExchange(&g_pd_seen, pads_family(line, "seen="));
        else if (pads_line(line, &g_pd_maps[g_pd_nmaps])) g_pd_nmaps++;
    fclose(f); hlog("pads: %d controller types known", g_pd_nmaps);
    return 1;
}
static DWORD CALLBACK pd_changed(HCMNOTIFICATION n, PVOID c, CM_NOTIFY_ACTION a, PCM_NOTIFY_EVENT_DATA e, DWORD z) { (void)n; (void)c; (void)a; (void)e; (void)z; SetEvent(g_pd_kick); return ERROR_SUCCESS; }
static DWORD WINAPI pads_thread(LPVOID arg) {
    CM_NOTIFY_FILTER nf; HCMNOTIFICATION reg; ULONGLONG look = 0; int again = 0; (void)arg;
    g_pd_kick = CreateEventW(NULL, FALSE, FALSE, NULL);
    memset(&nf, 0, sizeof(nf)); nf.cbSize = sizeof(nf); nf.FilterType = CM_NOTIFY_FILTER_TYPE_DEVICEINTERFACE; HidD_GetHidGuid(&nf.u.DeviceInterface.ClassGuid);
    if (CM_Register_Notification(&nf, NULL, pd_changed, &reg) != CR_SUCCESS) hlog("pads: no device notices - controllers are looked for at the start only");
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_ABOVE_NORMAL);
    for (;;) {
        HANDLE w[PD_MAX + 1]; PadDev *who[PD_MAX + 1]; DWORD n = 0; int gone = 0;
        w[n] = g_pd_kick; who[n++] = NULL;
        for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h) { w[n] = g_pd[i].ov.hEvent; who[n++] = &g_pd[i]; }
        DWORD r = WaitForMultipleObjects(n, w, FALSE, 250);
        for (int i = 0; i < PD_MAX; i++) if (g_pd[i].h && WaitForSingleObject(g_pd[i].ov.hEvent, 0) == WAIT_OBJECT_0) {
            DWORD got = 0;
            if (GetOverlappedResult(g_pd[i].h, &g_pd[i].ov, &got, FALSE)) { if (got) pd_report(&g_pd[i], got); if (pd_read(&g_pd[i])) continue; }
            pd_close(&g_pd[i]); gone = 1;
        }
        if (gone) pd_slots();
        ULONGLONG now = GetTickCount64();
        if (r == WAIT_OBJECT_0) { look = now + 200; again = 1; }              /* a new device needs a moment; one more look 2 s on */
        static ULONGLONG fa; if (now >= fa) { fa = now + 250; if (pd_file()) { for (int i = 0; i < PD_MAX; i++) pd_close(&g_pd[i]); look = now; } }
        if (look && now >= look) { pd_scan(); look = again ? now + 2000 : 0; again = 0; }
    }
}
