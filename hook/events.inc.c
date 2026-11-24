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

/* thunk i (64 bytes):
 *   push rax
 *   mov rax, &g_ev_count[i]        48 B8 imm64
 *   lock inc qword [rax]           F0 48 FF 00
 *   mov eax, [&g_ev_mute]          (via rax) 48 B8 imm64 ; 8B 00
 *   test eax, eax ; jz call        85 C0 ; 74 xx
 *   mov rax, &mask ; mov eax,[rax] ; bt eax, bit ; jnc call ; pop rax ; ret     (muted)
 * call: pop rax ; jmp [rip+0] ; dq original
 */
static int ev_build_thunk(uint8_t *t, int i) {
    uint8_t *p = t;
    *p++ = 0x50;                                                        /* push rax */
    *p++ = 0x48; *p++ = 0xB8; *(uint64_t *)p = (uint64_t)&g_ev_count[i]; p += 8;
    *p++ = 0xF0; *p++ = 0x48; *p++ = 0xFF; *p++ = 0x00;                 /* lock inc qword [rax] */
    *p++ = 0x48; *p++ = 0xB8; *(uint64_t *)p = (uint64_t)&g_ev_mute; p += 8;
    *p++ = 0x8B; *p++ = 0x00;                                           /* mov eax,[rax] */
    *p++ = 0x85; *p++ = 0xC0;                                           /* test eax,eax */
    uint8_t *jz = p; *p++ = 0x74; *p++ = 0x00;                          /* jz call */
    *p++ = 0x48; *p++ = 0xB8; *(uint64_t *)p = (uint64_t)(i < 32 ? &g_ev_mute_mask_lo : &g_ev_mute_mask_hi); p += 8;
    *p++ = 0x8B; *p++ = 0x00;                                           /* mov eax,[rax] */
    *p++ = 0x0F; *p++ = 0xBA; *p++ = 0xE0; *p++ = (uint8_t)(i & 31);   /* bt eax, i */
    uint8_t *jnc = p; *p++ = 0x73; *p++ = 0x00;                         /* jnc call */
    *p++ = 0x58; *p++ = 0xC3;                                           /* pop rax ; ret  (muted: skip the event) */
    uint8_t *call = p;
    jz[1] = (uint8_t)(call - (jz + 2)); jnc[1] = (uint8_t)(call - (jnc + 2));
    *p++ = 0x58;                                                        /* pop rax */
    abs_jmp(p, g_ev_orig[i]); p += 14;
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
    g_ev_thunks = VirtualAlloc(NULL, EV_SLOTS * 96, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!g_ev_thunks) return;
    void *nvt[EV_SLOTS];
    nvt[0] = vt[0];
    for (int i = 1; i < EV_SLOTS; i++) {
        g_ev_orig[i] = vt[i];
        ev_build_thunk(g_ev_thunks + i * 96, i);
        nvt[i] = g_ev_thunks + i * 96;
    }
    FlushInstructionCache(GetCurrentProcess(), g_ev_thunks, EV_SLOTS * 96);
    DWORD old;
    if (!VirtualProtect(vt, sizeof(nvt), PAGE_READWRITE, &old)) { hlog("events: cannot unprotect the vtable"); return; }
    for (int i = 1; i < EV_SLOTS; i++) InterlockedExchangePointer(&vt[i], nvt[i]);
    VirtualProtect(vt, sizeof(nvt), old, &old);
    InterlockedExchange(&g_ev_on, 1);
    hlog("events: listener vtable %p instrumented (%d slots)", (void *)vt, EV_SLOTS - 1);
}

static void ev_snapshot(LONG64 *dst) { for (int i = 0; i < EV_SLOTS; i++) dst[i] = g_ev_count[i]; }
