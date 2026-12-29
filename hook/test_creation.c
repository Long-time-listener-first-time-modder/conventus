/* SPDX-License-Identifier: MIT */
/* Offline test of the created-fighter text helpers (hook/creation_text.inc.c). Prints PASS or the first failure. */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>
#include <stdlib.h>
#include "creation_text.inc.c"

static int g_fail;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); g_fail = 1; } } while (0)

/* test_creation.exe <full export.txt>: checks a real export (kept out of the repo) */
static int real(const char *path) {
    FILE *f = fopen(path, "rb"); if (!f) { printf("FAIL: cannot open %s\n", path); return 1; }
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    char *u = malloc((size_t)n + 1); fread(u, 1, (size_t)n, f); fclose(f); u[n] = 0;
    wchar_t *w = malloc(((size_t)n + 1) * sizeof(wchar_t)); MultiByteToWideChar(CP_UTF8, 0, u, -1, w, n + 1);
    static unsigned char px[1024 * 1024 * 4]; int tw = 0, th = 0;
    int np = cr_thumb_parse(w, &tw, &th, px, sizeof(px));
    cr_strip_private(w);
    printf("thumb %dx%d (%d px); sync text %zu chars; shape %s\n", tw, th, np, wcslen(w), cr_text_ok(w) ? "ok" : "BAD");
    return !(np && cr_text_ok(w));
}

int main(int argc, char **argv) {
    if (argc > 1) return real(argv[1]);
    wchar_t a[256] = L"(x=1,thumbnailTextureParam=(A=(1,2),B=3),y=2)";
    CHECK(cr_strip_field(a, L",thumbnailTextureParam=(") > 0);
    CHECK(!wcscmp(a, L"(x=1,y=2)"));
    CHECK(cr_strip_field(a, L",thumbnailTextureParam=(") == 0);

    wchar_t b[256] = L"(z=(q=1),lastModified=2018.10.19-22.14.46,authorId=\"7656,1\",ID=4,authorsName=\"A (b)\",base=/Game/X.X)";
    CHECK(cr_strip_scalar(b, L",lastModified=") > 0);
    CHECK(cr_strip_scalar(b, L",authorId=") > 0);
    CHECK(cr_strip_scalar(b, L",ID=") > 0);
    CHECK(cr_strip_scalar(b, L",authorsName=") > 0);
    CHECK(!wcscmp(b, L"(z=(q=1),base=/Game/X.X)"));

    wchar_t c[128] = L"(partID=3,ID=4)";            /* only the exact top-level key */
    CHECK(cr_strip_scalar(c, L",ID=") > 0);
    CHECK(!wcscmp(c, L"(partID=3)"));

    wchar_t d[256] = L"(a=1,thumbnailTextureParam=(Q=1),lastModified=1,authorId=\"7\",ID=2,b=2)";
    cr_strip_private(d);
    CHECK(!wcscmp(d, L"(a=1,b=2)"));

    CHECK(cr_text_ok(L"(DataFormatVersion=10,characterName=\"Queen Pink\",styleData=(STYLE=EFS_MINA),base=/Game/Creation/A_b.A_b,modified=True)"));
    CHECK(!cr_text_ok(L"(base=/Script/Engine.X)"));
    CHECK(!cr_text_ok(L"(base=/Game/A b)"));
    CHECK(!cr_text_ok(L"(a=(1)"));
    CHECK(!cr_text_ok(L"(a=\"x)"));
    CHECK(!cr_text_ok(L"(a=\x00e9)"));
    CHECK(!cr_text_ok(L"(a=1,authorId=\"7\")"));
    CHECK(!cr_text_ok(L""));

    {   /* thumbnail pixels -> raw BGRA */
        wchar_t t[512] = L"(x=1,thumbnailTextureParam=(SizeX=2,SizeY=1,Pixels=((B=1,G=2,R=3,A=255),(B=4,G=5,R=6,A=0))),y=2)";
        unsigned char px[16] = { 0 }; int w = 0, h = 0;
        CHECK(cr_thumb_parse(t, &w, &h, px, sizeof(px)) == 2);
        CHECK(w == 2 && h == 1);
        CHECK(px[0] == 1 && px[2] == 3 && px[3] == 255 && px[4] == 4 && px[7] == 0);
        CHECK(cr_thumb_parse(t, &w, &h, px, 4) == 0);          /* too small a buffer */
        CHECK(cr_thumb_parse(L"(x=1)", &w, &h, px, sizeof(px)) == 0);
        wchar_t u[256] = L"(thumbnailTextureParam=(SizeX=2,SizeY=1,Pixels=((B=1,G=2,R=3,A=255))))";   /* fewer pixels than the size */
        CHECK(cr_thumb_parse(u, &w, &h, px, sizeof(px)) == 0);
    }
    if (!g_fail) printf("PASS\n");
    return g_fail;
}
