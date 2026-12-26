/* camkeep.inc.c - the camera keeps its place through a rollback, #included by sc6hook.c after rblab.inc.c.
 *
 * The game saves its camera controller (the H_CameraFunc objects) with the fight, so a rollback also put the camera back to
 * where it was some frames ago, and the re-simulated steps do not move it: a left-right jerk on the next picture (measured,
 * MODLOG 2026-12-26). So the controller is saved on its own before the snapshot is loaded, and loaded again after the
 * replayed steps, before the newest step: the camera moves on once, as without a rollback. Both with the game's own
 * routines, the ones BattleSerialize (exe+0x321750) and BattleDeserialize (exe+0x321A30) call for it.
 *
 * Not kept when the re-simulated frames have other cameras running (a Critical Edge or a throw began or was taken back), or
 * when one of them is more than CK_CUT away (a cut; metres, radians): then the re-simulated camera is the right one.
 * Read from each H_CameraFunc: angles +0x50, focus +0x60, distance +0x70 (the order its own saver, exe+0x33FBC0, writes).
 */
#define RVA_CK_SAVE 0x321750
#define RVA_CK_LOAD 0x321A30
#define CK_CUT 0.5f
#ifndef CK_EXE
#define CK_EXE() ((uint8_t *)GetModuleHandleW(NULL))
#endif
typedef struct { uint8_t *p; uint64_t len; } CkRange;
typedef struct { CkRange *at, *end, *cap; } CkTable;                  /* the game's list of the fighters' memory */
typedef void (*CkFn)(void *mgr, SerStream *s, CkTable *t);
typedef struct { void *kind[15]; void *extra; float at[15][6]; } CkView;
static CkFn g_ck_save, g_ck_load;
static uint8_t **g_ck_mgr, *g_ck_from;
static int g_ck_have;
static SerStream g_ck_s;
static CkView g_ck_v;

static int ck_find(const uint8_t *sv, const uint8_t *ld) {
    static const uint8_t A[17] = { 0x48, 0x89, 0x4C, 0x24, 0x08, 0x57, 0x41, 0x54, 0x41, 0x57, 0x48, 0x83, 0xEC, 0x30, 0x4C, 0x8B, 0x3D };
    static const uint8_t B[16] = { 0x48, 0x89, 0x4C, 0x24, 0x08, 0x56, 0x57, 0x41, 0x56, 0x48, 0x83, 0xEC, 0x20, 0x48, 0x8B, 0x3D };
    g_ck_mgr = NULL; g_ck_have = 0;
    __try {
        if (memcmp(sv, A, 17) || memcmp(ld, B, 16)) return 0;
        const uint8_t *a = sv + 21 + *(const int32_t *)(sv + 17), *b = ld + 20 + *(const int32_t *)(ld + 16);
        if (a != b) return 0;
        g_ck_save = (CkFn)(uintptr_t)sv; g_ck_load = (CkFn)(uintptr_t)ld; g_ck_mgr = (uint8_t **)a;
    } __except (EXCEPTION_EXECUTE_HANDLER) { g_ck_mgr = NULL; return 0; }
    return 1;
}
static void ck_view(const uint8_t *m, CkView *v) {
    const uint8_t *l = *(uint8_t **)(m + 0x90);
    memset(v, 0, sizeof(*v));
    v->extra = *(void **)(m + 0xA0);
    for (int i = 0; i < 15; i++) {
        const uint8_t *o = *(uint8_t **)(l + 0x270 + 8 * i);
        if (!o) continue;
        v->kind[i] = *(void **)o;
        memcpy(v->at[i], o + 0x50, 8); memcpy(v->at[i] + 2, o + 0x60, 12); memcpy(v->at[i] + 5, o + 0x70, 4);
    }
}
static int ck_same(const CkView *a, const CkView *b) {
    if (memcmp(a->kind, b->kind, sizeof(a->kind)) || a->extra != b->extra) return 0;
    for (int i = 0; i < 15; i++) for (int k = 0; k < 6; k++) {
        float d = a->at[i][k] - b->at[i][k];
        if (!(d <= CK_CUT && d >= -CK_CUT)) return 0;                 /* also for NaN */
    }
    return 1;
}
static void ck_call(CkFn f, uint8_t *m) {
    uint8_t *exe = CK_EXE();
    CkRange r[2] = { { *(uint8_t **)(exe + RVA_PLAYER0), PLAYER_SIZE }, { *(uint8_t **)(exe + RVA_PLAYER1), PLAYER_SIZE } };
    CkTable t = { r, r + 2, r + 2 };
    f(m, &g_ck_s, &t);
}
static void ck_drop(void) { g_ck_have = 0; }
static void ck_take(void) {                    /* before a snapshot is loaded */
    ck_drop();
    if (!g_ck_mgr) return;
    __try {
        uint8_t *m = *g_ck_mgr;
        if (!m || !*(void **)(m + 8)) return;
        ck_view(m, &g_ck_v);
        g_ck_s.vt = g_stream_vt; g_ck_s.wpos = g_ck_s.rpos = 0;
        ck_call(g_ck_save, m);
        g_ck_from = m; g_ck_have = 1;
    } __except (EXCEPTION_EXECUTE_HANDLER) { g_ck_mgr = NULL; }
}
static void ck_put(void) {                     /* after the replayed steps, before the newest one */
    if (!g_ck_have) return;
    ck_drop();
    __try {
        CkView now; uint8_t *m = *g_ck_mgr;
        if (m != g_ck_from) return;
        ck_view(m, &now);
        if (!ck_same(&g_ck_v, &now)) return;
        g_ck_s.rpos = 0;
        InterlockedExchange(&g_ev_loading, 1);
        ck_call(g_ck_load, m);
    } __except (EXCEPTION_EXECUTE_HANDLER) { g_ck_mgr = NULL; }
    InterlockedExchange(&g_ev_loading, 0);
}
