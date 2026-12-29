/* SPDX-License-Identifier: MIT */
/* test_perf.exe - the performance panel: the numbers (perf.inc.c) and the drawing (overlay.inc.c), without a window.
 * Writes out\test_perf.bmp (the panel beside the connection bar, 1920x1080, over a plain scene). Exit 0 when all is right. */
#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <stdarg.h>
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "user32.lib")
static int g_fail;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); g_fail++; } } while (0)
static void hlog(const char *fmt, ...) { (void)fmt; }
typedef struct { WORD wButtons; BYTE bLeftTrigger, bRightTrigger; SHORT sThumbLX, sThumbLY, sThumbRX, sThumbRY; } XPad;
typedef struct { DWORD dwPacketNumber; XPad Gamepad; } XState;
static HWND ov_find_game(void) { return NULL; }
static int ov_pad_family(void) { return 0; }
static DWORD ov_read_pad(XState *st) { (void)st; return ERROR_DEVICE_NOT_CONNECTED; }
typedef DWORD (WINAPI *XGetStateFn)(DWORD, XState *);
static XGetStateFn g_xget_real;
static DWORD xget_read(DWORD i, XState *st) { (void)i; (void)st; return ERROR_DEVICE_NOT_CONNECTED; }
static volatile LONG g_dc_pass, g_dc_lost;
static int ov_bridge_port(void) { return 0; }
static int ov_hello_ok(void) { return 1; }
static int ov_game_focused(HWND g) { (void)g; return 1; }
static int ov_settings_path(wchar_t *p, size_t cap) { (void)p; (void)cap; return 0; }
static void rp_feed(const uint8_t *b, int n) { (void)b; (void)n; }
static void rp_tick(ULONGLONG now) { (void)now; }
#define OV_PACKS_DIR L"out\\no_packs"
#include "practice.inc.c"
#include "overlay.inc.c"
static int g_run = 1;
static void ov_stats(OvStats *o) { o->running = g_run; o->ping = 84; o->rollbacks = 10; o->rbframes = 21; o->stalls = 0; }
static OvPerf g_fake;
static void ov_perf(OvPerf *o) { *o = g_fake; }

static int near_(double a, double b, double e) { return fabs(a - b) <= e; }
static void numbers(void) {
    static uint8_t il[0x400]; *(int32_t *)(il + 0x390) = 1;
    OvPerf p; double t = 1000;
    pf_battle_tick(t, 0, il, 0); pf_read(t, &p); CHECK(!p.on && g_pf_n == 0);                    /* switched off: nothing is kept */
    CHECK(pf_words("") == 0 && pf_words("fps ms slow delay\n") == 15 && pf_words("delay  nonsense averyveryverylongword fps") == 9);
    pf_switch(15);
    pf_read(t, &p); CHECK(!p.on);
    for (int i = 0; i < 120; i++) { t += 1 / 60.0; pf_battle_tick(t, 0, il, 0); }
    pf_read(t, &p); CHECK(p.on && near_(p.fps, 60, .1) && near_(p.ms, 16.67, .02) && near_(p.max, 16.67, .02) && p.wait == 1);
    t += 0.050; pf_battle_tick(t, 0, il, 3); pf_read(t, &p);                                     /* one late picture, in a match with delay 3 */
    CHECK(near_(p.max, 50, .1) && p.fps < 60 && p.wait == 4);
    for (int i = 0; i < 70; i++) { t += 1 / 60.0; pf_battle_tick(t, 0, il, 3); }
    pf_read(t, &p); CHECK(near_(p.max, 16.67, .02) && near_(p.fps, 60, .1));                       /* a second later it is forgotten */
    pf_read(t + 1.5, &p); CHECK(!p.on);                                                            /* the fight is over */
    for (int i = 0; i < 288; i++) { t += 1 / 144.0; pf_engine_frame(t); if (i % 12 % 5 == 0) pf_battle_tick(t + .001, 1, il, 0); }   /* Smoother motion */
    pf_read(t, &p); CHECK(p.on && near_(p.fps, 144, .3) && p.wait == 1);
    LONG n = g_pf_n; for (int i = 0; i < 200; i++) { t += 1 / 144.0; pf_engine_frame(t); }          /* a menu: the engine tick alone */
    CHECK(g_pf_n - n < 80); pf_read(t, &p); CHECK(!p.on);
    t += 20; for (int i = 0; i < 30; i++) { t += 1 / 60.0; pf_battle_tick(t, 0, NULL, 0); }          /* the next fight, 20 s of loading before it */
    pf_read(t, &p); CHECK(p.on && near_(p.fps, 60, .1) && p.max < 17 && p.wait == -1);
    for (int i = 0; i < 5000; i++) { t += 1 / 1000.0; pf_battle_tick(t, 0, NULL, 0); }
    pf_read(t, &p); CHECK(near_(p.fps, 1000, 1));
    *(int32_t *)(il + 0x390) = 0x7FFFFFFF; pf_battle_tick(t, 0, il, 0); CHECK(g_pf_wait == -1);
    pf_battle_tick(t, 0, (uint8_t *)16, 0); CHECK(g_pf_wait == -1);                              /* memory that is gone */
    pf_switch(5); pf_read(t, &p); CHECK(p.on == 5);                                           /* other numbers in mid-fight: nothing is lost */
    pf_switch(0); pf_switch(15); pf_read(t, &p); CHECK(!p.on);
}
static void drawing(void) {
    enum { W = 1920, H = 1080 };
    ov_load_font(); InitializeCriticalSection(&g_ov_cs);
    wcscpy(g_ov_ct_me, L"Wired"); wcscpy(g_ov_ct_opp, L"Wi-Fi");
    ov_hud_update();
    g_fake.on = 15; g_fake.fps = 143.9; g_fake.ms = 6.95; g_fake.max = 8.1; g_fake.wait = 3;
    CHECK(ov_perf_update(1000) == 1); CHECK(ov_perf_update(1100) == 0);                           /* twice a second at most */
    ov_present(NULL, W, H);
    int x0 = W, x1 = 0, y0 = H; RECT r = g_ov_perf_at;
    for (int y = 0; y < H; y++) for (int x = 0; x < 700; x++) if (g_ov_px[y * W + x]) { if (y > H / 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; } }
    CHECK(x0 >= 8 && x0 == r.left && x1 == r.right - 1 && y0 == r.top && x1 < 480);               /* in its corner, clear of the connection bar */
    static uint32_t part[W * H], full[W * H];
    g_fake.fps = 60; g_fake.ms = 16.67; g_fake.max = 117.4; g_fake.wait = 9;                     /* wider numbers: same panel, only that part is drawn again */
    CHECK(ov_perf_update(1600) == 1); ov_perf_step(NULL); memcpy(part, g_ov_px, sizeof(part)); CHECK(EqualRect(&r, &g_ov_perf_at));
    ov_present(NULL, W, H); memcpy(full, g_ov_px, sizeof(full)); CHECK(!memcmp(part, full, sizeof(full)));
    FILE *f = fopen("out\\test_perf.bmp", "wb");
    if (f) {
        BITMAPFILEHEADER fh; BITMAPINFOHEADER bi; memset(&fh, 0, sizeof(fh)); memset(&bi, 0, sizeof(bi));
        bi.biSize = sizeof(bi); bi.biWidth = W; bi.biHeight = -H; bi.biPlanes = 1; bi.biBitCount = 32;
        fh.bfType = 0x4D42; fh.bfOffBits = sizeof(fh) + sizeof(bi); fh.bfSize = fh.bfOffBits + sizeof(full);
        for (int i = 0; i < W * H; i++) { uint32_t c = full[i], a = 255 - (c >> 24), s = 70; full[i] = ((((c >> 16) & 255) + s * a / 255) << 16) | ((((c >> 8) & 255) + s * a / 255) << 8) | ((c & 255) + (s + 20) * a / 255); }
        fwrite(&fh, sizeof(fh), 1, f); fwrite(&bi, sizeof(bi), 1, f); fwrite(full, 1, sizeof(full), f); fclose(f);
    }
    int w15 = r.right - r.left; g_fake.on = 9; CHECK(ov_perf_update(1650) == 1); ov_present(NULL, W, H);            /* two of the four: narrower, at once */
    CHECK(g_ov_perf_at.right - g_ov_perf_at.left < w15 * 2 / 3 && g_ov_perf_at.left == r.left);
    g_fake.on = 4; CHECK(ov_perf_update(1660) == 1); ov_present(NULL, W, H);
    g_fake.wait = -1; g_fake.on = 15; CHECK(ov_perf_update(2200) == 1); ov_perf_step(NULL);
    g_fake.on = 0; CHECK(ov_perf_update(2250) == 1); g_run = 0; ov_hud_update();                    /* the fight ended: gone at once */
    ov_present(NULL, W, H); int left = 0; for (int i = 0; i < W * H; i++) left += g_ov_px[i] != 0; CHECK(left == 0);
    CHECK(ov_perf_update(9000) == 0);
}
int main(void) { numbers(); drawing(); printf("test_perf %s\n", g_fail ? "FAILED" : "ok"); return g_fail != 0; }
