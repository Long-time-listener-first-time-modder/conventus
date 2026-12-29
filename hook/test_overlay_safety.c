/* SPDX-License-Identifier: MIT */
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
static int g_family; static int ov_pad_family(void) { return g_family; }
static DWORD ov_read_pad(XState *st) { (void)st; return ERROR_DEVICE_NOT_CONNECTED; }
typedef DWORD (WINAPI *XGetStateFn)(DWORD, XState *);
static XGetStateFn g_xget_real;                           /* device filter: off without a hooked XInput */
static DWORD xget_read(DWORD i, XState *st) { (void)i; (void)st; return ERROR_DEVICE_NOT_CONNECTED; }
static volatile LONG g_dc_pass, g_dc_lost;
static int ov_bridge_port(void) { return 0; }
static int ov_hello_ok(void) { return 1; }
static int ov_game_focused(HWND g) { (void)g; return 1; }
static int ov_settings_path(wchar_t *p, size_t cap) { (void)p; (void)cap; return 0; }
static void rp_feed(const uint8_t *b, int n) { (void)b; (void)n; }
static void rp_tick(ULONGLONG now) { (void)now; }
#include "practice.inc.c"
#include "overlay.inc.c"
static void ov_stats(OvStats *o) { o->running = 1; o->ping = 84; o->rollbacks = 10; o->rbframes = 21; o->stalls = 0; }
static void ov_perf(OvPerf *o) { memset(o, 0, sizeof(*o)); }     /* the performance panel: test_perf.c */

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
    {   /* a menu that opens fades in; the same one redrawn, a new row or the countdown does not; the next menu does */
        OvView v; memset(&v, 0, sizeof(v));
        CHECK(ov_fade(&v, 0, 0, 1000) == 255, "fade: nothing up");
        v.shown = 1; wcscpy(v.title, L"YOU WIN");
        CHECK(ov_fade(&v, 0, 0, 2000) == 0, "fade: a menu starts see-through");
        int half = ov_fade(&v, 0, 0, 2000 + OV_FADE_MS / 2); CHECK(half > 100 && half < 255, "fade: half way");
        CHECK(ov_fade(&v, 0, 0, 2000 + OV_FADE_MS) == 255, "fade: done");
        v.items[1].sel = 1; v.timer = 9; v.tab = 2; CHECK(ov_fade(&v, 0, 0, 3000) == 255, "fade: not again while it stays");
        wcscpy(v.title, L"STAGE"); CHECK(ov_fade(&v, 0, 0, 4000) == 0, "fade: the next menu");
        v.hold = 1; CHECK(ov_fade(&v, 0, 0, 5000) == 255, "fade: hold draws nothing");
        v.shown = 0; CHECK(ov_fade(&v, 1, 0, 6000) == 0 && ov_fade(&v, 1, 0, 7000) == 255, "fade: the search panel");
        CHECK(ov_fade(&v, 0, 1, 8000) == 0 && ov_fade(&v, 0, 1, 9000) == 255 && ov_fade(&v, 0, 0, 9100) == 255, "fade: the watch view, then nothing up");
    }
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
    /* the Chat prompt sits in the bottom-right corner, inside the window */
    RECT wr; ov_chat_rect(1280, 720, &w, &wr);
    CHECK(wr.right <= 1280 && wr.bottom <= 720 && wr.left > 1280 / 2 && wr.top > 720 / 2 && wr.right - wr.left > 40, "chat prompt bottom-right");
    /* at every shape of screen the Chat / Hide score prompts stay inside the window and off the score bar */
    static const int sizes[][2] = { {1024,768}, {1280,720}, {1280,800}, {1280,1024}, {1600,1200}, {1920,1080}, {1920,1200}, {2560,1080}, {3440,1440}, {3840,2160} };
    for (int k = 0; k < (int)(sizeof(sizes) / sizeof(*sizes)); k++) {
        int sw = sizes[k][0], sh = sizes[k][1]; OvWatch t = w; RECT bar, both; OvPrompts P;
        t.bar = t.widget = 1; t.noscore = 0; t.unread = 99;
        ov_prompts(sw, sh, &t, &P); ov_score_bar(sw, sh, &bar);
        RECT x; IntersectRect(&x, &P.chat, &bar); IntersectRect(&both, &P.score, &bar);
        if (!IsRectEmpty(&x) || !IsRectEmpty(&both)) printf("%dx%d: ", sw, sh);
        CHECK(IsRectEmpty(&x) && IsRectEmpty(&both), "watch prompts clear of the score bar");
        CHECK(P.score.left >= 0 && P.score.top >= 0 && P.chat.right <= sw && P.chat.bottom <= sh && bar.left >= 0 && bar.right <= sw, "watch prompts and score bar inside the window");
    }
    const int W = 1280, H = 720;
    BITMAPINFO bi; memset(&bi, 0, sizeof(bi));
    bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = W; bi.bmiHeader.biHeight = -H;
    bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32; bi.bmiHeader.biCompression = BI_RGB;
    HDC scr = GetDC(NULL), mem = CreateCompatibleDC(scr);
    void *px = NULL;
    HBITMAP bm = CreateDIBSection(scr, &bi, DIB_RGB_COLORS, &px, NULL, 0);
    HGDIOBJ old = SelectObject(mem, bm);
    const uint32_t *p = (const uint32_t *)px;
#define COUNT_IN(r, col, n) do { n = 0; for (int yy = (r).top; yy < (r).bottom; yy++) for (int xx = (r).left; xx < (r).right; xx++) n += (p[(size_t)yy * W + xx] & 0x00FFFFFF) == OV_PX(col); } while (0)
    {   /* the score bar is the overlay's standard panel: the see-through panel fill inside the double gold frame */
        ov_fill(mem, 0, 0, W, H, OV_KEY); ov_draw_watch(mem, W, H, &w); GdiFlush();
        RECT bot = { W / 4, H * 3 / 4, W * 3 / 4, H }; size_t panel, line;
        COUNT_IN(bot, OV_PANEL, panel); COUNT_IN(bot, OV_LINE, line);
        CHECK(panel > 2000 && line > 200, "score bar: standard panel fill and gold frame");
        size_t red = 0, light = 0, dark = 0;                                    /* the names in the title VI's crimson gradient */
        for (int yy = bot.top; yy < bot.bottom; yy++) for (int xx = bot.left; xx < bot.right; xx++) {
            uint32_t c = p[(size_t)yy * W + xx] & 0x00FFFFFF; int r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
            if (r > g + 60 && r > b + 60) { red++; if (r > 210) light++; if (r < 175) dark++; }
        }
        CHECK(red > 100 && light > 5 && dark > 5, "score bar: names in the title VI's crimson gradient (light top, dark bottom)");
    }
    {   /* score:false hides the names/score bar (the spectator pressed Y / H); the prompts stay */
        const char *hid = "{\"view\":\"full\",\"widget\":true,\"score\":false,\"bar\":{\"left\":\"A\",\"right\":\"B\"}}";
        OvWatch h; CHECK(ov_parse_watch(hid, (int)strlen(hid), &h) && h.noscore == 1 && h.bar == 1, "score:false parsed");
        CHECK(w.noscore == 0, "score shown by default");
        ov_fill(mem, 0, 0, W, H, OV_KEY); ov_draw_watch(mem, W, H, &h); GdiFlush();
        RECT bot = { W / 4, H * 3 / 4, W * 3 / 4, H }; size_t panel; COUNT_IN(bot, OV_PANEL, panel);
        CHECK(panel == 0, "hidden score: no bar at the bottom centre");
    }
    {   /* the prompts: the launcher's button-hint style (chip + label, no box), Chat rightmost, Hide score left of it */
        RECT cr, sr; ov_chat_rect(W, H, &w, &cr); ov_score_rect(W, H, &w, &sr);
        CHECK(!IsRectEmpty(&sr) && sr.right <= cr.left && sr.top < cr.bottom && sr.bottom > cr.top, "Hide score left of Chat, same row");
        OvWatch nw = w; nw.widget = 0; RECT c0, s0; ov_chat_rect(W, H, &nw, &c0); ov_score_rect(W, H, &nw, &s0);
        CHECK(IsRectEmpty(&c0) && s0.right > W * 9 / 10, "no chat (a Stream): no Chat prompt, Hide score in the corner");
        OvWatch nb = w; nb.bar = 0; RECT s1; ov_score_rect(W, H, &nb, &s1);
        CHECK(IsRectEmpty(&s1), "no score bar: no Hide score prompt");
        RECT all; UnionRect(&all, &cr, &sr);
        unsigned long long sum[2] = { 0, 0 }; size_t ink[2] = { 0, 0 };
        for (int d = 0; d < 2; d++) {
            OvWatch x = w; x.pad = d;
            ov_fill(mem, 0, 0, W, H, OV_KEY); ov_draw_watch(mem, W, H, &x); GdiFlush();
            size_t pn, ln; COUNT_IN(all, OV_PANEL, pn); COUNT_IN(all, OV_LINE, ln);
            CHECK(pn == 0 && ln == 0, "prompts have no box behind them");
            for (int y = all.top; y < all.bottom; y++) for (int xx = all.left; xx < all.right; xx++) {
                uint32_t c = p[(size_t)y * W + xx] & 0x00FFFFFF;
                if (c != OV_PX(OV_KEY)) { ink[d]++; sum[d] += (unsigned long long)c * (unsigned long long)(xx + 1); }
            }
        }
        CHECK(ink[0] > 300 && ink[1] > 300, "prompts drawn for keyboard and pad");
        CHECK(sum[0] != sum[1], "keyboard and pad prompts differ");
    }
    /* text drawn straight over the game: the shadow's smoothed edge (black blended into the transparent key colour) becomes a
       see-through black, not a magenta fringe */
    CHECK(ov_px_alpha(OV_PX(OV_KEY)) == 0, "key colour: transparent");
    CHECK(ov_px_alpha(0x00800080u) == 0x7F000000u, "black/key blend: half see-through black");
    CHECK(ov_px_alpha(0x00FE00FEu) == 0x01000000u, "nearly key: nearly transparent black");
    CHECK(ov_px_alpha(0x00FFFFFFu) == 0xFFFFFFFFu, "white text: solid");
    CHECK((ov_px_alpha(OV_PX(OV_PANEL)) >> 24) == (uint32_t)g_oa[OC_PANEL], "panel: its alpha");
    {   /* the controller icons (ui/icons/pad, compiled by tools/art/gen_pad_icons.py): solid in the corner-less middle, empty corners */
        CHECK(OV_PI_COUNT == 10 && OV_PI_SIZE == 64, "ten icons, 64 px");
        CHECK((g_padicon[ov_pad_family()][OV_PI_A][0] >> 4) == 0 && (g_padicon[ov_pad_family()][OV_PI_A][32 * 64 + 4] >> 4) == 15, "A: corner empty, ring solid");
        CHECK((g_padicon[ov_pad_family()][OV_PI_A][20 * 64 + 30] & 15) > 8, "A: the letter is marked (drawn dark)");
        const unsigned char *lr = ov_dpad_lr();
        CHECK((lr[32 * 64 + 6] >> 4) == 15 && (lr[32 * 64 + 57] >> 4) == 15 && (lr[6 * 64 + 32] >> 4) == 6 && (lr[57 * 64 + 32] >> 4) == 6 && !lr[0], "d-pad cross: left and right solid, up and down faded");
        CHECK((lr[32 * 64 + 13] & 15) == 15 && (lr[32 * 64 + 50] & 15) == 15 && !(lr[13 * 64 + 32] & 15), "d-pad cross: an arrow on the arms in use");
        /* drawn in the prompts: the text colour fill and the dark letter, straight into the frame */
        OvWatch pd = w; pd.pad = 1;
        ov_fill(mem, 0, 0, W, H, OV_KEY); ov_draw_watch(mem, W, H, &pd); GdiFlush();
        RECT sr; ov_score_rect(W, H, &pd, &sr); size_t fillc = 0, letter = 0;
        for (int yy = sr.top; yy < sr.bottom; yy++) for (int xx = sr.left; xx < sr.left + (sr.bottom - sr.top); xx++) {   /* the icon's square */
            uint32_t c = p[(size_t)yy * W + xx] & 0x00FFFFFF; int r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
            if (c == OV_PX(OV_TEXT)) fillc++;
            else if (c && r < 120 && g < 120 && b < 120) letter++;            /* the letter (dark, smoothed into the fill) */
        }
        CHECK(fillc > 100 && letter > 10, "pad icon drawn: text-colour fill and a dark letter");
        HDC plain = CreateCompatibleDC(NULL); ov_pad_icon(plain, 0, 0, 32, OV_PI_Y); DeleteDC(plain);   /* not a DIB: nothing drawn, no crash */
    }
    /* which device the prompts show: the pad when one is connected, until a real key press; a later pad press wins back */
    CHECK(ov_legend_pad(1, 0, 0) == 1, "pad connected, nothing pressed: pad");
    CHECK(ov_legend_pad(0, 0, 0) == 0, "no pad: keyboard");
    CHECK(ov_legend_pad(1, 0, 500) == 0, "a key press: keyboard");
    CHECK(ov_legend_pad(1, 900, 500) == 1, "a pad press after it: pad");
    CHECK(ov_legend_pad(1, 500, 900) == 0, "a key press after that: keyboard");
    CHECK(ov_legend_pad(0, 900, 500) == 0, "pad unplugged: keyboard");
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
