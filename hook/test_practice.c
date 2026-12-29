/* SPDX-License-Identifier: MIT */
/* test_practice.exe - the Practice menu's button and key rules (practice.inc.c); no game needed. */
#include <windows.h>
#include <stdio.h>
#include "practice.inc.c"
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)
enum { START = 0x10, BACK = 0x20, A = 0x1000, X = 0x4000, B = 0x2000 };
int main(void) {
    CHECK(pm_mask(START | A, 0) == (START | A));                       /* not in Practice: untouched */
    CHECK(pm_mask(START | A, PM_ON) == A);                             /* Start never reaches the game */
    CHECK(pm_mask(START, PM_ON | PM_LIST) == 0);
    CHECK(pm_mask(BACK | A | X | B, PM_ON) == (BACK | B));
    CHECK(pm_mask(BACK | X, PM_ON | PM_REC) == (BACK | X));            /* Record mode: the game's slot change */
    CHECK(pm_mask(A | X, PM_ON) == (A | X));
    CHECK(pm_code(START, 0, PM_ON) == PM_CODE_MENU && pm_code(START, START, PM_ON) == 0 && pm_code(START, 0, 0) == 0);
    CHECK(pm_code(BACK | A, BACK, PM_ON) == PM_CODE_RESET && pm_code(BACK | X, BACK, PM_ON) == PM_CODE_MENU);
    CHECK(pm_code(A, 0, PM_ON) == 0 && pm_code(BACK, 0, PM_ON) == 0);
    CHECK(pm_code(BACK | X, BACK, PM_ON | PM_REC) == 0 && pm_code(START, 0, PM_ON | PM_LIST) == 0);
    CHECK(pm_key(VK_TAB, PM_ON) == PM_CODE_MENU && pm_key(VK_ESCAPE, PM_ON) == PM_CODE_MENU && pm_key('A', PM_ON) == 0);
    CHECK(pm_key(VK_TAB, PM_ON | PM_LIST) == -1 && pm_key(VK_ESCAPE, PM_ON | PM_LIST) == 0 && pm_key(VK_TAB, 0) == 0);
    CHECK(pm_menu_key('W', 1) == 1 && pm_menu_key('S', 1) == 2 && pm_menu_key('A', 0) == 3 && pm_menu_key('D', 0) == 4);           /* the launcher's keys */
    CHECK(pm_menu_key('Q', 0) == PM_CODE_LB && pm_menu_key('E', 0) == PM_CODE_RB && pm_menu_key(VK_SPACE, 0) == 5 && pm_menu_key(VK_RETURN, 0) == 5 && pm_menu_key(VK_TAB, 0) == 6 && pm_menu_key(VK_ESCAPE, 0) == 6);
    CHECK(!pm_menu_key(VK_SPACE, 1) && !pm_menu_key(VK_TAB, 1) && !pm_menu_key('Q', 1) && !pm_menu_key(VK_UP, 0) && !pm_menu_key(VK_LEFT, 0) && !pm_menu_key('K', 0) && !pm_menu_key(VK_BACK, 0));
    CHECK(pm_mask(START | A | X, PM_ON | PM_SEARCH) == (A | X) && pm_code(START, 0, PM_ON | PM_SEARCH) == PM_CODE_MENU);   /* a search changes no button */
    CHECK(cre_mask(0x8000 | START | A | X) == (A | X) && cre_key_ok(VK_RETURN) && cre_key_ok(VK_ESCAPE) && cre_key_ok('H') && cre_key_ok('J') && cre_key_ok('K') && cre_key_ok('L') && !cre_key_ok(VK_TAB) && !cre_key_ok('F') && !cre_key_ok(VK_F1));   /* the creator's sharing and licenses */
    CHECK(cre_step_key('E', 1000, 1300) == 'E' && cre_step_key('E', 1000, 1800) == 0 && cre_step_key(0, 0, 100) == 0);
    WORD stuck = 0;
    CHECK(pm_release(A, 1, &stuck) == 0 && pm_release(A, 0, &stuck) == 0 && pm_release(A | X, 0, &stuck) == X && pm_release(X, 0, &stuck) == X && pm_release(A, 0, &stuck) == A);
    CHECK(pm_release(0, 1, &stuck) == 0 && pm_release(B, 0, &stuck) == 0 && pm_release(0, 0, &stuck) == 0 && pm_release(B, 0, &stuck) == B);   /* pressed and closed between two reads */
    printf("test_practice OK\n");
    return 0;
}
