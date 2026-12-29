/* SPDX-License-Identifier: MIT */
/* padkeep.inc.c: replayed steps see the same held and pressed buttons as the first time. */
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "padkeep.inc.c"
static int bad;
#define CHECK(c, m) do { if (c) printf("  ok   %s\n", m); else { printf("  FAIL %s\n", m); bad++; } } while (0)

/* the game's input stage of one step (exe+0x3FE57C and 0x3FCD10): two mute countdowns, then per player last = now,
 * pressed = (previous held ^ new) & new, previous held = new */
static uint8_t mgr[0x1800]; static uint32_t prev[2], rec[64][2]; static uint64_t now[2], last[2];
static void step(int t) {
    int mute_press = 0, mute_all = 0; int32_t *m = (int32_t *)(mgr + 0x1468);
    if (m[0] > 0) { m[0]--; mute_press = 1; }
    if (m[1] > 0) { m[1]--; mute_all = 1; }
    for (int p = 0; p < 2; p++) {
        uint32_t *pv = *(uint32_t **)(mgr + 0x1498), v = rec[t][p], e = (pv[p] ^ v) & v; pv[p] = v;
        (*(uint64_t **)(mgr + 0x14B8))[p] = now[p];
        now[p] = (uint64_t)(mute_press ? 0 : e) << 32 | (mute_all ? 0 : v);
    }
}
static void fresh(void) {
    memset(mgr, 0, sizeof(mgr)); memset(prev, 0, sizeof(prev)); memset(now, 0, sizeof(now)); memset(last, 0, sizeof(last)); memset(rec, 0, sizeof(rec));
    *(uint32_t **)(mgr + 0x1498) = prev; *(int32_t *)(mgr + 0x14A0) = 2;
    *(uint64_t **)(mgr + 0x14B8) = last; *(int32_t *)(mgr + 0x14C0) = 2;
}
/* steps 0..5, a snapshot before step 6, steps 6..9, back, steps 6..9 again: 1 = every step the same, the last-step array too */
static int same(void) {
    PadKeep k; uint64_t a[4][4], keep[2];
    for (int t = 0; t < 6; t++) step(t);
    pk_copy(0, mgr, &k); memcpy(keep, now, sizeof(keep));
    for (int t = 6; t < 10; t++) { step(t); memcpy(a[t - 6], now, 16); memcpy(a[t - 6] + 2, last, 16); }
    memcpy(now, keep, sizeof(keep)); pk_copy(1, mgr, &k);
    if (memcmp(last, k.last, sizeof(last))) return 0;
    for (int t = 6; t < 10; t++) { step(t); if (memcmp(a[t - 6], now, 16) || memcmp(a[t - 6] + 2, last, 16)) return 0; }
    return 1;
}
int main(void) {
    fresh(); for (int t = 6; t < 64; t++) rec[t][0] = 0x10; CHECK(same(), "a press on the first replayed step is not lost");
    fresh(); for (int t = 0; t < 8; t++) rec[t][1] = 0x10; CHECK(same(), "a button held since before is not pressed again");
    fresh(); *(int32_t *)(mgr + 0x1468) = 8; *(int32_t *)(mgr + 0x146C) = 9; for (int t = 0; t < 64; t++) rec[t][0] = (t & 1) << 4; CHECK(same(), "the mute countdowns run at the same pace");
    PadKeep k; memset(mgr, 0, sizeof(mgr)); CHECK(pk_copy(0, mgr, &k) && pk_copy(1, mgr, &k), "no arrays (stand-in game): nothing to do");
    fresh(); pk_copy(0, mgr, &k); *(int32_t *)(mgr + 0x14A0) = 1; prev[0] = 7; CHECK(!pk_copy(1, mgr, &k) && prev[0] == 7, "another array size: refused, nothing written");
    fresh(); *(uint32_t **)(mgr + 0x1498) = (uint32_t *)8; CHECK(!pk_copy(0, mgr, &k), "a bad pointer: refused, no crash");
    printf(bad ? "FAILED %d\n" : "PASS\n", bad); return bad != 0;
}
