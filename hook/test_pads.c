/* SPDX-License-Identifier: MIT */
/* test_pads.exe - controllers that are not Xbox-type (pads.inc.c); no game or controller needed. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "pads.inc.c"
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)
static const char *PS = "054c:09cc a=b1 b=b2 x=b0 y=b3 lb=b4 rb=b5 lt=a3~ rt=a4~ back=b8 start=b9 ls=b10 rs=b11 up=h9u down=h9d left=h9l right=h9r lx=a0 ly=a1 rx=a2 ry=a5\r\n";
int main(void) {
    PadMap m; PadRaw r; PadX x;
    CHECK(pads_line(PS, &m) && m.vid == 0x054c && m.pid == 0x09cc);
    pads_rest(&r); pads_xinput(&m, &r, &x);
    CHECK(!x.buttons && !x.lt && !x.rt && !x.lx && !x.ly && !x.rx && !x.ry);
    r.buttons = 1 << 1 | 1 << 9; r.axis[3] = 1; r.axis[9] = -1.0f + 2.0f / 7; r.axis[0] = -1; r.axis[1] = -1;
    pads_xinput(&m, &r, &x);
    CHECK(x.buttons == (0x1000 | 0x10 | 0x1 | 0x8) && x.lt == 255 && x.rt == 0 && x.lx == -32767 && x.ly == 32767);
    /* every hat position, and let go */
    { static const uint16_t w[8] = { 1, 9, 8, 10, 2, 6, 4, 5 }; for (int i = 0; i < 8; i++) { pads_rest(&r); r.axis[9] = pads_norm(i, 0, 7); pads_xinput(&m, &r, &x); CHECK(x.buttons == w[i]); }
      r.axis[9] = pads_norm(8, 0, 7); pads_xinput(&m, &r, &x); CHECK(!x.buttons); r.axis[9] = pads_norm(15, 0, 7); pads_xinput(&m, &r, &x); CHECK(!x.buttons); }
    CHECK(m.family == PIF_ANY && pads_line("054c:09cc icons=ps a=b1", &m) && m.family == PIF_PS && m.src[PC_A].n == 1);
    CHECK(pads_family("icons=auto\n", "icons=") == PIF_AUTO && pads_family("icons=xbox", "icons=") == PIF_XBOX && pads_family("icons=nsx", "icons=") == -1 && pads_family("a=b1", "icons=") == -1 && pads_family("seen=ps\n", "seen=") == PIF_PS);
    /* a lever on the stick axes, a reversed stick, and what is not a source */
    CHECK(pads_line("0583:2060 a=b1 up=a1- down=a1+ ly=-a1 rx=b3 b=a99~ x=h9z y=b2x rb=b32", &m));
    CHECK(!m.src[PC_RX].kind && !m.src[PC_B].kind && !m.src[PC_X].kind && !m.src[PC_Y].kind && !m.src[PC_RB].kind);
    pads_rest(&r); r.axis[1] = -1; pads_xinput(&m, &r, &x); CHECK(x.buttons == 1 && x.ly == -32767);
    CHECK(!pads_line("", &m) && !pads_line("054c:09cc", &m) && !pads_line("hello a=b1", &m) && !pads_line("54c:9cc a=b1", &m));
    /* full Bluetooth reports give the same as the simple one */
    { uint8_t b[78]; CHECK(pads_line(PS, &m));
      memset(b, 0, sizeof(b)); b[0] = 0x11; b[3] = b[4] = b[5] = b[6] = 128; b[7] = 0x28; b[8] = 0x20; b[10] = 0; b[11] = 255;
      CHECK(pads_special(0x054c, b, 78, &r)); pads_xinput(&m, &r, &x); CHECK(x.buttons == (0x1000 | 0x10) && x.lt == 0 && x.rt == 255 && x.lx > 0 && x.lx < 300);
      memset(b, 0, sizeof(b)); b[0] = 0x31; b[2] = b[3] = b[4] = b[5] = 128; b[6] = 255; b[9] = 0x42; b[10] = 0x01;
      CHECK(pads_special(0x054c, b, 78, &r)); pads_xinput(&m, &r, &x); CHECK(x.buttons == (0x2000 | 0x8 | 0x100) && x.lt == 255 && x.rt == 0);
      CHECK(!pads_special(0x054c, b, 4, &r) && !pads_special(0x1209, b, 78, &r)); b[0] = 1; CHECK(!pads_special(0x054c, b, 78, &r)); }
    { uint8_t b[64] = { 0x30, 0, 0, 0x04, 0x02, 0x02, 0x00, 0x08, 0x80, 0xff, 0xff, 0xff };     /* B (bottom), +, up; sticks: middle, up-right */
      CHECK(pads_line("057e:2009 a=b0 b=b1 x=b2 y=b3 lb=b4 rb=b5 lt=b6 rt=b7 back=b8 start=b9 ls=b10 rs=b11 up=b12 down=b13 left=b14 right=b15 lx=a0 ly=a1 rx=a2 ry=a3", &m));
      CHECK(pads_special(0x057e, b, 64, &r)); pads_xinput(&m, &r, &x);
      CHECK(x.buttons == (0x1000 | 0x10 | 0x1) && !x.lt && x.lx > -100 && x.lx < 100 && x.ly > -100 && x.ly < 100 && x.rx == 32767 && x.ry == 32767); }
    printf("test_pads OK\n");
    return 0;
}
