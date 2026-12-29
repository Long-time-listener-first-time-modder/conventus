/* SPDX-License-Identifier: MIT */
/* events.inc.c - battle event listener instrumentation, #included by sc6hook.c (after ticktime.inc.c).
 *
 * The Sc battle engine reports events to the UE side through a scbattle::EventListenerBase subobject (base vtable
 * exe+0x3E853C8: 38 empty methods). The UE implementation's listener vtable is at rva 0x337C4F8: slot 0 = deleting
 * destructor thunk (exe+0x91315C, object 0x12A0 bytes, listener at +0x28), slots 1..38 = exe+0x3FFE20..0x400C00.
 * We wrap slots 1..38 with tiny counting thunks (vtable data patch, no code patch). Optionally a slot can be muted:
 * its thunk returns immediately while g_ev_mute is set (used to skip sound/effect events during re-simulation).
 */
#define RVA_LISTENER_VT 0x337C4F8
#ifndef EV_SLOTS
#define EV_SLOTS 39
#endif
static const uint32_t EV_EXPECT0 = 0x91315C;
static volatile LONG64 g_ev_count[EV_SLOTS];          /* also tentatively declared in rblab.inc.c */
static volatile LONG g_ev_on, g_ev_mute;
static volatile LONG g_ev_mute_mask_lo, g_ev_mute_mask_hi;   /* slots 0..31 / 32..63 muted while g_ev_mute */
static uint8_t *g_ev_thunks;
static void *g_ev_orig[EV_SLOTS];

/* Event log (rbevlog=1): every listener call with the battle frame and the first 0x30 bytes of its parameter block. */
#define EV_LOG_MAX 65536
typedef struct { int32_t round, gt; uint8_t slot, muted, pad[2]; uint8_t p[0x30]; } EvRec;
static EvRec *g_ev_log;
static volatile LONG g_ev_log_n, g_ev_log_on;
static void *volatile g_ev_self;

/* De-duplication ledger (rbdedupe=1). While re-simulating (g_ev_mute set by the tick hook on replayed steps):
 * presentation slots (the mute mask) are skipped; every other slot is delivered only if this (round, ScBattleFrame,
 * slot, n-th occurrence) was not delivered before; new ones are delivered and recorded. Normal play records everything.
 * ScBattleFrame (manager +0x1490) is rewound with the tick block on a rollback, so replayed steps reuse their numbers. */
#define LEDGER_N 1024
typedef struct { int32_t round, frame; uint32_t epoch; uint8_t delivered[EV_SLOTS], seen[EV_SLOTS]; } LedgerRow;
static LedgerRow g_ledger[LEDGER_N];
static volatile LONG g_ev_dedupe, g_ev_epoch;          /* also tentatively declared in rblab.inc.c */
static volatile LONG g_ev_ko;                          /* also tentatively declared in ggposess.inc.c */
static volatile LONG g_dd_dup, g_dd_new, g_dd_muted, g_ev_loading;

static LedgerRow *ledger_row(int32_t rd, int32_t fr, int replay) {
    LedgerRow *r = &g_ledger[(uint32_t)fr % LEDGER_N];
    if (r->frame != fr || r->round != rd) {        /* new frame (or a stale ring slot) */
        memset(r, 0, sizeof(*r)); r->round = rd; r->frame = fr; r->epoch = (uint32_t)g_ev_epoch;
    }
    if (replay && r->epoch != (uint32_t)g_ev_epoch) { memset(r->seen, 0, sizeof(r->seen)); r->epoch = (uint32_t)g_ev_epoch; }
    return r;
}

/* After a re-sim of frames [f0, f1): events recorded for those frames that the re-sim did not produce again. */
static int ledger_cancelled(int32_t rd, int32_t f0, int32_t f1, char *buf, size_t cap) {
    int total = 0; size_t n = 0; buf[0] = 0;
    for (int32_t f = f0; f < f1; f++) {
        LedgerRow *r = &g_ledger[(uint32_t)f % LEDGER_N];
        if (r->frame != f || r->round != rd) continue;
        int fresh = r->epoch == (uint32_t)g_ev_epoch;       /* rows the re-sim never touched: nothing seen again */
        for (int i = 1; i < EV_SLOTS; i++) {
            int presentation = (i < 32 ? g_ev_mute_mask_lo >> i : g_ev_mute_mask_hi >> (i - 32)) & 1;
            int seen = fresh ? r->seen[i] : 0;
            if (presentation || seen >= r->delivered[i]) continue;
            total += r->delivered[i] - seen;
            if (n + 24 < cap) n += (size_t)sprintf(buf + n, " f%d:s%d", f, i);
        }
    }
    return total;
}

/* Called by every slot thunk: count, optionally log, decide whether to skip the original. */
static int ev_hook(int i, const uint8_t *p, void *self) {
    InterlockedIncrement64(&g_ev_count[i]);
    g_ev_self = self;
    if (i == 11) {   /* battle phase change, first int = the new BattleMode; 3 = GAMESET (KO / time over): GGPO stops
                      * re-simulating the round's tail. (Slot 13 fires only at the next-round change, too late.) */
        int32_t ph = -1;
        __try { ph = *(const int32_t *)p; } __except (EXCEPTION_EXECUTE_HANDLER) { ph = -1; }
        if (ph == 3) InterlockedExchange(&g_ev_ko, 1);
    }
    int presentation = (i < 32 ? g_ev_mute_mask_lo >> i : g_ev_mute_mask_hi >> (i - 32)) & 1;
    int mute = g_ev_mute && presentation;
    if (g_ev_dedupe && !g_ev_loading) {     /* events raised by BattleDeserialize itself are delivered, not ledgered */
        uint8_t *m = (uint8_t *)(uintptr_t)g_manager;
        int32_t rd = -1, fr = -1;
        __try { if (m) { rd = *(int32_t *)(m + 0x1488); fr = *(int32_t *)(m + 0x1490); } } __except (EXCEPTION_EXECUTE_HANDLER) { m = NULL; }
        if (m) {
            LedgerRow *r = ledger_row(rd, fr, g_ev_mute);
            if (!g_ev_mute) { if (r->delivered[i] < 255) r->delivered[i]++; }
            else if (presentation) { InterlockedIncrement(&g_dd_muted); mute = 1; }
            else {
                if (r->seen[i] < 255) r->seen[i]++;
                if (r->seen[i] <= r->delivered[i]) { mute = 1; InterlockedIncrement(&g_dd_dup); }          /* already delivered */
                else { mute = 0; if (r->delivered[i] < 255) r->delivered[i]++; InterlockedIncrement(&g_dd_new); }
            }
        }
    }
    if (g_ev_log_on && g_ev_log) {
        LONG n = InterlockedIncrement(&g_ev_log_n) - 1;
        if (n < EV_LOG_MAX) {
            EvRec *r = &g_ev_log[n];
            int32_t rd = -1, gt = -1;
            uint8_t *il = (uint8_t *)(uintptr_t)g_inputlog;
            __try { if (il) { rd = *(int32_t *)(il + 0x3A0); gt = *(int32_t *)(il + 0x3A4); } } __except (EXCEPTION_EXECUTE_HANDLER) { rd = gt = -1; }
            r->round = rd; r->gt = gt; r->slot = (uint8_t)i; r->muted = (uint8_t)mute;
            __try { memcpy(r->p, p, sizeof(r->p)); } __except (EXCEPTION_EXECUTE_HANDLER) { memset(r->p, 0xEE, sizeof(r->p)); }
        }
    }
    return mute;
}

/* Thunk i: save rax/rcx/rdx/r8/r9 and xmm0-3, call ev_hook(i, rdx, rcx), restore, then jump to the original or return.
 *   50 51 52 41 50 41 51            push rax, rcx, rdx, r8, r9        (rsp now 16-aligned)
 *   48 83 EC 60                     sub rsp, 0x60
 *   F3 0F 7F 44 24 20 / 30 / 40 / 50   movdqu [rsp+0x20..0x50], xmm0..xmm3
 *   49 89 C8                        mov r8, rcx      (self)
 *   B9 imm32                        mov ecx, i       (rdx = parameter block, untouched)
 *   48 B8 imm64 ; FF D0             mov rax, ev_hook ; call rax
 *   41 89 C2                        mov r10d, eax
 *   F3 0F 6F 44 24 20 / ...         movdqu xmm0..xmm3, [rsp+0x20..0x50]
 *   48 83 C4 60                     add rsp, 0x60
 *   41 59 41 58 5A 59 58            pop r9, r8, rdx, rcx, rax
 *   45 85 D2 ; 75 0E                test r10d,r10d ; jnz skip
 *   FF 25 00000000 imm64            jmp original
 *   skip: C3                        ret
 */
static int ev_build_thunk(uint8_t *t, int i) {
    uint8_t *p = t;
    static const uint8_t pre[] = { 0x50, 0x51, 0x52, 0x41, 0x50, 0x41, 0x51, 0x48, 0x83, 0xEC, 0x60,
        0xF3, 0x0F, 0x7F, 0x44, 0x24, 0x20, 0xF3, 0x0F, 0x7F, 0x4C, 0x24, 0x30,
        0xF3, 0x0F, 0x7F, 0x54, 0x24, 0x40, 0xF3, 0x0F, 0x7F, 0x5C, 0x24, 0x50,
        0x49, 0x89, 0xC8 };
    memcpy(p, pre, sizeof(pre)); p += sizeof(pre);
    *p++ = 0xB9; *(uint32_t *)p = (uint32_t)i; p += 4;
    *p++ = 0x48; *p++ = 0xB8; *(uint64_t *)p = (uint64_t)(uintptr_t)ev_hook; p += 8;
    *p++ = 0xFF; *p++ = 0xD0;
    static const uint8_t post[] = { 0x41, 0x89, 0xC2,
        0xF3, 0x0F, 0x6F, 0x44, 0x24, 0x20, 0xF3, 0x0F, 0x6F, 0x4C, 0x24, 0x30,
        0xF3, 0x0F, 0x6F, 0x54, 0x24, 0x40, 0xF3, 0x0F, 0x6F, 0x5C, 0x24, 0x50,
        0x48, 0x83, 0xC4, 0x60, 0x41, 0x59, 0x41, 0x58, 0x5A, 0x59, 0x58,
        0x45, 0x85, 0xD2, 0x75, 0x0E };
    memcpy(p, post, sizeof(post)); p += sizeof(post);
    abs_jmp(p, g_ev_orig[i]); p += 14;
    *p++ = 0xC3;
    return (int)(p - t);
}

static void ev_init(void) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    void **vt = (void **)(exe + RVA_LISTENER_VT);
    int ok = 0;
    __try {
        IMAGE_NT_HEADERS64 *nt = (IMAGE_NT_HEADERS64 *)(exe + ((IMAGE_DOS_HEADER *)exe)->e_lfanew);
        ok = nt->OptionalHeader.SizeOfImage > RVA_LISTENER_VT + 8 * EV_SLOTS && (uint8_t *)vt[0] == exe + EV_EXPECT0;
        for (int i = 1; ok && i < EV_SLOTS; i++) {
            uint32_t r = (uint32_t)((uint8_t *)vt[i] - exe);
            if (r < 0x3FF000 || r > 0x401000) ok = 0;
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { ok = 0; }
    if (!ok) { hlog("events: listener vtable not found; no event counting"); return; }
    g_ev_thunks = VirtualAlloc(NULL, EV_SLOTS * 160, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!g_ev_thunks) return;
    void *nvt[EV_SLOTS];
    nvt[0] = vt[0];
    for (int i = 1; i < EV_SLOTS; i++) {
        g_ev_orig[i] = vt[i];
        ev_build_thunk(g_ev_thunks + i * 160, i);
        nvt[i] = g_ev_thunks + i * 160;
    }
    FlushInstructionCache(GetCurrentProcess(), g_ev_thunks, EV_SLOTS * 160);
    DWORD old;
    if (!VirtualProtect(vt, sizeof(nvt), PAGE_READWRITE, &old)) { hlog("events: cannot unprotect the vtable"); return; }
    for (int i = 1; i < EV_SLOTS; i++) InterlockedExchangePointer(&vt[i], nvt[i]);
    VirtualProtect(vt, sizeof(nvt), old, &old);
    g_ev_log = VirtualAlloc(NULL, EV_LOG_MAX * sizeof(EvRec), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    InterlockedExchange(&g_ev_on, 1);
    hlog("events: listener vtable %p instrumented (%d slots)", (void *)vt, EV_SLOTS - 1);
}

static void ev_snapshot(LONG64 *dst) { for (int i = 0; i < EV_SLOTS; i++) dst[i] = g_ev_count[i]; }

static void rb_ev_dump(void) {
    wchar_t path[MAX_PATH]; swprintf(path, MAX_PATH, L"%ls\\sc6hook_events.bin", g_dir);
    FILE *f = _wfopen(path, L"wb");
    LONG n = g_ev_log_n < EV_LOG_MAX ? g_ev_log_n : EV_LOG_MAX;
    if (f && g_ev_log) { fwrite(g_ev_log, sizeof(EvRec), (size_t)n, f); fclose(f); }
    rbout("events: dumped %ld listener events (%ld total) to sc6hook_events.bin (record %u bytes)", n, g_ev_log_n, (unsigned)sizeof(EvRec));
}
