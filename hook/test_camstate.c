/* SPDX-License-Identifier: MIT */
/* camstate.inc.c: the game's whole camera goes back with a snapshot, and nothing is touched when it is not the camera we know. */
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
static uint8_t *g_exe;
#define CS_EXE() g_exe
#include "camstate.inc.c"
static int bad;
#define CHECK(c, m) do { if (c) printf("  ok   %s\n", m); else { printf("  FAIL %s\n", m); bad++; } } while (0)

/* a stand-in exe image: only the pages the camera lives on */
static uint8_t *dir, *mgr, pool[CS_POOL], pool2[CS_POOL];
static CamState a, b;
static void fresh(void) {
    memset(dir, 0, CS_DIR); memset(mgr, 0, CS_MGR); memset(pool, 0, sizeof(pool)); memset(pool2, 0, sizeof(pool2));
    *(void **)dir = g_exe + RVA_CS_DIR_VT; *(void **)mgr = g_exe + RVA_CS_MGR_VT;
    *(void **)(mgr + 8) = pool; *(void **)(mgr + 0x90) = dir; *(void **)(dir + 0x270) = pool;
}
#define EYE (*(float *)(dir + 0x30))

int main(void) {
    g_exe = VirtualAlloc(NULL, 0x4800000, MEM_RESERVE, PAGE_READWRITE);
    if (!g_exe || !VirtualAlloc(g_exe + 0x470E000, 0x2000, MEM_COMMIT, PAGE_READWRITE)) { printf("no memory\n"); return 1; }
    dir = g_exe + RVA_CS_DIR; mgr = g_exe + RVA_CS_MGR;

    fresh(); EYE = 2.5f; pool[0x1C0] = 7; mgr[0x104] = 3;
    CHECK(cs_copy(0, &a), "the camera is saved");
    EYE = 9.0f; pool[0x1C0] = 8; mgr[0x104] = 5;
    CHECK(cs_copy(1, &a) && EYE == 2.5f, "the eye the left / right check reads goes back");
    CHECK(pool[0x1C0] == 7 && mgr[0x104] == 3, "so do the cameras' own values and the shake");
    *(void **)(dir + 0x278) = pool + 0x320; cs_copy(1, &a);
    CHECK(*(void **)(dir + 0x278) == NULL, "a camera that began after the snapshot is gone again");

    fresh(); cs_copy(0, &a); *(int32_t *)(dir + 0x354) = 1; *(float *)(dir + 0x358) = 1.2f; cs_copy(1, &a);
    CHECK(*(int32_t *)(dir + 0x354) == 1 && *(float *)(dir + 0x358) == 1.2f, "the zoom set from outside the fight is left alone");

    fresh(); EYE = 1; cs_copy(0, &a); *(void **)(mgr + 8) = pool2; EYE = 4;
    CHECK(!cs_copy(1, &a) && EYE == 4 && *(void **)(mgr + 8) == pool2, "the cameras moved to other memory (a new battle): nothing written");
    fresh(); *(void **)dir = pool; memset(&b, 0, sizeof(b));
    CHECK(!cs_copy(0, &b) && !b.ok, "not the game's camera: not saved");
    fresh(); EYE = 6; CHECK(!cs_copy(1, &b) && EYE == 6, "and a snapshot without a camera changes nothing");
    fresh(); cs_copy(0, &a); *(void **)(mgr + 8) = NULL; CHECK(!cs_copy(0, &a) && !a.ok, "no cameras yet: not saved, an older save is not reused");
    fresh(); *(void **)(mgr + 8) = (void *)0x10; CHECK(!cs_copy(0, &a) && !a.ok, "a bad pointer: no crash, not saved");
    g_exe = (uint8_t *)0x10000; CHECK(!cs_copy(0, &a), "another program: no crash, not saved");
    printf(bad ? "%d FAILED\n" : "all passed\n", bad); return bad != 0;
}
