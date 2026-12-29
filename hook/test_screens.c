/* SPDX-License-Identifier: MIT */
/* test_screens.exe - the screens list line and the screen choice (screens.inc.c, pure part); bridge/src/hdr.js
 * parseScreens() reads the same line. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#define SCREENS_PURE
#include "screens.inc.c"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { printf("FAIL: "); printf(__VA_ARGS__); printf("\n"); fails++; } } while (0)

int main(void) {
    ScreenInfo s[3] = {
        { "\\\\.\\DISPLAY1", "LG TV", 0x1E6D, 0x0001, 1, 1200, { 4480, -290, 8320, 1870 }, 0, NULL },
        { "\\\\.\\DISPLAY2", "Cintiq 16", 0x5C23, 0x1013, 0, 270, { -1920, 0, 0, 1080 }, 0, NULL },
        { "\\\\.\\DISPLAY3", "LG ULTRAGEAR", 0x1E6D, 0x5BBF, 1, 400, { 0, 0, 2560, 1440 }, 1, NULL },
    };
    char line[256];
    int n = screens_line(line, sizeof(line), &s[0]);
    CHECK(!strcmp(line, "\\\\.\\DISPLAY1\tLG TV\t1E6D:0001\t1\t1200\t4480\t-290\t8320\t1870\t0\n"), "line: [%s]", line);
    CHECK(n == (int)strlen(line), "line length %d", n);
    CHECK(screens_line(line, 8, &s[0]) < 0, "too small a buffer is an error");
    CHECK(screen_pick(s, 3, "\\\\.\\DISPLAY3") == 2, "picks DISPLAY3");
    CHECK(screen_pick(s, 3, "\\\\.\\DISPLAY1") == 0, "picks DISPLAY1");
    CHECK(screen_pick(s, 3, "\\\\.\\DISPLAY9") == 2, "unknown device -> the main screen");
    CHECK(screen_pick(s, 3, "") == 2, "no choice -> the main screen");
    CHECK(screen_pick(s, 3, NULL) == 2, "NULL -> the main screen");
    CHECK(screen_pick(s, 2, "x") == 0, "no main screen in the list -> the first");
    CHECK(screen_pick(s, 0, "x") == -1, "empty list -> -1");
    printf(fails ? "test_screens: %d FAILED\n" : "test_screens: all passed\n", fails);
    return fails != 0;
}
