/* overlay.inc.c - the launcher's after-battle overlay and the in-fight connection HUD, #included by sc6hook.c (and by
 * test_overlay.c with stand-ins).
 *
 * The bridge decides everything (bridge/src/postbattle.js); this file only draws what it is sent and reports buttons:
 *   bridge -> DLL  'S' '6' 1 4 <JSON view>   the overlay ({title,timer,timerHot,list,items:[{label,sel,dim,mark}],lines:[]});
 *                                            with "total" (the window's seconds) it is the after-battle menu: a countdown
 *                                            bar, rows with right-aligned "hint"s, "sep" = a rule above the row, "score";
 *                                            {"hold":true} = take the pads from the game but draw nothing (win animation);
 *                                             an empty body hides it. Re-sent every 250 ms while open.
 *   bridge -> DLL  'S' '6' 1 5 <JSON>        HUD connection types {me, opp}
 *   DLL -> bridge  'S' '6' 1 1               HELLO (every second, so the bridge knows where to send)
 *   DLL -> bridge  'S' '6' 1 3 <u8 btn>      PAD: 1 up 2 down 3 left 4 right 5 A 6 B (player 1's controller, edges)
 *   DLL -> bridge  'S' '6' 1 6 <text>        WARN (exclusive fullscreen: the overlay cannot show)
 *   bridge -> DLL  'S' '6' 1 10 <JSON>       the spectator watch view {view:"side"|"full", unread, widget,
 *                                             bar:{left,right,sl,sr,ft}}; an empty body ends it. Re-sent every second.
 *                                             In "full" the overlay draws the names/score bar (bottom centre) and the chat
 *                                             widget (bottom-right); "side" draws nothing (the launcher has the chat).
 *   DLL -> bridge  'S' '6' 1 12              SCORE: hide / show the names/score bar (pad Y or H in fullscreen; the
 *                                             bridge flips "score" in the next type 10)
 *   DLL -> bridge  'S' '6' 1 11              TOGGLE side <-> full (Tab in the game window, a click on the widget,
 *                                             Back / View on the pad)
 * Drawing: a click-through, never-activated, topmost layered popup over the game window's client area (colour key
 * magenta), redrawn with GDI. Shown only while the game window is visible and in the foreground (in the watch view's
 * "full" also while the launcher has the foreground: the game is topmost there and the launcher keeps the keys).
 * Controller: while a view is shown, g_ov_capture is set and the XInputGetState hook (autopad.inc.c) gives the game an
 * idle pad 0/1, so the game's own result menu never opens; this thread reads the real pad for the overlay instead.
 * A view not refreshed for 3 s is dropped (bridge gone): the game never stays without its controller.
 * While a spectator watch view is up (g_ov_watching) the game gets idle pads and no keys either: the spectated replay
 * plays itself, and the player's pad / keyboard are for the watch view (Back / Tab: chat, Y / H: score, Esc: back to the
 * chat). Side by side hands the focus to the launcher (its chat column takes the pad), fullscreen gives it back to the game.
 *
 * The includer provides: hlog(), ov_find_game(), ov_read_pad(XState *), ov_stats(OvStats *), ov_bridge_port(),
 * ov_hello_ok(), ov_settings_path(wchar_t *, size_t), ov_game_focused(HWND).
 */
#pragma comment(lib, "gdi32.lib")

typedef struct { wchar_t label[64], hint[64]; int sel, dim, mark, sep, val; } OvItem;   /* val: the hint is a value Left / Right changes */
typedef struct { wchar_t k[8], label[32]; } OvKey;             /* one button prompt: a, b, lr, pages */
typedef struct {
    int shown, timer, hot, list, nitems, nlines, total, hold, menu, ntabs, tab, nkeys;   /* menu: the Practice menu (no countdown; page tabs and prompts) */
    wchar_t title[48], score[64];
    OvItem items[12];
    wchar_t lines[6][128];
    wchar_t tabs[6][20];
    OvKey keys[6];
} OvView;
typedef struct { int running; int ping; LONG64 rollbacks, rbframes, stalls; } OvStats;
/* the spectator watch view: view 0 none, 1 side by side, 2 fullscreen; bar = the names/score bar was sent, noscore = the
 * spectator hid it ("score":false); pad = the legend shows the pad's Y (else the keyboard's H) - set by the overlay thread */
typedef struct { int view, unread, widget, bar, noscore, pad; wchar_t left[20], right[20]; int sl, sr, ft; } OvWatch;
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
static volatile LONG g_ov_watching;                            /* a watch view is up: the XInput hook (autopad.inc.c) gives the game idle pads */
static volatile LONG g_ov_pad_in_use;                          /* the prompts show the pad's buttons (else the keyboard's keys) */
static volatile LONG g_ov_kb_at;                               /* GetTickCount of the last real key press (0 = none this watch) */
static HHOOK g_ov_kbhook;                                      /* low-level keyboard hook while watching (overlay thread) */
static DWORD g_ov_pad_at;                                      /* GetTickCount of the last pad press (0 = none this watch) */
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
        else if (!wcscmp(key, L"score")) w->noscore = !js_bool(&j);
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
        else if (!wcscmp(key, L"total")) v->total = ov_clamp(js_int(&j), 0, 600);
        else if (!wcscmp(key, L"hold")) v->hold = js_bool(&j);
        else if (!wcscmp(key, L"score")) js_str(&j, v->score, 64);
        else if (!wcscmp(key, L"list")) v->list = js_bool(&j);
        else if (!wcscmp(key, L"menu")) v->menu = js_bool(&j);
        else if (!wcscmp(key, L"tab")) v->tab = js_int(&j);
        else if (!wcscmp(key, L"tabs") || !wcscmp(key, L"keys")) {
            int tabs = key[0] == L't';
            js_ws(&j);
            while (js_next_elem(&j)) {
                wchar_t t[40];
                if (!js_str(&j, t, 40)) { js_skip(&j); continue; }
                if (tabs) { if (v->ntabs < 6) { wcsncpy(v->tabs[v->ntabs], t, 19); v->tabs[v->ntabs++][19] = 0; } }
                else if (v->nkeys < 6) {                     /* "a:Select" */
                    wchar_t *c = wcschr(t, L':'); if (!c || c - t > 7) continue;
                    *c = 0; wcscpy(v->keys[v->nkeys].k, t); wcsncpy(v->keys[v->nkeys].label, c + 1, 31); v->keys[v->nkeys++].label[31] = 0;
                }
            }
        }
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
                    else if (!wcscmp(k2, L"hint")) js_str(&j, it.hint, 64);
                    else if (!wcscmp(k2, L"sep")) it.sep = js_bool(&j);
                    else if (!wcscmp(k2, L"val")) it.val = js_bool(&j);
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
#define OV_PANEL RGB(16, 15, 14)         /* panel background, see-through: a smoky black like the game's weapon-icon display in a match (the launcher's --t-panel) */
#define OV_BOX RGB(62, 55, 38)           /* button / unlit bar background, see-through */
#define OV_SELTEXT RGB(18, 14, 22)       /* text on the selected (gold) button */
#define OV_SHADOW RGB(0, 0, 0)           /* 1 px text shadow, keeps text legible over bright scenes */
#define OV_TEXT RGB(236, 230, 214)
#define OV_DIMTEXT RGB(110, 104, 96)
#define OV_HOT RGB(232, 64, 56)
#define OV_HINT RGB(188, 178, 156)       /* the after-battle menu's row hints: quieter than labels, still legible */

#define OV_A_PANEL 173    /* 68%: the gold-brown at 37% read far too bright next to the game's own panels (2026-12-11) */
#define OV_A_BOX 120
#define OV_A_LINE 140

static void ov_fill(HDC dc, int x, int y, int w, int h, COLORREF c) {
    RECT r = { x, y, x + w, y + h };
    HBRUSH b = CreateSolidBrush(c); FillRect(dc, &r, b); DeleteObject(b);
}
static void ov_frame(HDC dc, int x, int y, int w, int h, int t, COLORREF c) {
    ov_fill(dc, x, y, w, t, c); ov_fill(dc, x, y + h - t, w, t, c);
    ov_fill(dc, x, y, t, h, c); ov_fill(dc, x + w - t, y, t, h, c);
}
/* the game's panel frame: two thin gold lines with a gap of panel between them (3 line widths, as the game's own
 * panels and the launcher's .frame); t = line width */
static void ov_frame2(HDC dc, int x, int y, int w, int h, int t) {
    ov_frame(dc, x, y, w, h, t, OV_LINE);
    ov_frame(dc, x + 4 * t, y + 4 * t, w - 8 * t, h - 8 * t, t, OV_LINE);
}
/* the launcher's panel corners (ui/style.css body[data-look="game"] .frame::before/::after): on each corner a gold
 * bracket (2 px arms, 28 px long, 5 px outside the panel), a finer one inside it (1 px, 12 px, 7 px further in) and a
 * stud at the very corner; all sizes scale with s (1080p = 1) */
static void ov_corners(HDC dc, int x, int y, int w, int h, double s) {
    int o = (int)(5 * s + 0.5), L = (int)(28 * s + 0.5), T = (int)(2 * s + 0.5), io = (int)(7 * s + 0.5), il = (int)(12 * s + 0.5), it = (int)(s + 0.5);
    if (T < 1) T = 1; if (it < 1) it = 1;
    int X0 = x - o, Y0 = y - o, X1 = x + w + o, Y1 = y + h + o;        /* the outer bracket box */
    for (int c = 0; c < 4; c++) {
        int right = c & 1, bottom = c >> 1;
        int cx = right ? X1 : X0, cy = bottom ? Y1 : Y0, dx = right ? -1 : 1, dy = bottom ? -1 : 1;
        ov_fill(dc, dx > 0 ? cx : cx - L, dy > 0 ? cy : cy - T, L, T, OV_GOLD);          /* outer: horizontal arm */
        ov_fill(dc, dx > 0 ? cx : cx - T, dy > 0 ? cy : cy - L, T, L, OV_GOLD);          /* outer: vertical arm */
        int ix = cx + dx * io, iy = cy + dy * io;
        ov_fill(dc, dx > 0 ? ix : ix - il, dy > 0 ? iy : iy - it, il, it, OV_GOLD);     /* inner bracket */
        ov_fill(dc, dx > 0 ? ix : ix - it, dy > 0 ? iy : iy - il, it, il, OV_GOLD);
        /* stud: 4 px outside the panel edge, as the launcher's (.frame::after: a 10 px box at -9 px, centred at -4) */
        int sx = cx + dx * (int)(s + 0.5), sy = cy + dy * (int)(s + 0.5), r = (int)(2.6 * s + 0.5);
        if (r < 2) r = 2;
        HBRUSH b = CreateSolidBrush(OV_GOLD); HGDIOBJ ob = SelectObject(dc, b), op = SelectObject(dc, GetStockObject(NULL_PEN));
        Ellipse(dc, sx - r, sy - r, sx + r + 1, sy + r + 1);
        SelectObject(dc, ob); SelectObject(dc, op); DeleteObject(b);
    }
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
/* text in the launcher title's crimson-metal VI (ui/style.css .title-vi: a top-to-bottom gradient), over the dark outline:
 * GDI has no gradient text, so each pixel row of the letters is drawn in its own colour (clipped to that row) */
static void ov_text_vi(HDC dc, HFONT f, const wchar_t *s, int x, int y, int w, int h, UINT align) {
    static const int stop[5][4] = { { 0, 236, 154, 132 }, { 40, 216, 70, 58 }, { 62, 168, 26, 30 }, { 80, 200, 52, 44 }, { 100, 140, 16, 22 } };
    static const int d[5][2] = { { -1, -1 }, { 1, -1 }, { -1, 1 }, { 1, 1 }, { 1, 2 } };
    for (int i = 0; i < 5; i++) ov_text(dc, f, s, x + d[i][0], y + d[i][1], w, h, OV_SHADOW, align);
    TEXTMETRICW tm; SelectObject(dc, f); GetTextMetricsW(dc, &tm);
    int top = y + (h - tm.tmHeight) / 2 + tm.tmInternalLeading, bot = y + (h - tm.tmHeight) / 2 + tm.tmAscent;   /* cap tops to the baseline */
    if (bot <= top) bot = top + 1;
    for (int row = y; row < y + h; row++) {
        int pct = row <= top ? 0 : row >= bot ? 100 : (row - top) * 100 / (bot - top), k = 0;
        while (k < 3 && pct > stop[k + 1][0]) k++;
        int span = stop[k + 1][0] - stop[k][0], t = span ? (pct - stop[k][0]) * 256 / span : 0;
        COLORREF c = RGB(stop[k][1] + (stop[k + 1][1] - stop[k][1]) * t / 256, stop[k][2] + (stop[k + 1][2] - stop[k][2]) * t / 256, stop[k][3] + (stop[k + 1][3] - stop[k][3]) * t / 256);
        int sv = SaveDC(dc); IntersectClipRect(dc, x, row, x + w, row + 1);
        ov_text(dc, f, s, x, y, w, h, c, align);
        RestoreDC(dc, sv);
    }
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

/* the after-battle menu (a view with "total"): title + score, countdown bar, one row per choice (label left, hint right),
 * a rule above "sep" rows, then the status lines; bottom centre so the fighters stay visible */
static void ov_draw_menu(HDC dc, int W, int H, const OvView *v) {
    double s = H / 1080.0;
    HFONT big = ov_font((int)(46 * s), 1), mid = ov_font((int)(30 * s), 1), smallf = ov_font((int)(23 * s), 0);
    int pw = (int)(W * 0.50), px = (W - pw) / 2, pad = (int)(24 * s);
    int headh = (int)(58 * s), barh = (int)(12 * s), barrow = (int)(40 * s), rowh = (int)(46 * s), gap = (int)(6 * s);
    int seph = (int)(16 * s), lineh = (int)(31 * s);
    int itemsh = 0;
    for (int i = 0; i < v->nitems; i++) itemsh += rowh + gap + (v->items[i].sep && i ? seph : 0);
    int ph = pad + headh + barrow + (int)(8 * s) + itemsh + pad / 2 + v->nlines * lineh + pad;
    int py = H - ph - (int)(H * 0.05);
    int bt = (int)(s + 0.5); if (bt < 1) bt = 1;
    ov_fill(dc, px, py, pw, ph, OV_PANEL);
    ov_frame2(dc, px, py, pw, ph, bt);
    ov_corners(dc, px, py, pw, ph, s);
    int x0 = px + pad, iw = pw - 2 * pad, y = py + pad;
    ov_text_sh(dc, big, v->title, x0, y, iw / 2, headh, OV_GOLD, DT_LEFT);
    if (v->score[0]) ov_text_sh(dc, smallf, v->score, x0 + iw / 2, y, iw / 2, headh, OV_TEXT, DT_RIGHT);
    y += headh;
    /* countdown: a bar that empties, the seconds at its right end; red in the last 10 s */
    wchar_t t[16]; swprintf(t, 16, L"0:%02d", v->timer < 0 ? 0 : v->timer > 99 ? 99 : v->timer);
    int tw = ov_text_w(dc, mid, L"0:00") + (int)(14 * s), bw = iw - tw, by = y + (barrow - barh) / 2;
    int fillw = v->total > 0 ? bw * (v->timer < 0 ? 0 : v->timer > v->total ? v->total : v->timer) / v->total : 0;
    ov_fill(dc, x0, by, bw, barh, OV_BOX);
    if (fillw > 0) ov_fill(dc, x0, by, fillw, barh, v->hot ? OV_HOT : OV_GOLD);
    ov_text_sh(dc, mid, t, x0 + bw, y, tw, barrow, v->hot ? OV_HOT : OV_TEXT, DT_RIGHT);
    y += barrow + (int)(8 * s);
    for (int i = 0; i < v->nitems; i++) {
        const OvItem *it = &v->items[i];
        if (it->sep && i) { ov_fill(dc, x0 + (int)(8 * s), y + seph / 2 - bt, iw - (int)(16 * s), bt > 1 ? bt : 1, OV_LINE); y += seph; }
        ov_fill(dc, x0, y, iw, rowh, it->sel ? OV_GOLD : OV_BOX);
        int lx = x0 + pad, lw = iw * 11 / 20 - pad, hx = x0 + iw * 11 / 20, hw = iw - (hx - x0) - pad;
        COLORREF tc = it->dim ? OV_DIMTEXT : OV_TEXT;
        if (it->sel) {
            ov_text(dc, mid, it->label, lx, y, lw, rowh, OV_SELTEXT, DT_LEFT);
            if (it->hint[0]) ov_text(dc, smallf, it->hint, hx, y, hw, rowh, OV_SELTEXT, DT_RIGHT);
        } else {
            ov_text_sh(dc, mid, it->label, lx, y, lw, rowh, tc, DT_LEFT);
            if (it->hint[0]) ov_text_sh(dc, smallf, it->hint, hx, y, hw, rowh, it->dim ? OV_DIMTEXT : OV_HINT, DT_RIGHT);
        }
        y += rowh + gap;
    }
    y += pad / 2;
    for (int i = 0; i < v->nlines; i++, y += lineh) ov_text_sh(dc, smallf, v->lines[i], x0, y, iw, lineh, OV_TEXT, DT_LEFT);
    DeleteObject(big); DeleteObject(mid); DeleteObject(smallf);
}

#include "padicons.inc.c"
static void ov_pad_icon(HDC dc, int x, int y, int sz, int id);
static void ov_keycap(HDC dc, int x, int y, int w, int h, const wchar_t *key, HFONT kf);
static void ov_prompt(HDC dc, const RECT *r, int icon, const wchar_t *key, int cw, const wchar_t *label, COLORREF lc, HFONT kf, HFONT lf, double s);
/* the Practice menu: the after-battle menu's panel and rows without the countdown; the pages across the top (the open one
 * in gold between the LB / RB buttons), values between arrows, the selected row's help at the bottom */
static void ov_draw_practice(HDC dc, int W, int H, const OvView *v) {
    double s = H / 1080.0;
    HFONT big = ov_font((int)(42 * s), 1), mid = ov_font((int)(27 * s), 1), smallf = ov_font((int)(23 * s), 0);
    HFONT ar = CreateFontW(-(int)(20 * s), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, ANTIALIASED_QUALITY, 0, L"Segoe UI");
    int pw = (int)(W * 0.50), px = (W - pw) / 2, pad = (int)(24 * s);
    int headh = (int)(52 * s), tabh = (int)(42 * s), rowh = (int)(41 * s), gap = (int)(5 * s), seph = (int)(12 * s), lineh = (int)(30 * s);
    int itemsh = 0;
    for (int i = 0; i < v->nitems; i++) itemsh += rowh + gap + (v->items[i].sep && i ? seph : 0);
    int ph = pad + headh + tabh + (int)(8 * s) + itemsh + pad / 2 + v->nlines * lineh + pad;
    int py = (H - ph) / 2 + (int)(H * 0.03);
    int bt = (int)(s + 0.5); if (bt < 1) bt = 1;
    ov_fill(dc, px, py, pw, ph, OV_PANEL);
    ov_frame2(dc, px, py, pw, ph, bt);
    ov_corners(dc, px, py, pw, ph, s);
    int x0 = px + pad, iw = pw - 2 * pad, y = py + pad, arw = ov_text_w(dc, ar, L"\x25C0") + (int)(10 * s);
    ov_text_sh(dc, big, v->title, x0, y, iw, headh, OV_GOLD, DT_CENTER);
    y += headh;
    if (v->ntabs > 0) {
        int ic = (int)(32 * s), tx = x0 + ic + (int)(8 * s), tw = (iw - 2 * ic - (int)(16 * s)) / v->ntabs, iy = y + (tabh - ic) / 2;
        if (g_ov_pad_in_use) { ov_pad_icon(dc, x0, iy, ic, OV_PI_LB); ov_pad_icon(dc, x0 + iw - ic, iy, ic, OV_PI_RB); }
        else { ov_keycap(dc, x0, iy, ic, ic, L"Q", smallf); ov_keycap(dc, x0 + iw - ic, iy, ic, ic, L"E", smallf); }
        for (int i = 0; i < v->ntabs; i++) {
            ov_text_sh(dc, i == v->tab ? mid : smallf, v->tabs[i], tx + i * tw, y, tw, tabh, i == v->tab ? OV_GOLD : OV_HINT, DT_CENTER);
            if (i == v->tab) ov_fill(dc, tx + i * tw + tw / 6, y + tabh - 2 * bt, tw * 2 / 3, 2 * bt, OV_GOLD);
        }
    }
    y += tabh + (int)(8 * s);
    for (int i = 0; i < v->nitems; i++) {
        const OvItem *it = &v->items[i];
        if (it->sep && i) { ov_fill(dc, x0 + (int)(8 * s), y + seph / 2 - bt, iw - (int)(16 * s), bt, OV_LINE); y += seph; }
        ov_fill(dc, x0, y, iw, rowh, it->sel ? OV_GOLD : OV_BOX);
        int lx = x0 + pad, lw = iw / 2 - pad, hx = x0 + iw / 2, hw = iw / 2 - pad;
        COLORREF tc = it->sel ? OV_SELTEXT : it->dim ? OV_DIMTEXT : OV_TEXT, hc = it->sel ? OV_SELTEXT : it->dim ? OV_DIMTEXT : OV_HINT;
        #define PT(f, t, x, w, c, al) do { if (it->sel) ov_text(dc, f, t, x, y, w, rowh, c, al); else ov_text_sh(dc, f, t, x, y, w, rowh, c, al); } while (0)
        PT(mid, it->label, lx, lw, tc, DT_LEFT);
        if (it->val) {
            PT(ar, L"\x25C0", hx, arw, hc, DT_LEFT); PT(ar, L"\x25B6", hx + hw - arw, arw, hc, DT_RIGHT);
            PT(smallf, it->hint, hx + arw, hw - 2 * arw, it->sel ? OV_SELTEXT : OV_TEXT, DT_CENTER);
        } else if (it->hint[0]) PT(smallf, it->hint, hx, hw, hc, DT_RIGHT);
        #undef PT
        y += rowh + gap;
    }
    y += pad / 2;
    for (int i = 0; i < v->nlines; i++, y += lineh) ov_text_sh(dc, smallf, v->lines[i], x0, y, iw, lineh, OV_TEXT, DT_CENTER);
    DeleteObject(big); DeleteObject(mid); DeleteObject(smallf); DeleteObject(ar);
}
/* the menu's button prompts, bottom right, as the launcher and the watch view draw theirs */
static void ov_draw_keys(HDC dc, int W, int H, const OvView *v) {
    double s = H / 1080.0;
    HFONT lf = ov_font((int)(24 * s), 1), kf = ov_font((int)(18 * s), 1);
    int ch = (int)(34 * s), x = W - (int)(40 * s), bottom = H - (int)(30 * s), padu = g_ov_pad_in_use != 0;
    for (int i = v->nkeys - 1; i >= 0; i--) {
        const OvKey *k = &v->keys[i];
        int a = !wcscmp(k->k, L"a"), b = !wcscmp(k->k, L"b"), lr = !wcscmp(k->k, L"lr");
        const wchar_t *key = a ? L"Enter" : b ? L"Esc" : lr ? L"\x2190 \x2192" : L"Q E";
        int icon = padu ? (a ? OV_PI_A : b ? OV_PI_B : -1) : -1;
        if (padu && lr) key = L"D-pad \x2194";
        if (padu && !a && !b && !lr) key = L"LB RB";
        HFONT use = kf, seg = NULL;
        if (lr) use = seg = CreateFontW(-(int)(18 * s), 0, 0, 0, FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, ANTIALIASED_QUALITY, 0, L"Segoe UI");
        int cw = icon >= 0 ? ch : ov_text_w(dc, use, key) + (int)(18 * s);
        RECT r = { x - ov_text_w(dc, lf, k->label) - (int)(10 * s) - cw, bottom - ch, x, bottom };
        ov_prompt(dc, &r, icon, key, cw, k->label, OV_TEXT, use, lf, s);
        if (seg) DeleteObject(seg);
        x = r.left - (int)(30 * s);
    }
    DeleteObject(lf); DeleteObject(kf);
}

static void ov_draw_view(HDC dc, int W, int H, const OvView *v) {
    if (v->nkeys) ov_draw_keys(dc, W, H, v);
    if (v->menu && !v->list) { ov_draw_practice(dc, W, H, v); return; }
    if (v->total > 0 && !v->list) { ov_draw_menu(dc, W, H, v); return; }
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
    ov_corners(dc, px, py, pw, ph, s);
    int y = py + pad;
    ov_text_sh(dc, big, v->title, px + pad, y, pw / 2, (int)(56 * s), OV_GOLD, DT_LEFT);
    wchar_t t[16]; swprintf(t, 16, L"0:%02d", v->timer);
    if (!v->menu) ov_text_sh(dc, big, t, px + pw / 2, y, pw / 2 - pad, (int)(56 * s), v->hot ? OV_HOT : OV_TEXT, DT_RIGHT);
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
/* which device the prompts show: the pad when one is connected, until a real key press; a later pad press wins back.
 * pad_at / kb_at = GetTickCount of the last press (0 = none since the watch view started) */
static int ov_legend_pad(int conn, DWORD pad_at, DWORD kb_at) {
    if (!conn) return 0;
    if (!kb_at) return 1;
    return pad_at && (LONG)(pad_at - kb_at) > 0;
}
/* the button prompts in fullscreen, as the launcher draws its hints (bottom right, ui/style.css .pad-hints): a chip (pad
 * button or key) and a label, no box. Chat rightmost (when the chat is on), Hide score left of it (when there is a bar). */
typedef struct { RECT chat, score; } OvPrompts;
static const wchar_t *ov_chat_label(const OvWatch *w, wchar_t *buf, int n) {
    if (w->unread > 0) { swprintf(buf, n, L"Chat (%d new)", w->unread); return buf; }
    return L"Chat";
}
static void ov_prompts(int W, int H, const OvWatch *w, OvPrompts *P) {
    double s = H / 1080.0;
    int ch = (int)(34 * s), gap = (int)(8 * s), between = (int)(30 * s), right = W - (int)(40 * s), bottom = H - (int)(30 * s);
    HDC dc = CreateCompatibleDC(NULL);
    HFONT lf = ov_font((int)(24 * s), 1), kf = ov_font((int)(18 * s), 1);
    wchar_t buf[32];
    memset(P, 0, sizeof(*P));
    int x = right;
    if (w->widget) {
        int cw = w->pad ? ch : ov_text_w(dc, kf, L"Tab") + (int)(18 * s);
        int tw = ov_text_w(dc, lf, ov_chat_label(w, buf, 32));
        SetRect(&P->chat, x - tw - gap - cw, bottom - ch, x, bottom);
        x = P->chat.left - between;
    }
    if (w->bar) {
        int cw = w->pad ? ch : ov_text_w(dc, kf, L"H") + (int)(22 * s);
        int tw = ov_text_w(dc, lf, w->noscore ? L"Show score" : L"Hide score");
        SetRect(&P->score, x - tw - gap - cw, bottom - ch, x, bottom);
    }
    DeleteObject(lf); DeleteObject(kf); DeleteDC(dc);
}
static void ov_chat_rect(int W, int H, const OvWatch *w, RECT *r) { OvPrompts P; ov_prompts(W, H, w, &P); *r = P.chat; }
static void ov_score_rect(int W, int H, const OvWatch *w, RECT *r) { OvPrompts P; ov_prompts(W, H, w, &P); *r = P.score; }
/* the 32-bit top-down frame a DC draws into (the overlay's DIB section), or NULL */
static uint32_t *ov_dib(HDC dc, int *w, int *h) {
    DIBSECTION ds; HGDIOBJ b = GetCurrentObject(dc, OBJ_BITMAP);
    if (!b || GetObject(b, sizeof(ds), &ds) != sizeof(ds) || !ds.dsBm.bmBits || ds.dsBm.bmBitsPixel != 32 || ds.dsBm.bmHeight < 2) return NULL;
    uint32_t *px = (uint32_t *)ds.dsBm.bmBits, keep = px[0];
    COLORREF was = GetPixel(dc, 0, 0);                                    /* top-down? (GetObject reports the height unsigned) */
    SetPixelV(dc, 0, 0, RGB(1, 2, 3)); GdiFlush();
    int top = (px[0] & 0x00FFFFFF) == 0x00010203;
    SetPixelV(dc, 0, 0, was); GdiFlush(); px[0] = keep;
    if (!top) return NULL;
    *w = ds.dsBm.bmWidth; *h = ds.dsBm.bmHeight;
    return px;
}
/* a controller button icon (ui/icons/pad), sz px square at (x, y): the launcher's look - the icon in the text colour with
 * the letter dark, over a soft dark edge (black blended into the transparent key colour turns see-through, ov_px_alpha) */
static void ov_pad_icon(HDC dc, int x, int y, int sz, int id) {
    int W, H; uint32_t *px;
    if (id < 0 || id >= OV_PI_COUNT || sz < 4) return;
    GdiFlush();
    if (!(px = ov_dib(dc, &W, &H))) return;
    const unsigned char *m = g_padicon[id];
    enum { MAXZ = 160 };
    static unsigned char cov[MAXZ * MAXZ], let[MAXZ * MAXZ];
    if (sz > MAXZ) sz = MAXZ;
    for (int j = 0; j < sz; j++) for (int i = 0; i < sz; i++) {          /* area-sample the 64 px map down (or up) to sz */
        int x0 = i * OV_PI_SIZE / sz, x1 = (i + 1) * OV_PI_SIZE / sz, y0 = j * OV_PI_SIZE / sz, y1 = (j + 1) * OV_PI_SIZE / sz;
        if (x1 <= x0) x1 = x0 + 1; if (y1 <= y0) y1 = y0 + 1;
        int sc = 0, sl = 0, n = 0;
        for (int v = y0; v < y1; v++) for (int u = x0; u < x1; u++) { sc += m[v * OV_PI_SIZE + u] >> 4; sl += m[v * OV_PI_SIZE + u] & 15; n++; }
        cov[j * sz + i] = (unsigned char)(sc * 17 / n); let[j * sz + i] = (unsigned char)(sl * 17 / n);
    }
    for (int j = -1; j <= sz + 1; j++) for (int i = -1; i <= sz; i++) {   /* the dark edge: the icon grown by 1 px, 1 px lower */
        int X = x + i, Y = y + j, a = 0;
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        for (int dv = -2; dv <= 1; dv++) for (int du = -1; du <= 1; du++) {
            int u = i + du, v = j + dv;
            if (u >= 0 && v >= 0 && u < sz && v < sz && cov[v * sz + u] > a) a = cov[v * sz + u];
        }
        if (!a) continue;
        uint32_t c = px[(size_t)Y * W + X];
        px[(size_t)Y * W + X] = ((((c >> 16) & 255) * (255 - a) / 255) << 16) | ((((c >> 8) & 255) * (255 - a) / 255) << 8) | ((c & 255) * (255 - a) / 255);
    }
    const int fr = GetRValue(OV_TEXT), fg = GetGValue(OV_TEXT), fb = GetBValue(OV_TEXT), lr = GetRValue(OV_SELTEXT), lg = GetGValue(OV_SELTEXT), lb = GetBValue(OV_SELTEXT);
    for (int j = 0; j < sz; j++) for (int i = 0; i < sz; i++) {
        int X = x + i, Y = y + j, a = cov[j * sz + i], l = let[j * sz + i];
        if (!a || X < 0 || Y < 0 || X >= W || Y >= H) continue;
        if (l > a) l = a;
        int t = a ? l * 255 / a : 0;                                       /* letter share of what the icon covers here */
        int r = (fr * (255 - t) + lr * t) / 255, g = (fg * (255 - t) + lg * t) / 255, b = (fb * (255 - t) + lb * t) / 255;
        uint32_t c = px[(size_t)Y * W + X];
        r = (r * a + (int)((c >> 16) & 255) * (255 - a)) / 255; g = (g * a + (int)((c >> 8) & 255) * (255 - a)) / 255; b = (b * a + (int)(c & 255) * (255 - a)) / 255;
        if (g == 0 && r > 0 && r == b) g = 1;                             /* never a key-blend colour (ov_px_alpha) */
        px[(size_t)Y * W + X] = ((uint32_t)r << 16) | ((uint32_t)g << 8) | (uint32_t)b;
    }
}
/* a keyboard key in the same look: a text-colour keycap with a dark edge and the key's name in dark */
static void ov_keycap(HDC dc, int x, int y, int w, int h, const wchar_t *key, HFONT kf) {
    int rad = h / 3;
    HBRUSH edge = CreateSolidBrush(OV_SHADOW), fill = CreateSolidBrush(OV_TEXT);
    HGDIOBJ op = SelectObject(dc, GetStockObject(NULL_PEN)), ob = SelectObject(dc, edge);
    RoundRect(dc, x - 1, y, x + w + 2, y + h + 3, rad, rad);
    SelectObject(dc, fill); RoundRect(dc, x, y, x + w + 1, y + h + 1, rad, rad);
    SelectObject(dc, ob); SelectObject(dc, op); DeleteObject(edge); DeleteObject(fill);
    ov_text(dc, kf, key, x, y, w, h, OV_SELTEXT, DT_CENTER);
}
/* one prompt: the pad icon (icon >= 0) or the keycap, then its label */
static void ov_prompt(HDC dc, const RECT *r, int icon, const wchar_t *key, int cw, const wchar_t *label, COLORREF lc, HFONT kf, HFONT lf, double s) {
    int h = r->bottom - r->top;
    if (icon >= 0) ov_pad_icon(dc, r->left, r->top, h, icon);
    else ov_keycap(dc, r->left, r->top, cw, h, key, kf);
    int tx = r->left + cw + (int)(8 * s);
    ov_text_sh(dc, lf, label, tx, r->top, r->right - tx, h, lc, DT_LEFT);
}
/* the watch view in fullscreen: the names/score bar at the bottom centre (the overlay's standard panel; the game's round
 * timer owns the top centre) and the button prompts bottom-right */
static void ov_draw_watch(HDC dc, int W, int H, const OvWatch *w) {
    double s = H / 1080.0;
    int bt = (int)(s + 0.5); if (bt < 1) bt = 1;
    HFONT nf = ov_font((int)(22 * s), 1), sf = ov_font((int)(30 * s), 1), hf = ov_font((int)(16 * s), 0);
    HFONT lf = ov_font((int)(24 * s), 1), kf = ov_font((int)(18 * s), 1);
    if (w->bar && !w->noscore) {
        int bw = (int)(720 * s), bh = (int)(64 * s), bx = (W - bw) / 2, by = H - bh - (int)(24 * s), pad = (int)(16 * s);
        int sw = (int)(140 * s), side = (bw - sw) / 2 - pad;
        wchar_t sc[16], ft[24];
        swprintf(sc, 16, L"%d \x2013 %d", w->sl, w->sr); swprintf(ft, 24, L"First to %d", w->ft);
        ov_fill(dc, bx, by, bw, bh, OV_PANEL); ov_frame2(dc, bx, by, bw, bh, bt);
        ov_text_vi(dc, nf, w->left, bx + pad, by, side, bh, DT_RIGHT);
        ov_text_sh(dc, sf, sc, bx + (bw - sw) / 2, by + (int)(2 * s), sw, (int)(bh * 0.6), OV_GOLD, DT_CENTER);
        ov_text_sh(dc, hf, ft, bx + (bw - sw) / 2, by + (int)(bh * 0.6), sw, (int)(bh * 0.36), OV_TEXT, DT_CENTER);
        ov_text_vi(dc, nf, w->right, bx + bw - pad - side, by, side, bh, DT_LEFT);
    }
    OvPrompts P; ov_prompts(W, H, w, &P);
    wchar_t buf[32];
    int ch = (int)(34 * s);
    if (w->widget) {
        int cw = w->pad ? ch : ov_text_w(dc, kf, L"Tab") + (int)(18 * s);
        ov_prompt(dc, &P.chat, w->pad ? OV_PI_VIEW : -1, L"Tab", cw, ov_chat_label(w, buf, 32), w->unread > 0 ? OV_GOLD : OV_TEXT, kf, lf, s);
    }
    if (w->bar) {
        int cw = w->pad ? ch : ov_text_w(dc, kf, L"H") + (int)(22 * s);
        ov_prompt(dc, &P.score, w->pad ? OV_PI_Y : -1, L"H", cw, w->noscore ? L"Show score" : L"Hide score", OV_TEXT, kf, lf, s);
    }
    DeleteObject(nf); DeleteObject(sf); DeleteObject(hf); DeleteObject(lf); DeleteObject(kf);
}

/* GDI colour -> the matching 0x00RRGGBB pixel in a 32-bit DIB */
#define OV_PX(c) (((uint32_t)GetRValue(c) << 16) | ((uint32_t)GetGValue(c) << 8) | (uint32_t)GetBValue(c))
/* one drawn pixel (0x00RRGGBB) -> premultiplied ARGB for UpdateLayeredWindow: the key colour is transparent, the see-through
 * colours get their alpha, and a text shadow's smoothed edge (black blended into the key colour: R = B, no green) becomes a
 * see-through black instead of a magenta fringe; everything else is solid */
static uint32_t ov_px_alpha(uint32_t c) {
    c &= 0x00FFFFFF;
    uint32_t r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255, a;
    if (c == OV_PX(OV_KEY)) return 0;
    if (g == 0 && r > 0 && (r > b ? r - b : b - r) <= 1) return (255 - r) << 24;
    a = c == OV_PX(OV_PANEL) ? OV_A_PANEL : c == OV_PX(OV_BOX) ? OV_A_BOX : c == OV_PX(OV_LINE) ? OV_A_LINE : 255;
    if (a == 255) return c | 0xFF000000u;
    return (a << 24) | ((r * a / 255) << 16) | ((g * a / 255) << 8) | (b * a / 255);
}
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
    wt.pad = g_ov_pad_in_use != 0;
    if (v.shown) { if (!v.hold) ov_draw_view(mem, W, H, &v); }   /* hold: the pads are ours, nothing drawn */
    else {
        if (g_ov_hud_on) ov_draw_hud(mem, W, H);
        if (wt.view == 2) ov_draw_watch(mem, W, H, &wt);
    }
    GdiFlush();
    for (size_t i = 0, n = (size_t)W * H; i < n; i++) px[i] = ov_px_alpha(px[i]);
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

/* Device filter (owner 2026-12-18): every Windows device notice (a pad going to sleep, Bluetooth, any USB device, the TV
 * waking) makes the game re-scan its controllers, a hitch of a few frames mid-fight. The game window drops the notice;
 * the DLL's loop (dc_poll) then reads the controller slots itself, off the game's thread, and passes one notice on only
 * if a controller was lost or added - a dead battery or a pulled cable still reaches the game at once (300 ms), and a
 * pad the driver reports late is caught by a second look 2.5 s on. A short dropout (loose cable, wireless) counts too: once
 * the game has read a slot as not connected it polls it no more until a notice, so the pad would stay dead (g_dc_lost). */
static volatile LONG g_dc_mask = -1, g_dc_pending;   /* pending: 1 = a notice was dropped, look; 2 = one passed, look once */
static volatile LONG64 g_dc_at;
static LONG dc_pads(void) {
    LONG m = 0; XState st;
    for (DWORD i = 0; i < 4; i++) if (xget_read(i, &st) == ERROR_SUCCESS) m |= 1 << i;
    return m;
}
static void dc_poll(void) {
    if (!g_ov_game_sub || !g_xget_real) return;
    if (g_dc_mask < 0) { InterlockedExchange(&g_dc_mask, dc_pads()); InterlockedExchange(&g_dc_lost, 0); hlog("devices: controllers %lx", g_dc_mask); return; }
    LONG p = g_dc_pending, lost = g_dc_lost & g_dc_mask;
    if (!p && lost) {                                    /* lost without a Windows notice: look in 300 ms */
        InterlockedExchange64(&g_dc_at, (LONG64)GetTickCount64()); InterlockedCompareExchange(&g_dc_pending, 1, 0);
        return;
    }
    if (!p) return;
    LONG64 age = (LONG64)GetTickCount64() - g_dc_at;
    if (age < 300) return;
    LONG m = dc_pads();
    if (m != g_dc_mask || (lost & m)) {                                /* (after a passed notice too: a pad that changed since) */
        hlog("devices: controllers changed (%lx -> %lx) - the game re-checks", g_dc_mask, m);
        InterlockedExchange(&g_dc_mask, m); InterlockedExchange(&g_dc_lost, 0); InterlockedExchange(&g_dc_pending, 0);
        InterlockedExchange(&g_dc_pass, 1); PostMessageW(g_ov_game_sub, WM_DEVICECHANGE, 0x0007 /* DBT_DEVNODES_CHANGED */, 0);
    } else if (p == 2) InterlockedCompareExchange(&g_dc_pending, 0, 2);
    else if (age >= 2500) {
        InterlockedExchange(&g_dc_pending, 0);
        static int n; if (n++ < 50) hlog("devices: a device notice with no controller change - kept from the game");
    }
}

static LRESULT CALLBACK ov_game_proc(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    static int seen;
    if (msg == WM_DEVICECHANGE) {
        InterlockedExchange64(&g_dc_at, (LONG64)GetTickCount64());
        if (!InterlockedExchange(&g_dc_pass, 0) && g_dc_mask >= 0 && g_xget_real) { InterlockedExchange(&g_dc_pending, 1); return TRUE; }
        InterlockedExchange(&g_dc_pending, 2);
    }
    if ((msg == WM_KEYDOWN || msg == WM_INPUT) && seen < 8) { seen++; hlog("overlay: game window got %s vk %d (capture %ld)", msg == WM_KEYDOWN ? "WM_KEYDOWN" : "WM_INPUT", (int)wp, g_ov_capture); }
    if (!g_ov_capture && g_ov_watch.view && wp == VK_TAB && (msg == WM_KEYDOWN || msg == WM_KEYUP || msg == WM_CHAR)) {
        if (msg == WM_KEYDOWN && !(lp & 0x40000000)) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }   /* watch view: Tab toggles */
        return 0;
    }
    if (!g_ov_capture && g_ov_watch.view == 2 && g_ov_watch.bar && (((msg == WM_KEYDOWN || msg == WM_KEYUP) && wp == 'H') || (msg == WM_CHAR && (wp == 'h' || wp == 'H')))) {
        if (msg == WM_KEYDOWN && !(lp & 0x40000000)) { uint8_t p[4] = { 'S', '6', 1, 12 }; ov_send(p, 4); }   /* watch view: H hides / shows the score */
        return 0;
    }
    if (!g_ov_capture && g_ov_watch.view == 2 && g_ov_watch.widget && (msg == WM_LBUTTONDOWN || msg == WM_LBUTTONUP || msg == WM_LBUTTONDBLCLK)) {
        RECT cr, wr; POINT pt = { (short)LOWORD(lp), (short)HIWORD(lp) };
        OvWatch cw = g_ov_watch; cw.pad = g_ov_pad_in_use != 0;
        GetClientRect(w, &cr); ov_chat_rect(cr.right, cr.bottom, &cw, &wr);
        if (PtInRect(&wr, pt)) {                         /* a click on the chat widget: back to side by side */
            if (msg == WM_LBUTTONDOWN) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }
            return 0;
        }
    }
    if (!g_ov_capture && g_ov_watch.view && (msg == WM_KEYDOWN || msg == WM_KEYUP || msg == WM_CHAR || msg == WM_DEADCHAR)) {
        /* a spectator never plays: no key reaches the game (Alt+F4 and other system keys still do); Esc in fullscreen goes
           back to the chat, as in the launcher */
        if (msg == WM_KEYDOWN && wp == VK_ESCAPE && g_ov_watch.view == 2 && !(lp & 0x40000000)) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }
        return 0;
    }
    if (g_ov_capture && (msg == WM_KEYDOWN || msg == WM_KEYUP || msg == WM_CHAR)) {
        if (msg == WM_KEYDOWN) {
            int rep = (lp & 0x40000000) != 0;            /* auto-repeat: moves repeat, A / B do not */
            uint8_t code = wp == VK_UP ? 1 : wp == VK_DOWN ? 2 : wp == VK_LEFT ? 3 : wp == VK_RIGHT ? 4
                         : (wp == 'Q' || wp == VK_PRIOR) && !rep ? PM_CODE_LB : (wp == 'E' || wp == VK_NEXT) && !rep ? PM_CODE_RB
                         : wp == VK_TAB && !rep ? PM_CODE_MENU
                         : (wp == VK_RETURN || wp == VK_SPACE) && !rep ? 5 : (wp == VK_ESCAPE || wp == VK_BACK) && !rep ? 6 : 0;
            DWORD t = GetTickCount(); if (t - g_ov_pad_at > 150) InterlockedExchange(&g_ov_kb_at, (LONG)(t ? t : 1));   /* prompts: the keyboard (not Steam Input's keys for a pad press) */
            if (code) { uint8_t p[5] = { 'S', '6', 1, 3, code }; ov_send(p, 5); }
        }
        return 0;
    }
    if (!g_ov_capture && g_pm_flags && (msg == WM_KEYDOWN || msg == WM_KEYUP)) {        /* Practice: Tab / Esc open the launcher's menu */
        int c = pm_key((int)wp, (int)g_pm_flags);
        if (c > 0 && msg == WM_KEYDOWN && !(lp & 0x40000000)) {
            DWORD t = GetTickCount(); InterlockedExchange(&g_ov_kb_at, (LONG)(t ? t : 1));
            uint8_t p[5] = { 'S', '6', 1, 3, (uint8_t)c }; ov_send(p, 5);
        }
        if (c) return 0;
    }
    return g_ov_game_old ? CallWindowProcW(g_ov_game_old, w, msg, wp, lp) : DefWindowProcW(w, msg, wp, lp);
}
/* a key press for the game itself, past the overlay's capture (the mod opens the game's own lists with it, game thread) */
static void ov_game_key(int vk) {
    HWND w = g_ov_game_sub;
    if (!w || !g_ov_game_old) return;
    LPARAM lp = 1 | ((LPARAM)MapVirtualKeyW(vk, 0) << 16) | (vk == VK_UP || vk == VK_DOWN ? 1 << 24 : 0);
    CallWindowProcW(g_ov_game_old, w, WM_KEYDOWN, vk, lp);
    CallWindowProcW(g_ov_game_old, w, WM_KEYUP, vk, lp | (LPARAM)0xC0000000);
}

/* a real key press (not one a program sends, e.g. Steam Input turning the pad into keys): the prompts show the keyboard */
static LRESULT CALLBACK ov_kb_ll(int code, WPARAM wp, LPARAM lp) {
    if (code == HC_ACTION && (wp == WM_KEYDOWN || wp == WM_SYSKEYDOWN) && !(((KBDLLHOOKSTRUCT *)lp)->flags & LLKHF_INJECTED)) {
        DWORD t = GetTickCount(); InterlockedExchange(&g_ov_kb_at, (LONG)(t ? t : 1));
    }
    return CallNextHookEx(NULL, code, wp, lp);
}
/* the launcher's window (Edge in app mode, titled by ui/index.html) */
static BOOL CALLBACK ov_launcher_enum(HWND h, LPARAM lp) {
    wchar_t cls[32] = L"", t[64] = L"";
    if (!IsWindowVisible(h)) return TRUE;
    GetClassNameW(h, cls, 32); GetWindowTextW(h, t, 64);
    if (!wcscmp(cls, L"Chrome_WidgetWin_1") && !wcsncmp(t, L"SOUL CALIBUR VI Conventus", 25)) { *(HWND *)lp = h; return FALSE; }
    return TRUE;
}
static HWND ov_find_launcher(void) { HWND h = NULL; EnumWindows(ov_launcher_enum, (LPARAM)&h); return h; }
/* give a window the keyboard / pad focus (the pad reaches the launcher only while its window has the focus) */
static void ov_focus(HWND h, const char *what) {
    HWND fg = GetForegroundWindow();
    if (!h || fg == h) return;
    DWORD me = GetCurrentThreadId(), ft = fg ? GetWindowThreadProcessId(fg, NULL) : 0;
    if (ft && ft != me) AttachThreadInput(me, ft, TRUE);
    if (IsIconic(h)) ShowWindow(h, SW_RESTORE);
    BOOL ok = SetForegroundWindow(h);
    if (ft && ft != me) AttachThreadInput(me, ft, FALSE);
    hlog("overlay: watch view - focus to the %s (%s)", what, ok ? "ok" : "refused");
}
/* the watch view changed: idle pads for the game while watching, the key watcher for the prompts, and the focus to what
   is on screen (side by side: the launcher's chat column; fullscreen: the game) */
static void ov_watch_changed(void) {
    static int was;
    int v = g_ov_watch.view;
    InterlockedExchange(&g_ov_watching, v != 0);
    if (v && !was) { InterlockedExchange(&g_ov_kb_at, 0); g_ov_pad_at = 0; }
    if (v && !g_ov_kbhook) g_ov_kbhook = SetWindowsHookExW(WH_KEYBOARD_LL, ov_kb_ll, GetModuleHandleW(NULL), 0);
    if (!v && g_ov_kbhook) { UnhookWindowsHookEx(g_ov_kbhook); g_ov_kbhook = NULL; }
    if (v != was) { if (v == 1) ov_focus(ov_find_launcher(), "launcher"); else if (v == 2) ov_focus(ov_find_game(), "game"); }
    was = v;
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
    ULONGLONG pm_at = 0; WORD pm_prev = 0xFFFF;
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
                ov_watch_changed();
                dirty = 1;
            }
            else if (buf[3] == 19) { InterlockedExchange(&g_pm_flags, n > 4 ? buf[4] : 0); pm_at = now; }   /* Practice menu (practice.inc.c) */
            else if (buf[3] == 8) rp_feed(buf, n);              /* spectator replay inputs (replay.inc.c) */
        }
        if (g_ov_view.shown && now - g_ov_view_at > 3000) {   /* the bridge stopped refreshing: give the game its pad back */
            EnterCriticalSection(&g_ov_cs); g_ov_view.shown = 0; LeaveCriticalSection(&g_ov_cs);
            InterlockedExchange(&g_ov_capture, 0); dirty = 1;
            hlog("overlay: view not refreshed for 3 s - hidden, controller back to the game");
        }
        if (g_ov_watch.view && now - g_ov_watch_at > 3000) {  /* the bridge stopped sending the watch view: end it */
            EnterCriticalSection(&g_ov_cs); g_ov_watch.view = 0; LeaveCriticalSection(&g_ov_cs); ov_watch_changed(); dirty = 1;
        }
        if (g_pm_flags && now - pm_at > 3000) { InterlockedExchange(&g_pm_flags, 0); hlog("overlay: Practice menu not refreshed for 3 s - Start is the game's again"); }
        if (g_pm_flags && !g_ov_capture) {                    /* Practice: Start / Back+X open the menu, Back+A resets */
            XState st; memset(&st, 0, sizeof(st));
            WORD b = ov_read_pad(&st) == ERROR_SUCCESS ? st.Gamepad.wButtons : 0;
            int c = pm_code(b, pm_prev, (int)g_pm_flags);
            if (b & (WORD)~pm_prev) { DWORD t = GetTickCount(); g_ov_pad_at = t ? t : 1; }
            if (c && ov_game_focused(g_ov_game_sub)) { uint8_t p[5] = { 'S', '6', 1, 3, (uint8_t)c }; ov_send(p, 5); }
            pm_prev = b;
        } else pm_prev = 0xFFFF;
        if (g_ov_capture && g_ov_view.nkeys) {                /* the prompts follow the device in use */
            XState st; int use_pad = ov_legend_pad(ov_read_pad(&st) == ERROR_SUCCESS, g_ov_pad_at, (DWORD)g_ov_kb_at);
            if (use_pad != (g_ov_pad_in_use != 0)) { InterlockedExchange(&g_ov_pad_in_use, use_pad); dirty = 1; }
        }
        if (!g_ov_capture && g_ov_watch.view) {               /* watch view: Back / View on the pad toggles, Y hides the score (edges) */
            static WORD back_prev, y_prev, act_prev;
            XState st; memset(&st, 0, sizeof(st));
            int conn = ov_read_pad(&st) == ERROR_SUCCESS;
            WORD all = conn ? st.Gamepad.wButtons : 0;
            WORD b = all & 0x0020, y = all & 0x8000;
            if (b && !back_prev) { uint8_t p[4] = { 'S', '6', 1, 11 }; ov_send(p, 4); }
            if (y && !y_prev && g_ov_watch.view == 2) { uint8_t p[4] = { 'S', '6', 1, 12 }; ov_send(p, 4); }
            back_prev = b; y_prev = y;
            /* the prompts follow the device in use (ov_legend_pad): any new button or a stick push counts as the pad */
            WORD act = all;
            if (conn && (st.Gamepad.sThumbLX > 16000 || st.Gamepad.sThumbLX < -16000 || st.Gamepad.sThumbLY > 16000 || st.Gamepad.sThumbLY < -16000)) act |= 0x0400;
            if (act & (WORD)~act_prev) { DWORD t = GetTickCount(); g_ov_pad_at = t ? t : 1; }
            act_prev = act;
            int use_pad = ov_legend_pad(conn, g_ov_pad_at, (DWORD)g_ov_kb_at);
            if (use_pad != (g_ov_pad_in_use != 0)) { InterlockedExchange(&g_ov_pad_in_use, use_pad); dirty = 1; }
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
                { 0x0001, 1, 1 }, { 0x0002, 2, 1 }, { 0x0004, 3, 1 }, { 0x0008, 4, 1 }, { 0x1000, 5, 0 }, { 0x2000, 6, 0 },
                { 0x0010, PM_CODE_MENU, 0 }, { 0x0100, PM_CODE_LB, 0 }, { 0x0200, PM_CODE_RB, 0 } };
            if (b & (WORD)~prev) { DWORD t = GetTickCount(); g_ov_pad_at = t ? t : 1; }
            for (int i = 0; i < 9; i++) {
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
