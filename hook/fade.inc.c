/* SPDX-License-Identifier: MIT */
/* fade.inc.c - fades between the launcher and the game (included by sc6hook.c, after window_cloak).
 * A borderless black layered window sits over the game's client area while a fade runs:
 *   fade_reveal(h)       the game was just shown: black -> game over FADE_IN_MS
 *   fade_conceal_hide(h) the launcher wants the game hidden: game -> black over FADE_OUT_MS, then the game is hidden
 *                        (cloak + SW_HIDE) and the black layer goes, so the launcher behind it appears (it fades in itself).
 * Its own thread: the main loop polls only every 250 ms. */
#define FADE_IN_MS 450
#define FADE_OUT_MS 300

static volatile LONG g_fade_active;         /* a fade runs: window_poll leaves the game window alone */
static HWND g_fade_wnd;
static HANDLE g_fade_ev;
static volatile LONG g_fade_dir;             /* 1 reveal, -1 conceal+hide */
static HWND volatile g_fade_game;

static LRESULT CALLBACK fade_proc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
    if (m == WM_ERASEBKGND) { RECT r; GetClientRect(w, &r); FillRect((HDC)wp, &r, (HBRUSH)GetStockObject(BLACK_BRUSH)); return 1; }
    if (m == WM_CLOSE) { if (g_fade_game) PostMessageW(g_fade_game, WM_CLOSE, 0, 0); return 0; }     /* meant for the game (see ov_wndproc) */
    return DefWindowProcW(w, m, wp, lp);
}

static void fade_place(HWND g) {
    RECT cr; POINT o = { 0, 0 };
    if (GetClientRect(g, &cr) && ClientToScreen(g, &o))
        SetWindowPos(g_fade_wnd, HWND_TOPMOST, o.x, o.y, cr.right, cr.bottom, SWP_NOACTIVATE | SWP_SHOWWINDOW);
}

static DWORD WINAPI fade_thread(LPVOID arg) {
    (void)arg;
    WNDCLASSW wc = { 0 }; wc.lpfnWndProc = fade_proc; wc.hInstance = GetModuleHandleW(NULL); wc.lpszClassName = L"SC6NetplayFade";
    wc.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
    RegisterClassW(&wc);
    g_fade_wnd = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                                 wc.lpszClassName, L"", WS_POPUP, 0, 0, 1, 1, NULL, NULL, wc.hInstance, NULL);
    for (;;) {
        MSG msg;
        while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
        if (WaitForSingleObject(g_fade_ev, 50) != WAIT_OBJECT_0) continue;
        HWND g = g_fade_game; LONG dir = g_fade_dir;
        if (!g_fade_wnd || !g) { InterlockedExchange(&g_fade_active, 0); continue; }
        int ms = dir > 0 ? FADE_IN_MS : FADE_OUT_MS;
        SetLayeredWindowAttributes(g_fade_wnd, 0, dir > 0 ? 255 : 0, LWA_ALPHA);
        fade_place(g);
        ULONGLONG t0 = GetTickCount64();
        for (;;) {
            while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessageW(&msg); }
            double k = (double)(GetTickCount64() - t0) / ms; if (k > 1) k = 1;
            BYTE a = (BYTE)(255 * (dir > 0 ? 1 - k : k));
            SetLayeredWindowAttributes(g_fade_wnd, 0, a, LWA_ALPHA);
            if (k >= 1) break;
            Sleep(10);
        }
        if (dir < 0) { window_cloak(g, TRUE); ShowWindowAsync(g, SW_HIDE); Sleep(60); }
        ShowWindow(g_fade_wnd, SW_HIDE);
        hlog("fade: %s done (%d ms)", dir > 0 ? "reveal" : "conceal+hide", ms);
        InterlockedExchange(&g_fade_active, 0);
    }
    return 0;
}

static void fade_start(HWND g, LONG dir) {
    if (!g_fade_ev) {
        g_fade_ev = CreateEventW(NULL, FALSE, FALSE, NULL);
        HANDLE t = CreateThread(NULL, 0, fade_thread, NULL, 0, NULL);
        if (t) CloseHandle(t);
        Sleep(30);                                    /* let the thread create its window */
    }
    g_fade_game = g; InterlockedExchange(&g_fade_dir, dir); InterlockedExchange(&g_fade_active, 1);
    SetEvent(g_fade_ev);
}
static void fade_reveal(HWND g) { fade_start(g, 1); }
static void fade_conceal_hide(HWND g) { fade_start(g, -1); }
