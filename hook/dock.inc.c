/* SPDX-License-Identifier: MIT */
/* The spectator watch view's window placement (included by sc6hook.c; tested by test_dock.c).
 * Side by side: a chat column of max(26% of the monitor width, 360 px) on the right (the launcher draws it) and the
 * game as the largest 16:9 picture in the rest, at the left edge, vertically centred. ui/watch-view.js dockLayout()
 * uses the same formula: keep the two equal (same table in both tests). */

/* game rectangle relative to the monitor's top-left corner, for a W x H monitor */
static void dock_rect(int W, int H, RECT *game) {
    int col = W * 26 / 100; if (col < 360) col = 360;
    int gw = W - col, gh = gw * 9 / 16;
    if (gh > H) { gh = H; gw = H * 16 / 9; }
    game->left = 0; game->top = (H - gh) / 2; game->right = gw; game->bottom = game->top + gh;
}

/* HDR tuning (Options > Game > Adjust in Practice): like side by side, but the game is set in by max(3% of H, 24 px)
 * on every side of its area so the launcher can draw its panel frame around it. ui/watch-view.js tuneLayout() uses
 * the same formula (same table in both tests). */
static void tune_rect(int W, int H, RECT *game) {
    int m = H * 3 / 100; if (m < 24) m = 24;
    int col = W * 26 / 100; if (col < 360) col = 360;
    int aw = W - col - 2 * m, ah = H - 2 * m;
    int gw = aw, gh = gw * 9 / 16;
    if (gh > ah) { gh = ah; gw = ah * 16 / 9; }
    game->left = m; game->top = (H - gh) / 2; game->right = m + gw; game->bottom = game->top + gh;
}

/* HDR tuning with the game on another screen than the launcher (owner 2026-12-18: the launcher goes to the TV too):
 * 1 and the launcher's rect on the game's monitor (all of it, one px short like Edge's own full screen) when the
 * launcher's centre is not on that monitor, else 0 (it stays). */
static int tune_launcher_rect(RECT launcher, RECT mon, RECT *out) {
    POINT c = { (launcher.left + launcher.right) / 2, (launcher.top + launcher.bottom) / 2 };
    if (c.x >= mon.left && c.x < mon.right && c.y >= mon.top && c.y < mon.bottom) return 0;
    *out = mon; out->bottom -= 1;
    return 1;
}

/* sc6hook_window.txt values: hide | show | side (watch view, chat column beside) | full (watch view, fullscreen)
 * | tune (HDR tuning: tune_rect, the launcher's panel beside) */
enum { WMODE_HIDE = 1, WMODE_SHOW, WMODE_SIDE, WMODE_FULL, WMODE_TUNE };
static int window_mode(const char *s) {
    return !strcmp(s, "hide") ? WMODE_HIDE : !strcmp(s, "show") ? WMODE_SHOW : !strcmp(s, "side") ? WMODE_SIDE
         : !strcmp(s, "full") ? WMODE_FULL : !strcmp(s, "tune") ? WMODE_TUNE : 0;
}

/* what the game window becomes: topmost (watch view: in front of the full-screen launcher), placed side by side
 * (else the whole monitor), shown. A stale file (the launcher stopped rewriting it) gives a normal visible window. */
typedef struct { int topmost, side, show, idle; } DockPlan;   /* side: 1 = dock_rect, 2 = tune_rect; idle: the game gets idle pads */
static DockPlan dock_plan(int mode, int stale) {
    DockPlan d = { 0, 0, 1, 0 };
    if (stale) return d;
    if (mode == WMODE_SIDE) { d.topmost = 1; d.side = 1; }
    else if (mode == WMODE_TUNE) { d.topmost = 1; d.side = 2; d.idle = 1; }   /* the pad drives the launcher's panel, not the fighter */
    else if (mode == WMODE_FULL) d.topmost = 1;
    else if (mode == WMODE_HIDE) d.show = 0;
    return d;
}
