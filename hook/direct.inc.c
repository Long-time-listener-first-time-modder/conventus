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
    __try {
        uint8_t *parse = pb, *setup = pb + 512, *small = pb + 1024;
        *(wchar_t **)(parse + os) = wjs; *(int32_t *)(parse + os + 8) = wn; *(int32_t *)(parse + os + 12) = wn;   /* FString */
        pe((void *)(uintptr_t)g_dlib, (void *)(uintptr_t)fp->addr, parse);
        hlog("direct: Parse done (data object %016llx %016llx)", *(unsigned long long *)(parse + orr), *(unsigned long long *)(parse + orr + 8));
        memcpy(setup + oa, parse + orr, (size_t)rs);
        pe((void *)(uintptr_t)g_dla, (void *)(uintptr_t)fs->addr, setup);
        hlog("direct: Setup done");
        struct { const char *key, *param; int32_t value; } sets[] = {
            { "bgm", "InBgmID", -1 }, { "vtype", "InVersusType", 0 }, { "rounds", "InBattleRounds", 3 }, { "time", "InBattleTime", 0 } };
        for (int i = 0; i < 4; i++) {
            DirectFn *d = dfn(sets[i].key); int sz = 0, o = dprop(d, sets[i].param, &sz);
            if (!d || o < 0) { hlog("direct: %s skipped (no %s)", sets[i].key, sets[i].param); continue; }
            memset(small, 0, 64);
            if (sz == 1) small[o] = (uint8_t)sets[i].value; else *(int32_t *)(small + o) = sets[i].value;
            pe((void *)(uintptr_t)g_dla, (void *)(uintptr_t)d->addr, small);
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
            hlog("direct: Start called with callback CurrentScene %p.LoadedBattleResource", scene);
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
        static wchar_t called[32]; static int waits;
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
        if (!direct_delegate(pb + oc, (uint8_t *)(uintptr_t)g_dmgr, L"Empty")) { hlog("direct: callback not bound - not calling ChangeScene"); return 0; }
        pe((void *)(uintptr_t)g_dmgr, (void *)(uintptr_t)fsc->addr, pb);
        hlog("direct: ChangeScene(%ls) returned", tag);
    } __except (direct_filter(GetExceptionInformation())) { hlog("direct: FAULT in ChangeScene: %s", g_dfault); }
    return 0;
}
