/* overlay.inc.c - the launcher's after-battle overlay and the in-fight connection HUD, #included by sc6hook.c (and by
 * test_overlay.c with stand-ins).
 *
 * The bridge decides everything (bridge/src/postbattle.js); this file only draws what it is sent and reports buttons:
 *   bridge -> DLL  'S' '6' 1 4 <JSON view>   the overlay ({title,timer,timerHot,list,items:[{label,sel,dim,mark}],lines:[]});
 *                                             an empty body hides it. Re-sent every 250 ms while open.
 *   bridge -> DLL  'S' '6' 1 5 <JSON>        HUD connection types {me, opp}
 *   DLL -> bridge  'S' '6' 1 1               HELLO (every second, so the bridge knows where to send)
 *   DLL -> bridge  'S' '6' 1 3 <u8 btn>      PAD: 1 up 2 down 3 left 4 right 5 A 6 B (player 1's controller, edges)
 *   DLL -> bridge  'S' '6' 1 6 <text>        WARN (exclusive fullscreen: the overlay cannot show)
 * Drawing: a click-through, never-activated, topmost layered popup over the game window's client area (colour key
 * magenta), redrawn with GDI. Shown only while the game window is visible and in the foreground.
 * Controller: while a view is shown, g_ov_capture is set and the XInputGetState hook (autopad.inc.c) gives the game an
 * idle pad 0/1, so the game's own result menu never opens; this thread reads the real pad for the overlay instead.
 * A view not refreshed for 3 s is dropped (bridge gone): the game never stays without its controller.
 *
 * The includer provides: hlog(), ov_find_game(), ov_read_pad(XState *), ov_stats(OvStats *), ov_bridge_port(),
 * ov_hello_ok(), ov_settings_path(wchar_t *, size_t), ov_game_focused(HWND).
 */
#pragma comment(lib, "gdi32.lib")

typedef struct { wchar_t label[64]; int sel, dim, mark; } OvItem;
typedef struct {
    int shown, timer, hot, list, nitems, nlines;
    wchar_t title[48];
    OvItem items[12];
    wchar_t lines[6][128];
} OvView;
typedef struct { int running; int ping; LONG64 rollbacks, rbframes, stalls; } OvStats;
static void ov_stats(OvStats *o);                             /* provided by the includer */

static volatile LONG g_ov_capture;
static CRITICAL_SECTION g_ov_cs;
static OvView g_ov_view;
static wchar_t g_ov_ct_me[16] = L"?", g_ov_ct_opp[16] = L"?";
static ULONGLONG g_ov_view_at;
static HWND g_ov_wnd;
static SOCKET g_ov_sock = INVALID_SOCKET;
static int g_ov_hud_on, g_ov_hud_ping, g_ov_hud_bars;
static double g_ov_hud_rb;

/* ---------- minimal JSON reader for the view (the bridge's own output, so a smallf subset is enough) ---------- */
typedef struct { const char *p, *e; } Js;
static void js_ws(Js *j) { while (j->p < j->e && (*j->p == ' ' || *j->p == '\n' || *j->p == '\r' || *j->p == '\t')) j->p++; }
static int js_str(Js *j, wchar_t *out, int cap) {            /* reads a JSON string (UTF-8) into out; 0 on error */
    char tmp[512]; int n = 0;
    js_ws(j);
    if (j->p >= j->e || *j->p != '"') return 0;
    j->p++;
    while (j->p < j->e && *j->p != '"') {
        char c = *j->p++;
        if (c == '\\' && j->p < j->e) {
            c = *j->p++;
            if (c == 'n') c = ' ';
            else if (c == 'u') { j->p += (j->e - j->p >= 4) ? 4 : (j->e - j->p); c = '?'; }
        }
        if (n < (int)sizeof(tmp) - 1) tmp[n++] = c;
    }
    if (j->p >= j->e) return 0;
    j->p++;
    tmp[n] = 0;
    if (out) { int w = MultiByteToWideChar(CP_UTF8, 0, tmp, -1, out, cap); if (w <= 0) out[0] = 0; }
    return 1;
}
static void js_skip(Js *j);
static void js_skip_to(Js *j, char open, char close) {
    int depth = 0;
    while (j->p < j->e) {
        if (*j->p == '"') { js_str(j, NULL, 0); continue; }
        if (*j->p == open) depth++;
        else if (*j->p == close && --depth == 0) { j->p++; return; }
        j->p++;
    }
}
static void js_skip(Js *j) {
    js_ws(j);
    if (j->p >= j->e) return;
    if (*j->p == '"') js_str(j, NULL, 0);
    else if (*j->p == '{') js_skip_to(j, '{', '}');
    else if (*j->p == '[') js_skip_to(j, '[', ']');
    else while (j->p < j->e && *j->p != ',' && *j->p != '}' && *j->p != ']') j->p++;
}
static int js_bool(Js *j) { js_ws(j); int t = j->p < j->e && *j->p == 't'; js_skip(j); return t; }
static int js_int(Js *j) { js_ws(j); int v = atoi(j->p); js_skip(j); return v; }
/* iterate an object's keys: call with *j at '{'; returns 1 with key filled while there is one */
static int js_next_key(Js *j, wchar_t *key, int cap) {
    js_ws(j);
    if (j->p < j->e && (*j->p == '{' || *j->p == ',')) j->p++;
    js_ws(j);
    if (j->p >= j->e || *j->p == '}') { if (j->p < j->e) j->p++; return 0; }
    if (!js_str(j, key, cap)) return 0;
    js_ws(j);
    if (j->p < j->e && *j->p == ':') j->p++;
    return 1;
}
static int js_next_elem(Js *j) {                              /* call with *j at '[' or after an element */
    js_ws(j);
    if (j->p < j->e && (*j->p == '[' || *j->p == ',')) j->p++;
    js_ws(j);
    if (j->p >= j->e || *j->p == ']') { if (j->p < j->e) j->p++; return 0; }
    return 1;
}

static int ov_parse_view(const char *s, int n, OvView *v) {
    Js j = { s, s + n };
    wchar_t key[32];
    memset(v, 0, sizeof(*v));
    js_ws(&j);
    if (j.p >= j.e || *j.p != '{') return 0;
    while (js_next_key(&j, key, 32)) {
        if (!wcscmp(key, L"title")) js_str(&j, v->title, 48);
        else if (!wcscmp(key, L"timer")) v->timer = js_int(&j);
        else if (!wcscmp(key, L"timerHot")) v->hot = js_bool(&j);
        else if (!wcscmp(key, L"list")) v->list = js_bool(&j);
        else if (!wcscmp(key, L"items")) {
            js_ws(&j);
            while (js_next_elem(&j)) {
                js_ws(&j);
                if (j.p < j.e && *j.p != '{') { js_skip(&j); continue; }   /* not an item object: skip it */
                OvItem it; memset(&it, 0, sizeof(it));
                wchar_t k2[16];
                while (js_next_key(&j, k2, 16)) {
                    if (!wcscmp(k2, L"label")) js_str(&j, it.label, 64);
                    else if (!wcscmp(k2, L"sel")) it.sel = js_bool(&j);
                    else if (!wcscmp(k2, L"dim")) it.dim = js_bool(&j);
                    else if (!wcscmp(k2, L"mark")) it.mark = js_bool(&j);
                    else js_skip(&j);
                }
                if (v->nitems < 12) v->items[v->nitems++] = it;
            }
        } else if (!wcscmp(key, L"lines")) {
            js_ws(&j);
            while (js_next_elem(&j)) {
                wchar_t line[128];
                if (!js_str(&j, line, 128)) { js_skip(&j); continue; }
                if (v->nlines < 6) wcscpy(v->lines[v->nlines++], line);
            }
        } else js_skip(&j);
    }
    v->shown = 1;
    return 1;
}

static void ov_parse_hud(const char *s, int n) {
    Js j = { s, s + n };
    wchar_t key[16];
    js_ws(&j);
    if (j.p >= j.e || *j.p != '{') return;
    while (js_next_key(&j, key, 16)) {
        if (!wcscmp(key, L"me")) js_str(&j, g_ov_ct_me, 16);
        else if (!wcscmp(key, L"opp")) js_str(&j, g_ov_ct_opp, 16);
        else js_skip(&j);
    }
}

/* ---------- drawing ---------- */
#define OV_KEY RGB(255, 0, 255)
#define OV_GOLD RGB(196, 156, 72)
#define OV_PANEL RGB(16, 14, 22)
#define OV_BOX RGB(38, 34, 50)
#define OV_TEXT RGB(236, 230, 214)
#define OV_DIMTEXT RGB(110, 104, 96)
#define OV_HOT RGB(232, 64, 56)

static void ov_fill(HDC dc, int x, int y, int w, int h, COLORREF c) {
    RECT r = { x, y, x + w, y + h };
    HBRUSH b = CreateSolidBrush(c); FillRect(dc, &r, b); DeleteObject(b);
}
static void ov_frame(HDC dc, int x, int y, int w, int h, int t, COLORREF c) {
    ov_fill(dc, x, y, w, t, c); ov_fill(dc, x, y + h - t, w, t, c);
    ov_fill(dc, x, y, t, h, c); ov_fill(dc, x + w - t, y, t, h, c);
}
static void ov_text(HDC dc, HFONT f, const wchar_t *s, int x, int y, int w, int h, COLORREF c, UINT align) {
    RECT r = { x, y, x + w, y + h };
    SelectObject(dc, f); SetTextColor(dc, c); SetBkMode(dc, TRANSPARENT);
    DrawTextW(dc, s, -1, &r, align | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
}
static HFONT ov_font(int px, int bold) {
    return CreateFontW(-px, 0, 0, 0, bold ? FW_BOLD : FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                       CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, L"Segoe UI");
}

static void ov_draw_view(HDC dc, int W, int H, const OvView *v) {
    double s = H / 1080.0;
    HFONT big = ov_font((int)(44 * s), 1), mid = ov_font((int)(30 * s), 1), smallf = ov_font((int)(24 * s), 0);
    int pw = (int)(W * 0.78), px = (W - pw) / 2, pad = (int)(22 * s);
    int rowh = (int)(48 * s), lineh = (int)(32 * s);
    int itemsh = v->list ? v->nitems * (rowh + (int)(6 * s)) : rowh + (int)(12 * s);
    int ph = pad + (int)(56 * s) + itemsh + pad / 2 + v->nlines * lineh + pad;
    int py = v->list ? (H - ph) / 2 : H - ph - (int)(H * 0.06);
    ov_fill(dc, px, py, pw, ph, OV_PANEL);
    ov_frame(dc, px, py, pw, ph, (int)(3 * s) + 1, OV_GOLD);
    int y = py + pad;
    ov_text(dc, big, v->title, px + pad, y, pw / 2, (int)(56 * s), OV_GOLD, DT_LEFT);
    wchar_t t[16]; swprintf(t, 16, L"0:%02d", v->timer);
    ov_text(dc, big, t, px + pw / 2, y, pw / 2 - pad, (int)(56 * s), v->hot ? OV_HOT : OV_TEXT, DT_RIGHT);
    y += (int)(56 * s) + (int)(6 * s);
    if (v->list) {
        for (int i = 0; i < v->nitems; i++) {
            const OvItem *it = &v->items[i];
            int bx = px + pad, bw = pw - 2 * pad;
            ov_fill(dc, bx, y, bw, rowh, it->sel ? OV_GOLD : OV_BOX);
            wchar_t lab[72]; swprintf(lab, 72, L"%ls%ls", it->mark ? L"\x25B6 " : L"", it->label);
            ov_text(dc, mid, lab, bx + pad, y, bw - 2 * pad, rowh, it->sel ? OV_PANEL : (it->dim ? OV_DIMTEXT : OV_TEXT), DT_LEFT);
            y += rowh + (int)(6 * s);
        }
    } else if (v->nitems > 0) {
        int gap = (int)(10 * s), bw = (pw - 2 * pad - gap * (v->nitems - 1)) / v->nitems;
        for (int i = 0; i < v->nitems; i++) {
            const OvItem *it = &v->items[i];
            int bx = px + pad + i * (bw + gap);
            ov_fill(dc, bx, y, bw, rowh, it->sel ? OV_GOLD : OV_BOX);
            ov_text(dc, mid, it->label, bx, y, bw, rowh, it->sel ? OV_PANEL : (it->dim ? OV_DIMTEXT : OV_TEXT), DT_CENTER);
        }
        y += rowh + (int)(12 * s);
    }
    y += pad / 2;
    for (int i = 0; i < v->nlines; i++, y += lineh) ov_text(dc, smallf, v->lines[i], px + pad, y, pw - 2 * pad, lineh, OV_TEXT, DT_LEFT);
    DeleteObject(big); DeleteObject(mid); DeleteObject(smallf);
}

static void ov_draw_hud(HDC dc, int W, int H) {
    double s = H / 1080.0;
    HFONT f = ov_font((int)(24 * s), 1);
    int pw = (int)(560 * s), ph = (int)(42 * s), px = (W - pw) / 2, py = H - ph - (int)(14 * s);
    ov_fill(dc, px, py, pw, ph, OV_PANEL);
    ov_frame(dc, px, py, pw, ph, 1, OV_GOLD);
    int bx = px + (int)(14 * s), bw = (int)(7 * s), base = py + ph - (int)(9 * s);
    COLORREF on = g_ov_hud_bars >= 3 ? RGB(96, 200, 96) : g_ov_hud_bars == 2 ? RGB(230, 190, 60) : OV_HOT;
    for (int i = 0; i < 4; i++) {
        int bh = (int)((7 + 5 * i) * s);
        ov_fill(dc, bx + i * (bw + (int)(3 * s)), base - bh, bw, bh, i < g_ov_hud_bars ? on : OV_BOX);
    }
    wchar_t t[128];
    swprintf(t, 128, L"%d ms    %ls / %ls    Rollback %.1f", g_ov_hud_ping, g_ov_ct_me, g_ov_ct_opp, g_ov_hud_rb);
    int tx = bx + 4 * (bw + (int)(3 * s)) + (int)(12 * s);
    ov_text(dc, f, t, tx, py, px + pw - tx - (int)(10 * s), ph, OV_TEXT, DT_LEFT);
    DeleteObject(f);
}

static LRESULT CALLBACK ov_wndproc(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_NCHITTEST) return HTTRANSPARENT;
    if (msg == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
    if (msg == WM_ERASEBKGND) return 1;
    if (msg == WM_PAINT) {
        PAINTSTRUCT ps; HDC dc = BeginPaint(w, &ps);
        RECT r; GetClientRect(w, &r);
        HDC mem = CreateCompatibleDC(dc);
        HBITMAP bm = CreateCompatibleBitmap(dc, r.right, r.bottom);
        HGDIOBJ old = SelectObject(mem, bm);
        ov_fill(mem, 0, 0, r.right, r.bottom, OV_KEY);
        EnterCriticalSection(&g_ov_cs);
        OvView v = g_ov_view;
        LeaveCriticalSection(&g_ov_cs);
        if (v.shown) ov_draw_view(mem, r.right, r.bottom, &v);
        else if (g_ov_hud_on) ov_draw_hud(mem, r.right, r.bottom);
        BitBlt(dc, 0, 0, r.right, r.bottom, mem, 0, 0, SRCCOPY);
        SelectObject(mem, old); DeleteObject(bm); DeleteDC(mem);
        EndPaint(w, &ps);
        return 0;
    }
    return DefWindowProcW(w, msg, wp, lp);
}

static void ov_send(const uint8_t *b, int n) {
    if (g_ov_sock == INVALID_SOCKET) return;
    struct sockaddr_in a; memset(&a, 0, sizeof(a));
    a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(INADDR_LOOPBACK); a.sin_port = htons((u_short)ov_bridge_port());
    sendto(g_ov_sock, (const char *)b, n, 0, (struct sockaddr *)&a, sizeof(a));
}

/* Keyboard: the game window is subclassed. While the overlay is up, its keys go to the overlay instead of the game
 * (arrows move, Enter / Space = A, Esc / Backspace = B); system keys (Alt+F4 ...) always pass. */
static WNDPROC g_ov_game_old;
static HWND g_ov_game_sub;
static LRESULT CALLBACK ov_game_proc(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    static int seen;
    if ((msg == WM_KEYDOWN || msg == WM_INPUT) && seen < 8) { seen++; hlog("overlay: game window got %s vk %d (capture %ld)", msg == WM_KEYDOWN ? "WM_KEYDOWN" : "WM_INPUT", (int)wp, g_ov_capture); }
    if (g_ov_capture && (msg == WM_KEYDOWN || msg == WM_KEYUP || msg == WM_CHAR)) {
        if (msg == WM_KEYDOWN) {
            int rep = (lp & 0x40000000) != 0;            /* auto-repeat: moves repeat, A / B do not */
            uint8_t code = wp == VK_UP ? 1 : wp == VK_DOWN ? 2 : wp == VK_LEFT ? 3 : wp == VK_RIGHT ? 4
                         : (wp == VK_RETURN || wp == VK_SPACE) && !rep ? 5 : (wp == VK_ESCAPE || wp == VK_BACK) && !rep ? 6 : 0;
            if (code) { uint8_t p[5] = { 'S', '6', 1, 3, code }; ov_send(p, 5); }
        }
        return 0;
    }
    return g_ov_game_old ? CallWindowProcW(g_ov_game_old, w, msg, wp, lp) : DefWindowProcW(w, msg, wp, lp);
}

/* exclusive fullscreen (FullscreenMode=0) puts the game above every other window: warn the bridge once */
static void ov_check_fullscreen(void) {
    wchar_t p[MAX_PATH]; char line[128];
    if (!ov_settings_path(p, MAX_PATH)) return;
    FILE *f = _wfopen(p, L"r");
    if (!f) return;
    while (fgets(line, sizeof(line), f)) {
        if (!strncmp(line, "FullscreenMode=0", 16)) {
            const char *w = "overlay: exclusive fullscreen (FullscreenMode=0) - the overlay cannot show; set the game to Borderless or Windowed";
            uint8_t b[160] = { 'S', '6', 1, 6 }; int n = (int)strlen(w); memcpy(b + 4, w, n);
            ov_send(b, 4 + n);
            hlog("%s", w);
        }
    }
    fclose(f);
}

/* one HUD refresh: ping, bars, rollback depth over the last second; 1 if it changed */
static int ov_hud_update(void) {
    static ULONGLONG t_last, stall_at; static LONG64 rb0, rbf0, st0;
    OvStats st; memset(&st, 0, sizeof(st)); ov_stats(&st);
    ULONGLONG now = GetTickCount64();
    int was = g_ov_hud_on, wp = g_ov_hud_ping, wb = g_ov_hud_bars; double wr = g_ov_hud_rb;
    g_ov_hud_on = st.running;
    if (!st.running) { t_last = 0; return was != g_ov_hud_on; }
    if (st.stalls != st0) { stall_at = now; st0 = st.stalls; }
    if (!t_last || now - t_last >= 1000) {
        LONG64 dr = st.rollbacks - rb0, df = st.rbframes - rbf0;
        g_ov_hud_rb = (t_last && dr > 0) ? (double)df / (double)dr : 0.0;
        rb0 = st.rollbacks; rbf0 = st.rbframes; t_last = now;
    }
    g_ov_hud_ping = st.ping;
    int bars = st.ping < 60 ? 4 : st.ping < 100 ? 3 : st.ping < 150 ? 2 : 1;
    if (stall_at && now - stall_at < 2000 && bars > 1) bars--;
    g_ov_hud_bars = bars;
    return was != g_ov_hud_on || wp != g_ov_hud_ping || wb != g_ov_hud_bars || wr != g_ov_hud_rb;
}

static DWORD WINAPI ov_thread(LPVOID arg) {
    (void)arg;
    WNDCLASSW wc; memset(&wc, 0, sizeof(wc));
    wc.lpfnWndProc = ov_wndproc; wc.hInstance = GetModuleHandleW(NULL); wc.lpszClassName = L"SC6NetplayOverlay";
    RegisterClassW(&wc);
    g_ov_wnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                               wc.lpszClassName, L"", WS_POPUP, 0, 0, 16, 16, NULL, NULL, wc.hInstance, NULL);
    if (!g_ov_wnd) { hlog("overlay: window not created (%lu)", GetLastError()); return 0; }
    SetLayeredWindowAttributes(g_ov_wnd, OV_KEY, 240, LWA_COLORKEY | LWA_ALPHA);
    SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    struct sockaddr_in me; memset(&me, 0, sizeof(me));
    me.sin_family = AF_INET; me.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (s != INVALID_SOCKET && bind(s, (struct sockaddr *)&me, sizeof(me)) == 0) {
        u_long nb = 1; ioctlsocket(s, FIONBIO, &nb); g_ov_sock = s;
    } else hlog("overlay: socket failed %d", WSAGetLastError());
    ov_check_fullscreen();
    ULONGLONG hello_at = 0, place_at = 0;
    WORD prev = 0, held = 0; ULONGLONG rep_at = 0; int shown = 0, capturing = 0; RECT placed = { 0 };
    for (;;) {
        MSG m;
        while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&m); DispatchMessageW(&m); }
        ULONGLONG now = GetTickCount64();
        int dirty = 0;
        if (now - hello_at >= 1000) { hello_at = now; if (ov_hello_ok()) { uint8_t h[4] = { 'S', '6', 1, 1 }; ov_send(h, 4); } }
        rp_tick(now);                                     /* spectator replay: NEED report (replay.inc.c) */
        for (;;) {                                            /* bridge packets */
            uint8_t buf[4097]; int n = g_ov_sock == INVALID_SOCKET ? -1 : recv(g_ov_sock, (char *)buf, sizeof(buf) - 1, 0);
            if (n < 4) break;
            buf[n] = 0;                                       /* atoi in the JSON reader stops here */
            if (buf[0] != 'S' || buf[1] != '6' || buf[2] != 1) continue;
            if (buf[3] == 4) {
                OvView v; int ok = n > 4 && ov_parse_view((const char *)buf + 4, n - 4, &v);
                EnterCriticalSection(&g_ov_cs);
                if (ok) { g_ov_view = v; g_ov_view_at = now; } else g_ov_view.shown = 0;
                LeaveCriticalSection(&g_ov_cs);
                InterlockedExchange(&g_ov_capture, ok);
                dirty = 1;
            } else if (buf[3] == 5) { ov_parse_hud((const char *)buf + 4, n - 4); dirty = 1; }
            else if (buf[3] == 8) rp_feed(buf, n);              /* spectator replay inputs (replay.inc.c) */
        }
        if (g_ov_view.shown && now - g_ov_view_at > 3000) {   /* the bridge stopped refreshing: give the game its pad back */
            EnterCriticalSection(&g_ov_cs); g_ov_view.shown = 0; LeaveCriticalSection(&g_ov_cs);
            InterlockedExchange(&g_ov_capture, 0); dirty = 1;
            hlog("overlay: view not refreshed for 3 s - hidden, controller back to the game");
        }
        if (g_ov_capture) {                                   /* controller: edges, d-pad/stick repeat every 180 ms */
            XState st; memset(&st, 0, sizeof(st));
            WORD b = 0;
            if (ov_read_pad(&st) == ERROR_SUCCESS) {
                b = st.Gamepad.wButtons;
                if (st.Gamepad.sThumbLY > 16000) b |= 0x0001; if (st.Gamepad.sThumbLY < -16000) b |= 0x0002;
                if (st.Gamepad.sThumbLX < -16000) b |= 0x0004; if (st.Gamepad.sThumbLX > 16000) b |= 0x0008;
            }
            /* buttons already down when the overlay opened (e.g. still holding forward at the KO) count only after a release */
            if (!capturing) { held = b; capturing = 1; }
            held &= b;
            b &= (WORD)~held;
            static const struct { WORD mask; uint8_t code; int rep; } K[] = {
                { 0x0001, 1, 1 }, { 0x0002, 2, 1 }, { 0x0004, 3, 1 }, { 0x0008, 4, 1 }, { 0x1000, 5, 0 }, { 0x2000, 6, 0 } };
            for (int i = 0; i < 6; i++) {
                int down = (b & K[i].mask) != 0, was = (prev & K[i].mask) != 0;
                if (down && (!was || (K[i].rep && now >= rep_at))) {
                    uint8_t p[5] = { 'S', '6', 1, 3, K[i].code }; ov_send(p, 5);
                    if (K[i].rep) rep_at = now + (was ? 120 : 380);
                }
            }
            prev = b;
        } else { prev = 0; capturing = 0; }
        if (ov_hud_update()) dirty = 1;
        if (now - place_at >= 100) {                          /* follow the game window; show only over a visible, focused game */
            place_at = now;
            HWND g = ov_find_game();
            if (g && g != g_ov_game_sub) {                    /* keyboard: see ov_game_proc */
                g_ov_game_old = (WNDPROC)SetWindowLongPtrW(g, GWLP_WNDPROC, (LONG_PTR)ov_game_proc);
                g_ov_game_sub = g;
                hlog("overlay: game window %p subclassed (old proc %p, err %lu)", (void *)g, (void *)g_ov_game_old, GetLastError());
            }
            RECT cr = { 0 }; POINT o = { 0, 0 };
            int want = g && IsWindowVisible(g) && !IsIconic(g) && ov_game_focused(g) && (g_ov_view.shown || g_ov_hud_on);
            if (want && GetClientRect(g, &cr) && ClientToScreen(g, &o) && cr.right > 0) {
                RECT r = { o.x, o.y, o.x + cr.right, o.y + cr.bottom };
                if (!shown || memcmp(&r, &placed, sizeof(r))) {
                    SetWindowPos(g_ov_wnd, HWND_TOPMOST, r.left, r.top, cr.right, cr.bottom, SWP_NOACTIVATE | SWP_SHOWWINDOW);
                    placed = r; shown = 1; dirty = 1;
                }
            } else if (shown) { ShowWindow(g_ov_wnd, SW_HIDE); shown = 0; }
        }
        if (dirty && shown) InvalidateRect(g_ov_wnd, NULL, FALSE);
        Sleep(16);
    }
    return 0;
}

static void ov_init(void) {
    static int done;
    if (done) return;
    done = 1;
    InitializeCriticalSection(&g_ov_cs);
    WSADATA w; WSAStartup(MAKEWORD(2, 2), &w);
    HANDLE t = CreateThread(NULL, 0, ov_thread, NULL, 0, NULL);
    if (t) CloseHandle(t);
    hlog("overlay: started");
}
