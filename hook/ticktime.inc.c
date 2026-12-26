/* ticktime.inc.c - times the battle tick (exe+0x3FE520, one argument: the ALuxBattleManager), #included by sc6hook.c.
 *
 * Prologue (18 bytes, verified at install): 4C 8B DC  mov r11,rsp | 53 push rbx | 48 81 EC E0 00 00 00 sub rsp,0xE0 |
 * 48 8B 05 <disp32>  mov rax,[rip+disp] (stack cookie). The trampoline replays the first 11 bytes, loads the cookie
 * from its absolute address (48 A1 imm64 = mov rax,[moffs64]) and jumps back to +18.
 * Each call records steps (ScBattleFrame +0x1490 delta) and wall time. Read by the lab (rbresim measurements).
 */
#define RVA_BATTLE_TICK 0x3FE520
static const uint8_t TICK_PRO[14] = { 0x4C, 0x8B, 0xDC, 0x53, 0x48, 0x81, 0xEC, 0xE0, 0x00, 0x00, 0x00, 0x48, 0x8B, 0x05 };
typedef uint64_t (*TickFn)(void *mgr);
static TickFn g_tick_tramp;
static volatile LONG g_tick_on;
static int32_t g_tick_last_steps;
static double g_tick_last_us;
static double g_tick1_sum, g_tick1_max;      /* ticks that ran exactly one sim step */
static int g_tick1_n;

/* Split re-sim (rbsplit=1): when the lab has rewound InputTime, run the catch-up as one-step ticks, exactly like
 * normal play, instead of one tick with N steps. The tick computes steps = InputLog.GameTime(+0x3A4) - InputTime, so
 * GameTime is lowered to InputTime+1, +2, ... for each inner call and restored before the final (normal) call. */
static volatile LONG g_tick_split_pending;
static int g_tick_split_calls;

static uint64_t tick_hook(void *mgr) {
    int32_t f0 = 0, f1 = 0;
    {   /* the tick's argument is the battle manager and +0x478 its input log: a second game instance (no battle file of
         * its own) takes the addresses from here; instance 0 logs whether they agree with the battle file */
        static void *seen;
        if (mgr != seen) {
            seen = mgr;
            uint8_t *lg = NULL;
            __try { lg = *(uint8_t **)((uint8_t *)mgr + 0x478); } __except (EXCEPTION_EXECUTE_HANDLER) { lg = NULL; }
            if ((g_inst > 0 || g_two_inst) && lg) {
                InterlockedExchange64(&g_manager, (LONG64)(uintptr_t)mgr);
                InterlockedExchange64(&g_inputlog, (LONG64)(uintptr_t)lg);
                hlog("battle: input log %p", (void *)lg);
                hlog("battle: manager %p (from the battle tick)", mgr);
                if (g_mode == MODE_GGPO) InterlockedExchange(&g_gg_open_req, 1);
            } else hlog("battle tick: manager %p, +0x478 = %p (battle file: input log %p)", mgr, (void *)lg, (void *)(uintptr_t)g_inputlog);
        }
    }
    fi_before_battle_tick(mgr);                                             /* frame interpolation (interp.inc.c) */
    if (g_pf_on) {                                                          /* the performance panel (perf.inc.c): reads only */
        uint8_t *lg = NULL;
        __try { lg = *(uint8_t **)((uint8_t *)mgr + 0x478); } __except (EXCEPTION_EXECUTE_HANDLER) { lg = NULL; }
        /* the wait: only for the battle the mod knows, and not for a replay or a watched match, where nobody here plays */
        pf_battle_tick(fi_qpc(), g_fi_in_tick, g_mode != MODE_REPLAY && lg == (uint8_t *)(uintptr_t)g_inputlog ? lg : NULL, pf_extra());
    }
    __try { f0 = *(int32_t *)((uint8_t *)mgr + 0x1490); } __except (EXCEPTION_EXECUTE_HANDLER) { f0 = 0; }
    LARGE_INTEGER a, b, fq;
    QueryPerformanceCounter(&a);
    g_tick_split_calls = 0;
    int moved = 0;
    if (InterlockedExchange(&g_tick_split_pending, 0)) {
        __try {
            uint8_t *lg = *(uint8_t **)((uint8_t *)mgr + 0x478);
            int32_t G = *(int32_t *)(lg + 0x3A4), I = *(int32_t *)((uint8_t *)mgr + 0x148C);
            int32_t R = *(int32_t *)(lg + 0x3A0);
            InterlockedIncrement(&g_ev_epoch);                              /* a new re-sim pass for the ledger */
            if (g_rb_mute_resim || g_ev_dedupe) InterlockedExchange(&g_ev_mute, 1);   /* replayed steps */
            for (int32_t t = I + 1; t < G; t++) {
                *(int32_t *)(lg + 0x3A4) = t;
                g_tick_tramp(mgr);
                g_tick_split_calls++;
                /* The game ran its KO -> next-round transition inside this step: it set the new round and reset
                 * GameTime. Stop here and keep its values; writing the old round's GameTime back started the next
                 * round with the old clock and fast-simulated that many steps of it (live 100 ms test, 2026-12-09). */
                if (*(int32_t *)(lg + 0x3A0) != R || *(int32_t *)(lg + 0x3A4) != t) { moved = 1; break; }
                gg_after_inner_step(mgr);                                   /* GGPO: fill the re-simulated frame's slot */
            }
            InterlockedExchange(&g_ev_mute, 0);                             /* the real (newest) step runs normally */
            if (moved) ck_drop(); else ck_put();                            /* a new round: its own camera */
            if (!moved) *(int32_t *)(lg + 0x3A4) = G;
            else hlog("re-sim: the game changed round during the re-sim (round %d -> %d, GameTime %d) - kept its values", R, *(int32_t *)(lg + 0x3A0), *(int32_t *)(lg + 0x3A4));
        } __except (EXCEPTION_EXECUTE_HANDLER) { g_tick_split_calls = -1; }
    }
    uint64_t r = g_tick_tramp(mgr);
    QueryPerformanceCounter(&b);
    QueryPerformanceFrequency(&fq);
    __try { f1 = *(int32_t *)((uint8_t *)mgr + 0x1490); } __except (EXCEPTION_EXECUTE_HANDLER) { f1 = f0; }
    double us = (double)(b.QuadPart - a.QuadPart) * 1e6 / (double)fq.QuadPart;
    g_tick_last_steps = f1 - f0;
    g_tick_last_us = us;
    if (f1 - f0 == 1) { g_tick1_sum += us; g_tick1_n++; if (us > g_tick1_max) g_tick1_max = us; }
    gg_after_tick(g_tick_split_calls, us);
    g_fi_step_us = us; fi_after_battle_tick(mgr, f1 - f0);
    return r;
}

static uint8_t *g_tick_override;      /* stand-in tests: tick=<addr> in sc6hook_cfg.txt */
static void tick_init(void) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    uint8_t *t = g_tick_override ? g_tick_override : exe + RVA_BATTLE_TICK;
    int match = 0;
    __try {
        IMAGE_NT_HEADERS64 *nt = (IMAGE_NT_HEADERS64 *)(exe + ((IMAGE_DOS_HEADER *)exe)->e_lfanew);
        match = (g_tick_override || nt->OptionalHeader.SizeOfImage > RVA_BATTLE_TICK + 32) && memcmp(t, TICK_PRO, sizeof(TICK_PRO)) == 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) { match = 0; }
    if (!match) { hlog("ticktime: battle tick prologue not found; not timing ticks"); return; }
    int32_t disp = *(int32_t *)(t + 14);
    uint8_t *cookie = t + 18 + disp;
    uint8_t *tr = VirtualAlloc(NULL, 64, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!tr) return;
    memcpy(tr, t, 11);                                   /* mov r11,rsp ; push rbx ; sub rsp,0xE0 */
    tr[11] = 0x48; tr[12] = 0xA1; *(uint64_t *)(tr + 13) = (uint64_t)cookie;   /* mov rax,[cookie] */
    abs_jmp(tr + 21, t + 18);
    FlushInstructionCache(GetCurrentProcess(), tr, 64);
    g_tick_tramp = (TickFn)tr;
    uint8_t patch[18];
    abs_jmp(patch, (void *)tick_hook);
    patch[14] = patch[15] = patch[16] = patch[17] = 0x90;
    if (!write_code(t, patch, sizeof(patch))) { hlog("ticktime: could not patch the battle tick"); return; }
    InterlockedExchange(&g_tick_on, 1);
    hlog("ticktime: battle tick %p hooked (trampoline %p, cookie %p)", (void *)t, (void *)tr, (void *)cookie);
}
