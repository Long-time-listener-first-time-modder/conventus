/* SPDX-License-Identifier: MIT */
/* test_overlay.exe - draws overlay.inc.c over a stand-in "game" window and saves what is on screen there:
 *   out\test_overlay_view.bmp   the old row view (match offer / end notice style)
 *   out\test_overlay_menu.bmp   the after-battle menu (vertical rows, hints, countdown bar, score)
 *   out\test_overlay_hot.bmp    the after-battle menu in its last 10 s (seconds red too), Leave selected
 *   out\test_overlay_hold.bmp   the hold view (win animation): pads taken, nothing drawn
 *   out\test_overlay_list.bmp   the stage list
 *   out\test_overlay_hud.bmp    the in-fight HUD (no view)
 *   out\test_overlay_watch.bmp  the watch view in fullscreen: names/score bar at the bottom centre, chat widget bottom-right;
 *                               Tab and a click on the widget send TOGGLE (type 11), the game never sees them
 * The stand-in window takes the foreground; the views arrive as real UDP packets on the overlay's socket, as from the
 * bridge. PAD packets are not checked here (no controller); exit 0 when the three captures were written. */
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
static HWND g_game;
static SOCKET g_bridge;                                   /* the test plays the bridge */
static int g_bridge_port;
static HWND ov_find_game(void) { return g_game; }
static int g_family; static int ov_pad_family(void) { return g_family; }
static DWORD ov_read_pad(XState *st) { (void)st; return ERROR_DEVICE_NOT_CONNECTED; }
typedef DWORD (WINAPI *XGetStateFn)(DWORD, XState *);
static XGetStateFn g_xget_real = (XGetStateFn)1;          /* the device filter only runs with a hooked XInput */
static LONG g_pads = 1;                                   /* connected controller slots the test reports */
static DWORD xget_read(DWORD i, XState *st) { (void)st; return (g_pads >> i) & 1 ? ERROR_SUCCESS : ERROR_DEVICE_NOT_CONNECTED; }
static volatile LONG g_dc_pass, g_dc_lost;
static int g_devchanges;
static int ov_bridge_port(void) { return g_bridge_port; }
static int ov_hello_ok(void) { return 1; }
static int g_focused = 1;
static int ov_game_focused(HWND g) { (void)g; return g_focused; }
static int ov_settings_path(wchar_t *p, size_t cap) { (void)p; (void)cap; return 0; }
static void rp_feed(const uint8_t *b, int n) { (void)b; (void)n; }
static void rp_tick(ULONGLONG now) { (void)now; }   /* spectator replay: not in this test */
#define OV_PACKS_DIR L"out\\no_packs"                      /* the overlay's own look, whatever this PC has applied */
#include "practice.inc.c"
#include "overlay.inc.c"
static void ov_stats(OvStats *o) { o->running = 1; o->ping = 84; o->rollbacks = 10; o->rbframes = 21; o->stalls = 0; }
static void ov_perf(OvPerf *o) { memset(o, 0, sizeof(*o)); }     /* the performance panel: test_perf.c */

static int g_own_key, g_game_keys, g_game_clicks, g_pad_a, g_toggles, g_menu;                           /* keys the game saw; PAD 'A' packets the bridge got */
static int g_closes;
static LRESULT CALLBACK game_proc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
    if (m == WM_KEYDOWN && (!lp || g_own_key)) g_game_keys++;     /* the test's own keys: a real one typed meanwhile has a scan code in lp */
    if (m == WM_DEVICECHANGE) g_devchanges++;
    if (m == WM_CLOSE) { g_closes++; return 0; }
    if (m == WM_LBUTTONDOWN) g_game_clicks++;
    if (m == WM_PAINT) {                                  /* a "fight scene": a gradient stand-in */
        PAINTSTRUCT ps; HDC dc = BeginPaint(w, &ps); RECT r; GetClientRect(w, &r);
        for (int y = 0; y < r.bottom; y += 8) { RECT b = { 0, y, r.right, y + 8 }; HBRUSH br = CreateSolidBrush(RGB(40 + y / 8, 60, 90)); FillRect(dc, &b, br); DeleteObject(br); }
        EndPaint(w, &ps); return 0;
    }
    return DefWindowProcW(w, m, wp, lp);
}

static int save_bmp(const char *path, HWND w) {
    RECT r; GetClientRect(w, &r); POINT o = { 0, 0 }; ClientToScreen(w, &o);
    HDC scr = GetDC(NULL), mem = CreateCompatibleDC(scr);
    HBITMAP bm = CreateCompatibleBitmap(scr, r.right, r.bottom);
    SelectObject(mem, bm);
    BitBlt(mem, 0, 0, r.right, r.bottom, scr, o.x, o.y, SRCCOPY);
    BITMAPINFOHEADER bi; memset(&bi, 0, sizeof(bi));
    bi.biSize = sizeof(bi); bi.biWidth = r.right; bi.biHeight = r.bottom; bi.biPlanes = 1; bi.biBitCount = 24;
    int stride = ((r.right * 3 + 3) & ~3), size = stride * r.bottom;
    uint8_t *px = malloc(size);
    GetDIBits(mem, bm, 0, r.bottom, px, (BITMAPINFO *)&bi, DIB_RGB_COLORS);
    BITMAPFILEHEADER fh; memset(&fh, 0, sizeof(fh));
    fh.bfType = 0x4D42; fh.bfOffBits = sizeof(fh) + sizeof(bi); fh.bfSize = fh.bfOffBits + size;
    FILE *f = fopen(path, "wb"); int ok = f != NULL;
    if (f) { fwrite(&fh, sizeof(fh), 1, f); fwrite(&bi, sizeof(bi), 1, f); fwrite(px, size, 1, f); fclose(f); }
    free(px); DeleteObject(bm); DeleteDC(mem); ReleaseDC(NULL, scr);
    return ok;
}

static struct sockaddr_in g_ov_addr;                       /* learned from the overlay's HELLO */
static void pump(int ms) {
    ULONGLONG end = GetTickCount64() + ms;
    while (GetTickCount64() < end) {
        MSG m; while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); }
        uint8_t b[64]; struct sockaddr_in from; int fl = sizeof(from);
        int n = recvfrom(g_bridge, (char *)b, sizeof(b), 0, (struct sockaddr *)&from, &fl);
        if (n >= 4 && b[0] == 'S' && b[3] == 1) g_ov_addr = from;
        if (n >= 5 && b[0] == 'S' && b[3] == 3 && b[4] == 5) g_pad_a++;
        if (n >= 5 && b[0] == 'S' && b[3] == 3 && b[4] == PM_CODE_MENU) g_menu++;
        if (n >= 4 && b[0] == 'S' && b[3] == 11) g_toggles++;
        Sleep(10);
    }
}
static void send_pkt(int type, const char *json) {
    uint8_t b[2048] = { 'S', '6', 1, (uint8_t)type }; int n = (int)strlen(json); memcpy(b + 4, json, n);
    sendto(g_bridge, (const char *)b, 4 + n, 0, (struct sockaddr *)&g_ov_addr, sizeof(g_ov_addr));
}

/* the countdown bar as the player sees it: the longest red run on the screen inside the game window (0: none) */
static int red_run(void) {
    RECT r; GetClientRect(g_game, &r); POINT o = { 0, 0 }; ClientToScreen(g_game, &o);
    BITMAPINFO bi; memset(&bi, 0, sizeof(bi)); bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = r.right; bi.bmiHeader.biHeight = -r.bottom; bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32;
    HDC scr = GetDC(NULL), mem = CreateCompatibleDC(scr); uint32_t *px = NULL; HBITMAP bm = CreateDIBSection(scr, &bi, DIB_RGB_COLORS, (void **)&px, NULL, 0); HGDIOBJ old = SelectObject(mem, bm);
    BitBlt(mem, 0, 0, r.right, r.bottom, scr, o.x, o.y, SRCCOPY); GdiFlush();
    int best = 0;
    for (int y = r.bottom / 3; y < r.bottom; y += 2) for (int x = 0, n = 0; x < r.right; x++) {
        uint32_t c = px[y * r.right + x]; int R = (c >> 16) & 255, G = (c >> 8) & 255, B = c & 255;
        n = R > 190 && G < 95 && B < 95 ? n + 1 : 0; if (n > best) best = n;
    }
    SelectObject(mem, old); DeleteObject(bm); DeleteDC(mem); ReleaseDC(NULL, scr);
    return best;
}
/* the bar is red from the start and shrinks in small steps, also between the bridge's packets and when the menu changes */
static int bar_test(void) {
    static const char *F = "{\"title\":\"YOU WIN\",\"timer\":%d,\"left\":%d,\"total\":30,\"timerHot\":false,\"items\":[{\"label\":\"Rematch\",\"sel\":%s},{\"label\":\"Leave\",\"sel\":%s}]}";
    char j[512]; int w0 = 0, last = 0, steps = 0, worst = 0, grew = 0; ULONGLONG t0 = GetTickCount64(), sent = 0;
    while (GetTickCount64() - t0 < 3000) {
        ULONGLONG t = GetTickCount64() - t0;
        if (!sent || t0 + t - sent >= 500) {
            int left = 28000 - (int)t, down = t > 1500; sent = t0 + t;
            snprintf(j, sizeof(j), F, (left + 999) / 1000, left, down ? "false" : "true", down ? "true" : "false"); send_pkt(4, j);
        }
        pump(15);
        if (t < 400) continue;
        int w = red_run();
        if (!w0) { w0 = last = w; continue; }
        if (w != last) { steps++; if (last - w > worst) worst = last - w; if (w > last) grew++; }
        last = w;
    }
    int ok = w0 > 400 && steps >= 15 && worst <= 6 && !grew;
    printf("%s countdown bar: %d px red at the start, %d steps in 2.6 s, biggest %d px, grew %d times\n", ok ? "ok  " : "FAIL", w0, steps, worst, grew);
    return ok;
}

static int look(const char *packs, const char *out, int W, int H);
int main(int argc, char **argv) {
    if ((argc == 4 || argc == 6) && !strcmp(argv[1], "--look")) return look(argv[2], argv[3], argc == 6 ? atoi(argv[4]) : 1920, argc == 6 ? atoi(argv[5]) : 1080);
    SetProcessDPIAware();
    WSADATA wsa; WSAStartup(MAKEWORD(2, 2), &wsa);
    g_bridge = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    struct sockaddr_in me; memset(&me, 0, sizeof(me)); me.sin_family = AF_INET; me.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bind(g_bridge, (struct sockaddr *)&me, sizeof(me));
    int ml = sizeof(me); getsockname(g_bridge, (struct sockaddr *)&me, &ml); g_bridge_port = ntohs(me.sin_port);
    u_long nb = 1; ioctlsocket(g_bridge, FIONBIO, &nb);

    WNDCLASSW wc; memset(&wc, 0, sizeof(wc)); wc.lpfnWndProc = game_proc; wc.hInstance = GetModuleHandleW(NULL); wc.lpszClassName = L"TestGame";
    RegisterClassW(&wc);
    RECT r = { 0, 0, 1280, 720 }; AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, FALSE);
    g_game = CreateWindowW(L"TestGame", L"stand-in game", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 60, 60, r.right - r.left, r.bottom - r.top, NULL, NULL, wc.hInstance, NULL);
    SetForegroundWindow(g_game);
    ov_init();
    pump(1500);
    if (!g_ov_addr.sin_port) { printf("FAIL: no HELLO from the overlay\n"); return 1; }
    send_pkt(5, "{\"me\":\"Wired\",\"opp\":\"Wi-Fi\",\"p1\":\"Alpha_One\",\"p2\":\"Bravo-Two\"}");
    const char *view = "{\"title\":\"YOU WIN\",\"timer\":8,\"timerHot\":true,\"list\":false,\"items\":["
        "{\"label\":\"Rematch\",\"sel\":true,\"dim\":false},{\"label\":\"Stage Select\",\"sel\":false,\"dim\":true},"
        "{\"label\":\"Character Select\",\"sel\":false,\"dim\":false},{\"label\":\"Return to Search\",\"sel\":false,\"dim\":false},"
        "{\"label\":\"OK\",\"sel\":false,\"dim\":false}],\"lines\":[\"Stage: STG001\",\"You: Gr\xc3\xb8h  (Ready)    Opponent: Astaroth\","
        "\"Opponent is choosing the stage\"]}";
    send_pkt(4, view); pump(600);
    int ok = save_bmp("out\\test_overlay_view.bmp", g_game);
    ok &= bar_test();
    const char *menu = "{\"title\":\"YOU WIN\",\"timer\":24,\"total\":30,\"timerHot\":false,\"score\":\"Set 2-1  (first to 3)\",\"list\":false,\"items\":["
        "{\"label\":\"Rematch\",\"hint\":\"Same fighters, same stage\",\"sel\":true},"
        "{\"label\":\"Change character\",\"hint\":\"Pick a new fighter\",\"sel\":false},"
        "{\"label\":\"Change stage\",\"hint\":\"Same fighters, new stage\",\"sel\":false},"
        "{\"label\":\"Leave\",\"hint\":\"Forfeit the set\",\"sep\":true,\"sel\":false}],"
        "\"me\":\"Gr\xc3\xb8h\",\"meReady\":false,\"opp\":\"Astaroth\",\"oppReady\":true,\"stage\":\"Ostrheinsburg Castle\",\"status\":\"Opponent wants a rematch\",\"act\":true,\"lines\":[\"Promoted to Knight I\"]}";
    send_pkt(4, menu); pump(600);
    ok &= save_bmp("out\\test_overlay_menu.bmp", g_game);
    int info_ok = g_ov_view.info && !g_ov_view.me_ready && g_ov_view.opp_ready && g_ov_view.act && !wcscmp(g_ov_view.stage, L"Ostrheinsburg Castle") && !wcscmp(g_ov_view.opp, L"Astaroth");
    printf("menu fields %s\n", info_ok ? "ok" : "FAILED"); ok &= info_ok;
    const char *hot = "{\"title\":\"YOU LOSE\",\"timer\":7,\"total\":30,\"timerHot\":true,\"score\":\"\",\"list\":false,\"items\":["
        "{\"label\":\"Ready\",\"hint\":\"Start with Sophitia\",\"sel\":false},"
        "{\"label\":\"Change character\",\"hint\":\"Pick a new fighter\",\"sel\":false},"
        "{\"label\":\"Change stage\",\"hint\":\"Opponent is choosing\",\"dim\":true,\"sel\":false},"
        "{\"label\":\"Leave\",\"hint\":\"Back to the lobby\",\"sep\":true,\"sel\":true}],"
        "\"me\":\"Sophitia\",\"meReady\":true,\"opp\":\"Kilik\",\"oppReady\":false,\"stage\":\"Shrine of Eurydice: Cloud Sanctuary\",\"status\":\"Waiting for opponent...  (B: cancel)\",\"act\":false,\"lines\":[]}";
    send_pkt(4, hot); pump(600);
    ok &= save_bmp("out\\test_overlay_hot.bmp", g_game);
    send_pkt(4, "{\"hold\":true}"); pump(600);
    ok &= save_bmp("out\\test_overlay_hold.bmp", g_game);
    int hold_ok = g_ov_capture == 1 && g_ov_view.hold;
    printf("hold view: capture %ld, hold %d %s\n", g_ov_capture, g_ov_view.hold, hold_ok ? "ok" : "FAILED");
    ok &= hold_ok;
    char list[2048] = "{\"title\":\"YOU LOSE\",\"timer\":22,\"timerHot\":false,\"list\":true,\"items\":[";
    for (int i = 0; i < 10; i++) {
        char it[128]; sprintf(it, "%s{\"label\":\"STG%03d\",\"sel\":%s,\"mark\":%s}", i ? "," : "", i + 1, i == 3 ? "true" : "false", i == 0 ? "true" : "false");
        strcat(list, it);
    }
    strcat(list, "],\"lines\":[\"Stage: STG001\",\"Choose the stage (B: back)\"]}");
    send_pkt(4, list); pump(600);
    ok &= save_bmp("out\\test_overlay_list.bmp", g_game);
    send_pkt(4, ""); pump(1500);                           /* hide the view: the HUD shows (stats say running) */
    ok &= save_bmp("out\\test_overlay_hud.bmp", g_game);
    printf("capture %s; overlay capture flag after hide = %ld\n", ok ? "ok" : "FAILED", g_ov_capture);
    if (g_ov_capture != 0) ok = 0;
    /* the player clicked away: the HUD stays, right above the game and no longer over everything; a window over the game
     * covers both; back in the game it is topmost again */
    #define OV_TOP ((GetWindowLongPtrW(g_ov_wnd, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0)
    int away_ok = OV_TOP;
    g_focused = 0; pump(400);
    away_ok = away_ok && IsWindowVisible(g_ov_wnd) && !OV_TOP;
    HWND other = CreateWindowW(L"TestGame", L"another window", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 200, 200, 400, 300, NULL, NULL, wc.hInstance, NULL);
    SetWindowPos(other, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); pump(400);
    int seen = 0; for (HWND z = GetTopWindow(NULL); z; z = GetWindow(z, GW_HWNDNEXT)) {
        if (z == other) { away_ok = away_ok && seen == 0; seen = 1; } else if (z == g_ov_wnd) { away_ok = away_ok && seen == 1; seen = 2; } else if (z == g_game) { away_ok = away_ok && seen == 2; seen = 3; }
    }
    away_ok = away_ok && seen == 3;
    DestroyWindow(other); g_focused = 1; pump(400);
    away_ok = away_ok && IsWindowVisible(g_ov_wnd) && OV_TOP;
    printf("clicked away: the overlay stays above the game only: %s\n", away_ok ? "ok" : "FAILED");
    ok &= away_ok;
    /* taskkill (the launcher closing the game) asks the topmost visible window: the overlay passes it on and stays */
    HWND ovw = g_ov_wnd; PostMessageW(ovw, WM_CLOSE, 0, 0); pump(400);
    int close_ok = g_closes == 1 && IsWindow(ovw);
    printf("asked to close: the game is asked (%d), the overlay stays: %s\n", g_closes, close_ok ? "ok" : "FAILED");
    ok &= close_ok;
    /* review #6: while the overlay is up, Enter reaches the overlay (PAD A), not the game */
    send_pkt(4, view); pump(400);
    PostMessageW(g_game, WM_KEYDOWN, VK_RETURN, 0); pump(400);
    int keys_ok = g_pad_a == 1 && g_game_keys == 0;
    send_pkt(4, ""); pump(300);
    PostMessageW(g_game, WM_KEYDOWN, VK_RETURN, 0); pump(300);   /* overlay gone: the game gets its keys again */
    keys_ok = keys_ok && g_game_keys == 1;
    printf("keyboard: overlay got %d A, game saw %d key(s) %s\n", g_pad_a, g_game_keys, keys_ok ? "ok" : "FAILED");
    /* review #7: odd JSON must not hang the overlay thread - a valid view after it still shows */
    send_pkt(4, "{\"items\":[5,null,[1],\"x\"],\"title\":\"X\",\"timer\":12345678901234567890"); pump(300);
    send_pkt(4, view); pump(400);
    int json_ok = g_ov_view.shown && g_ov_view.nitems == 5;
    printf("odd JSON then a valid view: %s\n", json_ok ? "ok" : "FAILED (overlay thread stuck)");
    /* watch view, fullscreen: bar + widget drawn; Tab and a click on the widget go to the bridge as TOGGLE, not to the game */
    send_pkt(4, ""); pump(300);                                              /* the after-battle view off first */
    int keys0 = g_game_keys;
    send_pkt(10, "{\"view\":\"full\",\"unread\":4,\"widget\":true,\"bar\":{\"left\":\"Alpha_One\",\"right\":\"Bravo-Two\",\"sl\":2,\"sr\":1,\"ft\":3}}");
    pump(600);
    int watch_ok = save_bmp("out\\test_overlay_watch.bmp", g_game);
    /* the game mod makes the game window topmost too (side / full): the overlay must stay above it when the game is raised */
    SetWindowPos(g_game, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); pump(400);
    int above = 0;
    for (HWND w = GetWindow(g_game, GW_HWNDPREV); w; w = GetWindow(w, GW_HWNDPREV)) if (w == g_ov_wnd) above = 1;
    printf("watch: overlay above a topmost game window: %s\n", above ? "ok" : "FAILED");
    watch_ok = watch_ok && above;
    PostMessageW(g_game, WM_KEYDOWN, VK_TAB, 0); pump(300);
    watch_ok = watch_ok && g_toggles == 1 && g_game_keys == keys0;
    RECT cr; GetClientRect(g_game, &cr); RECT wr; OvWatch cw = g_ov_watch; ov_chat_rect(cr.right, cr.bottom, &cw, &wr);
    LPARAM in = MAKELPARAM((wr.left + wr.right) / 2, (wr.top + wr.bottom) / 2), out = MAKELPARAM(40, 40);
    PostMessageW(g_game, WM_LBUTTONDOWN, MK_LBUTTON, in); PostMessageW(g_game, WM_LBUTTONUP, 0, in); pump(300);
    watch_ok = watch_ok && g_toggles == 2 && g_game_clicks == 0;
    PostMessageW(g_game, WM_LBUTTONDOWN, MK_LBUTTON, out); PostMessageW(g_game, WM_LBUTTONUP, 0, out); pump(300);
    watch_ok = watch_ok && g_toggles == 2 && g_game_clicks == 1;             /* outside the widget: the game's click */
    PostMessageW(g_game, WM_KEYDOWN, 'A', 0); PostMessageW(g_game, WM_CHAR, 'a', 0); pump(300);   /* a spectator never plays: keys stay away from the game */
    watch_ok = watch_ok && g_game_keys == keys0;
    PostMessageW(g_game, WM_KEYDOWN, VK_ESCAPE, 0); pump(300);               /* Esc in fullscreen: back to the chat, like the launcher */
    watch_ok = watch_ok && g_toggles == 3 && g_game_keys == keys0;
    printf("watch: game keys blocked, Esc toggles: %s\n", g_toggles == 3 && g_game_keys == keys0 ? "ok" : "FAILED");
    watch_ok = watch_ok && g_ov_watching == 1;                               /* the XInput hook gives the game idle pads */
    send_pkt(10, "{\"view\":\"side\",\"unread\":0,\"widget\":true}"); pump(300);
    PostMessageW(g_game, WM_LBUTTONDOWN, MK_LBUTTON, in); pump(300);         /* side by side: no widget to click */
    watch_ok = watch_ok && g_toggles == 3 && g_game_clicks == 2;
    PostMessageW(g_game, WM_KEYDOWN, VK_TAB, 0); pump(300);                  /* Tab still switches back */
    watch_ok = watch_ok && g_toggles == 4 && g_game_keys == keys0;
    send_pkt(10, ""); pump(300);
    watch_ok = watch_ok && g_ov_watching == 0;
    PostMessageW(g_game, WM_KEYDOWN, VK_TAB, 0); pump(300);                  /* not watching: Tab is the game's again */
    watch_ok = watch_ok && g_toggles == 4 && g_game_keys == keys0 + 1;
    printf("watch: capture, Tab and widget click %s (toggles %d, game clicks %d)\n", watch_ok ? "ok" : "FAILED", g_toggles, g_game_clicks);
    /* device filter: a notice with no controller change never reaches the game; a lost or added pad does, once */
    dc_poll();                                                                /* first look: pad 0 connected */
    PostMessageW(g_game, WM_DEVICECHANGE, 7, 0); pump(100);
    for (int i = 0; i < 30; i++) { dc_poll(); Sleep(100); }
    int dc_ok = g_devchanges == 0;
    g_pads = 0;                                                               /* battery died */
    PostMessageW(g_game, WM_DEVICECHANGE, 7, 0); pump(100);
    for (int i = 0; i < 5; i++) { dc_poll(); Sleep(100); } pump(200);
    dc_ok = dc_ok && g_devchanges == 1;
    g_pads = 1;                                                               /* new pad, after the passed notice: its look sees it */
    for (int i = 0; i < 5; i++) { dc_poll(); Sleep(100); } pump(200);
    dc_ok = dc_ok && g_devchanges == 2;
    PostMessageW(g_game, WM_DEVICECHANGE, 7, 0); pump(100);                  /* then noise again: kept */
    for (int i = 0; i < 5; i++) { dc_poll(); Sleep(100); } pump(200);
    dc_ok = dc_ok && g_devchanges == 2;
    /* a short dropout: the game read "not connected" and polls that slot no more, but the pad is back before the look */
    InterlockedOr(&g_dc_lost, 1);
    PostMessageW(g_game, WM_DEVICECHANGE, 7, 0); pump(100);
    for (int i = 0; i < 5; i++) { dc_poll(); Sleep(100); } pump(200);
    dc_ok = dc_ok && g_devchanges == 3;
    InterlockedOr(&g_dc_lost, 1 | 8);                                         /* the same without any Windows notice; slot 3 was never in use */
    for (int i = 0; i < 6; i++) { dc_poll(); Sleep(100); } pump(200);
    dc_ok = dc_ok && g_devchanges == 4;
    InterlockedOr(&g_dc_lost, 8);
    for (int i = 0; i < 6; i++) { dc_poll(); Sleep(100); } pump(200);
    dc_ok = dc_ok && g_devchanges == 4;
    printf("device filter %s (notices reaching the game %d, want 4)\n", dc_ok ? "ok" : "FAILED", g_devchanges);
    /* Practice menu: Tab and Esc open it while the bridge keeps the flag alive, and the game never sees them */
    /* a ranked search: the compass comes, turns, and goes under a menu and with the flag */
    send_pkt(4, ""); send_pkt(19, "\x09"); pump(500);
    ok &= save_bmp("out\\test_overlay_search.bmp", g_game);
    RECT sr = g_ov_search_at; int sn = sr.right - sr.left, turned = 0, gold = 0; static uint32_t was[128 * 128];
    int search_ok = g_ov_search && sn > 8 && sn <= 128 && g_ov_px;
    for (int k = 0; search_ok && k < 2; k++, pump(400)) for (int y = 0; y < sn; y++) for (int x = 0; x < sn; x++) {
        uint32_t c = g_ov_px[(size_t)(sr.top + y) * g_ov_sz.cx + sr.left + x];
        if (k) turned += c != was[y * sn + x]; else gold += (c >> 24) == 255 && ((c >> 16) & 255) > (c & 255) + 40;
        was[y * sn + x] = c;
    }
    send_pkt(19, "\x01"); pump(200);
    search_ok = search_ok && turned > 20 && gold > 60 && !g_ov_search;
    ok &= search_ok; printf("%s search compass: %d px, %d gold, %d changed while it turned\n", search_ok ? "ok  " : "FAIL", sn, gold, turned);
    keys0 = g_game_keys;
    send_pkt(19, "\x01"); pump(200);
    PostMessageW(g_game, WM_KEYDOWN, VK_TAB, 0); PostMessageW(g_game, WM_KEYDOWN, VK_ESCAPE, 0); pump(200);
    int pm_ok = g_menu == 2 && g_game_keys == keys0;
    PostMessageW(g_game, WM_KEYDOWN, 'K', 0); pump(100);
    pm_ok = pm_ok && g_game_keys == keys0 + 1;
    send_pkt(4, "{\"menu\":true,\"title\":\"PRACTICE\",\"tabs\":[\"Training\",\"Dummy\",\"Gauges\",\"Position\",\"Display\"],\"tab\":1,\"items\":["
        "{\"label\":\"Mode\",\"hint\":\"Free\",\"val\":true,\"sel\":true},{\"label\":\"Settings slot\",\"hint\":\"No. 1\",\"val\":true},"
        "{\"label\":\"Action 1\",\"hint\":\"Crouch: Normal\"},{\"label\":\"Reset this page\",\"sep\":true}],\"lines\":[\"What the dummy does\"],"
        "\"keys\":[\"a:Select\",\"lr:Change\",\"pages:Page\",\"b:Back\"]}"); pump(400);
    ok &= save_bmp("out\\test_overlay_practice.bmp", g_game);
    pm_ok = pm_ok && g_ov_view.ntabs == 5 && g_ov_view.nkeys == 4 && g_ov_view.items[0].val && !wcscmp(g_ov_view.keys[3].label, L"Back");
    PostMessageW(g_game, WM_KEYDOWN, VK_TAB, 0); pump(200);
    pm_ok = pm_ok && g_menu == 3;
    g_own_key = 1; ov_game_key(VK_DOWN); g_own_key = 0; pm_ok = pm_ok && g_game_keys == keys0 + 2;          /* our own list keys pass the capture */
    send_pkt(4, ""); pump(3300);                                              /* the launcher is gone: the game's again */
    PostMessageW(g_game, WM_KEYDOWN, VK_TAB, 0); pump(200);
    pm_ok = pm_ok && g_game_keys == keys0 + 3 && g_pm_flags == 0;
    printf("practice menu %s (menu %d, game keys %d)\n", pm_ok ? "ok" : "FAILED", g_menu, g_game_keys - keys0);
    return ok && keys_ok && json_ok && watch_ok && dc_ok && pm_ok ? 0 : 1;
}

/* test_overlay --look <packs folder> <out.bmp> [width height]: no windows; four pictures (1920x1080, or that size) below each other (names + ping bar, the
 * after-battle menu, the Practice menu, the score bar) in that folder's overlay.json look, over a stand-in scene. Exit 0
 * when drawn and every see-through part of the look has its own colour and alpha. */
static int look(const char *packs, const char *out, int W, int H) {
    enum { N = 4 };
    wchar_t dir[MAX_PATH]; MultiByteToWideChar(CP_ACP, 0, packs, -1, dir, MAX_PATH);
    ov_load_font(); ov_load_style(dir);
    wcscpy(g_ov_name[0], L"Alpha_One"); wcscpy(g_ov_name[1], L"Bravo-Two \x6b66"); wcscpy(g_ov_ct_me, L"Wired"); wcscpy(g_ov_ct_opp, L"Wi-Fi");
    g_ov_hud_ping = 84; g_ov_hud_bars = 3; g_ov_hud_rb = 1.2;
    static const char *menu = "{\"title\":\"YOU WIN\",\"timer\":24,\"total\":30,\"score\":\"Set 2-1  (first to 3)\",\"items\":["
        "{\"label\":\"Rematch\",\"hint\":\"Same fighters, same stage\",\"sel\":true},{\"label\":\"Change character\",\"hint\":\"Pick a new fighter\"},"
        "{\"label\":\"Change stage\",\"hint\":\"Opponent is choosing\",\"dim\":true},{\"label\":\"Leave\",\"hint\":\"Forfeit the set\",\"sep\":true}],"
        "\"me\":\"Gr\xc3\xb8h\",\"meReady\":false,\"opp\":\"Astaroth\",\"oppReady\":true,\"stage\":\"Shrine of Eurydice: Cloud Sanctuary\",\"status\":\"Opponent changed the stage - press Ready to fight\",\"act\":true,\"lines\":[\"Friendly match (ranked series rate their first 3 matches)\"]}";
    static const char *prac = "{\"menu\":true,\"title\":\"PRACTICE\",\"tabs\":[\"Training\",\"Dummy\",\"Gauges\",\"Position\",\"Display\"],\"tab\":1,\"items\":["
        "{\"label\":\"Mode\",\"hint\":\"Free\",\"val\":true,\"sel\":true},{\"label\":\"Settings slot\",\"hint\":\"No. 1\",\"val\":true},"
        "{\"label\":\"Action 1\",\"hint\":\"Crouch: Normal\"},{\"label\":\"Reset this page\",\"sep\":true}],\"lines\":[\"What the dummy does\"],"
        "\"keys\":[\"a:Select\",\"lr:Change\",\"pages:Page\",\"b:Back\"]}";
    OvWatch w; memset(&w, 0, sizeof(w)); w.view = 2; w.widget = w.bar = 1; w.unread = 4; w.sl = 2; w.sr = 1; w.ft = 3; wcscpy(w.left, L"Alpha_One"); wcscpy(w.right, L"Bravo-Two");
    BITMAPINFO bi; memset(&bi, 0, sizeof(bi)); bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = W; bi.bmiHeader.biHeight = -H; bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32;
    HDC dc = CreateCompatibleDC(NULL); uint32_t *px = NULL; SelectObject(dc, CreateDIBSection(dc, &bi, DIB_RGB_COLORS, (void **)&px, NULL, 0));
    FILE *f = fopen(out, "wb"); if (!f || !px) return 1;
    BITMAPFILEHEADER fh; memset(&fh, 0, sizeof(fh)); bi.bmiHeader.biHeight = -H * N;
    fh.bfType = 0x4D42; fh.bfOffBits = sizeof(fh) + sizeof(bi.bmiHeader); fh.bfSize = fh.bfOffBits + W * H * N * 4;
    fwrite(&fh, sizeof(fh), 1, f); fwrite(&bi.bmiHeader, sizeof(bi.bmiHeader), 1, f);
    for (int k = 0; k < N; k++) {
        ov_fill(dc, 0, 0, W, H, OV_KEY); g_ov_npt = 0;
        OvView v;
        if (k == 0) ov_draw_hud(dc, W, H);
        else if (k == 3) ov_draw_watch(dc, W, H, &w);
        else { const char *j = k == 1 ? menu : prac; if (!ov_parse_view(j, (int)strlen(j), &v)) return 1; ov_draw_view(dc, W, H, &v); }
        GdiFlush();
        RECT all = { 0, 0, W, H }; ov_finish(px, W, &all, 0);
        for (int i = 0; i < W * H; i++) {                  /* as UpdateLayeredWindow would: over a bluish-grey scene, light to dark */
            uint32_t c = px[i], a = c >> 24; int y = i / W, x = i % W, s = 40 + (x * 120 / W) + (y * 50 / H) + ((x / 40 + y / 40) & 1) * 8;
            uint32_t r = ((c >> 16) & 255) + s * (255 - a) / 255, g = ((c >> 8) & 255) + (s + 8) * (255 - a) / 255, b = (c & 255) + (s + 24) * (255 - a) / 255;
            px[i] = (r << 16) | (g << 8) | b;
        }
        fwrite(px, 4, W * H, f);
    }
    fclose(f);
    int ok = 1;
    for (int i = 0; i < OC_N; i++) { int a = (int)(ov_px_alpha(OV_PX(g_oc[i])) >> 24); if (a != (i < OC_SEE ? g_oa[i] : 255)) { printf("colour %d shows with alpha %d\n", i, a); ok = 0; } }
    printf("look drawn (pack fonts: overlay %ls, names %ls): %s\n", g_ov_pface[0] ? g_ov_pface : L"-", g_ov_nface[0] ? g_ov_nface : L"-", ok ? "ok" : "FAILED");
    return ok ? 0 : 1;
}
