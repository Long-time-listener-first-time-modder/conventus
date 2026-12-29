/* SPDX-License-Identifier: MIT */
/* test_binds.exe - the launcher's button bindings in the DLL (binds.inc.c); no game needed. Plain C: also builds with gcc. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "binds.inc.c"
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)
enum { XA = 0x1000, XB = 0x2000, XX = 0x4000, XY = 0x8000, LB = 0x0100, RB = 0x0200, UP = 0x1, START = 0x10 };
enum { GA = 1, GB = 2, GK = 4, GG = 8, RIGHT = 0x400, DOWN = 0x1000 };
int main(void) {
    Binds b;
    /* the launcher's default line: the game's own layout */
    CHECK(binds_parse("on=1 stick=1 x=1 y=2 a=8 b=4 lt=9 lb=3 rt=7 rb=10\n", &b) == 1 && b.on == 1 && b.stick == 1);
    CHECK(b.acts == binds_default().acts);
    CHECK(binds_buttons(&b, binds_pad(XX, 0, 0)) == GA);
    CHECK(binds_buttons(&b, binds_pad(XY, 0, 0)) == GB);
    CHECK(binds_buttons(&b, binds_pad(XB, 0, 0)) == GK);
    CHECK(binds_buttons(&b, binds_pad(XA, 0, 0)) == GG);
    CHECK(binds_buttons(&b, binds_pad(LB, 0, 0)) == (GA | GB));
    CHECK(binds_buttons(&b, binds_pad(RB, 0, 0)) == (GB | GG));
    CHECK(binds_buttons(&b, binds_pad(0, 255, 0)) == (GA | GG));                 /* LT: throw */
    CHECK(binds_buttons(&b, binds_pad(0, 0, 200)) == (GA | GB | GK));            /* RT: Critical Edge */
    CHECK(binds_buttons(&b, binds_pad(0, 30, 30)) == 0);                         /* a resting trigger presses nothing */
    CHECK(binds_buttons(&b, binds_pad(UP | START, 0, 0)) == 0);                  /* d-pad and Start are not buttons here */
    CHECK(binds_buttons(&b, binds_pad(XX | XB, 0, 0)) == (GA | GK));             /* two held: both */

    /* the word: directions and every other bit stay the game's, the button bits come from the bindings */
    CHECK(binds_word(&b, RIGHT | GG, binds_pad(XX, 0, 0)) == (RIGHT | GA));     /* the game had G from its own settings */
    CHECK(binds_word(&b, DOWN | 0x10000 | GA, 0) == (DOWN | 0x10000));
    CHECK(binds_word(&b, 0, binds_pad(XA | RB, 0, 0)) == (GB | GG));

    /* the keyboard: its presses are only in the game's word; kept once no bound controller button was held for a while */
    CHECK(binds_local_word(&b, RIGHT | GA, 0, BIND_PAD_IDLE_MS) == (RIGHT | GA));
    CHECK(binds_local_word(&b, RIGHT | GA, binds_pad(XA, 0, 0), BIND_PAD_IDLE_MS) == (RIGHT | GG));   /* a button held: the bindings */
    CHECK(binds_local_word(&b, GB | GG, 0, 16) == 0);                            /* just let go: the game's own meaning never slips in */
    CHECK(binds_local_word(&b, GK, binds_pad(UP, 0, 0), BIND_PAD_IDLE_MS) == GK);  /* the d-pad alone is not a bound button */

    /* Practice with two controllers: a press the game gave to the dummy stays there; with one, a button the game has nothing on works */
    CHECK(binds_not_ours(RIGHT, binds_pad(RB, 0, 0), 2) == 1 && binds_not_ours(GB | GG, binds_pad(RB, 0, 0), 2) == 0);
    CHECK(binds_not_ours(RIGHT, binds_pad(RB, 0, 0), 1) == 0 && binds_not_ours(0, 0, 2) == 0);

    /* a fightstick player's own layout: A on X, B on Y, K on A, G on B, A+B+K on RB, nothing on LT */
    CHECK(binds_parse("on=1 stick=0 x=1 y=2 a=4 b=8 lt=0 lb=12 rt=5 rb=7", &b) == 1 && b.stick == 0);
    CHECK(binds_word(&b, 0, binds_pad(XA, 0, 0)) == GK && binds_word(&b, 0, binds_pad(XB, 0, 0)) == GG);
    CHECK(binds_word(&b, 0, binds_pad(RB, 0, 0)) == (GA | GB | GK));
    CHECK(binds_word(&b, 0, binds_pad(0, 255, 0)) == 0);
    CHECK(binds_word(&b, 0, binds_pad(LB, 0, 0)) == (GK | GG));                 /* G+K */
    CHECK(binds_word(&b, 0, binds_pad(0, 0, 255)) == (GA | GK));                /* A+K */

    /* the stick: off only with bindings on, stick off and a battle */
    CHECK(binds_stick_off(&b, 1) == 1 && binds_stick_off(&b, 0) == 0);
    CHECK(binds_parse("on=0 stick=0 x=4", &b) == 1 && b.on == 0);
    CHECK(binds_stick_off(&b, 1) == 0);
    CHECK(binds_word(&b, RIGHT | GG, binds_pad(XX, 0, 0)) == (RIGHT | GG));     /* off: the game's word as it was */

    /* bad or partial lines: the game's layout for what is missing, nothing for a line that is not ours */
    CHECK(binds_parse("on=1 x=99 y=2", &b) == 1 && b.on == 1 && b.stick == 1 && b.acts == binds_default().acts);
    CHECK(binds_parse("", &b) == 0 && b.on == 0);
    CHECK(binds_parse("hello", &b) == 0 && b.on == 0);
    CHECK(binds_parse("stick=0 on=1 rb=3", &b) == 1 && b.stick == 0 && binds_buttons(&b, binds_pad(RB, 0, 0)) == (GA | GB));
    CHECK(binds_parse("on=1 xrb=5 rb=6", &b) == 1 && binds_buttons(&b, binds_pad(RB, 0, 0)) == (GB | GK));   /* whole keys only */
    printf("test_binds OK\n");
    return 0;
}
