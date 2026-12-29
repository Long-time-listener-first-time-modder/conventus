/* SPDX-License-Identifier: MIT */
/* test_uicmd.c - the command file reader of uicmd.inc.c */
#define _CRT_SECURE_NO_WARNINGS
#include <stdio.h>
#include <string.h>
#include <stdint.h>
#include <stdlib.h>
#define UICMD_TEST
#include "uicmd.inc.c"
static int bad;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); bad = 1; } } while (0)
int main(void) {
    UiCmd u;
    const char *ok = "lib 7FF612340000\r\nparse 1A2B 0 16\r\ntarget C0DE\r\nfunc BEEF 0 16 40 1\r\ncmd flowCommand\r\njson {\"dispatchCommand\":\"LuxPauseMenu::Unpause\"}\r\n";
    CHECK(uicmd_parse(ok, &u));
    CHECK(u.lib == 0x7FF612340000ull && u.parse == 0x1A2B && u.target == 0xC0DE && u.func == 0xBEEF);
    CHECK(u.pin == 0 && u.pout == 16 && u.ostr == 0 && u.oprm == 16 && u.oint == 40 && u.ival == 1);
    CHECK(!strcmp(u.cmd, "flowCommand") && !strcmp(u.json, "{\"dispatchCommand\":\"LuxPauseMenu::Unpause\"}"));
    CHECK(u.kind == 0);
    CHECK(uicmd_parse("lib 1\nint 2 0 8\ntarget 3\nfunc 4 0 16 -1 0\ncmd dummy.slotNo\njson 2\n", &u) && u.kind == 1 && u.pout == 8 && u.oint == -1 && !strcmp(u.json, "2"));
    CHECK(uicmd_parse("lib 1\nbool 2 0 8\ntarget 3\nfunc 4 0 16 -1 0\ncmd displayHelp\njson false\n", &u) && u.kind == 2);
    CHECK(!uicmd_parse("", &u));
    CHECK(!uicmd_parse("lib 1\nparse 2 0 16\ntarget 3\ncmd x\njson null\n", &u));                 /* no function */
    CHECK(!uicmd_parse("lib 1\nparse 2 0 9000\ntarget 3\nfunc 4 0 16 40 0\ncmd x\njson null\n", &u)); /* offset outside the buffer */
    printf(bad ? "test_uicmd FAILED\n" : "test_uicmd OK\n");
    return bad;
}
