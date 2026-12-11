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
 *   bridge -> DLL  'S' '6' 1 10 <JSON>       the spectator watch view {view:"side"|"full", unread, widget,
 *                                             bar:{left,right,sl,sr,ft}}; an empty body ends it. Re-sent every second.
 *                                             In "full" the overlay draws the names/score bar (bottom centre) and the chat
 *                                             widget (bottom-right); "side" draws nothing (the launcher has the chat).
 *   DLL -> bridge  'S' '6' 1 11              TOGGLE side <-> full (Tab in the game window, a click on the widget,
 *                                             Back / View on the pad)
 * Drawing: a click-through, never-activated, topmost layered popup over the game window's client area (colour key
 * magenta), redrawn with GDI. Shown only while the game window is visible and in the foreground (in the watch view's
 * "full" also while the launcher has the foreground: the game is topmost there and the launcher keeps the keys).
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
/* the spectator watch view: view 0 none, 1 side by side, 2 fullscreen; bar = the names/score bar was sent */
typedef struct { int view, unread, widget, bar; wchar_t left[20], right[20]; int sl, sr, ft; } OvWatch;
static void ov_stats(OvStats *o);                             /* provided by the includer */

static volatile LONG g_ov_capture;
static CRITICAL_SECTION g_ov_cs;
static OvView g_ov_view;
static wchar_t g_ov_ct_me[16] = L"?", g_ov_ct_opp[16] = L"?";
static wchar_t g_ov_name[2][20];                              /* Conventus account names, left / right (empty = none) */
static ULONGLONG g_ov_view_at;
static HWND g_ov_wnd;
static SOCKET g_ov_sock = INVALID_SOCKET;
static int g_ov_hud_on, g_ov_hud_ping, g_ov_hud_bars;
static OvWatch g_ov_watch;                                    /* guarded by g_ov_cs */
static ULONGLONG g_ov_watch_at;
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
    else if (*j->p == '}' || *j->p == ']') j->p++;           /* a stray closer: step over it (else callers spin) */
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

/* a JSON string cut to cap - 1 characters (the last one an ellipsis when cut); 0 on error */
static int js_str_cut(Js *j, wchar_t *out, int cap) {
    wchar_t big[520];
    if (!js_str(j, big, 520)) return 0;
    for (wchar_t *q = big; *q; q++) if (*q < 32) *q = L' ';   /* control characters never reach GDI */
    if ((int)wcslen(big) < cap) { wcscpy(out, big); return 1; }
    wmemcpy(out, big, cap - 2); out[cap - 2] = 0x2026; out[cap - 1] = 0;
    return 1;
}
static int ov_clamp(int v, int lo, int hi) { return v < lo ? lo : v > hi ? hi : v; }
/* the spectator watch packet; 0 when it is not an object (an unknown view parses as view 0 = nothing) */
static int ov_parse_watch(const char *s, int n, OvWatch *w) {
    Js j = { s, s + n };
    wchar_t key[16];
    memset(w, 0, sizeof(*w));
    js_ws(&j);
    if (j.p >= j.e || *j.p != '{') return 0;
    while (js_next_key(&j, key, 16)) {
        if (!wcscmp(key, L"view")) { wchar_t v[8] = L""; js_str(&j, v, 8); w->view = !wcscmp(v, L"side") ? 1 : !wcscmp(v, L"full") ? 2 : 0; }
        else if (!wcscmp(key, L"unread")) w->unread = ov_clamp(js_int(&j), 0, 999);
        else if (!wcscmp(key, L"widget")) w->widget = js_bool(&j);
        else if (!wcscmp(key, L"bar")) {
            js_ws(&j);
            if (j.p >= j.e || *j.p != '{') { js_skip(&j); continue; }
            wchar_t k2[8];
            w->bar = 1; w->ft = 1;
            while (js_next_key(&j, k2, 8)) {
                if (!wcscmp(k2, L"left")) js_str_cut(&j, w->left, 20);
                else if (!wcscmp(k2, L"right")) js_str_cut(&j, w->right, 20);
                else if (!wcscmp(k2, L"sl")) w->sl = ov_clamp(js_int(&j), 0, 99);
                else if (!wcscmp(k2, L"sr")) w->sr = ov_clamp(js_int(&j), 0, 99);
                else if (!wcscmp(k2, L"ft")) w->ft = ov_clamp(js_int(&j), 1, 99);
                else js_skip(&j);
            }
        } else js_skip(&j);
    }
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
        else if (!wcscmp(key, L"p1")) js_str(&j, g_ov_name[0], 20);
        else if (!wcscmp(key, L"p2")) js_str(&j, g_ov_name[1], 20);
        else js_skip(&j);
    }
}

/* ---------- drawing ----------
 * Drawn with GDI into a 32-bit bitmap, then shown with per-pixel alpha (UpdateLayeredWindow): the panel and button
 * backgrounds and the border are see-through so the fight stays visible, text and icons stay solid. Each see-through
 * part has its own exact colour, which the alpha pass recognises (nothing else may use those colours). */
#define OV_KEY RGB(255, 0, 255)          /* fully transparent */
#define OV_GOLD RGB(196, 156, 72)        /* solid gold: titles, the selected button */
#define OV_LINE RGB(146, 130, 95)        /* border gold, see-through (the game's weapon-icon frame) */
#define OV_PANEL RGB(103, 92, 65)        /* panel background, see-through (the weapon-icon fill: dark gold-brown) */
#define OV_BOX RGB(62, 55, 38)           /* button / unlit bar background, see-through */
#define OV_SELTEXT RGB(18, 14, 22)       /* text on the selected (gold) button */
#define OV_SHADOW RGB(0, 0, 0)           /* 1 px text shadow, keeps text legible over bright scenes */
#define OV_TEXT RGB(236, 230, 214)
#define OV_DIMTEXT RGB(110, 104, 96)
#define OV_HOT RGB(232, 64, 56)
#define OV_A_PANEL 94     /* 37%: measured from the game weapon icon over dark and blue backgrounds */
#define OV_A_BOX 120
#define OV_A_LINE 140
#define OV_BAR RGB(64, 14, 24)           /* watch bar / widget fill: the launcher's dark crimson, nearly opaque over a fight */
#define OV_A_BAR 215

static void ov_fill(HDC dc, int x, int y, int w, int h, COLORREF c) {
    RECT r = { x, y, x + w, y + h };
    HBRUSH b = CreateSolidBrush(c); FillRect(dc, &r, b); DeleteObject(b);
}
static void ov_frame(HDC dc, int x, int y, int w, int h, int t, COLORREF c) {
    ov_fill(dc, x, y, w, t, c); ov_fill(dc, x, y + h - t, w, t, c);
    ov_fill(dc, x, y, t, h, c); ov_fill(dc, x + w - t, y, t, h, c);
}
/* the game's weapon-icon frame: two thin gold lines with a gap of panel between them; t = line width */
static void ov_frame2(HDC dc, int x, int y, int w, int h, int t) {
    ov_frame(dc, x, y, w, h, t, OV_LINE);
    ov_frame(dc, x + 2 * t, y + 2 * t, w - 4 * t, h - 4 * t, t, OV_LINE);
}
/* a parallelogram panel (the game's health bars are slanted): fill OV_PANEL, border OV_LINE; lean +1 = "/", -1 = "\" */
static void ov_slant_panel(HDC dc, int x, int y, int w, int h, int sl, int lean, int t) {
    int top = lean > 0 ? sl : 0, bot = lean > 0 ? 0 : sl;           /* x offset of the top / bottom edge's left end */
    POINT p[4] = { { x + top, y }, { x + top + w - sl, y }, { x + bot + w - sl, y + h }, { x + bot, y + h } };
    HBRUSH b = CreateSolidBrush(OV_PANEL); HPEN np = (HPEN)SelectObject(dc, GetStockObject(NULL_PEN)); HBRUSH ob = (HBRUSH)SelectObject(dc, b);
    Polygon(dc, p, 4);
    SelectObject(dc, ob); DeleteObject(b);
    HPEN pen = CreatePen(PS_SOLID, t, OV_LINE); SelectObject(dc, pen);
    Polyline(dc, (POINT[]){ p[0], p[1], p[2], p[3], p[0] }, 5);
    SelectObject(dc, np); DeleteObject(pen);
}
static void ov_text(HDC dc, HFONT f, const wchar_t *s, int x, int y, int w, int h, COLORREF c, UINT align) {
    RECT r = { x, y, x + w, y + h };
    SelectObject(dc, f); SetTextColor(dc, c); SetBkMode(dc, TRANSPARENT);
    DrawTextW(dc, s, -1, &r, align | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
}
/* text over a see-through background: a 1 px dark shadow first */
static void ov_text_sh(HDC dc, HFONT f, const wchar_t *s, int x, int y, int w, int h, COLORREF c, UINT align) {
    static const int d[5][2] = { { -1, -1 }, { 1, -1 }, { -1, 1 }, { 1, 1 }, { 1, 2 } };   /* dark outline, like the game's titles */
    for (int i = 0; i < 5; i++) ov_text(dc, f, s, x + d[i][0], y + d[i][1], w, h, OV_SHADOW, align);
    ov_text(dc, f, s, x, y, w, h, c, align);
}
/* the text face: the game's own title serif (FOT-Fontaine, as in "REPLAY" and the fighter names), which the launcher
 * copies from the player's game files into its art folder; Segoe UI when it is not there yet. Loaded privately (only
 * this process sees it) and checked by asking GDI which face it really got. */
static wchar_t g_ov_face[32] = L"Segoe UI";
static int g_ov_game_font;
static void ov_load_font(void) {
    wchar_t p[MAX_PATH];
    if (!ExpandEnvironmentStringsW(L"%LOCALAPPDATA%\\SC6Netplay\\art\\overlay-font.otf", p, MAX_PATH)) return;
    if (GetFileAttributesW(p) == INVALID_FILE_ATTRIBUTES || AddFontResourceExW(p, FR_PRIVATE, 0) <= 0) { hlog("overlay: game font not found - Segoe UI"); return; }
    HFONT f = CreateFontW(-20, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, 0, 0, L"FOTFontaine");
    HDC dc = CreateCompatibleDC(NULL); wchar_t got[32] = L"";
    HGDIOBJ o = SelectObject(dc, f); GetTextFaceW(dc, 32, got); SelectObject(dc, o); DeleteDC(dc); DeleteObject(f);
    if (!wcscmp(got, L"FOTFontaine")) { wcscpy(g_ov_face, got); g_ov_game_font = 1; hlog("overlay: game font loaded"); }
    else hlog("overlay: game font file did not load as FOTFontaine - Segoe UI");
}
static HFONT ov_font(int px, int bold) {                  /* the game serif has one weight: no synthetic bold */
    return CreateFontW(-px, 0, 0, 0, g_ov_game_font ? FW_NORMAL : bold ? FW_BOLD : FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET,
                       OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, g_ov_face);
}
static HFONT ov_icon_font(int px) {                       /* Windows 10/11 icon font: Ethernet U+E839, Wi-Fi U+E701 */
    return CreateFontW(-px, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
                       CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, L"Segoe MDL2 Assets");
}
static int ov_text_w(HDC dc, HFONT f, const wchar_t *s) {
    SIZE z = { 0, 0 }; SelectObject(dc, f); GetTextExtentPoint32W(dc, s, (int)wcslen(s), &z); return z.cx;
}
/* the HUD's connection type as an icon: Ethernet / Wi-Fi glyph, or "?" text when unknown */
static const wchar_t *ov_ct_icon(const wchar_t *ct) {
    if (!_wcsicmp(ct, L"Wired")) return L"eth";                 /* drawn by ov_eth_icon */
    if (!_wcsicmp(ct, L"Wi-Fi") || !_wcsicmp(ct, L"WiFi") || !_wcsicmp(ct, L"Wireless")) return L"\xE701";
    return NULL;
}
/* an Ethernet (RJ45) port, z px square, solid OV_TEXT over a 1 px shadow; (x, y) top-left */
static void ov_eth_icon(HDC dc, int x, int y, int z) {
    int t = z / 8 > 1 ? z / 8 : 1, bh = z * 3 / 4, by = y + (z - bh) / 2, tw = z / 3, th = bh / 4, in = z - 2 * t - 2;
    for (int o = 1; o >= 0; o--) {
        COLORREF c = o ? OV_SHADOW : OV_TEXT;
        ov_frame(dc, x + o, by + o, z, bh, t, c);                             /* port outline */
        ov_fill(dc, x + (z - tw) / 2 + o, by + bh - t - th + o, tw, th, c);   /* latch tab */
        for (int i = 0; i < 4; i++)                                           /* pins */
            ov_fill(dc, x + t + 1 + (2 * i + 1) * in / 8 + o, by + t + 1 + o, t, bh / 4, c);
    }
}

static void ov_draw_view(HDC dc, int W, int H, const OvView *v) {
    double s = H / 1080.0;
    HFONT big = ov_font((int)(44 * s), 1), mid = ov_font((int)(30 * s), 1), smallf = ov_font((int)(24 * s), 0);
    int pw = (int)(W * 0.78), px = (W - pw) / 2, pad = (int)(22 * s);
    int rowh = (int)(48 * s), lineh = (int)(32 * s);
    int itemsh = v->list ? v->nitems * (rowh + (int)(6 * s)) : rowh + (int)(12 * s);
    int ph = pad + (int)(56 * s) + itemsh + pad / 2 + v->nlines * lineh + pad;
    int py = v->list ? (H - ph) / 2 : H - ph - (int)(H * 0.06);
    int bt = (int)(s + 0.5); if (bt < 1) bt = 1;
    ov_fill(dc, px, py, pw, ph, OV_PANEL);
    ov_frame2(dc, px, py, pw, ph, bt);
    int y = py + pad;
    ov_text_sh(dc, big, v->title, px + pad, y, pw / 2, (int)(56 * s), OV_GOLD, DT_LEFT);
    wchar_t t[16]; swprintf(t, 16, L"0:%02d", v->timer);
    ov_text_sh(dc, big, t, px + pw / 2, y, pw / 2 - pad, (int)(56 * s), v->hot ? OV_HOT : OV_TEXT, DT_RIGHT);
    y += (int)(56 * s) + (int)(6 * s);
    if (v->list) {
        for (int i = 0; i < v->nitems; i++) {
            const OvItem *it = &v->items[i];
            int bx = px + pad, bw = pw - 2 * pad;
            ov_fill(dc, bx, y, bw, rowh, it->sel ? OV_GOLD : OV_BOX);
            int lx = bx + pad;
            if (it->mark) {                               /* the current stage: a Segoe UI arrow (the game serif has none) */
                HFONT ar = CreateFontW(-(int)(24 * s), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, ANTIALIASED_QUALITY, 0, L"Segoe UI");
                int aw = ov_text_w(dc, ar, L"\x25B6 ");
                if (it->sel) ov_text(dc, ar, L"\x25B6", lx, y, aw, rowh, OV_SELTEXT, DT_LEFT);
                else ov_text_sh(dc, ar, L"\x25B6", lx, y, aw, rowh, it->dim ? OV_DIMTEXT : OV_TEXT, DT_LEFT);
                DeleteObject(ar); lx += aw;
            }
            if (it->sel) ov_text(dc, mid, it->label, lx, y, bx + bw - pad - lx, rowh, OV_SELTEXT, DT_LEFT);
            else ov_text_sh(dc, mid, it->label, lx, y, bx + bw - pad - lx, rowh, it->dim ? OV_DIMTEXT : OV_TEXT, DT_LEFT);
            y += rowh + (int)(6 * s);
        }
    } else if (v->nitems > 0) {
        int gap = (int)(10 * s), bw = (pw - 2 * pad - gap * (v->nitems - 1)) / v->nitems;
        for (int i = 0; i < v->nitems; i++) {
            const OvItem *it = &v->items[i];
            int bx = px + pad + i * (bw + gap);
            ov_fill(dc, bx, y, bw, rowh, it->sel ? OV_GOLD : OV_BOX);
            if (it->sel) ov_text(dc, mid, it->label, bx, y, bw, rowh, OV_SELTEXT, DT_CENTER);
            else ov_text_sh(dc, mid, it->label, bx, y, bw, rowh, it->dim ? OV_DIMTEXT : OV_TEXT, DT_CENTER);
        }
        y += rowh + (int)(12 * s);
    }
    y += pad / 2;
    for (int i = 0; i < v->nlines; i++, y += lineh) ov_text_sh(dc, smallf, v->lines[i], px + pad, y, pw - 2 * pad, lineh, OV_TEXT, DT_LEFT);
    DeleteObject(big); DeleteObject(mid); DeleteObject(smallf);
}

/* in-fight HUD: [signal bars] 84 ms  [icon] / [icon]  Rollback 1.2 - sized to its content, bottom centre */
static void ov_draw_hud(HDC dc, int W, int H) {
    double s = H / 1080.0;
    HFONT f = ov_font((int)(19 * s), 1), ic = ov_icon_font((int)(18 * s));
    int ez = (int)(17 * s);
    wchar_t ping[24], rb[32];
    swprintf(ping, 24, L"%d ms", g_ov_hud_ping);
    swprintf(rb, 32, L"Rollback %.1f", g_ov_hud_rb);
    const wchar_t *ime = ov_ct_icon(g_ov_ct_me), *iopp = ov_ct_icon(g_ov_ct_opp);
    const wchar_t *tme = ime ? ime : g_ov_ct_me, *topp = iopp ? iopp : g_ov_ct_opp;
    HFONT fme = ime ? ic : f, fopp = iopp ? ic : f;
    int pad = (int)(10 * s), bw = (int)(5 * s), bg = (int)(2 * s), gap = (int)(12 * s), sg = (int)(5 * s);
    if (bw < 2) bw = 2; if (bg < 1) bg = 1;
    int barsw = 4 * bw + 3 * bg;
    int eme = ime && !wcscmp(ime, L"eth"), eopp = iopp && !wcscmp(iopp, L"eth");
    int wping = ov_text_w(dc, f, ping), wme = eme ? ez : ov_text_w(dc, fme, tme), wsl = ov_text_w(dc, f, L"/");
    int wopp = eopp ? ez : ov_text_w(dc, fopp, topp), wrb = ov_text_w(dc, f, rb);
    int pw = pad + barsw + gap + wping + gap + wme + sg + wsl + sg + wopp + gap + wrb + pad;
    int ph = (int)(30 * s), px = (W - pw) / 2, py = H - ph - (int)(12 * s);
    int bt = (int)(s + 0.5); if (bt < 1) bt = 1;
    ov_fill(dc, px, py, pw, ph, OV_PANEL);
    ov_frame2(dc, px, py, pw, ph, bt);
    int x = px + pad, base = py + ph - (int)(7 * s);
    COLORREF on = g_ov_hud_bars >= 3 ? RGB(96, 200, 96) : g_ov_hud_bars == 2 ? RGB(230, 190, 60) : OV_HOT;
    for (int i = 0; i < 4; i++) {
        int bh = (int)((5 + 4 * i) * s);
        ov_fill(dc, x + i * (bw + bg), base - bh, bw, bh, i < g_ov_hud_bars ? on : OV_BOX);
    }
    x += barsw + gap;
    ov_text_sh(dc, f, ping, x, py, wping + 2, ph, OV_TEXT, DT_LEFT); x += wping + gap;
    if (eme) ov_eth_icon(dc, x, py + (ph - ez) / 2, ez); else ov_text_sh(dc, fme, tme, x, py, wme + 2, ph, OV_TEXT, DT_LEFT);
    x += wme + sg;
    ov_text_sh(dc, f, L"/", x, py, wsl + 2, ph, OV_DIMTEXT, DT_LEFT); x += wsl + sg;
    if (eopp) ov_eth_icon(dc, x, py + (ph - ez) / 2, ez); else ov_text_sh(dc, fopp, topp, x, py, wopp + 2, ph, OV_TEXT, DT_LEFT);
    x += wopp + gap;
    ov_text_sh(dc, f, rb, x, py, wrb + 2, ph, OV_TEXT, DT_LEFT);
    /* name tags: the left / right player's Conventus name at the top, above the game's health bars (which start at about
     * 4 % / end at 96 % of the width, 5 % down); slanted panels like the bars, left one "/", right one "\" */
    int sl = (int)(10 * s), th = (int)(30 * s), ty = (int)(8 * s);
    for (int i = 0; i < 2; i++) {
        if (!g_ov_name[i][0]) continue;
        int tw = ov_text_w(dc, f, g_ov_name[i]) + 2 * pad + 2 * sl, tx = i ? (int)(W * 0.883) - tw : (int)(W * 0.117);
        ov_slant_panel(dc, tx, ty, tw, th, sl, i ? -1 : 1, bt);
        ov_text_sh(dc, f, g_ov_name[i], tx + pad + sl, ty, tw - 2 * pad - 2 * sl + 2, th, OV_GOLD, i ? DT_RIGHT : DT_LEFT);
    }
    DeleteObject(f); DeleteObject(ic);
}

/* wrapped text in at most two rows: cut at a word with an ellipsis when longer; returns the rows' height */
static int ov_fit2(HDC dc, HFONT f, const wchar_t *s, int w, wchar_t *out, int cap) {
    SelectObject(dc, f);
    TEXTMETRICW tm; GetTextMetricsW(dc, &tm);
    int rowh = tm.tmHeight + tm.tmExternalLeading;           /* the font's own line height (DrawText's row step) */
    wcsncpy(out, s, cap - 1); out[cap - 1] = 0;
    int len = (int)wcslen(out);
    for (;;) {
        RECT m = { 0, 0, w, 0 };
        DrawTextW(dc, out, -1, &m, DT_LEFT | DT_WORDBREAK | DT_EDITCONTROL | DT_CALCRECT | DT_NOPREFIX);
        if (m.bottom <= 2 * rowh + rowh / 3 || len <= 1) return m.bottom > rowh + rowh / 3 ? 2 * rowh : rowh;
        len = len * 9 / 10;                                   /* shorter, then end at a space when there is one near */
        int k = len; while (k > len - 12 && k > 1 && out[k - 1] != L' ') k--;
        if (out[k - 1] == L' ') len = k - 1;
        out[len] = 0x2026; out[len + 1] = 0;
    }
}
static void ov_wrap_sh(HDC dc, HFONT f, const wchar_t *s, int x, int y, int w, int h, COLORREF c) {
    static const int d[5][2] = { { -1, -1 }, { 1, -1 }, { -1, 1 }, { 1, 1 }, { 1, 2 } };
    SelectObject(dc, f); SetBkMode(dc, TRANSPARENT);
    for (int i = 0; i <= 5; i++) {
        int dx = i < 5 ? d[i][0] : 0, dy = i < 5 ? d[i][1] : 0;
        RECT r = { x + dx, y + dy, x + w + dx, y + h + dy };
        SetTextColor(dc, i < 5 ? OV_SHADOW : c);
        DrawTextW(dc, s, -1, &r, DT_LEFT | DT_WORDBREAK | DT_EDITCONTROL | DT_NOPREFIX);
    }
}
/* the fullscreen chat widget: a fixed-size tab in the bottom-right corner of a W x H game window */
static void ov_widget_rect(int W, int H, RECT *r) {
    double s = H / 1080.0;
    int tw = (int)(220 * s), th = (int)(40 * s), margin = (int)(24 * s);
    r->left = W - tw - margin; r->top = H - th - margin; r->right = r->left + tw; r->bottom = r->top + th;
}
/* the watch view in fullscreen: names/score bar at the bottom centre (the game's round timer owns the top centre), the chat widget ("Chat" / "Chat (N new)" in gold) */
static void ov_draw_watch(HDC dc, int W, int H, const OvWatch *w) {
    double s = H / 1080.0;
    int bt = (int)(s + 0.5); if (bt < 1) bt = 1;
    HFONT nf = ov_font((int)(22 * s), 1), sf = ov_font((int)(30 * s), 1), hf = ov_font((int)(16 * s), 0);
    if (w->bar) {
        int bw = (int)(720 * s), bh = (int)(64 * s), bx = (W - bw) / 2, by = H - bh - (int)(24 * s), pad = (int)(16 * s);
        int sw = (int)(140 * s), side = (bw - sw) / 2 - pad;
        wchar_t sc[16], ft[24];
        swprintf(sc, 16, L"%d \x2013 %d", w->sl, w->sr); swprintf(ft, 24, L"First to %d", w->ft);
        ov_fill(dc, bx, by, bw, bh, OV_BAR); ov_frame2(dc, bx, by, bw, bh, bt);
        ov_text_sh(dc, nf, w->left, bx + pad, by, side, bh, OV_TEXT, DT_RIGHT);
        ov_text_sh(dc, sf, sc, bx + (bw - sw) / 2, by + (int)(2 * s), sw, (int)(bh * 0.6), OV_GOLD, DT_CENTER);
        ov_text_sh(dc, hf, ft, bx + (bw - sw) / 2, by + (int)(bh * 0.6), sw, (int)(bh * 0.36), OV_TEXT, DT_CENTER);
        ov_text_sh(dc, nf, w->right, bx + bw - pad - side, by, side, bh, OV_TEXT, DT_LEFT);
    }
    if (w->widget) {
        RECT r; ov_widget_rect(W, H, &r);
        wchar_t lab[32];
        if (w->unread > 0) swprintf(lab, 32, L"Chat (%d new)", w->unread); else wcscpy(lab, L"Chat");
        ov_fill(dc, r.left, r.top, r.right - r.left, r.bottom - r.top, OV_BAR); ov_frame2(dc, r.left, r.top, r.right - r.left, r.bottom - r.top, bt);
        ov_text_sh(dc, nf, lab, r.left, r.top, r.right - r.left, r.bottom - r.top, w->unread > 0 ? OV_GOLD : OV_TEXT, DT_CENTER);
    }
    DeleteObject(nf); DeleteObject(sf); DeleteObject(hf);
}

/* GDI colour -> the matching 0x00RRGGBB pixel in a 32-bit DIB */
#define OV_PX(c) (((uint32_t)GetRValue(c) << 16) | ((uint32_t)GetGValue(c) << 8) | (uint32_t)GetBValue(c))
/* draw the current view or HUD and show it with per-pixel alpha (premultiplied, as UpdateLayeredWindow wants) */
static void ov_present(HWND w, int W, int H) {
    if (W <= 0 || H <= 0) return;
    BITMAPINFO bi; memset(&bi, 0, sizeof(bi));
    bi.bmiHeader.biSize = sizeof(bi.bmiHeader); bi.bmiHeader.biWidth = W; bi.bmiHeader.biHeight = -H;
    bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32; bi.bmiHeader.biCompression = BI_RGB;
    HDC scr = GetDC(NULL), mem = CreateCompatibleDC(scr);
    uint32_t *px = NULL;
    HBITMAP bm = CreateDIBSection(scr, &bi, DIB_RGB_COLORS, (void **)&px, NULL, 0);
    if (!bm || !px) { if (bm) DeleteObject(bm); DeleteDC(mem); ReleaseDC(NULL, scr); return; }
    HGDIOBJ old = SelectObject(mem, bm);
    ov_fill(mem, 0, 0, W, H, OV_KEY);
    EnterCriticalSection(&g_ov_cs);
    OvView v = g_ov_view;
    OvWatch wt = g_ov_watch;
    LeaveCriticalSection(&g_ov_cs);
    if (v.shown) ov_draw_view(mem, W, H, &v);
    else {
        if (g_ov_hud_on) ov_draw_hud(mem, W, H);
        if (wt.view == 2) ov_draw_watch(mem, W, H, &wt);
    }
    GdiFlush();
    const uint32_t key = OV_PX(OV_KEY), panel = OV_PX(OV_PANEL), box = OV_PX(OV_BOX), line = OV_PX(OV_LINE), barc = OV_PX(OV_BAR);
    for (size_t i = 0, n = (size_t)W * H; i < n; i++) {
        uint32_t c = px[i] & 0x00FFFFFF, a;
        if (c == key) { px[i] = 0; continue; }
        a = c == panel ? OV_A_PANEL : c == box ? OV_A_BOX : c == line ? OV_A_LINE : c == barc ? OV_A_BAR : 255;
        if (a == 255) { px[i] = c | 0xFF000000u; continue; }
        px[i] = (a << 24) | ((((c >> 16) & 255) * a / 255) << 16) | ((((c >> 8) & 255) * a / 255) << 8) | ((c & 255) * a / 255);
    }
    SIZE sz = { W, H }; POINT src = { 0, 0 };
    BLENDFUNCTION bf = { AC_SRC_OVER, 0, 255, AC_SRC_ALPHA };
    UpdateLayeredWindow(w, scr, NULL, &sz, mem, &src, 0, &bf, ULW_ALPHA);
    SelectObject(mem, old); DeleteObject(bm); DeleteDC(mem); ReleaseDC(NULL, scr);
}

static LRESULT CALLBACK ov_wndproc(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    if (msg == WM_NCHITTEST) return HTTRANSPARENT;
    if (msg == WM_MOUSEACTIVATE) return MA_NOACTIVATE;
    if (msg == WM_ERASEBKGND) return 1;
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
    if (!g_ov_capture && g_ov_watch.view && wp == VK_TAB && (msg == WM_KEYDOWN || msg == WM_KEYUP || msg == WM_CHAR)) {
        if (msg == WM_KEYDOWN && !(lp & 0x40000000)) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }   /* watch view: Tab toggles */
        return 0;
    }
    if (!g_ov_capture && g_ov_watch.view == 2 && g_ov_watch.widget && (msg == WM_LBUTTONDOWN || msg == WM_LBUTTONUP || msg == WM_LBUTTONDBLCLK)) {
        RECT cr, wr; POINT pt = { (short)LOWORD(lp), (short)HIWORD(lp) };
        GetClientRect(w, &cr); ov_widget_rect(cr.right, cr.bottom, &wr);
        if (PtInRect(&wr, pt)) {                         /* a click on the chat widget: back to side by side */
            if (msg == WM_LBUTTONDOWN) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }
            return 0;
        }
    }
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
    ov_load_font();
    WNDCLASSW wc; memset(&wc, 0, sizeof(wc));
    wc.lpfnWndProc = ov_wndproc; wc.hInstance = GetModuleHandleW(NULL); wc.lpszClassName = L"SC6NetplayOverlay";
    RegisterClassW(&wc);
    g_ov_wnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                               wc.lpszClassName, L"", WS_POPUP, 0, 0, 16, 16, NULL, NULL, wc.hInstance, NULL);
    if (!g_ov_wnd) { hlog("overlay: window not created (%lu)", GetLastError()); return 0; }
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
            else if (buf[3] == 10) {                          /* spectator watch view (empty = ended) */
                OvWatch c; int ok = n > 4 && ov_parse_watch((const char *)buf + 4, n - 4, &c);
                EnterCriticalSection(&g_ov_cs);
                if (ok) { g_ov_watch = c; g_ov_watch_at = now; } else g_ov_watch.view = 0;
                LeaveCriticalSection(&g_ov_cs);
                dirty = 1;
            }
            else if (buf[3] == 8) rp_feed(buf, n);              /* spectator replay inputs (replay.inc.c) */
        }
        if (g_ov_view.shown && now - g_ov_view_at > 3000) {   /* the bridge stopped refreshing: give the game its pad back */
            EnterCriticalSection(&g_ov_cs); g_ov_view.shown = 0; LeaveCriticalSection(&g_ov_cs);
            InterlockedExchange(&g_ov_capture, 0); dirty = 1;
            hlog("overlay: view not refreshed for 3 s - hidden, controller back to the game");
        }
        if (g_ov_watch.view && now - g_ov_watch_at > 3000) {  /* the bridge stopped sending the watch view: end it */
            EnterCriticalSection(&g_ov_cs); g_ov_watch.view = 0; LeaveCriticalSection(&g_ov_cs); dirty = 1;
        }
        if (!g_ov_capture && g_ov_watch.view) {               /* watch view: Back / View on the pad toggles (edge) */
            static WORD back_prev;
            XState st; memset(&st, 0, sizeof(st));
            WORD b = ov_read_pad(&st) == ERROR_SUCCESS ? (WORD)(st.Gamepad.wButtons & 0x0020) : 0;
            if (b && !back_prev) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }
            back_prev = b;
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
            int want = g && IsWindowVisible(g) && !IsIconic(g) && (ov_game_focused(g) || g_ov_watch.view == 2) && (g_ov_view.shown || g_ov_hud_on || g_ov_watch.view == 2);
            if (want && GetClientRect(g, &cr) && ClientToScreen(g, &o) && cr.right > 0) {
                RECT r = { o.x, o.y, o.x + cr.right, o.y + cr.bottom };
                /* the game window is topmost too in the watch view (dock.inc.c): when the game gets raised (a click, a
                   re-place) it covers the overlay, so the overlay goes back on top */
                int covered = 0;
                for (HWND z = GetWindow(g_ov_wnd, GW_HWNDPREV); z && shown; z = GetWindow(z, GW_HWNDPREV)) if (z == g) { covered = 1; break; }
                if (!shown || covered || memcmp(&r, &placed, sizeof(r))) {
                    SetWindowPos(g_ov_wnd, HWND_TOPMOST, r.left, r.top, cr.right, cr.bottom, SWP_NOACTIVATE | SWP_SHOWWINDOW);
                    placed = r; shown = 1; dirty = 1;
                }
            } else if (shown) { ShowWindow(g_ov_wnd, SW_HIDE); shown = 0; }
        }
        if (dirty && shown) ov_present(g_ov_wnd, placed.right - placed.left, placed.bottom - placed.top);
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
