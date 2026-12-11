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

/* sc6hook_window.txt values: hide | show | side (watch view, chat column beside) | full (watch view, fullscreen) */
enum { WMODE_HIDE = 1, WMODE_SHOW, WMODE_SIDE, WMODE_FULL };
static int window_mode(const char *s) {
    return !strcmp(s, "hide") ? WMODE_HIDE : !strcmp(s, "show") ? WMODE_SHOW : !strcmp(s, "side") ? WMODE_SIDE
         : !strcmp(s, "full") ? WMODE_FULL : 0;
}

/* what the game window becomes: topmost (watch view: in front of the full-screen launcher), placed side by side
 * (else the whole monitor), shown. A stale file (the launcher stopped rewriting it) gives a normal visible window. */
typedef struct { int topmost, side, show; } DockPlan;
static DockPlan dock_plan(int mode, int stale) {
    DockPlan d = { 0, 0, 1 };
    if (stale) return d;
    if (mode == WMODE_SIDE) { d.topmost = 1; d.side = 1; }
    else if (mode == WMODE_FULL) d.topmost = 1;
    else if (mode == WMODE_HIDE) d.show = 0;
    return d;
}
