/* test_overlay_safety.exe - the overlay must survive a whole session:
 *  - malformed view JSON (a stray '}' where an item or line belongs) must not hang the overlay thread's parser;
 *  - the spectator watch packet (S6 type 10: view, unread, widget, names/score bar): parsed with fixed caps (names 20
 *    characters, unread 0-999, scores 0-99, first-to 1-99), hostile input never hangs the parser, and drawing the
 *    fullscreen widget + bar 300 times leaks nothing;
 *  - it redraws its view every 250 ms and the HUD about once a second: drawing must not leak GDI objects (the process
 *    dies at 10,000 GDI handles). Draws the view (with a marked item) and the HUD 300 times each.
 * exit 0 = pass. */
#define _CRT_SECURE_NO_WARNINGS
#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <stdarg.h>
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "user32.lib")

static void hlog(const char *fmt, ...) { va_list a; va_start(a, fmt); vprintf(fmt, a); va_end(a); printf("\n"); }
typedef struct { WORD wButtons; BYTE bLeftTrigger, bRightTrigger; SHORT sThumbLX, sThumbLY, sThumbRX, sThumbRY; } XPad;
typedef struct { DWORD dwPacketNumber; XPad Gamepad; } XState;
static HWND ov_find_game(void) { return NULL; }
static DWORD ov_read_pad(XState *st) { (void)st; return ERROR_DEVICE_NOT_CONNECTED; }
static int ov_bridge_port(void) { return 0; }
static int ov_hello_ok(void) { return 1; }
static int ov_game_focused(HWND g) { (void)g; return 1; }
static int ov_settings_path(wchar_t *p, size_t cap) { (void)p; (void)cap; return 0; }
static void rp_feed(const uint8_t *b, int n) { (void)b; (void)n; }
static void rp_tick(ULONGLONG now) { (void)now; }
#include "overlay.inc.c"
static void ov_stats(OvStats *o) { o->running = 1; o->ping = 84; o->rollbacks = 10; o->rbframes = 21; o->stalls = 0; }

static const char *g_bad[] = { "{\"items\":[}]}", "{\"lines\":[}]}", "{\"items\":[1,}]}", "{\"title\":\"x\",\"items\":[{\"label\":\"a\"},}" };
static volatile LONG g_parsed;
static DWORD WINAPI parse_bad(void *arg) {
    (void)arg;
    OvView v;
    for (int i = 0; i < (int)(sizeof(g_bad) / sizeof(g_bad[0])); i++) { ov_parse_view(g_bad[i], (int)strlen(g_bad[i]), &v); InterlockedIncrement(&g_parsed); }
    return 0;
}

static char g_long[12000];
static const char *g_bad_watch[] = { "{\"bar\":[}]}", "{\"bar\":{\"left\":\"a\",}}", "{\"bar\":{\"left\":\"unterminated", "{\"view\":",
    "]]]]", "{\"bar\":{\"bar\":{\"bar\":{}}}}", g_long };
static DWORD WINAPI parse_bad_watch(void *arg) {
    (void)arg;
    OvWatch w;
    for (int i = 0; i < (int)(sizeof(g_bad_watch) / sizeof(g_bad_watch[0])); i++) {
        ov_parse_watch(g_bad_watch[i], (int)strlen(g_bad_watch[i]), &w);
        if (wcslen(w.left) >= 20 || wcslen(w.right) >= 20 || w.unread < 0 || w.unread > 999) { printf("FAIL: watch caps\n"); ExitProcess(1); }
        InterlockedIncrement(&g_parsed);
    }
    return 0;
}
#define CHECK(x, msg) do { if (!(x)) { printf("FAIL: %s\n", msg); return 1; } } while (0)

int main(void) {
    HANDLE t = CreateThread(NULL, 0, parse_bad, NULL, 0, NULL);
    if (WaitForSingleObject(t, 3000) != WAIT_OBJECT_0) { printf("FAIL: the view parser hangs on malformed JSON (%ld parsed)\n", g_parsed); fflush(stdout); ExitProcess(1); }
    /* watch packet: a normal fullscreen one */
    OvWatch w;
    const char *ok = "{\"view\":\"full\",\"unread\":3,\"widget\":true,\"bar\":{\"left\":\"Alpha\",\"right\":\"Bravo\",\"sl\":2,\"sr\":1,\"ft\":3}}";
    CHECK(ov_parse_watch(ok, (int)strlen(ok), &w), "watch parse");
    CHECK(w.view == 2 && w.unread == 3 && w.widget == 1 && w.bar == 1, "watch view / unread / widget / bar");
    CHECK(!wcscmp(w.left, L"Alpha") && !wcscmp(w.right, L"Bravo") && w.sl == 2 && w.sr == 1 && w.ft == 3, "watch bar fields");
    const char *side = "{\"view\":\"side\",\"unread\":0,\"widget\":false}";
    CHECK(ov_parse_watch(side, (int)strlen(side), &w) && w.view == 1 && w.widget == 0 && w.bar == 0, "side, no bar");
    const char *odd = "{\"view\":\"sideways\"}";
    CHECK(ov_parse_watch(odd, (int)strlen(odd), &w) && w.view == 0, "unknown view -> 0");
    const char *clamp = "{\"view\":\"full\",\"unread\":5000,\"widget\":true,\"bar\":{\"sl\":500,\"sr\":-1,\"ft\":0}}";
    CHECK(ov_parse_watch(clamp, (int)strlen(clamp), &w) && w.unread == 999 && w.sl == 99 && w.sr == 0 && w.ft == 1, "clamps (unread, scores, first-to low)");
    const char *clamp2 = "{\"view\":\"full\",\"unread\":-4,\"bar\":{\"ft\":200}}";
    CHECK(ov_parse_watch(clamp2, (int)strlen(clamp2), &w) && w.unread == 0 && w.ft == 99, "clamps (unread low, first-to high)");
    CHECK(!ov_parse_watch("[1,2]", 5, &w) && w.view == 0, "not an object -> 0");
    /* a 10 KB name is cut, not dropped */
    int o = sprintf(g_long, "{\"view\":\"full\",\"bar\":{\"left\":\"");
    memset(g_long + o, 'w', 10000); sprintf(g_long + o + 10000, "\",\"right\":\"R\"}}");
    CHECK(ov_parse_watch(g_long, (int)strlen(g_long), &w) && wcslen(w.left) == 19 && !wcscmp(w.right, L"R"), "long name cut to 19 + end");
    t = CreateThread(NULL, 0, parse_bad_watch, NULL, 0, NULL);
    if (WaitForSingleObject(t, 3000) != WAIT_OBJECT_0) { printf("FAIL: the watch parser hangs on malformed JSON\n"); fflush(stdout); ExitProcess(1); }
    CHECK(ov_parse_watch(ok, (int)strlen(ok), &w), "watch parse again");
    /* the widget sits in the bottom-right corner, inside the window */
    RECT wr; ov_widget_rect(1280, 720, &wr);
    CHECK(wr.right <= 1280 && wr.bottom <= 720 && wr.left > 1280 / 2 && wr.top > 720 / 2 && wr.right - wr.left > 60, "widget bottom-right");
    const int W = 1280, H = 720;
    BITMAPINFO bi; memset(&bi, 0, sizeof(bi));
    bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = W; bi.bmiHeader.biHeight = -H;
    bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32; bi.bmiHeader.biCompression = BI_RGB;
    HDC scr = GetDC(NULL), mem = CreateCompatibleDC(scr);
    void *px = NULL;
    HBITMAP bm = CreateDIBSection(scr, &bi, DIB_RGB_COLORS, &px, NULL, 0);
    HGDIOBJ old = SelectObject(mem, bm);
    {   /* the watch bar and widget sit over a running fight: their own opaque fill (OV_BAR), not the 37% weapon-icon panel */
        ov_fill(mem, 0, 0, W, H, OV_KEY); ov_draw_watch(mem, W, H, &w); GdiFlush();
        const uint32_t *p = (const uint32_t *)px; size_t bar = 0, panel = 0;
        for (size_t i = 0; i < (size_t)W * H; i++) { uint32_t c = p[i] & 0x00FFFFFF; bar += c == OV_PX(OV_BAR); panel += c == OV_PX(OV_PANEL); }
        CHECK(bar > 2000 && panel == 0, "watch bar and widget use the opaque bar fill");
        CHECK(OV_A_BAR >= 200, "watch fill at least 78% opaque");
    }
    OvView v; memset(&v, 0, sizeof(v));
    v.shown = 1; v.timer = 12; v.list = 1; v.nitems = 3; v.nlines = 1;
    wcscpy(v.title, L"REMATCH?");
    wcscpy(v.items[0].label, L"Stage A"); wcscpy(v.items[1].label, L"Stage B"); wcscpy(v.items[2].label, L"Stage C");
    v.items[1].mark = 1; v.items[0].sel = 1;
    wcscpy(v.lines[0], L"Pick a stage");
    g_ov_hud_ping = 84; g_ov_hud_bars = 4;
    OvWatch wn = w; wn.unread = 0;
    for (int i = 0; i < 5; i++) { ov_draw_view(mem, W, H, &v); ov_draw_hud(mem, W, H); ov_draw_watch(mem, W, H, &w); ov_draw_watch(mem, W, H, &wn); }   /* warm-up: caches settle */
    DWORD before = GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS);
    for (int i = 0; i < 300; i++) { ov_draw_view(mem, W, H, &v); ov_draw_hud(mem, W, H); ov_draw_watch(mem, W, H, &w); ov_draw_watch(mem, W, H, &wn); }
    DWORD after = GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS);
    SelectObject(mem, old); DeleteObject(bm); DeleteDC(mem); ReleaseDC(NULL, scr);
    printf("GDI objects: %lu before, %lu after 300 redraws\n", before, after);
    if (after > before + 5) { printf("FAIL: the overlay leaks GDI objects\n"); return 1; }
    printf("PASS\n");
    return 0;
}
