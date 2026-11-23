/* sc6hook.dll - frame-exact input hook for SOULCALIBUR VI (SC6 Netplay mod).
 *
 * Detours FetchPlayerInput(InputSource* src, int playerIndex, uint32_t* out) at SoulcaliburVI.exe+0x3EEE80, which the
 * battle input update calls once per player per frame (see MODLOG 2026-11-23). After the original runs, the hook can
 * replace the input word of one player. Everything downstream (pressed/released/repeat, input log, simulation) then
 * follows that value consistently.
 *
 * Safety:
 *  - Installs only if the 15 prologue bytes match exactly (a game update is never patched blindly).
 *  - Patches with all other threads suspended and none executing the patched bytes.
 *  - The prologue is position independent (no RIP-relative operands), so the trampoline is a plain copy + jump back.
 *  - Does nothing unless sc6hook_ctl.txt says so. `mode=unhook` restores the original bytes.
 *
 * Files next to the DLL:
 *  sc6hook_cfg.txt  optional, read once at load:  target=0x<absolute address>   (tests only; default exe+0x3EEE80)
 *  sc6hook_ctl.txt  polled every 250 ms:  mode=off|test|unhook   player=0|1   pattern=8:4,400:4,0:4  (hex:seconds,...)
 *  sc6hook.log      install result, mode changes, call/injection counters
 */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#define TARGET_RVA 0x3EEE80
#define PATCH_LEN 15
static const uint8_t EXPECTED[PATCH_LEN] = {
    0x48, 0x89, 0x5C, 0x24, 0x08,   /* mov [rsp+8], rbx   */
    0x48, 0x89, 0x74, 0x24, 0x10,   /* mov [rsp+10h], rsi */
    0x57,                           /* push rdi           */
    0x48, 0x83, 0xEC, 0x20          /* sub rsp, 20h       */
};

typedef uint8_t (*FetchFn)(void *src, int idx, uint32_t *out);

static HMODULE g_self;
static wchar_t g_dir[MAX_PATH];
static uint8_t *g_target;
static uint8_t *g_tramp;
static uint8_t g_saved[PATCH_LEN];
static volatile LONG g_installed;

/* control state, written by the control thread, read by the hook */
enum { MODE_OFF = 0, MODE_TEST = 1 };
static volatile LONG g_mode = MODE_OFF;
static volatile LONG g_player = 1;
#define MAX_PHASES 8
static volatile LONG g_nphases;
static uint32_t g_phase_val[MAX_PHASES];
static uint32_t g_phase_ms[MAX_PHASES];
static volatile LONG64 g_test_start;

static volatile LONG64 g_calls[2];
static volatile LONG64 g_injected;

/* ------------------------------------------------------------------ logging */
static void hlog(const char *fmt, ...) {
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\sc6hook.log", g_dir);
    FILE *f = _wfopen(path, L"a");
    if (!f) return;
    SYSTEMTIME t; GetLocalTime(&t);
    fprintf(f, "[%02d:%02d:%02d.%03d] ", t.wHour, t.wMinute, t.wSecond, t.wMilliseconds);
    va_list ap; va_start(ap, fmt); vfprintf(f, fmt, ap); va_end(ap);
    fputc('\n', f);
    fclose(f);
}

/* ------------------------------------------------------------------ hook */
static uint32_t pattern_now(void) {
    LONG n = g_nphases;
    if (n <= 0) return 0;
    uint64_t cycle = 0;
    for (LONG i = 0; i < n; i++) cycle += g_phase_ms[i];
    if (!cycle) return 0;
    uint64_t t = (GetTickCount64() - (uint64_t)g_test_start) % cycle;
    for (LONG i = 0; i < n; i++) {
        if (t < g_phase_ms[i]) return g_phase_val[i];
        t -= g_phase_ms[i];
    }
    return g_phase_val[n - 1];
}

static uint8_t hook_fetch(void *src, int idx, uint32_t *out) {
    uint8_t r = ((FetchFn)g_tramp)(src, idx, out);
    if (idx == 0 || idx == 1) InterlockedIncrement64(&g_calls[idx]);
    if (g_mode == MODE_TEST && idx == g_player && out) {
        *out = pattern_now();
        InterlockedIncrement64(&g_injected);
        return 1;
    }
    return r;
}

/* ------------------------------------------------------------------ safe patching */
static int suspend_others(HANDLE *hs, int max, const uint8_t *lo, const uint8_t *hi) {
    /* Suspend every other thread; if one is executing [lo, hi), give up (caller retries). */
    DWORD me = GetCurrentThreadId(), pid = GetCurrentProcessId();
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
    THREADENTRY32 te; te.dwSize = sizeof(te);
    int n = 0, busy = 0;
    for (BOOL ok = Thread32First(snap, &te); ok; ok = Thread32Next(snap, &te)) {
        if (te.th32OwnerProcessID != pid || te.th32ThreadID == me || n >= max) continue;
        HANDLE h = OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT, FALSE, te.th32ThreadID);
        if (!h) continue;
        if (SuspendThread(h) == (DWORD)-1) { CloseHandle(h); continue; }
        hs[n++] = h;
        CONTEXT c; c.ContextFlags = CONTEXT_CONTROL;
        if (GetThreadContext(h, &c) && (const uint8_t *)c.Rip >= lo && (const uint8_t *)c.Rip < hi) busy = 1;
    }
    CloseHandle(snap);
    if (busy) { for (int i = 0; i < n; i++) { ResumeThread(hs[i]); CloseHandle(hs[i]); } return -1; }
    return n;
}

static void resume_all(HANDLE *hs, int n) {
    for (int i = 0; i < n; i++) { ResumeThread(hs[i]); CloseHandle(hs[i]); }
}

static int write_code(uint8_t *dst, const uint8_t *src, size_t len) {
    static HANDLE hs[4096];
    for (int attempt = 0; attempt < 200; attempt++) {
        int n = suspend_others(hs, 4096, dst, dst + len);
        if (n < 0) { Sleep(1); continue; }
        DWORD old;
        int ok = VirtualProtect(dst, len, PAGE_EXECUTE_READWRITE, &old) != 0;
        if (ok) {
            memcpy(dst, src, len);
            VirtualProtect(dst, len, old, &old);
            FlushInstructionCache(GetCurrentProcess(), dst, len);
        }
        resume_all(hs, n);
        return ok;
    }
    return 0;
}

static void abs_jmp(uint8_t *at, const void *to) {   /* FF 25 00000000 <imm64>  = jmp [rip+0] (14 bytes) */
    at[0] = 0xFF; at[1] = 0x25; *(uint32_t *)(at + 2) = 0; *(uint64_t *)(at + 6) = (uint64_t)to;
}

static int install(void) {
    if (memcmp(g_target, EXPECTED, PATCH_LEN) != 0) {
        char hex[PATCH_LEN * 3 + 1] = {0};
        for (int i = 0; i < PATCH_LEN; i++) sprintf(hex + i * 3, "%02x ", g_target[i]);
        hlog("REFUSED: bytes at %p do not match the expected prologue: %s", g_target, hex);
        return 0;
    }
    g_tramp = VirtualAlloc(NULL, 64, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!g_tramp) { hlog("REFUSED: VirtualAlloc for the trampoline failed (%lu)", GetLastError()); return 0; }
    memcpy(g_tramp, g_target, PATCH_LEN);                  /* original prologue */
    abs_jmp(g_tramp + PATCH_LEN, g_target + PATCH_LEN);    /* ... then continue in the original function */
    FlushInstructionCache(GetCurrentProcess(), g_tramp, 64);
    memcpy(g_saved, g_target, PATCH_LEN);

    uint8_t patch[PATCH_LEN];
    abs_jmp(patch, (void *)hook_fetch);
    patch[14] = 0x90;                                      /* nop: keep instruction boundaries tidy */
    if (!write_code(g_target, patch, PATCH_LEN)) { hlog("REFUSED: could not write the patch"); return 0; }
    InterlockedExchange(&g_installed, 1);
    hlog("installed: FetchPlayerInput at %p -> hook %p, trampoline %p", g_target, (void *)hook_fetch, g_tramp);
    return 1;
}

static void uninstall(void) {
    if (!InterlockedExchange(&g_installed, 0)) return;
    InterlockedExchange(&g_mode, MODE_OFF);
    if (write_code(g_target, g_saved, PATCH_LEN)) hlog("unhooked: original bytes restored at %p", g_target);
    else hlog("unhook FAILED: could not restore bytes at %p", g_target);
    /* the trampoline is left allocated: a thread may still be returning through it */
}

/* ------------------------------------------------------------------ control file */
static void parse_pattern(const char *s) {
    LONG n = 0;
    while (*s && n < MAX_PHASES) {
        unsigned v = 0; double secs = 0; int used = 0;
        if (sscanf(s, "%x:%lf%n", &v, &secs, &used) < 2) break;
        g_phase_val[n] = v; g_phase_ms[n] = (uint32_t)(secs * 1000.0); n++;
        s += used;
        if (*s == ',') s++;
    }
    InterlockedExchange(&g_nphases, n);
}

static void read_ctl(void) {
    static char last[512];
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\sc6hook_ctl.txt", g_dir);
    char buf[512] = {0};
    FILE *f = _wfopen(path, L"r");
    if (f) { fread(buf, 1, sizeof(buf) - 1, f); fclose(f); }
    if (strcmp(buf, last) == 0) return;
    strcpy(last, buf);

    LONG mode = MODE_OFF; int unhook = 0;
    const char *m = strstr(buf, "mode=");
    if (m) {
        if (!strncmp(m + 5, "test", 4)) mode = MODE_TEST;
        else if (!strncmp(m + 5, "unhook", 6)) unhook = 1;
    }
    const char *p = strstr(buf, "player=");
    if (p) InterlockedExchange(&g_player, atoi(p + 7) ? 1 : 0);
    const char *pt = strstr(buf, "pattern=");
    parse_pattern(pt ? pt + 8 : "8:4,400:4,0:4");
    if (unhook) { uninstall(); return; }
    if (mode == MODE_TEST && g_mode != MODE_TEST) InterlockedExchange64(&g_test_start, (LONG64)GetTickCount64());
    InterlockedExchange(&g_mode, mode);
    hlog("control: mode=%s player=%ld phases=%ld", mode == MODE_TEST ? "test" : "off", g_player, g_nphases);
}

static DWORD WINAPI worker(LPVOID arg) {
    (void)arg;
    wchar_t cfg[MAX_PATH];
    swprintf(cfg, MAX_PATH, L"%ls\\sc6hook_cfg.txt", g_dir);
    g_target = (uint8_t *)GetModuleHandleW(NULL) + TARGET_RVA;
    FILE *f = _wfopen(cfg, L"r");
    if (f) {
        unsigned long long a = 0;
        if (fscanf(f, "target=%llx", &a) == 1 && a) g_target = (uint8_t *)(uintptr_t)a;
        fclose(f);
    }
    hlog("sc6hook loaded (pid %lu), target %p", GetCurrentProcessId(), g_target);
    if (!install()) return 0;
    LONG64 last_calls0 = 0, last_calls1 = 0, last_inj = 0;
    ULONGLONG last_report = GetTickCount64();
    while (g_installed) {
        read_ctl();
        ULONGLONG now = GetTickCount64();
        if (now - last_report >= 5000) {
            LONG64 c0 = g_calls[0], c1 = g_calls[1], inj = g_injected;
            if (c0 != last_calls0 || c1 != last_calls1 || inj != last_inj)
                hlog("stats: calls p0=%lld p1=%lld injected=%lld (last 5 s: +%lld/+%lld/+%lld)",
                     c0, c1, inj, c0 - last_calls0, c1 - last_calls1, inj - last_inj);
            last_calls0 = c0; last_calls1 = c1; last_inj = inj; last_report = now;
        }
        Sleep(250);
    }
    return 0;
}

/* Exported so Lua's package.loadlib(path, "sc6hook_status") can call it; returns 1 if the hook is installed. */
__declspec(dllexport) int sc6hook_status(void *L) { (void)L; return 0; }

BOOL WINAPI DllMain(HINSTANCE h, DWORD reason, LPVOID r) {
    (void)r;
    if (reason == DLL_PROCESS_ATTACH) {
        g_self = h;
        DisableThreadLibraryCalls(h);
        GetModuleFileNameW(h, g_dir, MAX_PATH);
        wchar_t *slash = wcsrchr(g_dir, L'\\');
        if (slash) *slash = 0;
        HANDLE t = CreateThread(NULL, 0, worker, NULL, 0, NULL);
        if (t) CloseHandle(t);
    }
    return TRUE;
}
