/* SPDX-License-Identifier: MIT */
/* camstate.inc.c - the whole camera goes into a rollback snapshot, #included by rblab.inc.c.
 *
 * The camera is part of the fight: every step moves it, and exe+0x38F600 (who is left on the picture) sets the fighters' side
 * from the eye at director +0x30 (x) and +0x38 (z). That runs before the step moves the camera, so it reads the eye of the step
 * before. The game's own save leaves out the director (eye, blend, which cameras run) and part of each camera object, and its
 * loader sets those parts to their start values. So the first replayed step took the side from an eye some frames ahead, and
 * the camera did not come back to where it was (the jerk near a wall). MODLOG 2026-12-26.
 *
 * Copied as they are, after the game's loader: the director exe+0x470E9F0, the camera manager exe+0x470ED50 and its block of
 * 16 objects of 0x320 bytes. The zoom at director +0x354, +0x358 is set by the engine side and is left alone. */
#define RVA_CS_DIR 0x470E9F0
#define RVA_CS_MGR 0x470ED50
#define RVA_CS_DIR_VT 0x3E85568
#define RVA_CS_MGR_VT 0x3E885A0
#define CS_DIR 0x360
#define CS_ZOOM 0x354
#define CS_MGR 0x140
#define CS_POOL 0x3200
#ifndef CS_EXE
#define CS_EXE() ((uint8_t *)GetModuleHandleW(NULL))
#endif
typedef struct { uint8_t dir[CS_DIR], mgr[CS_MGR], pool[CS_POOL]; uint8_t *at; int ok; } CamState;

/* dir 0: game -> k, 1: back. 0 = not the camera we know, or not the one saved: nothing written to the game */
static int cs_copy(int dir, CamState *k) {
    if (dir == 0) k->ok = 0;
    __try {
        uint8_t *exe = CS_EXE(), *d = exe + RVA_CS_DIR, *m = exe + RVA_CS_MGR;
        if (*(uint8_t **)d != exe + RVA_CS_DIR_VT || *(uint8_t **)m != exe + RVA_CS_MGR_VT || *(uint8_t **)(m + 0x90) != d) return 0;
        uint8_t *p = *(uint8_t **)(m + 8);
        if (!p) return 0;
        if (dir == 0) {
            memcpy(k->dir, d, CS_DIR); memcpy(k->mgr, m, CS_MGR); memcpy(k->pool, p, CS_POOL);
            k->at = p; k->ok = 1;
        } else {
            if (!k->ok || k->at != p) return 0;
            memcpy(p, k->pool, CS_POOL); memcpy(m, k->mgr, CS_MGR); memcpy(d, k->dir, CS_ZOOM);
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { return 0; }
    return 1;
}
