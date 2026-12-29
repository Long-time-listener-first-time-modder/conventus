/* SPDX-License-Identifier: MIT */
/* creation.inc.c - created fighters (Character Creation) for online matches (#included by sc6hook.c after direct.inc.c).
 * Spec: docs/design/specs/2026-12-09-created-characters-online-design.md (spike: MODLOG "Created fighters spike").
 *
 * The game keeps a creation as an FLuxProfileData struct. UE4SS.dll exports its RC::Unreal::FProperty helpers
 * (ExportTextItem / ImportText / InitializeValue / GetSize), called here with `this` = the engine's UProperty*, which
 * turn that struct into UE text and back. Exported against a freshly initialised default, the text round-trips
 * identically (canonical). The game's ULuxProfileFactory rebuilds a ULuxCreationProfile from the struct:
 * kickStartByProfileData(4 = Temporary, id, data) then shipOut(0, false); the result is factory+0x38.
 *
 * Lua (game thread) writes sc6hook_creation_call.txt (objects, UFunctions with parameter offsets, the struct's
 * UProperty) and calls:
 *   sc6hook_creation_export  sc6hook_creation_req.txt "export <n>" -> creations\<i>.txt (sync text), <i>.thumb ("W H\n"
 *                            + raw BGRA), creations\done.txt
 *   sc6hook_creation_build   creation_left.txt / creation_right.txt ("style <n>\n" + sync text, from the bridge)
 *                            -> sc6hook_creation_built.txt "<side> <hex address|0> ok|differs|refused <reason>"
 */
#include "creation_text.inc.c"

typedef struct { wchar_t *d; int32_t n, m; } CrStr;
typedef void (*CrExportFn)(void *prop, CrStr *out, const void *val, const void *def, void *parent, int flags, void *root);
typedef const wchar_t *(*CrImportFn)(const void *prop, const wchar_t *buf, void *data, int flags, void *owner, void *err);
typedef void (*CrInitFn)(const void *prop, void *data);
typedef int (*CrSizeFn)(void *prop);
typedef void (*CrFreeFn)(void *p);
static CrExportFn cr_export; static CrImportFn cr_import; static CrInitFn cr_init; static CrSizeFn cr_size; static CrFreeFn cr_free;

static int cr_resolve(void) {
    if (cr_export) return 1;
    HMODULE u = GetModuleHandleW(L"UE4SS.dll");
    if (!u) { hlog("creation: UE4SS.dll not loaded"); return 0; }
    cr_export = (CrExportFn)GetProcAddress(u, "?ExportTextItem@FProperty@Unreal@RC@@QEAAXAEAVFString@23@PEBX1PEAVUObject@23@H2@Z");
    cr_import = (CrImportFn)GetProcAddress(u, "?ImportText@FProperty@Unreal@RC@@QEBAPEB_WPEB_WPEAXHPEAVUObject@23@PEAVFOutputDevice@23@@Z");
    cr_init = (CrInitFn)GetProcAddress(u, "?InitializeValue@FProperty@Unreal@RC@@QEBAXPEAX@Z");
    cr_size = (CrSizeFn)GetProcAddress(u, "?GetSize@FProperty@Unreal@RC@@QEAAHXZ");
    cr_free = (CrFreeFn)GetProcAddress(u, "?Free@FMemory@Unreal@RC@@SAXPEAX@Z");
    if (!(cr_export && cr_import && cr_init && cr_size && cr_free)) { hlog("creation: UE4SS exports missing"); cr_export = NULL; return 0; }
    return 1;
}

/* ImportText's error device: a fake FOutputDevice whose Serialize (vtable slot 1) counts and logs */
static int g_cr_errs;
static int64_t cr_od_noop(void) { return 0; }
static void cr_od_serialize(void *self, const wchar_t *msg, int verb, void *cat) {
    (void)self; (void)cat; char m[300] = "";
    if (msg) WideCharToMultiByte(CP_UTF8, 0, msg, -1, m, sizeof(m) - 1, NULL, NULL);
    g_cr_errs++; hlog("creation: import says (%d): %s", verb, m);
}
static void *g_cr_odvt[24]; static struct { void **vt; uint8_t pad[16]; } g_cr_od;
static void *cr_errdev(void) {
    for (int i = 0; i < 24; i++) g_cr_odvt[i] = (void *)cr_od_noop;
    g_cr_odvt[1] = (void *)cr_od_serialize; g_cr_od.vt = g_cr_odvt; g_cr_errs = 0; return &g_cr_od;
}

/* ---- call file (same shape as the spike: "obj|fn|prop <key> <hex> [Name=off:size,...]") ---- */
typedef struct { char key[16]; uint64_t a; char props[600]; } CrEnt;
static CrEnt g_cre[16]; static int g_ncre;
static int cr_readcall(void) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_creation_call.txt", g_dir);
    FILE *f = _wfopen(p, L"r"); if (!f) { hlog("creation: no sc6hook_creation_call.txt"); return 0; }
    char line[800]; g_ncre = 0;
    while (fgets(line, sizeof(line), f)) {
        line[strcspn(line, "\r\n")] = 0;
        char kind[8], key[16], props[600] = ""; unsigned long long a = 0;
        if (sscanf(line, "%7s %15s %llx %599s", kind, key, &a, props) >= 3 && g_ncre < 16) {
            CrEnt *e = &g_cre[g_ncre++]; strcpy(e->key, key); e->a = a; strcpy(e->props, props);
        }
    }
    fclose(f); return 1;
}
static CrEnt *cr_ent(const char *k) { for (int i = 0; i < g_ncre; i++) if (!strcmp(g_cre[i].key, k)) return &g_cre[i]; return NULL; }
static int cr_off(CrEnt *f, const char *name) {
    if (!f) return -1; size_t n = strlen(name);
    for (const char *p = f->props; (p = strstr(p, name)); p += n)
        if ((p == f->props || p[-1] == ',') && p[n] == '=') return atoi(p + n + 1);
    return -1;
}
static void *cr_addr(const char *k) { CrEnt *e = cr_ent(k); return e ? (void *)(uintptr_t)e->a : NULL; }
static ProcessEventFn cr_pe(void) { return (ProcessEventFn)((uint8_t *)GetModuleHandleW(NULL) + RVA_PROCESS_EVENT); }

static uint8_t *cr_alloc(size_t n) { return VirtualAlloc(NULL, n + 256, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE); }
static void cr_release(void *p) { if (p) VirtualFree(p, 0, MEM_RELEASE); }

static void cr_path(wchar_t *out, const wchar_t *fmt, int i) {
    wchar_t rel[64]; swprintf(rel, 64, fmt, i);
    swprintf(out, MAX_PATH, L"%ls\\%ls", g_dir, rel);
}
static void cr_write_ascii(const wchar_t *path, const wchar_t *w) {
    FILE *f = _wfopen(path, L"wb"); if (!f) return;
    for (const wchar_t *p = w; *p; p++) fputc(*p < 0x80 ? (char)*p : '?', f);
    fclose(f);
}

/* FLuxProfileData of creation `index` (CharaCode UNIQUE) into a fresh initialised struct; NULL on failure */
static uint8_t *cr_get_profile(int index, uint8_t **block) {
    CrEnt *fn = cr_ent("getpd"); void *prop = cr_addr("pdprop"), *gc = cr_addr("gc");
    int oc = cr_off(fn, "inCharaCode"), oi = cr_off(fn, "inIndex"), od = cr_off(fn, "ProfileData");
    if (!fn || !prop || !gc || oc < 0 || oi < 0 || od < 0) { hlog("creation: GetProfileDataByCharaCode layout missing"); return NULL; }
    int sz = cr_size(prop);
    uint8_t *pb = cr_alloc((size_t)od + sz + 64); *block = pb;
    cr_init(prop, pb + od);
    static wchar_t code[] = L"UNIQUE";
    CrStr *s = (CrStr *)(pb + oc); s->d = code; s->n = s->m = (int32_t)wcslen(code) + 1;
    *(int32_t *)(pb + oi) = index;
    cr_pe()(gc, (void *)(uintptr_t)fn->a, pb);
    return pb + od;
}

/* canonical sync text of one creation (caller frees with cr_free); thumbnail written alongside */
static wchar_t *cr_sync_text(int index, uint8_t *def, const wchar_t *thumbpath) {
    void *prop = cr_addr("pdprop");
    uint8_t *blk = NULL, *pd = cr_get_profile(index, &blk);
    if (!pd) return NULL;
    CrStr full = { 0 }; cr_export(prop, &full, pd, def, NULL, 0, NULL);
    cr_release(blk);
    if (!full.d) return NULL;
    static unsigned char px[1024 * 1024 * 4]; int tw = 0, th = 0;
    int np = cr_thumb_parse(full.d, &tw, &th, px, sizeof(px));
    FILE *tf = _wfopen(thumbpath, L"wb");
    if (tf) { if (np) { fprintf(tf, "%d %d\n", tw, th); fwrite(px, 4, (size_t)np, tf); } fclose(tf); }
    cr_strip_private(full.d);
    /* one import/export round makes the text canonical (what every PC will produce from it) */
    int sz = cr_size(prop);
    uint8_t *a = cr_alloc((size_t)sz); cr_init(prop, a);
    cr_import(prop, full.d, a, 0, NULL, cr_errdev());
    cr_free(full.d);
    CrStr canon = { 0 }; cr_export(prop, &canon, a, def, NULL, 0, NULL);
    cr_release(a);   /* the imported struct's own heap parts are left (small, rare) */
    return canon.d;
}

__declspec(dllexport) int sc6hook_creation_export(void *L) {
    (void)L;
    if (!cr_resolve() || !cr_readcall()) return 0;
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_creation_req.txt", g_dir);
    int n = -1; FILE *f = _wfopen(p, L"r");
    if (f) { if (fscanf(f, "export %d", &n) != 1) n = -1; fclose(f); }
    if (n < 0 || n > 64) { hlog("creation: bad export request"); return 0; }
    wchar_t dir[MAX_PATH]; swprintf(dir, MAX_PATH, L"%ls\\creations", g_dir); CreateDirectoryW(dir, NULL);
    void *prop = cr_addr("pdprop");
    __try {
        int sz = cr_size(prop);
        uint8_t *def = cr_alloc((size_t)sz); cr_init(prop, def);
        for (int i = 0; i < n; i++) {
            wchar_t tp[MAX_PATH], xp[MAX_PATH];
            cr_path(tp, L"creations\\%d.thumb", i); cr_path(xp, L"creations\\%d.txt", i);
            wchar_t *t = cr_sync_text(i, def, tp);
            if (t && cr_text_ok(t)) cr_write_ascii(xp, t); else { DeleteFileW(xp); hlog("creation: %d did not export", i); }
            if (t) cr_free(t);
        }
        for (int i = n; i < 64; i++) { wchar_t xp[MAX_PATH]; cr_path(xp, L"creations\\%d.txt", i); DeleteFileW(xp); cr_path(xp, L"creations\\%d.thumb", i); DeleteFileW(xp); }
        cr_release(def);
    } __except (EXCEPTION_EXECUTE_HANDLER) { hlog("creation: export fault 0x%08lx", GetExceptionCode()); return 0; }
    wchar_t dp[MAX_PATH]; cr_path(dp, L"creations\\done.txt", 0);
    FILE *d = _wfopen(dp, L"w"); if (d) { fprintf(d, "%d\n", n); fclose(d); }
    hlog("creation: exported %d", n);
    return 0;
}

/* GC: the built profile must outlive the match; RootSet (EInternalObjectFlags 1<<30) on its FUObjectItem */
#define CR_ROOTSET (1 << 30)
static uint8_t *g_cr_rooted[2];
static void cr_root(uint8_t *obj, int on) {
    __try {
        int32_t idx = *(int32_t *)(obj + 0x0C);
        uint8_t *items = *(uint8_t **)((uint8_t *)GetModuleHandleW(NULL) + RVA_GUOBJECTARRAY + 0x10);
        if (!items || *(uint8_t **)(items + (size_t)idx * 0x18) != obj) { hlog("creation: object item not found"); return; }
        int32_t *flags = (int32_t *)(items + (size_t)idx * 0x18 + 8);
        if (on) *flags |= CR_ROOTSET; else *flags &= ~CR_ROOTSET;
    } __except (EXCEPTION_EXECUTE_HANDLER) { hlog("creation: root fault"); }
}

/* the mod asks to keep one object it loaded (main.lua, Ruins of the Creators' edge path): its address is in keep.txt */
__declspec(dllexport) int sc6hook_keep(void *L) {
    (void)L;
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_keep.txt", g_dir);
    FILE *f = _wfopen(p, L"r"); unsigned long long a = 0;
    if (f) { if (fscanf(f, "%llx", &a) != 1) a = 0; fclose(f); DeleteFileW(p); }
    if (a) cr_root((uint8_t *)a, 1);
    return 0;
}

/* builds one side from creation_<side>.txt; returns the product or NULL, with the result word and reason */
static uint8_t *cr_build_side(int side, const char **res, char *why, size_t wn) {
    *res = "refused"; why[0] = 0;
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\creation_%ls.txt", g_dir, side == 1 ? L"left" : L"right");
    FILE *f = _wfopen(p, L"rb"); if (!f) { *res = "none"; return NULL; }
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    if (n <= 0 || n > 98304 + 64) { fclose(f); snprintf(why, wn, "size"); return NULL; }
    char *u = malloc((size_t)n + 1); size_t got = fread(u, 1, (size_t)n, f); fclose(f); u[got] = 0;
    int style = -1; char *nl = strchr(u, '\n');
    if (sscanf(u, "style %d", &style) != 1 || !nl) { free(u); snprintf(why, wn, "header"); return NULL; }
    wchar_t *w = malloc((got + 1) * sizeof(wchar_t));
    MultiByteToWideChar(CP_UTF8, 0, nl + 1, -1, w, (int)got + 1);
    free(u);
    if (!cr_text_ok(w)) { free(w); snprintf(why, wn, "shape"); return NULL; }
    void *prop = cr_addr("pdprop"); uint8_t *fac = cr_addr("factory");
    CrEnt *fk = cr_ent("kick"), *fs = cr_ent("ship");
    int ot = cr_off(fk, "_type"), oid = cr_off(fk, "_id"), op = cr_off(fk, "ProfileData"), of = cr_off(fs, "customResetFlags"), oig = cr_off(fs, "ignoreRefresh");
    if (!prop || !fac || ot < 0 || oid < 0 || op < 0) { free(w); snprintf(why, wn, "layout"); return NULL; }
    int sz = cr_size(prop);
    uint8_t *kb = cr_alloc((size_t)op + sz);
    cr_init(prop, kb + op);
    const wchar_t *end = cr_import(prop, w, kb + op, 0, NULL, cr_errdev());
    free(w);
    if (!end || g_cr_errs) { cr_release(kb); snprintf(why, wn, "import"); return NULL; }
    kb[ot] = 4; *(int32_t *)(kb + oid) = side - 1;
    cr_pe()(fac, (void *)(uintptr_t)fk->a, kb);
    uint8_t sb[64] = { 0 }; if (of >= 0) *(int32_t *)(sb + of) = 0; if (oig >= 0) sb[oig] = 0;
    cr_pe()(fac, (void *)(uintptr_t)fs->a, sb);
    cr_release(kb);
    uint8_t *prod = *(uint8_t **)(fac + 0x38);
    if (!prod) { snprintf(why, wn, "factory"); return NULL; }
    int got_style = prod[0xC8];   /* ULuxCreationProfile.STYLE */
    if (got_style != style) { *res = "differs"; snprintf(why, wn, "style %d", got_style); return prod; }
    *res = "ok";
    return prod;
}

__declspec(dllexport) int sc6hook_creation_build(void *L) {
    (void)L;
    wchar_t op[MAX_PATH]; swprintf(op, MAX_PATH, L"%ls\\sc6hook_creation_built.txt", g_dir);
    FILE *o = _wfopen(op, L"w");
    if (!cr_resolve() || !cr_readcall()) { if (o) { fputs("left 0 refused setup\nright 0 refused setup\n", o); fclose(o); } return 0; }
    for (int s = 0; s < 2; s++) if (g_cr_rooted[s]) { cr_root(g_cr_rooted[s], 0); g_cr_rooted[s] = NULL; }
    for (int side = 1; side <= 2; side++) {
        const char *res = "refused"; char why[64] = ""; uint8_t *prod = NULL;
        __try { prod = cr_build_side(side, &res, why, sizeof(why)); }
        __except (EXCEPTION_EXECUTE_HANDLER) { prod = NULL; res = "refused"; snprintf(why, sizeof(why), "fault 0x%08lx", GetExceptionCode()); }
        if (prod) { cr_root(prod, 1); g_cr_rooted[side - 1] = prod; }
        if (o) fprintf(o, "%s %llX %s %s\n", side == 1 ? "left" : "right", (unsigned long long)(uintptr_t)prod, res, why[0] ? why : "-");
        hlog("creation: %s side %s %s (%p)", side == 1 ? "left" : "right", res, why, prod);
    }
    if (o) fclose(o);
    return 0;
}
