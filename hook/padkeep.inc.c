/* SPDX-License-Identifier: MIT */
/* padkeep.inc.c - the input state a rollback snapshot also needs (MODLOG 2026-12-26 "Why a replayed step can differ").
 *
 * A battle step tells a press from a held button by the previous step's buttons. The battle manager holds only a pointer to
 * them, so copying its tick block (rb_tick_copy) kept the pointer and not the buttons:
 *   +0x1498 TArray<u32> previous held bits per player, +0x14B8 TArray<u64> the step's {held, pressed} before the current one
 *   +0x1468, +0x146C countdowns that mute input: one down per tick call, so a split re-sim ran them too fast. */
#define PK_MAX 16
typedef struct { uint32_t prev[PK_MAX]; uint64_t last[PK_MAX]; int nprev, nlast; int32_t mute[2]; } PadKeep;

static int pk_arr(uint8_t *m, int off, void **data) {
    int n = *(int32_t *)(m + off + 8);
    *data = *(void **)(m + off);
    return !*data ? 0 : n < 0 || n > PK_MAX ? -1 : n;
}
/* dir 0: manager m -> k, 1: back. 0 = not what we know: nothing written */
static int pk_copy(int dir, uint8_t *m, PadKeep *k) {
    __try {
        void *prev, *last; int np = pk_arr(m, 0x1498, &prev), nl = pk_arr(m, 0x14B8, &last);
        if (np < 0 || nl < 0) return 0;
        if (dir == 0) {
            if (np) memcpy(k->prev, prev, (size_t)np * 4);
            if (nl) memcpy(k->last, last, (size_t)nl * 8);
            memcpy(k->mute, m + 0x1468, 8); k->nprev = np; k->nlast = nl;
        } else {
            if (np != k->nprev || nl != k->nlast) return 0;
            if (np) memcpy(prev, k->prev, (size_t)np * 4);
            if (nl) memcpy(last, k->last, (size_t)nl * 8);
            memcpy(m + 0x1468, k->mute, 8);
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { return 0; }
    return 1;
}
