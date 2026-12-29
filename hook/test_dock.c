/* SPDX-License-Identifier: MIT */
/* test_dock.exe - the watch view's window placement maths (dock.inc.c); the same table as bridge/test/watch-view.test.js. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include "dock.inc.c"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL: "); printf(__VA_ARGS__); printf("\n"); fails++; } } while (0)

int main(void) {
    static const int T[][6] = {   /* W, H -> game x, y, w, h (column = [x + w, W)) */
        { 2560, 1440, 0, 187, 1895, 1065 }, { 1920, 1080, 0, 140, 1421, 799 }, { 1280, 720, 0, 101, 920, 517 },
        { 3440, 1440, 0, 4, 2546, 1432 }, { 5120, 1440, 0, 0, 2560, 1440 } };
    for (int i = 0; i < 5; i++) {
        RECT g; dock_rect(T[i][0], T[i][1], &g);
        CHECK(g.left == T[i][2] && g.top == T[i][3] && g.right - g.left == T[i][4] && g.bottom - g.top == T[i][5],
              "dock_rect %dx%d -> %ld,%ld %ldx%ld", T[i][0], T[i][1], g.left, g.top, g.right - g.left, g.bottom - g.top);
    }
    static const int U[][6] = {   /* HDR tuning: W, H -> game x, y, w, h, set in by max(3% of H, 24) for the launcher's frame */
        { 2560, 1440, 43, 211, 1809, 1017 }, { 1920, 1080, 32, 158, 1357, 763 }, { 1280, 720, 24, 115, 872, 490 },
        { 3840, 2160, 64, 317, 2714, 1526 }, { 5120, 1440, 43, 43, 2407, 1354 } };
    for (int i = 0; i < 5; i++) {
        RECT g; tune_rect(U[i][0], U[i][1], &g);
        CHECK(g.left == U[i][2] && g.top == U[i][3] && g.right - g.left == U[i][4] && g.bottom - g.top == U[i][5],
              "tune_rect %dx%d -> %ld,%ld %ldx%ld", U[i][0], U[i][1], g.left, g.top, g.right - g.left, g.bottom - g.top);
    }
    CHECK(window_mode("tune") == WMODE_TUNE, "window_mode tune");
    {   /* HDR tuning on another screen: the launcher goes to the game's screen (full, one px short like Edge's own) */
        RECT mon = { 4480, -290, 8320, 1870 }, here = { 4480, -290, 8320, 1869 }, main = { 0, 0, 2560, 1439 }, r;
        CHECK(tune_launcher_rect(main, mon, &r) && r.left == 4480 && r.top == -290 && r.right == 8320 && r.bottom == 1869,
              "tune_launcher_rect: main screen -> TV %ld,%ld,%ld,%ld", r.left, r.top, r.right, r.bottom);
        CHECK(!tune_launcher_rect(here, mon, &r), "tune_launcher_rect: already on the game's screen -> stays");
    }
    { DockPlan d = dock_plan(WMODE_TUNE, 0); CHECK(d.topmost == 1 && d.side == 2 && d.show == 1 && d.idle == 1, "dock_plan tune: idle pads for the game"); }
    { DockPlan d = dock_plan(WMODE_SIDE, 0); CHECK(d.idle == 0, "dock_plan side: pads untouched (the overlay's watch view decides)"); }
    { DockPlan d = dock_plan(WMODE_TUNE, 1); CHECK(d.topmost == 0 && d.side == 0 && d.show == 1 && d.idle == 0, "dock_plan tune stale"); }
    CHECK(window_mode("side") == WMODE_SIDE && window_mode("full") == WMODE_FULL, "window_mode side/full");
    CHECK(window_mode("show") == WMODE_SHOW && window_mode("hide") == WMODE_HIDE, "window_mode show/hide");
    CHECK(window_mode("sidex") == 0 && window_mode("") == 0 && window_mode("Side") == 0, "window_mode unknown -> 0");
    /* what window_poll does for each state: topmost, side-by-side rect (else the whole monitor), visible */
    static const struct { int mode, stale, top, side, show; } P[] = {
        { WMODE_SIDE, 0, 1, 1, 1 }, { WMODE_FULL, 0, 1, 0, 1 }, { WMODE_SHOW, 0, 0, 0, 1 }, { WMODE_HIDE, 0, 0, 0, 0 },
        /* stale side/full restores: the launcher is gone, the game must be a normal window again */
        { WMODE_SIDE, 1, 0, 0, 1 }, { WMODE_FULL, 1, 0, 0, 1 }, { WMODE_HIDE, 1, 0, 0, 1 } };
    for (int i = 0; i < 7; i++) {
        DockPlan d = dock_plan(P[i].mode, P[i].stale);
        CHECK(d.topmost == P[i].top && d.side == P[i].side && d.show == P[i].show, "dock_plan mode %d stale %d", P[i].mode, P[i].stale);
    }
    if (fails) { printf("test_dock: %d failed\n", fails); return 1; }
    printf("test_dock: OK\n");
    return 0;
}
