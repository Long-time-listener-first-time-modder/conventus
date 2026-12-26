/* camkeep.inc.c: the camera survives a rollback, unless the re-simulated frames changed to another camera or a cut. */
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#define STREAM_CAP 0x28000
#define RVA_PLAYER0 0
#define RVA_PLAYER1 8
#define PLAYER_SIZE 0x973F0
typedef struct { void *vt; uint64_t wpos, rpos; uint8_t buf[STREAM_CAP]; } SerStream;
static void *g_stream_vt = (void *)0x1234; static volatile LONG g_ev_loading; static uint8_t *g_exe;
#define CK_EXE() g_exe
#include "camkeep.inc.c"
static int bad;
#define CHECK(c, m) do { if (c) printf("  ok   %s\n", m); else { printf("  FAIL %s\n", m); bad++; } } while (0)

/* a stand-in camera controller: 15 cameras (the first field says which kind; angles +0x50, focus +0x60, distance +0x70) */
static uint8_t mgr[0x200], list[0x400], code[128], exe[16]; static uint8_t *mgrp = mgr; static void *kind[3]; static void *cam[15][0x20];
static int saves, loads, muted, boom;
#define F(o) (*(float *)((uint8_t *)cam[0] + (o)))
static void save(void *m, SerStream *s, CkTable *t) {
    saves++; if (boom) *(volatile int *)0 = 1;
    if (m != mgr || s->vt != g_stream_vt || s->wpos || s->rpos || t->end - t->at != 2 || t->at[0].len != PLAYER_SIZE) bad++;
    memcpy(s->buf, (uint8_t *)cam[0] + 0x60, 0x20); s->wpos = 0x20;
}
static void load(void *m, SerStream *s, CkTable *t) { (void)t; loads++; muted = g_ev_loading; if (m != mgr || s->rpos || s->wpos != 0x20) bad++; memcpy((uint8_t *)cam[0] + 0x60, s->buf, 0x20); }
static void set(int slot, int k) { cam[slot][0] = k < 0 ? NULL : &kind[k]; *(void **)(list + 0x270 + 8 * slot) = k < 0 ? NULL : cam[slot]; }
static void scene(float x, float d) { F(0x50) = 0; F(0x54) = -0.24f; F(0x60) = x; F(0x64) = 1; F(0x68) = 0; F(0x70) = d; }
static void fresh(void) { *(void **)(mgr + 8) = mgr; *(void **)(mgr + 0x90) = list; for (int i = 0; i < 15; i++) set(i, -1); set(0, 0); g_ck_save = save; g_ck_load = load; g_ck_mgr = &mgrp; g_ck_have = 0; loads = 0; scene(2.0f, 3.0f); }
static void rip(int at, uint8_t rex, uint8_t reg, void *to) { code[at] = rex; code[at + 1] = 0x8B; code[at + 2] = reg; *(int32_t *)(code + at + 3) = (int32_t)((uint8_t *)to - (code + at + 7)); }

int main(void) {
    g_exe = exe;
    static const uint8_t A[14] = { 0x48, 0x89, 0x4C, 0x24, 0x08, 0x57, 0x41, 0x54, 0x41, 0x57, 0x48, 0x83, 0xEC, 0x30 }, B[13] = { 0x48, 0x89, 0x4C, 0x24, 0x08, 0x56, 0x57, 0x41, 0x56, 0x48, 0x83, 0xEC, 0x20 };
    memcpy(code, A, 14); rip(14, 0x4C, 0x3D, &mgrp); memcpy(code + 64, B, 13); rip(77, 0x48, 0x3D, &mgrp);
    CHECK(ck_find(code, code + 64) && g_ck_mgr == &mgrp, "the camera controller is found in the game's own code");
    rip(77, 0x48, 0x3D, &saves); CHECK(!ck_find(code, code + 64), "saver and loader disagree: not used");
    rip(77, 0x48, 0x3D, &mgrp); code[5] ^= 1; CHECK(!ck_find(code, code + 64), "other code than expected: not used");
    ck_take(); ck_put(); CHECK(!saves && !loads, "and nothing is called");

    fresh(); ck_take(); scene(1.93f, 3.05f); ck_put();
    CHECK(loads == 1 && F(0x60) == 2.0f && F(0x70) == 3.0f && muted == 1 && !g_ev_loading, "same camera, a few cm back: it stays where it was");
    scene(1.9f, 3.0f); ck_put(); CHECK(loads == 1, "one rollback puts it back once");
    fresh(); ck_take(); set(0, 1); scene(1.95f, 3.0f); ck_put(); CHECK(!loads && F(0x60) == 1.95f, "another kind of camera began in the re-simulated frames: it wins");
    fresh(); ck_take(); set(4, 2); ck_put(); CHECK(!loads, "a camera was added: the re-simulated one wins");
    fresh(); set(4, 2); ck_take(); set(4, -1); ck_put(); CHECK(!loads, "a camera ended: the re-simulated one wins");
    fresh(); ck_take(); scene(3.0f, 3.0f); ck_put(); CHECK(!loads, "the focus is a metre away (a cut): the re-simulated one wins");
    fresh(); ck_take(); scene(2.0f, 5.0f); ck_put(); CHECK(!loads, "the distance is two metres off (a cut): the re-simulated one wins");
    fresh(); ck_take(); F(0x54) = 1.2f; ck_put(); CHECK(!loads, "it looks from another side (a cut): the re-simulated one wins");
    fresh(); ck_take(); ck_drop(); ck_put(); CHECK(!loads, "dropped (a new round began in the re-sim): nothing is loaded");
    fresh(); mgrp = NULL; ck_take(); ck_put(); mgrp = mgr; CHECK(!loads, "no camera controller: nothing happens");
    fresh(); boom = 1; ck_take(); boom = 0; saves = 0; ck_put(); ck_take(); CHECK(!loads && !saves, "a fault in the game's code: off for the rest of the match");
    printf(bad ? "%d FAILED\n" : "all passed\n", bad); return bad != 0;
}
