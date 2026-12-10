/* test_overlay_safety.exe - the overlay must survive a whole session:
 *  - malformed view JSON (a stray '}' where an item or line belongs) must not hang the overlay thread's parser;
 *  - the in-game spectator chat (S6 type 10): parsed with fixed caps (8 lines, name 20, tag 12, text 160 characters),
 *    hostile input never hangs the parser, and drawing it 300 times leaks nothing;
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
static const char *g_bad_chat[] = { "{\"lines\":[}]}", "{\"lines\":[{\"name\":\"a\",}]}", "{\"lines\":[{\"text\":\"unterminated", "{\"state\":", "]]]]", g_long };
static DWORD WINAPI parse_bad_chat(void *arg) {
    (void)arg;
    OvChat c;
    for (int i = 0; i < (int)(sizeof(g_bad_chat) / sizeof(g_bad_chat[0])); i++) {
        ov_parse_chat(g_bad_chat[i], (int)strlen(g_bad_chat[i]), &c);
        for (int k = 0; k < c.n; k++) if (wcslen(c.l[k].text) >= 160 || wcslen(c.l[k].name) >= 20 || wcslen(c.l[k].tag) >= 12) { printf("FAIL: chat caps\n"); ExitProcess(1); }
        InterlockedIncrement(&g_parsed);
    }
    return 0;
}
#define CHECK(x, msg) do { if (!(x)) { printf("FAIL: %s\n", msg); return 1; } } while (0)

int main(void) {
    HANDLE t = CreateThread(NULL, 0, parse_bad, NULL, 0, NULL);
    if (WaitForSingleObject(t, 3000) != WAIT_OBJECT_0) { printf("FAIL: the view parser hangs on malformed JSON (%ld parsed)\n", g_parsed); fflush(stdout); ExitProcess(1); }
    /* chat: a normal message */
    OvChat c;
    const char *ok = "{\"state\":\"min\",\"unread\":3,\"lines\":[{\"tag\":\"mod\",\"name\":\"Bravo\",\"text\":\"Check in please\"},"
                     "{\"tag\":\"spectator\",\"name\":\"Echo\",\"text\":\"hi\"},{\"tag\":\"system\",\"name\":\"Conventus\",\"text\":\"Bravo is acting Creator\"}]}";
    CHECK(ov_parse_chat(ok, (int)strlen(ok), &c), "chat parse");
    CHECK(c.state == 2 && c.unread == 3 && c.n == 3, "chat state / unread / count");
    CHECK(!wcscmp(c.l[0].tag, L"mod") && !wcscmp(c.l[0].name, L"Bravo") && !wcscmp(c.l[0].text, L"Check in please"), "chat line 0");
    CHECK(!wcscmp(c.l[2].name, L"Conventus"), "chat line 2");
    /* 20 lines: the last 8 are kept */
    static char many[4096]; int o = sprintf(many, "{\"state\":\"shown\",\"lines\":[");
    for (int i = 0; i < 20; i++) o += sprintf(many + o, "%s{\"name\":\"P%d\",\"text\":\"line %d\"}", i ? "," : "", i, i);
    sprintf(many + o, "]}");
    CHECK(ov_parse_chat(many, (int)strlen(many), &c) && c.state == 1 && c.n == 8, "8 lines kept");
    CHECK(!wcscmp(c.l[0].name, L"P12") && !wcscmp(c.l[7].text, L"line 19"), "the last 8 lines kept");
    /* a 10 KB text is cut, not dropped */
    o = sprintf(g_long, "{\"state\":\"shown\",\"lines\":[{\"name\":\"Long\",\"text\":\"");
    memset(g_long + o, 'w', 10000); sprintf(g_long + o + 10000, "\"}]}");
    CHECK(ov_parse_chat(g_long, (int)strlen(g_long), &c) && c.n == 1 && wcslen(c.l[0].text) == 159, "long text cut to 159 + end");
    t = CreateThread(NULL, 0, parse_bad_chat, NULL, 0, NULL);
    if (WaitForSingleObject(t, 3000) != WAIT_OBJECT_0) { printf("FAIL: the chat parser hangs on malformed JSON\n"); fflush(stdout); ExitProcess(1); }
    CHECK(ov_parse_chat(ok, (int)strlen(ok), &c), "chat parse again");
    const int W = 1280, H = 720;
    BITMAPINFO bi; memset(&bi, 0, sizeof(bi));
    bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = W; bi.bmiHeader.biHeight = -H;
    bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32; bi.bmiHeader.biCompression = BI_RGB;
    HDC scr = GetDC(NULL), mem = CreateCompatibleDC(scr);
    void *px = NULL;
    HBITMAP bm = CreateDIBSection(scr, &bi, DIB_RGB_COLORS, &px, NULL, 0);
    HGDIOBJ old = SelectObject(mem, bm);
    OvView v; memset(&v, 0, sizeof(v));
    v.shown = 1; v.timer = 12; v.list = 1; v.nitems = 3; v.nlines = 1;
    wcscpy(v.title, L"REMATCH?");
    wcscpy(v.items[0].label, L"Stage A"); wcscpy(v.items[1].label, L"Stage B"); wcscpy(v.items[2].label, L"Stage C");
    v.items[1].mark = 1; v.items[0].sel = 1;
    wcscpy(v.lines[0], L"Pick a stage");
    g_ov_hud_ping = 84; g_ov_hud_bars = 4;
    OvChat cm = c; cm.state = 2;
    for (int i = 0; i < 5; i++) { ov_draw_view(mem, W, H, &v); ov_draw_hud(mem, W, H); ov_draw_chat(mem, W, H, &c); ov_draw_chat(mem, W, H, &cm); }   /* warm-up: caches settle */
    DWORD before = GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS);
    for (int i = 0; i < 300; i++) { ov_draw_view(mem, W, H, &v); ov_draw_hud(mem, W, H); ov_draw_chat(mem, W, H, &c); ov_draw_chat(mem, W, H, &cm); }
    DWORD after = GetGuiResources(GetCurrentProcess(), GR_GDIOBJECTS);
    SelectObject(mem, old); DeleteObject(bm); DeleteDC(mem); ReleaseDC(NULL, scr);
    printf("GDI objects: %lu before, %lu after 300 redraws\n", before, after);
    if (after > before + 5) { printf("FAIL: the overlay leaks GDI objects\n"); return 1; }
    printf("PASS\n");
    return 0;
}
