/* SPDX-License-Identifier: MIT */
/* direct.inc.c - start a Versus battle without the menus (#included by sc6hook.c).
 *
 * The Versus menus drive the game's ULuxUIBattleLauncher: Setup(<UI data object from JSON>), SetBGM, versus type,
 * rounds, time, Start (recorded 2026-11-24, MODLOG "Direct match research"). Calling Setup from UE4SS Lua crashed
 * (the FUIDataObject, an opaque shared-pointer struct, does not survive Lua marshalling), so the mod's Lua only
 * collects objects / UFunctions / parameter offsets into sc6hook_direct_call.txt and calls sc6hook_direct() on the
 * game thread; this file makes the calls natively through UObject::ProcessEvent with parameter buffers in native
 * memory. The setup JSON is <mod>\direct_versus.json.
 */
#define RVA_PROCESS_EVENT 0xF71540          /* UE4SS.log "ProcessEvent address" = exe + 0xF71540 (build 7575299) */
typedef void (*ProcessEventFn)(void *obj, void *fn, void *parms);

typedef struct { char key[16]; uint64_t addr; char props[480]; } DirectFn;
static int direct_delegate(uint8_t *dst, uint8_t *obj, const wchar_t *fn);
static void direct_state(const char *st) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_direct_state.txt", g_dir);
    FILE *f = _wfopen(p, L"w"); if (f) { fputs(st, f); fclose(f); }
}
static int direct_filter(EXCEPTION_POINTERS *ep);
static char g_dfault[400];
static DirectFn g_dfn[12];
static int g_ndfn;
static uint64_t g_dlib, g_dla, g_dmgr;
static wchar_t g_dtag[32] = L"versus";

static DirectFn *dfn(const char *key) { for (int i = 0; i < g_ndfn; i++) if (!strcmp(g_dfn[i].key, key)) return &g_dfn[i]; return NULL; }
/* offset of parameter `name` (props "Name=off:size,...") or -1; *size gets its size */
static int dprop(DirectFn *f, const char *name, int *size) {
    if (!f) return -1;
    size_t n = strlen(name);
    for (const char *p = f->props; (p = strstr(p, name)); p += n) {
        if ((p == f->props || p[-1] == ',') && p[n] == '=') {
            int o = -1, s = 0; sscanf(p + n + 1, "%d:%d", &o, &s);
            if (!s) {   /* UE4SS Lua gives no property size: fixed by the declared types (SDK dump) */
                s = (!strcmp(name, "JsonStringToParse") || !strcmp(name, "InTransitionTag")) ? 16 : !strcmp(name, "InInheritedData") ? 0x18
                  : !strcmp(name, "InChangeSceneParam") ? 0x10 : (!strcmp(name, "ReturnValue") || !strcmp(name, "InBattleSetting")) ? 0x18
                  : (!strcmp(name, "InBgmID") || !strcmp(name, "InBattleRounds")) ? 4 : 1;
            }
            if (size) *size = s;
            return o;
        }
    }
    return -1;
}
static int dsize(DirectFn *f) {                     /* parameter buffer size = end of the last parameter */
    int mx = 0; if (!f) return 0;
    for (const char *p = f->props; *p; ) {
        const char *eq = strchr(p, '='); if (!eq) break;
        int o = 0, s = 0; sscanf(eq + 1, "%d:%d", &o, &s); if (o + s > mx) mx = o + s;
        const char *c = strchr(eq, ','); if (!c) break; p = c + 1;
    }
    return mx;
}

static int direct_read(void) {
    wchar_t path[MAX_PATH]; swprintf(path, MAX_PATH, L"%ls\\sc6hook_direct_call.txt", g_dir);
    FILE *f = _wfopen(path, L"r"); if (!f) return 0;
    char line[600]; g_ndfn = 0; g_dlib = g_dla = g_dmgr = 0;
    while (fgets(line, sizeof(line), f)) {
        char kind[8], key[16]; unsigned long long a = 0; char props[480] = "";
        int k = sscanf(line, "%7s %15s %llx %479s", kind, key, &a, props);
        if (k >= 2 && !strcmp(kind, "tag")) { MultiByteToWideChar(CP_UTF8, 0, key, -1, g_dtag, 32); continue; }
        if (k < 3) continue;
        if (!strcmp(kind, "tag")) { MultiByteToWideChar(CP_UTF8, 0, key, -1, g_dtag, 32); continue; }
        if (!strcmp(kind, "obj")) { if (!strcmp(key, "lib")) g_dlib = a; else if (!strcmp(key, "la")) g_dla = a; else if (!strcmp(key, "mgr")) g_dmgr = a; }
        else if (!strcmp(kind, "fn") && g_ndfn < 12) {
            DirectFn *d = &g_dfn[g_ndfn++]; strcpy(d->key, key); d->addr = a; strcpy(d->props, k >= 4 ? props : "");
        }
    }
    fclose(f);
    return g_dlib && g_dla && dfn("parse") && dfn("setup") && dfn("start");
}

/* Called by the mod's Lua on the game thread (package.loadlib(dll, "sc6hook_direct")()), on the main menu. */
__declspec(dllexport) int sc6hook_direct(void *L) {
    (void)L;
    if (!direct_read()) { hlog("direct: sc6hook_direct_call.txt incomplete"); return 0; }
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    ProcessEventFn pe = (ProcessEventFn)(exe + RVA_PROCESS_EVENT);
    wchar_t jp[MAX_PATH]; swprintf(jp, MAX_PATH, L"%ls\\direct_versus.json", g_dir);
    FILE *jf = _wfopen(jp, L"rb"); if (!jf) { hlog("direct: direct_versus.json missing"); return 0; }
    static char js[65536]; size_t jn = fread(js, 1, sizeof(js) - 1, jf); fclose(jf); js[jn] = 0;
    int wn = MultiByteToWideChar(CP_UTF8, 0, js, -1, NULL, 0);
    wchar_t *wjs = VirtualAlloc(NULL, (size_t)wn * 2 + 16, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);   /* never freed: */
    if (!wjs) return 0;                                                                                  /* params may alias it */
    MultiByteToWideChar(CP_UTF8, 0, js, -1, wjs, wn);
    /* parameter buffers are deliberately leaked: they hold the UI data object's shared reference */
    uint8_t *pb = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!pb) return 0;
    DirectFn *fp = dfn("parse"), *fs = dfn("setup");
    int os, ss, orr, rs, oa, as;
    os = dprop(fp, "JsonStringToParse", &ss); orr = dprop(fp, "ReturnValue", &rs); oa = dprop(fs, "InBattleSetting", &as);
    hlog("direct: ProcessEvent %p lib %llx launcher %llx; Parse(json@%d, ret@%d size %d) Setup(arg@%d size %d); %zu bytes JSON",
         (void *)pe, (unsigned long long)g_dlib, (unsigned long long)g_dla, os, orr, rs, oa, as, jn);
    if (os < 0 || orr < 0 || oa < 0 || rs != as || rs > 64) { hlog("direct: unexpected parameter layout - not calling"); return 0; }
    {   /* Start queues load jobs on the launcher (count +0x178) and a stage preload on the UI load manager
         * (flowMgr+0xD0 -> +0x98, busy flag +0x198); start only when both are idle and L is not a class default object */
        uint8_t *L8 = (uint8_t *)(uintptr_t)g_dla, *lm = NULL; int32_t jobs = -1; uint8_t busy = 0xFF; uint32_t flags = 0;
        __try {
            flags = *(uint32_t *)(L8 + 8); jobs = *(int32_t *)(L8 + 0x178);
            uint8_t *tm = *(uint8_t **)((uint8_t *)(uintptr_t)g_dmgr + 0xD0); lm = tm ? *(uint8_t **)(tm + 0x98) : NULL;
            busy = lm ? *(lm + 0x198) : 0;
        } __except (EXCEPTION_EXECUTE_HANDLER) {}
        static int waits;
        if ((flags & 0x10) || jobs != 0 || busy) {
            if (waits++ % 10 == 0) hlog("direct: launcher not ready (flags %08x, jobs %d, preload busy %u)", flags, jobs, busy);
            direct_state("wait"); return 0;
        }
        hlog("direct: launcher ready after %d wait(s) (flags %08x, load manager %p)", waits, flags, lm);
    }
    __try {
        uint8_t *parse = pb, *setup = pb + 512, *smallp = pb + 1024;
        *(wchar_t **)(parse + os) = wjs; *(int32_t *)(parse + os + 8) = wn; *(int32_t *)(parse + os + 12) = wn;   /* FString */
        pe((void *)(uintptr_t)g_dlib, (void *)(uintptr_t)fp->addr, parse);
        hlog("direct: Parse done (data object %016llx %016llx)", *(unsigned long long *)(parse + orr), *(unsigned long long *)(parse + orr + 8));
        memcpy(setup + oa, parse + orr, (size_t)rs);
        pe((void *)(uintptr_t)g_dla, (void *)(uintptr_t)fs->addr, setup);
        hlog("direct: Setup done");
        /* Versus: 3 rounds of 60 s (the game's default round time). Training (launcher Practice, setup JSON with
         * BATTLE_RULE_BATTLETYPE_TRAINING): what the game's own Training select calls after Setup (recorded
         * 2026-12-03): versus type 1, rounds 0, time 0 */
        int training = strstr(js, "BATTLE_RULE_BATTLETYPE_TRAINING") != NULL;
        /* a test bot (bridge cpubot.js): the game's CPU plays one side. ELuxUIBattleVersusType PvP 0, PvC 1, CvP 2 */
        int cpu = strstr(js, "\"PvC\"") ? 1 : strstr(js, "\"CvP\"") ? 2 : 0;
        struct { const char *key, *param; int32_t value; } sets[] = {
            { "bgm", "InBgmID", -1 }, { "vtype", "InVersusType", training ? 1 : cpu }, { "rounds", "InBattleRounds", training ? 0 : 3 },
            { "time", "InBattleTime", training ? 0 : 60 } };
        if (training) hlog("direct: Training rules (versus type 1, rounds 0, time 0)");
        if (cpu) hlog("direct: the CPU plays side %d", cpu == 1 ? 2 : 1);
        for (int i = 0; i < 4; i++) {
            DirectFn *d = dfn(sets[i].key); int sz = 0, o = dprop(d, sets[i].param, &sz);
            if (!d || o < 0) { hlog("direct: %s skipped (no %s)", sets[i].key, sets[i].param); continue; }
            memset(smallp, 0, 64);
            if (sz == 1) smallp[o] = (uint8_t)sets[i].value; else *(int32_t *)(smallp + o) = sets[i].value;
            pe((void *)(uintptr_t)g_dla, (void *)(uintptr_t)d->addr, smallp);
        }
        hlog("direct: settings done");
        /* Start(FUIBattleLauncherStartParam{OnUIBattleLauncherStartCompleted = CurrentScene.LoadedBattleResource}): the
         * Versus setup scene's own "loaded" handler, which moves versus_setup on to versus_battle (recorded 06:16) */
        DirectFn *fst = dfn("start"); int osp = dprop(fst, "InStartParam", NULL);
        uint8_t *scene = g_dmgr ? *(uint8_t **)((uint8_t *)(uintptr_t)g_dmgr + 0x150) : NULL;
        uint8_t *st = pb + 2048; memset(st, 0, 512);
        if (osp < 0 || !scene || !direct_delegate(st + osp, scene, L"LoadedBattleResource")) {
            hlog("direct: Start not called (param@%d scene %p)", osp, scene);
        } else {
            pe((void *)(uintptr_t)g_dla, (void *)(uintptr_t)fst->addr, st);
            hlog("direct: Start called with callback CurrentScene %p.LoadedBattleResource; jobs now %d", scene, *(int32_t *)((uint8_t *)(uintptr_t)g_dla + 0x178));
            direct_state("started");
        }
    } __except (direct_filter(GetExceptionInformation())) {
        hlog("direct: FAULT during the launcher calls: %s", g_dfault);
    }
    return 0;
}

/* fault details for the native calls: faulting instruction (exe- or module-relative) and key registers */
static int direct_filter(EXCEPTION_POINTERS *ep) {
    CONTEXT *c = ep->ContextRecord; uint8_t *rip = (uint8_t *)c->Rip;
    HMODULE m = NULL; wchar_t mn[MAX_PATH] = L"?";
    if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, (LPCWSTR)rip, &m))
        GetModuleFileNameW(m, mn, MAX_PATH);
    wchar_t *b = wcsrchr(mn, L'\\');
    _snprintf(g_dfault, sizeof(g_dfault) - 1, "code 0x%08lx at %ls+0x%llX (%s 0x%llX) rax=%llX rbx=%llX rcx=%llX rdx=%llX rsi=%llX rdi=%llX r8=%llX",
              ep->ExceptionRecord->ExceptionCode, b ? b + 1 : mn, (unsigned long long)(rip - (uint8_t *)m),
              ep->ExceptionRecord->ExceptionInformation[0] ? "write" : "read", (unsigned long long)ep->ExceptionRecord->ExceptionInformation[1],
              c->Rax, c->Rbx, c->Rcx, c->Rdx, c->Rsi, c->Rdi, c->R8);
    return EXCEPTION_EXECUTE_HANDLER;
}

/* FScriptDelegate (UE 4.17) = FWeakObjectPtr {int32 ObjectIndex, int32 ObjectSerialNumber} + FName {int32 index, int32
 * number}. Index: UObjectBase::InternalIndex (+0x0C). Serial: GUObjectArray item of that index; the array layout is
 * found by searching for the item whose Object field is obj (fixed array or 64K-item chunks, item stride 0x18,
 * SerialNumber at +0x10). FName: the game's FName(const TCHAR*, EFindName) constructor. Returns 0 if anything does
 * not check out (nothing is written then). */
#define RVA_GUOBJECTARRAY 0x42A1140      /* UE4SS.log "Found GUObjectArray" - exe base */
#define RVA_FNAME_CTOR    0xDF5D00       /* UE4SS.log "Found FName::FName(wchar_t*)" - exe base */
typedef void (*FNameCtorFn)(void *out, const wchar_t *name, int findType);
static int direct_delegate(uint8_t *dst, uint8_t *obj, const wchar_t *fn) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL), *ga = exe + RVA_GUOBJECTARRAY;
    int32_t idx = *(int32_t *)(obj + 0x0C);
    uint8_t *item = NULL;
    for (int off = 0; off <= 0x30 && !item; off += 8) {
        uint8_t *p = *(uint8_t **)(ga + off);
        if ((uintptr_t)p < 0x10000) continue;
        __try {
            if (*(uint8_t **)(p + (size_t)idx * 0x18) == obj) { item = p + (size_t)idx * 0x18; hlog("direct: GUObjectArray fixed items at +0x%X", off); }
        } __except (EXCEPTION_EXECUTE_HANDLER) {}
        if (item) break;
        __try {
            uint8_t *chunk = ((uint8_t **)p)[idx / 65536];
            if (chunk && *(uint8_t **)(chunk + (size_t)(idx % 65536) * 0x18) == obj) { item = chunk + (size_t)(idx % 65536) * 0x18; hlog("direct: GUObjectArray chunked items at +0x%X", off); }
        } __except (EXCEPTION_EXECUTE_HANDLER) {}
    }
    if (!item) { hlog("direct: object %p (index %d) not found in GUObjectArray", obj, idx); return 0; }
    int32_t serial = *(int32_t *)(item + 0x10);
    hlog("direct: item %p: flags %08x cluster %d serial %d (+0x14: %d)", item, *(int32_t *)(item + 8), *(int32_t *)(item + 0xC), serial, *(int32_t *)(item + 0x14));
    if (!serial) { hlog("direct: object has no weak serial yet - not binding"); return 0; }
    uint32_t name[2] = { 0, 0 };
    ((FNameCtorFn)(exe + RVA_FNAME_CTOR))(name, fn, 1 /* FNAME_Add */);
    hlog("direct: FName(%ls) = {%u, %u}", fn, name[0], name[1]);
    if (!name[0]) return 0;
    *(int32_t *)dst = idx; *(int32_t *)(dst + 4) = serial; memcpy(dst + 8, name, 8);
    return 1;
}

/* per-match state: the tag ChangeScene was last called for (each tag once per match). sc6hook_direct_reset clears it
 * and the state file, so a game that is already running takes the next match from its title / main menu. */
static wchar_t g_dcalled[32];
__declspec(dllexport) int sc6hook_direct_reset(void *L) {
    (void)L; g_dcalled[0] = 0; direct_state("idle"); hlog("direct: reset for a new match"); return 0;
}

/* Main menu -> versus_setup: UIGameFlowManager::ChangeScene("versus", Parse("{}"), {OnPreUIChangeScene = mgr.Empty}). */
__declspec(dllexport) int sc6hook_direct_scene(void *L) {
    (void)L;
    direct_read();
    DirectFn *fsc = dfn("scene");
    if (!g_dmgr || !fsc) { hlog("direct: no flow manager / ChangeScene in sc6hook_direct_call.txt"); return 0; }
    int ot = dprop(fsc, "InTransitionTag", NULL), od = dprop(fsc, "InInheritedData", NULL), oc = dprop(fsc, "InChangeSceneParam", NULL);
    DirectFn *fp = dfn("parse"); int os_ = dprop(fp, "JsonStringToParse", NULL), orr = dprop(fp, "ReturnValue", NULL);
    hlog("direct: ChangeScene params %s; tag@%d data@%d param@%d", fsc->props, ot, od, oc);
    {   /* the flow manager's "change allowed" gate (IsEnableChangeScene returns this byte; every early exit of the
         * ChangeScene implementation leaves it 0) and a current scene must be set */
        uint8_t gate = 0; void *cur = NULL;
        __try { gate = *(uint8_t *)((uint8_t *)(uintptr_t)g_dmgr + 0xFA); cur = *(void **)((uint8_t *)(uintptr_t)g_dmgr + 0x150); } __except (EXCEPTION_EXECUTE_HANDLER) {}
        static int waits; wchar_t *called = g_dcalled;
        if (!wcscmp(called, g_dtag)) return 0;
        if (!gate || !cur) { if (waits++ % 10 == 0) hlog("direct: ChangeScene gate %u, current scene %p: waiting", gate, cur); return 0; }
        hlog("direct: ChangeScene gate open after %d wait(s)", waits);
        wcscpy(called, g_dtag);
    }
    if (ot < 0 || od < 0 || oc < 0 || !fp || os_ < 0 || orr < 0) { hlog("direct: ChangeScene layout unexpected"); return 0; }
    static wchar_t tag[32], empty[] = L"{}"; wcscpy(tag, g_dtag);
    uint8_t *pb = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);   /* leaked on purpose */
    if (!pb) return 0;
    ProcessEventFn pe = (ProcessEventFn)((uint8_t *)GetModuleHandleW(NULL) + RVA_PROCESS_EVENT);
    g_dfault[0] = 0;
    __try {
        uint8_t *pp = pb + 1024;
        *(wchar_t **)(pp + os_) = empty; *(int32_t *)(pp + os_ + 8) = 3; *(int32_t *)(pp + os_ + 12) = 3;
        pe((void *)(uintptr_t)g_dlib, (void *)(uintptr_t)fp->addr, pp);
        hlog("direct: Parse(\"{}\") -> %016llx %016llx %016llx", *(unsigned long long *)(pp + orr), *(unsigned long long *)(pp + orr + 8), *(unsigned long long *)(pp + orr + 16));
        memcpy(pb + od, pp + orr, 0x18);
        { int tn = (int)wcslen(tag) + 1; *(wchar_t **)(pb + ot) = tag; *(int32_t *)(pb + ot + 8) = tn; *(int32_t *)(pb + ot + 12) = tn; }
        /* callback: what the game itself passes (recorded 11:08 by the ChangeScene recorder). The battle transition's
         * VersusBattleSetupScene_C.OnPreChangeBattleScene rewrites the transition "map" (the scene table's
         * /LuxorDeveloper/Maps/DevBattle does not exist: without it LoadMap failed and the game crashed). */
        int battle = !wcscmp(tag, L"battle");
        uint8_t *cbobj = battle ? *(uint8_t **)((uint8_t *)(uintptr_t)g_dmgr + 0x150) : (uint8_t *)(uintptr_t)g_dmgr;
        if (!cbobj || !direct_delegate(pb + oc, cbobj, battle ? L"OnPreChangeBattleScene" : L"Empty")) { hlog("direct: callback not bound - not calling ChangeScene"); return 0; }
        pe((void *)(uintptr_t)g_dmgr, (void *)(uintptr_t)fsc->addr, pb);
        hlog("direct: ChangeScene(%ls) returned", tag);
    } __except (direct_filter(GetExceptionInformation())) { hlog("direct: FAULT in ChangeScene: %s", g_dfault); }
    return 0;
}

/* After Start: per poll, log the launcher's job queue (count +0x178, head job check fn [[+0x170]]) and the UI load
 * manager's preload state; unblock a stage-preload job whose callback was dropped (static RE wf_fd4000ea: job check fn
 * 0x5999E0 reads launcher+0x168, set by the preload callback; ClearPreLoad 0x2F103D0 can drop that callback). */
#define RVA_JOB_PLAYER 0x599860
#define RVA_JOB_STAGE  0x5999E0
#define RVA_LM_RUNCB   0x2F02820
typedef void (*LmRunFn)(void *lm);
__declspec(dllexport) int sc6hook_direct_status(void *L) {
    (void)L;
    direct_read();
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL), *L8 = (uint8_t *)(uintptr_t)g_dla;
    static int32_t last_jobs = -2; static uintptr_t last_head; static int polls, stuck;
    __try {
        int32_t jobs = *(int32_t *)(L8 + 0x178);
        uint8_t *arr = *(uint8_t **)(L8 + 0x170);
        uintptr_t head = (jobs > 0 && arr) ? (uintptr_t)(*(uint8_t **)arr - exe) : 0;
        uint8_t *tm = *(uint8_t **)((uint8_t *)(uintptr_t)g_dmgr + 0xD0), *lm = tm ? *(uint8_t **)(tm + 0x98) : NULL;
        uint8_t busy = lm ? *(lm + 0x198) : 0; int32_t ncb = lm ? *(int32_t *)(lm + 0x1A8) : -1;
        uint8_t stageflag = *(L8 + 0x168);
        polls++;
        if (jobs != last_jobs || head != last_head || polls % 10 == 0)
            hlog("direct: jobs %d head %s (0x%llX) stageflag %u | preload busy %u queued callbacks %d", jobs,
                 head == RVA_JOB_PLAYER ? "player-load" : head == RVA_JOB_STAGE ? "stage-preload" : "?", (unsigned long long)head, stageflag, busy, ncb);
        if (jobs == last_jobs && head == last_head) stuck++; else stuck = 0;
        last_jobs = jobs; last_head = head;
        if (head == RVA_JOB_STAGE && !busy && stuck >= 6) {          /* ~3 s on the stage job with no preload running */
            if (ncb > 0) { hlog("direct: stage job stuck, preload idle with %d queued callback(s): running them", ncb); ((LmRunFn)(exe + RVA_LM_RUNCB))(lm); }
            else { hlog("direct: stage job stuck, its preload callback was dropped: setting launcher+0x168"); *(L8 + 0x168) = 1; }
            stuck = 0;
        }
        if (jobs == 0 && last_jobs != -2) direct_state("loaded");
    } __except (direct_filter(GetExceptionInformation())) { hlog("direct: FAULT in status: %s", g_dfault); }
    return 0;
}

/* ---- ChangeScene recorder: a native detour on UIGameFlowManager::ChangeScene's implementation (exe+0x2EF6E30,
 * (this, const FString* tag, const FUIDataObject* inherited, const FUIChangeSceneParam* param)) that logs the tag and
 * the OnPreUIChangeScene callback (object + function name) - the game's own transitions show which callback rewrites
 * the battle transition's "map". Native only: Lua hooks inside ChangeScene broke it (06:33). ---- */
#define RVA_CHANGESCENE_IMPL 0x2EF6E30
#define RVA_FNAME_TOSTRING   0xE12B20
static const uint8_t CS_PRO[19] = { 0x48,0x8B,0xC4, 0x4C,0x89,0x48,0x20, 0x4C,0x89,0x40,0x18, 0x55, 0x56, 0x41,0x56, 0x48,0x8D,0x68,0xA8 };
typedef void (*ChangeSceneFn)(void *mgr, void *tag, void *data, void *param);
typedef void (*FNameToStringFn)(const void *fname, void *outFString);
static ChangeSceneFn g_cs_tramp;
static void fname_str(const void *fname, char *out, size_t cap) {
    struct { wchar_t *d; int32_t n, m; } fs = { 0, 0, 0 };
    out[0] = 0;
    __try {
        ((FNameToStringFn)((uint8_t *)GetModuleHandleW(NULL) + RVA_FNAME_TOSTRING))(fname, &fs);
        if (fs.d) WideCharToMultiByte(CP_UTF8, 0, fs.d, -1, out, (int)cap, NULL, NULL);
    } __except (EXCEPTION_EXECUTE_HANDLER) { strcpy(out, "?"); }
}
static uint8_t *gobj_by_index(int32_t idx) {               /* GUObjectArray fixed items at +0x10, stride 0x18 */
    uint8_t *items = *(uint8_t **)((uint8_t *)GetModuleHandleW(NULL) + RVA_GUOBJECTARRAY + 0x10);
    return items ? *(uint8_t **)(items + (size_t)idx * 0x18) : NULL;
}
static void cs_hook(void *mgr, void *tag, void *data, void *param) {
    __try {
        char t[64] = "", fn[96] = "", on[96] = "";
        wchar_t *tw = *(wchar_t **)tag; if (tw) WideCharToMultiByte(CP_UTF8, 0, tw, -1, t, sizeof(t), NULL, NULL);
        int32_t oi = *(int32_t *)param; uint8_t *obj = NULL;
        if (*(uint64_t *)((uint8_t *)param + 8)) { fname_str((uint8_t *)param + 8, fn, sizeof(fn)); obj = gobj_by_index(oi); }
        if (obj) fname_str(obj + 0x18, on, sizeof(on));
        hlog("scene: ChangeScene(\"%s\") callback %s.%s (object index %d) data %p", t, obj ? on : "-", fn[0] ? fn : "-", oi, data);
        if (!strcmp(t, "mainmenu")) InterlockedExchange(&g_title_left, 1);    /* no more START presses (autopad.inc.c) */
        else if (!strcmp(t, "title")) InterlockedExchange(&g_title_left, 0);
        if (!strcmp(t, "mainmenu") && !strncmp(on, "CreationScene", 13)) {   /* the launcher comes to the front now, before the loading screen (agent.js watchCreation) */
            wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_creator_left.txt", g_dir);
            FILE *f = _wfopen(p, L"w"); if (f) { fputs("1", f); fclose(f); }
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { hlog("scene: ChangeScene recorder fault"); }
    g_cs_tramp(mgr, tag, data, param);
}
static void scene_hook_init(void) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL), *t = exe + RVA_CHANGESCENE_IMPL;
    int match = 0;
    __try { match = memcmp(t, CS_PRO, sizeof(CS_PRO)) == 0; } __except (EXCEPTION_EXECUTE_HANDLER) { match = 0; }
    if (!match) { hlog("scene: ChangeScene prologue not found; no scene recorder"); return; }
    uint8_t *tr = VirtualAlloc(NULL, 64, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!tr) return;
    memcpy(tr, t, sizeof(CS_PRO));
    abs_jmp(tr + sizeof(CS_PRO), t + sizeof(CS_PRO));
    FlushInstructionCache(GetCurrentProcess(), tr, 64);
    g_cs_tramp = (ChangeSceneFn)tr;
    uint8_t patch[19];
    abs_jmp(patch, (void *)cs_hook);
    for (int i = 14; i < 19; i++) patch[i] = 0x90;
    if (!write_code(t, patch, sizeof(patch))) { hlog("scene: could not patch ChangeScene"); return; }
    hlog("scene: ChangeScene recorder on %p", (void *)t);
}

/* ---- transition-data recorder: detour on the TransitionManager setup exe+0x2F1E210(tm, const FUIDataObject*
 * transitionData), called by ChangeScene right after the OnPreUIChangeScene callback; prints the data (incl. "map")
 * with UMGUtilUIDataObjectLibrary.Stringify through ProcessEvent (needs "fn stringify" in sc6hook_direct_call.txt). ---- */
#define RVA_TRANSITION_SETUP 0x2F1E210
static const uint8_t TS_PRO[18] = { 0x48,0x8B,0xC4, 0x48,0x89,0x58,0x20, 0x48,0x89,0x50,0x10, 0x55, 0x56, 0x57, 0x41,0x54, 0x41,0x55 };
typedef void (*TransSetupFn)(void *tm, void *data);
static TransSetupFn g_ts_tramp;
#define RVA_UIDO_ASSIGN 0x2ED9000                      /* FUIDataObject::operator=(this, const FUIDataObject&) */
typedef void *(*UidoAssignFn)(void *dst, const void *src);
static void direct_fix_map(void *data, const char *js, const char *dev, DirectFn *fsp, DirectFn *fp) {
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    ProcessEventFn pe = (ProcessEventFn)(exe + RVA_PROCESS_EVENT);
    /* stage code from the setup JSON */
    wchar_t jp[MAX_PATH]; swprintf(jp, MAX_PATH, L"%ls\\direct_versus.json", g_dir);
    FILE *jf = _wfopen(jp, L"rb"); char sj[8192] = ""; if (jf) { sj[fread(sj, 1, sizeof(sj) - 1, jf)] = 0; fclose(jf); }
    char code[32] = ""; const char *k = strstr(sj, "\"StageCode\"");
    if (k && (k = strchr(k + 11, '"'))) { int n = 0; k++; while (k[n] && k[n] != '"' && n < 31) { code[n] = k[n]; n++; } code[n] = 0; }
    uint8_t *gc = *(uint8_t **)((uint8_t *)(uintptr_t)g_dmgr + 0x268);   /* UIGameContent */
    int oin = dprop(fsp, "InStageCode", NULL), orv = dprop(fsp, "ReturnValue", NULL);
    if (!code[0] || !gc || oin < 0 || orv < 0) { hlog("direct: map fix: no stage code (%s) / game content %p / layout", code, gc); return; }
    static wchar_t wcode[32]; MultiByteToWideChar(CP_UTF8, 0, code, -1, wcode, 32);
    static uint8_t pb[512]; memset(pb, 0, sizeof(pb));
    int wl = (int)wcslen(wcode) + 1;
    *(wchar_t **)(pb + oin) = wcode; *(int32_t *)(pb + oin + 8) = wl; *(int32_t *)(pb + oin + 12) = wl;
    pe(gc, (void *)(uintptr_t)fsp->addr, pb);
    wchar_t *path = *(wchar_t **)(pb + orv); char p8[256] = "";
    if (path) WideCharToMultiByte(CP_UTF8, 0, path, -1, p8, sizeof(p8), NULL, NULL);
    if (!p8[0]) { hlog("direct: map fix: GetStagePathByStageCode(%s) returned nothing", code); return; }
    /* new JSON = old with the developer map replaced */
    static char nj[4096]; size_t pre = (size_t)(dev - js);
    _snprintf(nj, sizeof(nj) - 1, "%.*s%s%s", (int)pre, js, p8, dev + strlen("/LuxorDeveloper/Maps/DevBattle"));
    static wchar_t wnj[4096]; MultiByteToWideChar(CP_UTF8, 0, nj, -1, wnj, 4096);
    int os_ = dprop(fp, "JsonStringToParse", NULL), opr = dprop(fp, "ReturnValue", NULL);
    static uint8_t pp[512]; memset(pp, 0, sizeof(pp));
    int nl = (int)wcslen(wnj) + 1;
    *(wchar_t **)(pp + os_) = wnj; *(int32_t *)(pp + os_ + 8) = nl; *(int32_t *)(pp + os_ + 12) = nl;
    pe((void *)(uintptr_t)g_dlib, (void *)(uintptr_t)fp->addr, pp);
    ((UidoAssignFn)(exe + RVA_UIDO_ASSIGN))(data, pp + opr);
    hlog("direct: battle map set to %s (stage %s)", p8, code);
}
static void ts_hook(void *tm, void *data) {
    __try {
        direct_read();
        DirectFn *fs = dfn("stringify");
        int od = dprop(fs, "DataObject", NULL), orv = dprop(fs, "ReturnValue", NULL);
        if (fs && g_dlib && od >= 0 && orv >= 0) {
            static uint8_t pb[256]; memset(pb, 0, sizeof(pb));
            memcpy(pb + od, data, 0x18);
            ((ProcessEventFn)((uint8_t *)GetModuleHandleW(NULL) + RVA_PROCESS_EVENT))((void *)(uintptr_t)g_dlib, (void *)(uintptr_t)fs->addr, pb);
            wchar_t *w = *(wchar_t **)(pb + orv); static char js[2048]; js[0] = 0;
            if (w) WideCharToMultiByte(CP_UTF8, 0, w, -1, js, sizeof(js) - 1, NULL, NULL);
            for (char *c = js; *c; c++) if (*c == '\n' || *c == '\r' || *c == '\t') *c = ' ';
            hlog("scene: transition data %s", js);
            /* direct match: the battle transition still names the developer map (OnPreChangeBattleScene takes the stage
             * from the scene's stage-select state, which a direct start skips): substitute the game's own path for the
             * setup JSON's StageCode (ULuxUIGameContent.GetStagePathByStageCode) and assign the re-parsed data */
            char *dev = strstr(js, "/LuxorDeveloper/Maps/DevBattle");
            DirectFn *fsp = dfn("stagepath"), *fp = dfn("parse");
            if (dev && fsp && fp) direct_fix_map(data, js, dev, fsp, fp);
        } else hlog("scene: transition setup (no Stringify in the call file)");
    } __except (EXCEPTION_EXECUTE_HANDLER) { hlog("scene: transition recorder fault"); }
    g_ts_tramp(tm, data);
}
static void transition_hook_init(void) {
    uint8_t *t = (uint8_t *)GetModuleHandleW(NULL) + RVA_TRANSITION_SETUP;
    int match = 0;
    __try { match = memcmp(t, TS_PRO, sizeof(TS_PRO)) == 0; } __except (EXCEPTION_EXECUTE_HANDLER) { match = 0; }
    if (!match) { hlog("scene: transition setup prologue not found"); return; }
    uint8_t *tr = VirtualAlloc(NULL, 64, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!tr) return;
    memcpy(tr, t, sizeof(TS_PRO)); abs_jmp(tr + sizeof(TS_PRO), t + sizeof(TS_PRO));
    FlushInstructionCache(GetCurrentProcess(), tr, 64);
    g_ts_tramp = (TransSetupFn)tr;
    uint8_t patch[18]; abs_jmp(patch, (void *)ts_hook); patch[14] = patch[15] = patch[16] = patch[17] = 0x90;
    if (!write_code(t, patch, sizeof(patch))) { hlog("scene: could not patch the transition setup"); return; }
    hlog("scene: transition recorder on %p", (void *)t);
}
