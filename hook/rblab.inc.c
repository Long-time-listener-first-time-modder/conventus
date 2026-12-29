/* SPDX-License-Identifier: MIT */
/* rblab.inc.c - rollback research lab, #included by sc6hook.c (shares its hook, logging and frame key).
 *
 * Static findings it relies on (MODLOG "Rollback research 1", 2026-11-23):
 *  - exe+0x3841E0  BattleSerialize(CBattleSerializeStream*)    writes the whole Sc battle state into a stream
 *  - exe+0x384540  BattleDeserialize(CBattleSerializeStream*)  reads it back (what the game's LoadState does)
 *  - exe+0x3E87118 vtable of CBattleSerializeStream<char,0x28000>: object = { vt, u64 wpos, u64 rpos, u8 buf[0x28000] }
 *    vt[1] capacity (mov eax,0x28000; ret), vt[5] Write(src,n), vt[6] Read(dst,n): plain memcpy with bounds checks.
 *  The game itself uses these for training save/load (exe+0x395790 / +0x395880) and the end-of-match short replay
 *  (a ring of 6 such streams, one snapshot every 90 frames).
 *
 * Calls happen on the game thread inside hook_fetch for player index 0, once per new frame key, i.e. in
 * ALuxBattleFrameInput's tick, between two sim steps (the manager's battle tick runs the steps later in the frame).
 *
 * Control file (mode=rblab ...):
 *   rbhash=1        every fight frame: serialize into a scratch stream, record size, time and FNV-1a hash
 *   rbdet=K         determinism experiment, both players scripted by the DLL (needs a Versus match, both slots human):
 *                   wait for a fight frame, neutral input 8 frames, SAVE, run K scripted frames recording state hashes,
 *                   LOAD, run the same K frames again, compare hash by hash. Repeats rbreps times (default 3).
 *   rbreps=N
 *   rbresim=R       in run 2, at frame R: reload the snapshot + restore the manager tick block captured at the start of
 *                   run 2, so that frame's battle tick re-simulates R+1 frames at once (native rollback re-sim test);
 *                   needs manager= in sc6hook_battle.txt. Run 2 should then end like a plain rerun.
 * Output: sc6hook_rb.txt (per-frame lines when rbhash=1, experiment summaries always), sc6hook_rb_a/b.bin
 * (the two streams at the first mismatching frame, for offline diffing).
 */

#define RVA_SERIALIZE   0x3841E0
#define RVA_DESERIALIZE 0x384540
#define RVA_STREAM_VT   0x3E87118
#define RVA_STREAM_CAP  0x2FC1E0
#define STREAM_CAP      0x28000

static const uint8_t SER_PROLOGUE[16] = { 0x40, 0x55, 0x48, 0x8B, 0xEC, 0x48, 0x83, 0xEC, 0x50,
                                          0x48, 0xC7, 0x45, 0xD0, 0xFE, 0xFF, 0xFF };
static const uint8_t CAP_BYTES[6] = { 0xB8, 0x00, 0x80, 0x02, 0x00, 0xC3 };   /* mov eax,0x28000 ; ret */

typedef struct { void *vt; uint64_t wpos; uint64_t rpos; uint8_t buf[STREAM_CAP]; } SerStream;
typedef void (*SerFn)(SerStream *s);

static SerFn g_ser, g_deser;
static void *g_stream_vt;
static volatile LONG g_rb_ready;                  /* 1 = entry points verified, -1 = refused / disabled after a fault */
static SerStream *g_rb_slot, *g_rb_scratch, *g_rb_ref;
/* run-1 streams kept at a few frames so run 2 can be diffed against them (first rep only) */
#define RB_NKEEP 4
static const int RB_KEEP_J[RB_NKEEP] = { 1, 2, 3, 10 };
static SerStream *g_rb_keep[RB_NKEEP];

static volatile LONG g_rb_hash_every, g_rb_det_k, g_rb_reps = 3, g_rb_fix, g_rb_resim, g_rb_perturb;
static volatile LONG g_rb_resim_list[8], g_rb_resim_n;   /* rbresim=8,30,150 : burst frame per rep (cycled) */
/* battle tick timing, filled by ticktime.inc.c (tentative definitions; the hook is installed after the lab) */
static int32_t g_tick_last_steps;
static double g_tick_last_us;
static double g_tick1_sum, g_tick1_max;
static int g_tick1_n;
static volatile LONG g_tick_split_pending, g_rb_split;
/* listener event counts (events.inc.c, tentative definitions) and re-sim muting */
#define EV_SLOTS 39
static volatile LONG64 g_ev_count[EV_SLOTS];
static volatile LONG g_ev_on, g_ev_mute, g_ev_mute_mask_lo, g_ev_mute_mask_hi;
static volatile LONG g_rb_mute_resim;
static volatile LONG g_ev_log_n, g_ev_log_on, g_rb_ko, g_rb_evlog;
static volatile LONG g_ev_dedupe, g_ev_epoch, g_dd_dup, g_dd_new, g_dd_muted, g_rb_rewrite, g_ev_loading;
static int32_t g_rb_run2_gt0;
static int ledger_cancelled(int32_t rd, int32_t f0, int32_t f1, char *buf, size_t cap);
static int g_rb_ko_rounds = -1, g_rb_ko_last_r = -1, g_rb_ko_done, g_rb_hud_win = -1;
static volatile LONG g_rb_hudtest;
static void rb_ev_dump(void);
static LONG64 g_rb_ev_r1a[EV_SLOTS], g_rb_ev_r1b[EV_SLOTS], g_rb_ev_ba[EV_SLOTS];
static void rb_ev_snap(LONG64 *d) { for (int i = 0; i < EV_SLOTS; i++) d[i] = g_ev_count[i]; }
static void rb_ev_log(const char *what, const LONG64 *a, const LONG64 *b);
static int g_tick_split_calls;
static int rb_resim_now(void);
#include "rbmask.h"

/* ---- rbfix: raw copies of the player-object ranges that BattleDeserialize resets or does not restore ----
 * (MODLOG "Rollback research 2"). Player objects: *(exe+0x470DE90), *(exe+0x470DE98), 0x973F0 bytes each. The player
 * loader 0x30AE80 keeps the current +0x244/+0x248/+0x324, runs 0x349290 (motion-blend channel reset inside the
 * +0x95FA0 block, +0x1FF8 headers put back) and 0x2F8FA0 on +0x971E8 (resets the secondary-motion block at +0x29120,
 * which is not in the stream at all), and writes a self pointer at +0x43DF0. */
#define RVA_PLAYER0 0x470DE90
#define RVA_PLAYER1 0x470DE98
#define PLAYER_SIZE 0x973F0
typedef struct { uint32_t off, len; } RawRange;
static const RawRange RB_RAW[] = {          /* rbfix=1 */
    { 0x00090, 0x3510 },   /* main block: keeps +0x244/+0x248/+0x324, +0x1FF8 blend headers, +0x270 flags */
    { 0x29120, 0x2300 },   /* secondary motion (cloth/hair?) reset by 0x2F8FA0, not serialized */
    { 0x43DF0, 0x0030 },   /* self pointer written by the loader */
    { 0x95FA0, 0x11F0 },   /* blend channels / weights reset by 0x349290 */
    { 0x971E8, 0x0060 },   /* secondary-motion control struct rebuilt by 0x2F8FA0 */
};
/* rbfix=2: also the bytes the raw object dump (_lab/run4, 2026-11-23 12:51) showed as not restored: pose matrix
 * arrays beyond the serialized 97 matrices, a second (previous-frame?) matrix buffer, and per-part arrays up to
 * +0x5A380; floats/ints only, no heap pointers among the differing bytes. Contiguous span = differing bytes + no-ops. */
static const RawRange RB_RAW2[] = {
    { 0x00090, 0x3510 },
    { 0x03600, 0x5A380 - 0x3600 },   /* includes +0x29120 and +0x43DF0 */
    { 0x95780, 0x0280 },
    { 0x95FA0, 0x11F0 },
    { 0x971E8, 0x0060 },
    { 0x972A0, 0x0018 },
};
#define RB_NRAW (sizeof(RB_RAW) / sizeof(RB_RAW[0]))
#define RB_NRAW2 (sizeof(RB_RAW2) / sizeof(RB_RAW2[0]))
static uint8_t *g_rb_raw[2];
static int g_rb_raw_ok;

static uint8_t *rb_player(int i);
/* rbdump: raw copies of both whole player objects (diagnostic, first rep only) */
static volatile LONG g_rb_objdump;
static uint8_t *g_rb_obj_saved, *g_rb_obj_j1, *g_rb_obj_start;
static void rb_obj_copy(uint8_t *dst) {
    for (int i = 0; i < 2; i++) {
        uint8_t *p = rb_player(i);
        __try { if (p) memcpy(dst + (size_t)i * PLAYER_SIZE, p, PLAYER_SIZE); else memset(dst + (size_t)i * PLAYER_SIZE, 0, PLAYER_SIZE); }
        __except (EXCEPTION_EXECUTE_HANDLER) { memset(dst + (size_t)i * PLAYER_SIZE, 0, PLAYER_SIZE); }
    }
}
static void rb_obj_dump(const wchar_t *name, const uint8_t *buf) {
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\%ls", g_dir, name);
    FILE *f = _wfopen(path, L"wb");
    if (!f) return;
    fwrite(buf, 1, 2 * PLAYER_SIZE, f);
    fclose(f);
}
static uint8_t *rb_obj_tmp(void) {
    static uint8_t *t;
    if (!t) t = VirtualAlloc(NULL, 2 * PLAYER_SIZE, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    return t;
}

static uint8_t *rb_player(int i) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    uint8_t *p = NULL;
    __try { p = *(uint8_t **)(exe + (i ? RVA_PLAYER1 : RVA_PLAYER0)); } __except (EXCEPTION_EXECUTE_HANDLER) { p = NULL; }
    return p;
}

/* rbfix=3: state the battle serializer does not save at all (MODLOG "Rollback research 4"):
 *  - the shared battle RNG (TT800, 25 words at exe+0x485EB30, index exe+0x485EB94; 280 call sites; seeded by 0x34F86F)
 *  - wind emitters: std::list at *(exe+0x470F1C0), node+0x10 -> emitter (timer +0x5C, cycle +0x50/+0x54, params);
 *    updated by 0x334960 each frame, which draws from the RNG and allocates gust objects (0x1E0 bytes) into the list
 *    at *(exe+0x470E038). Gusts are heap objects created/freed during the fight: only counted here, not restored. */
#define RVA_RNG       0x485EB28
#define RNG_LEN       0x70
#define RVA_WINDLIST  0x470F1C0
#define RVA_GUSTHEAD  0x470E038
#define WIND_MAX      16
#define WIND_LEN      0xA8
static uint8_t g_rb_rng[RNG_LEN];
static uint8_t g_rb_wind[WIND_MAX][WIND_LEN];
static uint8_t *g_rb_wind_ptr[WIND_MAX];
static int g_rb_nwind;

static int rb_count_gusts(void) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    int n = 0;
    __try {
        uint8_t **head = *(uint8_t ***)(exe + RVA_GUSTHEAD);
        uint8_t *g = head ? *head : NULL;
        while (g && n < 10000) { n++; g = *(uint8_t **)(g + 0x10); }
    } __except (EXCEPTION_EXECUTE_HANDLER) { n = -1; }
    return n;
}

static int rb_global_copy(int dir) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    int ok = 1;
    __try {
        if (dir == 0) {
            memcpy(g_rb_rng, exe + RVA_RNG, RNG_LEN);
            g_rb_nwind = 0;
            uint8_t *sent = *(uint8_t **)(exe + RVA_WINDLIST);
            for (uint8_t *node = sent ? *(uint8_t **)sent : NULL; node && node != sent && g_rb_nwind < WIND_MAX;
                 node = *(uint8_t **)node) {
                uint8_t *w = *(uint8_t **)(node + 0x10);
                if (!w) continue;
                g_rb_wind_ptr[g_rb_nwind] = w;
                memcpy(g_rb_wind[g_rb_nwind], w, WIND_LEN);
                g_rb_nwind++;
            }
        } else {
            memcpy(exe + RVA_RNG, g_rb_rng, RNG_LEN);
            for (int i = 0; i < g_rb_nwind; i++) memcpy(g_rb_wind_ptr[i], g_rb_wind[i], WIND_LEN);
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
    return ok;
}

/* rbfix=4: also snapshot the live gusts and the wind manager (MODLOG "CRASH 15:27 + ... rbfix=3 in game").
 * Manager = *(exe+0x470E038): +0x00 head of the gust list, +0x08.. scale/step, callback double buffer (+0x18, +0x98
 * index, +0x9C count), per-player summed force +0xC0 (2 x 16 bytes). Gust = 0x1E0 bytes from FMemory::Malloc
 * (exe+0x4A61C0(size)), vtable +0x00, next +0x10, prev +0x18, owner list head +0x28; the game frees one by setting
 * the base vtable exe+0x3E88D48 and calling exe+0x1F90000(g, 0x70) (FMemory::Free). No emitter points at a gust.
 * Restore = free the live gusts, allocate fresh ones, copy the saved bytes, rebase pointers, relink. */
#define RVA_GUST_NEW   0x4A61C0
#define RVA_GUST_FREE  0x1F90000
#define RVA_GUST_BASEVT 0x3E88D48
#define GUST_LEN       0x1E0
#define GUST_MAX       64
#define WMGR_LO        0x08
#define WMGR_HI        0xE0
typedef void *(*GustNewFn)(size_t);
typedef void (*GustFreeFn)(void *, size_t);
static uint8_t g_rb_gust[GUST_MAX][GUST_LEN];
static uint8_t *g_rb_gust_old[GUST_MAX];
static int g_rb_ngust = -1;
static uint8_t g_rb_wmgr[WMGR_HI - WMGR_LO];

static int rb_gust_copy(int dir) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    int ok = 1;
    __try {
        uint8_t *mgr = *(uint8_t **)(exe + RVA_GUSTHEAD);
        if (!mgr) return 0;
        if (dir == 0) {
            g_rb_ngust = 0;
            for (uint8_t *g = *(uint8_t **)mgr; g; g = *(uint8_t **)(g + 0x10)) {
                if (g_rb_ngust >= GUST_MAX) { g_rb_ngust = -1; return 0; }
                g_rb_gust_old[g_rb_ngust] = g;
                memcpy(g_rb_gust[g_rb_ngust], g, GUST_LEN);
                g_rb_ngust++;
            }
            memcpy(g_rb_wmgr, mgr + WMGR_LO, sizeof(g_rb_wmgr));
        } else {
            if (g_rb_ngust < 0) return 0;
            GustNewFn gnew = (GustNewFn)(exe + RVA_GUST_NEW);
            GustFreeFn gfree = (GustFreeFn)(exe + RVA_GUST_FREE);
            uint8_t *g = *(uint8_t **)mgr;
            *(uint8_t **)mgr = NULL;
            while (g) {
                uint8_t *next = *(uint8_t **)(g + 0x10);
                *(uint8_t **)g = exe + RVA_GUST_BASEVT;
                gfree(g, 0x70);
                g = next;
            }
            uint8_t *nw[GUST_MAX];
            for (int i = 0; i < g_rb_ngust; i++) {
                nw[i] = gnew(GUST_LEN);
                if (!nw[i]) { g_rb_ngust = i; ok = 0; break; }
                memcpy(nw[i], g_rb_gust[i], GUST_LEN);
            }
            for (int i = 0; i < g_rb_ngust; i++) {
                for (int o = 8; o + 8 <= GUST_LEN; o += 8) {          /* rebase pointers into any saved gust */
                    uintptr_t v = *(uintptr_t *)(nw[i] + o);
                    for (int k = 0; k < g_rb_ngust; k++) {
                        uintptr_t b = (uintptr_t)g_rb_gust_old[k];
                        if (v >= b && v < b + GUST_LEN) { *(uintptr_t *)(nw[i] + o) = (uintptr_t)nw[k] + (v - b); break; }
                    }
                }
                *(uint8_t **)(nw[i] + 0x10) = i + 1 < g_rb_ngust ? nw[i + 1] : NULL;
                *(uint8_t **)(nw[i] + 0x18) = i > 0 ? nw[i - 1] : NULL;
                *(uint8_t **)(nw[i] + 0x28) = mgr;
            }
            *(uint8_t **)mgr = g_rb_ngust > 0 ? nw[0] : NULL;
            memcpy(mgr + WMGR_LO, g_rb_wmgr, sizeof(g_rb_wmgr));
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
    return ok;
}

/* rbfix=5: the pose sub-objects at player+0x35A0 and +0x27760 are triple-buffered: {vt, buf[3] (+0x08/+0x10/+0x18),
 * index (+0x20), cur (+0x28) = buf[index], prev (+0x30)}; the index rotates every frame. BattleSerialize saves only
 * the current buffer's contents (through vt[0x28]); index, pointers and the other two buffers are not saved, so after a
 * load whose frame count differs from the save by a non-multiple of 3, current/previous pose come from the wrong
 * buffers (MODLOG "Re-sim cost and the triple-buffered pose"). Snapshot all of it; restore after BattleDeserialize. */
#define POSE_SUBS 2
static const uint32_t POSE_SUB_OFF[POSE_SUBS] = { 0x35A0, 0x27760 };
#define POSE_BUF_MAX 0xC000
static uint8_t *g_rb_pose[2][POSE_SUBS];          /* [player][sub]: 0x18 header bytes + 3 buffers */
static uint32_t g_rb_pose_len[2][POSE_SUBS];
static int g_rb_pose_ok;

static int rb_pose_copy(int dir) {
    int ok = 1;
    for (int i = 0; i < 2; i++) {
        uint8_t *p = rb_player(i);
        if (!p) return 0;
        for (int k = 0; k < POSE_SUBS; k++) {
            uint8_t *sub = p + POSE_SUB_OFF[k];
            __try {
                uint8_t **buf = (uint8_t **)(sub + 0x08);
                size_t len = (size_t)(buf[1] - buf[0]);
                if (buf[2] - buf[1] != (ptrdiff_t)len || len == 0 || len > POSE_BUF_MAX || *(uint32_t *)(sub + 0x20) > 2) { ok = 0; continue; }
                if (!g_rb_pose[i][k]) g_rb_pose[i][k] = VirtualAlloc(NULL, 0x18 + 3 * POSE_BUF_MAX, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
                uint8_t *s = g_rb_pose[i][k];
                if (!s) { ok = 0; continue; }
                if (dir == 0) {
                    memcpy(s, sub + 0x20, 0x18);
                    for (int b = 0; b < 3; b++) memcpy(s + 0x18 + b * len, buf[b], len);
                    g_rb_pose_len[i][k] = (uint32_t)len;
                } else {
                    if (g_rb_pose_len[i][k] != len) { ok = 0; continue; }
                    for (int b = 0; b < 3; b++) memcpy(buf[b], s + 0x18 + b * len, len);
                    memcpy(sub + 0x20, s, 0x18);
                }
            } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
        }
    }
    return ok;
}

/* copy dir 0: object -> buffer (at save), 1: buffer -> object (after load) */
static int rb_raw_copy(int dir) {
    int ok = 1;
    const RawRange *rr = g_rb_fix >= 2 ? RB_RAW2 : RB_RAW;
    size_t nr = g_rb_fix >= 2 ? RB_NRAW2 : RB_NRAW;
    for (int i = 0; i < 2; i++) {
        uint8_t *p = rb_player(i);
        if (!p) return 0;
        if (!g_rb_raw[i]) g_rb_raw[i] = VirtualAlloc(NULL, PLAYER_SIZE, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if (!g_rb_raw[i]) return 0;
        size_t at = 0;
        __try {
            for (size_t r = 0; r < nr; r++) {
                if (dir == 0) memcpy(g_rb_raw[i] + at, p + rr[r].off, rr[r].len);
                else memcpy(p + rr[r].off, g_rb_raw[i] + at, rr[r].len);
                at += rr[r].len;
            }
        } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
    }
    return ok;
}

/* ---- output buffer (game thread appends, worker flushes) ---- */
static CRITICAL_SECTION g_rb_cs;
static char g_rb_out[1 << 20];
static size_t g_rb_out_len;

static void rbout(const char *fmt, ...) {
    char line[512];
    va_list ap; va_start(ap, fmt); int n = vsnprintf(line, sizeof(line) - 2, fmt, ap); va_end(ap);
    if (n < 0) return;
    if (n > (int)sizeof(line) - 2) n = (int)sizeof(line) - 2;
    line[n++] = '\n';
    EnterCriticalSection(&g_rb_cs);
    if (g_rb_out_len + (size_t)n < sizeof(g_rb_out)) { memcpy(g_rb_out + g_rb_out_len, line, (size_t)n); g_rb_out_len += (size_t)n; }
    LeaveCriticalSection(&g_rb_cs);
}

static void rb_flush(void) {
    static char tmp[sizeof(g_rb_out)];
    size_t n;
    EnterCriticalSection(&g_rb_cs);
    n = g_rb_out_len; memcpy(tmp, g_rb_out, n); g_rb_out_len = 0;
    LeaveCriticalSection(&g_rb_cs);
    if (!n) return;
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\sc6hook_rb.txt", g_dir);
    FILE *f = _wfopen(path, L"ab");
    if (!f) return;
    fwrite(tmp, 1, n, f);
    fclose(f);
}

static void rb_dump(const wchar_t *name, const SerStream *s) {
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\%ls", g_dir, name);
    FILE *f = _wfopen(path, L"wb");
    if (!f) return;
    fwrite(s->buf, 1, (size_t)(s->wpos < STREAM_CAP ? s->wpos : STREAM_CAP), f);
    fclose(f);
}

/* ---- verified entry points ---- */
static void rb_init(const char *cfg) {
    InitializeCriticalSection(&g_rb_cs);
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    uint8_t *ser = exe + RVA_SERIALIZE, *des = exe + RVA_DESERIALIZE;
    void **vt = (void **)(exe + RVA_STREAM_VT);
    int ok = 1;
    /* stand-in tests only: rb_ser=<addr> rb_deser=<addr> in sc6hook_cfg.txt (no byte checks, vtable left NULL) */
    const char *ts = strstr(cfg, "rb_ser="), *td = strstr(cfg, "rb_deser=");
    if (ts && td) {
        ser = (uint8_t *)(uintptr_t)_strtoui64(ts + 7, NULL, 16);
        des = (uint8_t *)(uintptr_t)_strtoui64(td + 9, NULL, 16);
        vt = NULL;
        hlog("rblab: TEST override serializer %p deserializer %p", ser, des);
        goto verified;
    }
    __try {
        if (memcmp(ser, SER_PROLOGUE, 16) || memcmp(des, SER_PROLOGUE, 16)) ok = 0;
        if ((uint8_t *)vt[1] != exe + RVA_STREAM_CAP || memcmp(exe + RVA_STREAM_CAP, CAP_BYTES, 6)) ok = 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
    if (!ok) {
        hlog("rblab: REFUSED - serializer entry points / stream vtable do not match this game build");
        InterlockedExchange(&g_rb_ready, -1);
        return;
    }
verified:
    g_ser = (SerFn)ser; g_deser = (SerFn)des; g_stream_vt = vt;
    g_rb_slot = VirtualAlloc(NULL, sizeof(SerStream), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    g_rb_scratch = VirtualAlloc(NULL, sizeof(SerStream), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    g_rb_ref = VirtualAlloc(NULL, sizeof(SerStream), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    for (int i = 0; i < RB_NKEEP; i++) g_rb_keep[i] = VirtualAlloc(NULL, sizeof(SerStream), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!g_rb_slot || !g_rb_scratch || !g_rb_ref || !g_rb_keep[RB_NKEEP - 1]) { hlog("rblab: VirtualAlloc failed"); InterlockedExchange(&g_rb_ready, -1); return; }
    InterlockedExchange(&g_rb_ready, 1);
    hlog("rblab: serializer %p deserializer %p stream vtable %p verified", ser, des, (void *)vt);
}

static double qpc_us(LARGE_INTEGER a, LARGE_INTEGER b) {
    static LARGE_INTEGER f;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    return (double)(b.QuadPart - a.QuadPart) * 1e6 / (double)f.QuadPart;
}

/* serialize / deserialize with fault protection; a fault disables the lab for the rest of the session */
static int rb_save(SerStream *s, double *us) {
    if (g_rb_ready != 1) return 0;
    s->vt = g_stream_vt; s->wpos = 0; s->rpos = 0;
    LARGE_INTEGER a, b; QueryPerformanceCounter(&a);
    __try { g_ser(s); }
    __except (EXCEPTION_EXECUTE_HANDLER) {
        InterlockedExchange(&g_rb_ready, -1);
        hlog("rblab: FAULT 0x%08lx inside BattleSerialize - lab disabled", GetExceptionCode());
        return 0;
    }
    QueryPerformanceCounter(&b);
    if (us) *us = qpc_us(a, b);
    return 1;
}

static int rb_load(SerStream *s, double *us) {
    if (g_rb_ready != 1) return 0;
    s->vt = g_stream_vt; s->rpos = 0;
    LARGE_INTEGER a, b; QueryPerformanceCounter(&a);
    __try { g_deser(s); }
    __except (EXCEPTION_EXECUTE_HANDLER) {
        InterlockedExchange(&g_rb_ready, -1);
        hlog("rblab: FAULT 0x%08lx inside BattleDeserialize - lab disabled", GetExceptionCode());
        return 0;
    }
    QueryPerformanceCounter(&b);
    if (us) *us = qpc_us(a, b);
    return 1;
}

static uint64_t fnv64(const uint8_t *p, size_t n) {
    uint64_t h = 1469598103934665603ULL;
    for (size_t i = 0; i < n; i++) { h ^= p[i]; h *= 1099511628211ULL; }
    return h;
}

/* ---- scripted input for the determinism experiment ----
 * Deterministic per (rep, j): a new random button/direction combination every 6 frames, neutral for the first and
 * last 8 frames of the run so the input edge state (pressed/released, kept outside the battle state) matches at the
 * save and load points. */
static volatile LONG g_rb_quiet;   /* rbquiet=1: both players idle from 30 frames before the re-sim burst on (audio tests) */
static int rb_resim_now(void);
static uint32_t rb_script(int rep, int player, int j, int k) {
    if (j < 8 || j >= k - 8) return 0;
    if (g_rb_quiet && rb_resim_now() > 0 && j >= rb_resim_now() - 30) return 0;
    uint32_t x = (uint32_t)(rep * 7919 + player * 104729 + (j / 6) * 2654435761u);
    x ^= x >> 13; x *= 0x5bd1e995u; x ^= x >> 15;
    static const uint32_t dirs[] = { 0, 0x400, 0x800, 0x1000, 0x2000, 0x1400, 0x1800, 0x2400, 0x2800 };
    uint32_t b = dirs[x % 9];
    uint32_t btn = (x >> 8) % 6;            /* none, A, B, K, G, A+B */
    static const uint32_t btns[] = { 0, 0x1, 0x2, 0x4, 0x8, 0x3 };
    return b | btns[btn];
}

#define RB_MAXK 1200
enum { RB_IDLE, RB_NEUTRAL, RB_RUN1, RB_RUN2, RB_DONE };
static int g_rb_state = RB_IDLE, g_rb_j, g_rb_rep, g_rb_round, g_rb_neutral;
static uint64_t g_rb_h1[RB_MAXK + 1], g_rb_h2[RB_MAXK + 1], g_rb_c1[RB_MAXK + 1], g_rb_c2[RB_MAXK + 1];
static uint32_t g_rb_sz1[RB_MAXK + 1];
static double g_rb_ser_us_max, g_rb_ser_us_sum, g_rb_load_us;
static int g_rb_ser_n;
static int32_t g_rb_last_gt = -1;

static int rb_resim_now(void) { return g_rb_resim_n ? (int)g_rb_resim_list[g_rb_rep % g_rb_resim_n] : 0; }
static void rb_ev_log(const char *what, const LONG64 *a, const LONG64 *b) {
    char line[1024]; int n = 0;
    for (int i = 1; i < EV_SLOTS && n < 960; i++) if (b[i] != a[i]) n += sprintf(line + n, " %d:%lld", i, (long long)(b[i] - a[i]));
    line[n] = 0;
    rbout("det rep %d events %s:%s", g_rb_rep, what, n ? line : " none");
}

static void rb_reset_experiment(void) { g_rb_state = RB_IDLE; g_rb_j = 0; g_rb_rep = 0; g_rb_last_gt = -1; }

/* hash the current battle state into h; returns size or -1 */
/* Load slot + every rbfix restore. Returns 0 if the deserializer faulted (lab disabled). */
static int rb_load_full(SerStream *slot, double *lus, const char *tag) {
    InterlockedExchange(&g_ev_loading, 1);
    int okl = rb_load(slot, lus);
    InterlockedExchange(&g_ev_loading, 0);
    if (!okl) return 0;
    if (g_rb_fix && g_rb_raw_ok) {
        LARGE_INTEGER a, b; QueryPerformanceCounter(&a);
        int ok = rb_raw_copy(1);
        if (g_rb_fix >= 5 && g_rb_pose_ok && !rb_pose_copy(1)) { ok = 0; rbout("det rep %d %s rbfix5: pose restore FAILED", g_rb_rep, tag); }
        if (g_rb_fix >= 3) {
            int gusts_before = rb_count_gusts();
            if (!rb_global_copy(1)) ok = 0;
            if (g_rb_fix >= 4) {
                int ok4 = rb_gust_copy(1);
                if (!ok4) ok = 0;
                if (strcmp(tag, "GGPO") || !ok4)   /* GGPO loads every few frames: log failures only */
                    rbout("det rep %d %s rbfix4 load: %d live gust(s) freed, %d restored (%s), now %d", g_rb_rep, tag, gusts_before,
                          g_rb_ngust, ok4 ? "ok" : "FAULT", rb_count_gusts());
            } else if (strcmp(tag, "GGPO"))
                rbout("det rep %d %s rbfix3 load: gusts alive now %d (not restored)", g_rb_rep, tag, gusts_before);
        }
        QueryPerformanceCounter(&b);
        *lus += qpc_us(a, b);
        if (!ok) rbout("det rep %d %s rbfix: raw restore FAULTED", g_rb_rep, tag);
    }
    return 1;
}

/* rbresim: the manager's tick block (UE side, not in the Sc snapshot). ALuxBattleManager +0x1488 InputRound,
 * +0x148C InputTime, +0x1490 ScBattleFrame, +0x1498 previous held bits per player; +0x14A8 TArray<u64> of per-player
 * step inputs {data, count}. The battle tick 0x3FE520 runs steps = InputLog.GameTime - InputTime, reading each step's
 * input by frame number from the 512-frame log ring, so restoring a snapshot plus this block makes the next tick
 * re-simulate every frame since the snapshot in one go. */
#define MGR_TICK_LO 0x1488
#define MGR_TICK_HI 0x14A8
#define MGR_HELD    0x14A8
#define HELD_MAX    16
#include "padkeep.inc.c"
#include "camstate.inc.c"
static uint8_t g_rb_tick[MGR_TICK_HI - MGR_TICK_LO];
static uint64_t g_rb_held[HELD_MAX];
static PadKeep g_rb_pad;                                   /* padkeep.inc.c */
static int g_rb_nheld = -1, g_rb_burst_gt = -1, g_rb_burst_steps;
static int32_t g_rb_burst_frame0;

static uint8_t *rb_mgr(void) { return (uint8_t *)(uintptr_t)g_manager; }

static int rb_tick_copy(int dir) {
    uint8_t *m = rb_mgr();
    if (!m) return 0;
    int ok = 1;
    __try {
        uint64_t *data = *(uint64_t **)(m + MGR_HELD);
        int n = *(int32_t *)(m + MGR_HELD + 8);
        if (dir == 0) {
            memcpy(g_rb_tick, m + MGR_TICK_LO, sizeof(g_rb_tick));
            g_rb_nheld = (data && n >= 0 && n <= HELD_MAX) ? n : -1;
            if (g_rb_nheld > 0) memcpy(g_rb_held, data, (size_t)g_rb_nheld * 8);
            if (!pk_copy(0, m, &g_rb_pad)) return 0;
        } else {
            if (g_rb_nheld < 0 || n != g_rb_nheld) return 0;
            memcpy(m + MGR_TICK_LO, g_rb_tick, sizeof(g_rb_tick));
            if (g_rb_nheld > 0) memcpy(data, g_rb_held, (size_t)g_rb_nheld * 8);
            if (!pk_copy(1, m, &g_rb_pad)) return 0;
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
    return ok;
}
static int32_t rb_mgr_i32(int off) {
    uint8_t *m = rb_mgr(); int32_t v = -1;
    if (m) { __try { v = *(int32_t *)(m + off); } __except (EXCEPTION_EXECUTE_HANDLER) { v = -1; } }
    return v;
}

/* Rollback checksum: FNV-1a over the stream minus RB_MASK (cosmetic pose/camera floats and one-frame transients,
 * generated by tools/research/rbmask.py from replays of identical inputs). Equal checksums = same fight state. */
static uint64_t rb_checksum(const SerStream *s) {
    size_t n = (size_t)(s->wpos < STREAM_CAP ? s->wpos : STREAM_CAP);
    if (n < RB_MASK_MIN_SIZE) return fnv64(s->buf, n) ^ 0x1;
    uint64_t h = 1469598103934665603ull;
    size_t at = 0;
    for (int i = 0; i <= RB_NMASK; i++) {
        size_t end = i < RB_NMASK ? RB_MASK[i][0] : n;
        for (; at < end; at++) { h ^= s->buf[at]; h *= 1099511628211ull; }
        if (i < RB_NMASK) at = RB_MASK[i][1];
    }
    h ^= n; h *= 1099511628211ull;
    return h;
}
static uint64_t g_rb_last_c;
static SerStream *g_rb_all;          /* run-1 stream at every frame (k+1 entries), to dump the first checksum mismatch */
static int g_rb_all_n, g_rb_cdumped;

/* Run-2 input: the run-1 script, except when rbperturb=J: P1 gets a different input for frames J..J+11. */
static uint32_t rb_input2(int rep, int player, int j, int k) {
    uint32_t v = rb_script(rep, player, j, k);
    if (g_rb_perturb > 0 && player == 0 && j >= g_rb_perturb && j < g_rb_perturb + 12) v = (v == 0x402) ? 0x2804 : 0x402;
    return v;
}

static int rb_hash_now(uint64_t *h, double *us) {
    if (!rb_save(g_rb_scratch, us)) return -1;
    size_t n = (size_t)(g_rb_scratch->wpos < STREAM_CAP ? g_rb_scratch->wpos : STREAM_CAP);
    *h = fnv64(g_rb_scratch->buf, n);
    g_rb_last_c = rb_checksum(g_rb_scratch);
    return (int)n;
}

/* Called once per new frame key on the game thread. Returns 1 if it set both outputs (scripted). */
static int rblab_frame(int32_t r, int32_t gt, uint32_t pad0, uint32_t pad1, uint32_t out[2]) {
    if (g_rb_ready != 1) return 0;
    if (g_rb_hash_every && r <= 8) {
        uint64_t h; double us = 0;
        int n = rb_hash_now(&h, &us);
        if (n >= 0) rbout("hash r=%d gt=%d size=%d us=%.1f h=%016llx in=%04x/%04x", r, gt, n, us, (unsigned long long)h, pad0, pad1);
    }
    int k = g_rb_det_k;
    if (k <= 0) return 0;
    if (k > RB_MAXK) k = RB_MAXK;
    if (g_rb_evlog && !g_ev_log_on) InterlockedExchange(&g_ev_log_on, 1);
    if (g_rb_state == RB_DONE) {
        out[0] = out[1] = 0;
        if (g_rb_ko && !g_rb_ko_done) {          /* KO phase: P1 presses A every other frame, P2 idle, until 3 round changes */
            if (r != g_rb_ko_last_r) {
                g_rb_ko_rounds++;
                rbout("rbko: round %d -> %d at gt=%d (change %d)", g_rb_ko_last_r, r, gt, g_rb_ko_rounds);
                g_rb_ko_last_r = r;
                rb_ev_dump();                                   /* keep the file current: the match may end any time */
                if (g_rb_ko_rounds >= 4) { g_rb_ko_done = 1; rbout("rbko: done"); }
            }
            /* walk right / left alternately (sides may have swapped during the lab) + tap A; every other 20-frame
             * block press down+K instead, which hits a grounded opponent (an idle P2 never gets up by itself) */
            if (r <= 8) {
                if ((gt / 20) & 1) out[0] = ((gt % 20) < 3) ? (0x1000 | 0x4) : 0x1000;
                else out[0] = (((gt / 180) & 1) ? 0x800 : 0x400) | ((gt & 1) ? 0x1 : 0);
            }
            if ((gt % 600) == 0) rb_ev_dump();
            if (g_rb_hudtest && r <= 8) {
                /* HUD test: in alternating 10 s windows, skip every listener event except match flow
                 * (8,11,12,13,24,27,28,29,30,32,38) during NORMAL play. If a HUD element still updates while its events
                 * are skipped, it reads the fight state itself; if it freezes, it is event-driven. */
                int win = (gt / 600) & 1;
                if (win != g_rb_hud_win) {
                    g_rb_hud_win = win;
                    uint64_t flow = (1ull<<8)|(1ull<<11)|(1ull<<12)|(1ull<<13)|(1ull<<24)|(1ull<<27)|(1ull<<28)|(1ull<<29)|(1ull<<30)|(1ull<<32)|(1ull<<38);
                    uint64_t m = win ? (((1ull << EV_SLOTS) - 2) & ~flow) : 0;
                    InterlockedExchange(&g_ev_mute_mask_lo, (LONG)(m & 0xFFFFFFFFu)); InterlockedExchange(&g_ev_mute_mask_hi, (LONG)(m >> 32));
                    InterlockedExchange(&g_ev_mute, win);
                    hlog("hudtest: non-flow listener events %s (round %d gt %d)", win ? "SKIPPED" : "delivered", r, gt);
                }
            }
        } else if (g_rb_evlog && !g_rb_ko && !g_rb_ko_done) { g_rb_ko_done = 1; rb_ev_dump(); }
        return 1;
    }
    if (r > 8) { out[0] = out[1] = 0; return 1; }                      /* intros: hold neutral */
    if (g_rb_state != RB_IDLE && (r != g_rb_round || gt != g_rb_last_gt + 1)) {
        rbout("det rep %d ABORTED at j=%d (round %d->%d, gt %d->%d: round end, pause or frame skip)",
              g_rb_rep, g_rb_j, g_rb_round, r, g_rb_last_gt, gt);
        g_rb_state = RB_IDLE;
    }
    g_rb_last_gt = gt;
    switch (g_rb_state) {
    case RB_IDLE:
        if (gt < 90) { out[0] = out[1] = 0; return 1; }                 /* let the round start settle */
        g_rb_round = r; g_rb_neutral = 0; g_rb_state = RB_NEUTRAL;
        /* fall through */
    case RB_NEUTRAL:
        out[0] = out[1] = 0;
        if (++g_rb_neutral < 8) return 1;
        {
            double us = 0;
            if (!rb_save(g_rb_slot, &us)) return 1;
            g_rb_raw_ok = g_rb_fix ? rb_raw_copy(0) : 0;
            if (g_rb_fix >= 3) {
                int ok3 = rb_global_copy(0);
                rbout("det rep %d rbfix3 save: rng+wind %s, %d wind emitter(s), %d gust(s) alive", g_rb_rep, ok3 ? "ok" : "FAULT",
                      g_rb_nwind, rb_count_gusts());
            }
            if (g_rb_fix >= 5) {
                g_rb_pose_ok = rb_pose_copy(0);
                rbout("det rep %d rbfix5 save: triple-buffered pose %s", g_rb_rep, g_rb_pose_ok ? "ok" : "NOT captured");
            }
            if (g_rb_fix >= 4) {
                int ok4 = rb_gust_copy(0);
                rbout("det rep %d rbfix4 save: gusts+wind manager %s, %d gust(s) saved", g_rb_rep, ok4 ? "ok" : "FAULT", g_rb_ngust);
            }
            if (g_rb_objdump && g_rb_rep == 0) {
                if (!g_rb_obj_saved) g_rb_obj_saved = VirtualAlloc(NULL, 2 * PLAYER_SIZE, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
                if (!g_rb_obj_j1) g_rb_obj_j1 = VirtualAlloc(NULL, 2 * PLAYER_SIZE, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
                if (g_rb_obj_saved) rb_obj_copy(g_rb_obj_saved);
            }
            g_rb_h1[0] = fnv64(g_rb_slot->buf, (size_t)g_rb_slot->wpos);
            g_rb_c1[0] = rb_checksum(g_rb_slot);
            if (!g_rb_all) {
                g_rb_all = VirtualAlloc(NULL, (size_t)(k + 1) * sizeof(SerStream), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
                g_rb_all_n = g_rb_all ? k + 1 : 0;
            }
            g_rb_cdumped = 0;
            g_rb_sz1[0] = (uint32_t)g_rb_slot->wpos;
            hlog("rblab: SAVE rep %d (run 1 starts)", g_rb_rep);
            rb_ev_snap(g_rb_ev_r1a);   /* timestamped, for the audio trace */
            rbout("det rep %d SAVE r=%d gt=%d size=%llu us=%.1f h=%016llx", g_rb_rep, r, gt,
                  (unsigned long long)g_rb_slot->wpos, us, (unsigned long long)g_rb_h1[0]);
            g_rb_ser_us_max = 0; g_rb_ser_us_sum = 0; g_rb_ser_n = 0;
        }
        g_rb_j = 0; g_rb_state = RB_RUN1;
        out[0] = rb_script(g_rb_rep, 0, 0, k); out[1] = rb_script(g_rb_rep, 1, 0, k);
        return 1;
    case RB_RUN1: {
        g_rb_j++;
        uint64_t h; double us = 0;
        int n = rb_hash_now(&h, &us);
        if (n < 0) return 0;
        g_rb_h1[g_rb_j] = h; g_rb_sz1[g_rb_j] = (uint32_t)n; g_rb_c1[g_rb_j] = g_rb_last_c;
        if (g_ev_on && rb_resim_now() > 0 && g_rb_j == rb_resim_now() + 1) {
            rb_ev_snap(g_rb_ev_r1b);
            rb_ev_log("run 1, the same frames played normally", g_rb_ev_r1a, g_rb_ev_r1b);
        }
        if (g_rb_all && g_rb_j < g_rb_all_n) memcpy(&g_rb_all[g_rb_j], g_rb_scratch, 24 + (size_t)n);
        for (int i = 0; i < RB_NKEEP; i++) if (g_rb_rep == 0 && g_rb_j == RB_KEEP_J[i]) memcpy(g_rb_keep[i], g_rb_scratch, sizeof(SerStream));
        if (g_rb_objdump && g_rb_rep == 0 && g_rb_j == 1 && g_rb_obj_j1) rb_obj_copy(g_rb_obj_j1);
        g_rb_ser_us_sum += us; g_rb_ser_n++; if (us > g_rb_ser_us_max) g_rb_ser_us_max = us;
        if (g_rb_j < k) {
            out[0] = rb_script(g_rb_rep, 0, g_rb_j, k); out[1] = rb_script(g_rb_rep, 1, g_rb_j, k);
            return 1;
        }
        /* end of run 1: keep a copy of the final state, then rewind */
        memcpy(g_rb_ref, g_rb_scratch, sizeof(SerStream));
        double lus = 0;
        if (!rb_load_full(g_rb_slot, &lus, "LOAD")) return 0;
        g_rb_load_us = lus;
        uint64_t h0; int n0 = rb_hash_now(&h0, NULL);
        g_rb_h2[0] = h0; g_rb_c2[0] = g_rb_last_c;
        if (g_rb_rep == 0) { rb_dump(L"sc6hook_rb_saved.bin", g_rb_slot); rb_dump(L"sc6hook_rb_loaded.bin", g_rb_scratch); }
        if (g_rb_objdump && g_rb_rep == 0 && g_rb_obj_saved && rb_obj_tmp()) {
            rb_obj_copy(rb_obj_tmp());
            rb_obj_dump(L"sc6hook_obj_saved.bin", g_rb_obj_saved);
            rb_obj_dump(L"sc6hook_obj_loaded.bin", rb_obj_tmp());
        }
        rbout("det rep %d LOAD%s at j=%d us=%.1f; state after load %s the saved state (size %d vs %u)", g_rb_rep, g_rb_fix && g_rb_raw_ok ? "+rbfix" : "", g_rb_j,
              lus, h0 == g_rb_h1[0] ? "EQUALS" : "DIFFERS FROM", n0, g_rb_sz1[0]);
        g_rb_burst_gt = -1;
        if (g_rb_objdump && rb_resim_now() > 0) {
            if (!g_rb_obj_start) g_rb_obj_start = VirtualAlloc(NULL, 2 * PLAYER_SIZE, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
            if (g_rb_obj_start) rb_obj_copy(g_rb_obj_start);
        }
        if (rb_resim_now() > 0) {
            int okt = rb_tick_copy(0);
            g_rb_burst_frame0 = rb_mgr_i32(0x1490);
            g_rb_run2_gt0 = gt;
            rbout("det rep %d resim: tick block at run-2 start %s (InputTime=%d ScBattleFrame=%d gt=%d, %d held entries)",
                  g_rb_rep, okt ? "captured" : "NOT captured (no manager address?)", rb_mgr_i32(0x148C), g_rb_burst_frame0, gt, g_rb_nheld);
            if (!okt) g_rb_nheld = -1;
        }
        hlog("rblab: LOAD rep %d (run 2 starts)", g_rb_rep);
        g_rb_j = 0; g_rb_state = RB_RUN2;
        out[0] = rb_input2(g_rb_rep, 0, 0, k); out[1] = rb_input2(g_rb_rep, 1, 0, k);
        return 1;
    }
    case RB_RUN2: {
        g_rb_j++;
        uint64_t h; int n = rb_hash_now(&h, NULL);
        if (n < 0) return 0;
        g_rb_h2[g_rb_j] = h; g_rb_c2[g_rb_j] = g_rb_last_c;
        if (!g_rb_cdumped && g_rb_last_c != g_rb_c1[g_rb_j] && g_rb_all && g_rb_j < g_rb_all_n) {
            wchar_t na[64], nb[64];
            swprintf(na, 64, L"sc6hook_rb_c%d_j%d_run1.bin", g_rb_rep, g_rb_j); swprintf(nb, 64, L"sc6hook_rb_c%d_j%d_run2.bin", g_rb_rep, g_rb_j);
            rb_dump(na, &g_rb_all[g_rb_j]); rb_dump(nb, g_rb_scratch);
            rbout("det rep %d first checksum mismatch at j=%d: dumped %ls / %ls", g_rb_rep, g_rb_j, na, nb);
            g_rb_cdumped = 1;
        }
        for (int i = 0; i < RB_NKEEP; i++) if (g_rb_rep == 0 && g_rb_j == RB_KEEP_J[i]) {
            wchar_t na[64], nb[64];
            swprintf(na, 64, L"sc6hook_rb_j%d_run1.bin", g_rb_j); swprintf(nb, 64, L"sc6hook_rb_j%d_run2.bin", g_rb_j);
            rb_dump(na, g_rb_keep[i]); rb_dump(nb, g_rb_scratch);
        }
        if (g_rb_objdump && g_rb_rep == 0 && g_rb_j == 1 && g_rb_obj_j1 && rb_obj_tmp()) {
            rb_obj_copy(rb_obj_tmp());
            rb_obj_dump(L"sc6hook_obj_j1_run1.bin", g_rb_obj_j1);
            rb_obj_dump(L"sc6hook_obj_j1_run2.bin", rb_obj_tmp());
        }
        if (h != g_rb_h1[g_rb_j] && g_rb_h2[g_rb_j - 1] == g_rb_h1[g_rb_j - 1])
            rbout("det rep %d MISMATCH starts at j=%d (size %d vs %u)", g_rb_rep, g_rb_j, n, g_rb_sz1[g_rb_j]);
        if (g_rb_burst_gt >= 0 && gt == g_rb_burst_gt + 1) {
            int32_t f = rb_mgr_i32(0x1490);
            rbout("det rep %d resim: next frame InputTime=%d ScBattleFrame=%d (advanced %d since run-2 start, expected %d)",
                  g_rb_rep, rb_mgr_i32(0x148C), f, f - g_rb_burst_frame0, g_rb_j);
            if (g_ev_dedupe) {
                char cl[512]; int32_t fnow = rb_mgr_i32(0x1490);
                int canc = ledger_cancelled(rb_mgr_i32(0x1488), g_rb_burst_frame0 + 1, fnow, cl, sizeof(cl));
                rbout("det rep %d DEDUPE: replayed steps: %ld duplicate flow/HUD events skipped, %ld new delivered, "
                      "%ld presentation muted; %d earlier events not produced again (cancelled)%s", g_rb_rep,
                      g_dd_dup, g_dd_new, g_dd_muted, canc, cl);
            }
            if (g_ev_on) { LONG64 now[EV_SLOTS]; rb_ev_snap(now); rb_ev_log(g_rb_mute_resim ? "burst tick (replayed steps muted)" : "burst tick", g_rb_ev_ba, now); }
            rbout("det rep %d resim COST (%s): burst tick ran %d steps in %.2f ms (%.1f us/step); 1-step ticks so far: avg %.1f us,"
                  " max %.1f us (n=%d)", g_rb_rep, g_rb_split ? (g_tick_split_calls > 0 ? "split" : "split NOT applied") : "one tick", g_tick_last_steps, g_tick_last_us / 1000.0,
                  g_tick_last_steps > 0 ? g_tick_last_us / g_tick_last_steps : 0.0,
                  g_tick1_n ? g_tick1_sum / g_tick1_n : 0.0, g_tick1_max, g_tick1_n);
        }
        if (rb_resim_now() > 0 && g_rb_j == rb_resim_now() && rb_resim_now() < k && g_rb_nheld >= 0) {
            /* rewind to the run-2 start and let this frame's battle tick re-simulate all j+1 frames at once */
            double lus = 0;
            int32_t it_before = rb_mgr_i32(0x148C), f_before = rb_mgr_i32(0x1490);
            if (!rb_load_full(g_rb_slot, &lus, "RESIM")) return 0;
            int okt = rb_tick_copy(1);
            if (g_rb_split) InterlockedExchange(&g_tick_split_pending, 1);
            rb_ev_snap(g_rb_ev_ba);
            g_dd_dup = g_dd_new = g_dd_muted = 0;
            if (g_rb_rewrite > 0 && g_rb_rewrite + 40 < g_rb_j) {   /* "late input": P1 attacks (A / K alternating) for 40 frames */
                uint8_t *il = (uint8_t *)(uintptr_t)g_inputlog; int nrw = 0;
                __try {
                    for (int32_t t = g_rb_run2_gt0 + g_rb_rewrite; t < g_rb_run2_gt0 + g_rb_rewrite + 40; t++) {
                        uint8_t *rec = il + 0x3C0 + 0 * 0x2000 + (size_t)(t & 511) * 16;
                        if (*(int32_t *)rec != r || *(uint16_t *)(rec + 4) != (uint16_t)t) continue;
                        int k = t - (g_rb_run2_gt0 + g_rb_rewrite);
                        uint32_t v = (k % 8) < 3 ? (((k / 8) & 1) ? 0x4u : 0x1u) : 0u;   /* tap A, tap K, ... */
                        uint32_t *bits = (uint32_t *)(rec + 8);
                        *bits = (*bits & 0xFFFF0000u) | v;
                        nrw++;
                    }
                } __except (EXCEPTION_EXECUTE_HANDLER) { nrw = -1; }
                rbout("det rep %d rewrite: P1 log records for gt %d..%d changed (%d records)", g_rb_rep,
                      g_rb_run2_gt0 + g_rb_rewrite, g_rb_run2_gt0 + g_rb_rewrite + 39, nrw);
            }
            if (g_rb_objdump && g_rb_obj_start && rb_obj_tmp()) {   /* both are "snapshot loaded": diffs = not restored */
                wchar_t na[64], nb[64];
                rb_obj_copy(rb_obj_tmp());
                swprintf(na, 64, L"sc6hook_obj_r%d_start.bin", g_rb_rep); swprintf(nb, 64, L"sc6hook_obj_r%d_burst.bin", g_rb_rep);
                rb_obj_dump(na, g_rb_obj_start); rb_obj_dump(nb, rb_obj_tmp());
            }
            g_rb_burst_gt = gt;
            hlog("rblab: resim burst rep %d j=%d (%d frames)", g_rb_rep, g_rb_j, g_rb_j + 1);   /* timestamped, for the audio trace */
            rbout("det rep %d resim BURST at j=%d gt=%d: InputTime %d -> %d, ScBattleFrame %d -> %d, tick block %s; "
                  "this tick should run %d steps; load %.1f us",
                  g_rb_rep, g_rb_j, gt, it_before, rb_mgr_i32(0x148C), f_before, rb_mgr_i32(0x1490), okt ? "restored" : "FAILED",
                  gt - rb_mgr_i32(0x148C), lus);
        }
        if (g_rb_j < k) {
            out[0] = rb_input2(g_rb_rep, 0, g_rb_j, k); out[1] = rb_input2(g_rb_rep, 1, g_rb_j, k);
            return 1;
        }
        {
            int csame = 0, cfirst = -1;
            for (int j = 0; j <= k; j++) { if (g_rb_c1[j] == g_rb_c2[j]) csame++; else if (cfirst < 0) cfirst = j; }
            rbout("det rep %d CHECKSUM %s: %d/%d frames identical, first mismatch j=%d%s", g_rb_rep,
                  csame == k + 1 ? "MATCH" : "MISMATCH", csame, k + 1, cfirst,
                  g_rb_perturb > 0 ? " (P1 input perturbed)" : "");
            if (g_rb_perturb > 0) rbout("det rep %d   perturb at j=%ld; detected %s", g_rb_rep, g_rb_perturb,
                                        cfirst < 0 ? "NEVER" : cfirst > g_rb_perturb ? "after it (ok)" : "BEFORE it (false alarm)");
        }
        int same = 0, first_bad = -1;
        for (int j = 0; j <= k; j++) { if (g_rb_h1[j] == g_rb_h2[j]) same++; else if (first_bad < 0) first_bad = j; }
        rbout("det rep %d RESULT %s: %d/%d frame hashes identical, first mismatch j=%d; serialize avg %.1f us max %.1f us,"
              " load %.1f us, state size %u bytes",
              g_rb_rep, same == k + 1 ? "DETERMINISTIC" : "DIVERGED", same, k + 1, first_bad,
              g_rb_ser_n ? g_rb_ser_us_sum / g_rb_ser_n : 0.0, g_rb_ser_us_max, g_rb_load_us, g_rb_sz1[k]);
        if (same != k + 1) {      /* g_rb_ref = run 1's final-frame stream, g_rb_scratch = run 2's */
            rb_dump(L"sc6hook_rb_a.bin", g_rb_ref);
            rb_dump(L"sc6hook_rb_b.bin", g_rb_scratch);
            rbout("det rep %d dumped final-frame streams: sc6hook_rb_a.bin (run 1) sc6hook_rb_b.bin (run 2)", g_rb_rep);
        }
        g_rb_rep++;
        g_rb_state = g_rb_rep >= g_rb_reps ? RB_DONE : RB_IDLE;
        if (g_rb_state == RB_DONE) rbout("det: all %d reps done; input now neutral until mode changes", g_rb_rep);
        out[0] = out[1] = 0;
        return 1;
    }
    }
    return 0;
}
