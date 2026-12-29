/* SPDX-License-Identifier: MIT */
/* uicmd.inc.c - send one of the game's own menu commands to one of its widgets (#included by sc6hook.c).
 *
 * The game's training pause menu works by commands with a JSON parameter: "menu.openCommandListWindow" null,
 * "flowCommand" {"dispatchCommand":"LuxPauseMenu::RequestStartShortReplay"}, ... UE4SS Lua cannot build the
 * parameter (FUIDataObject, an opaque shared-pointer struct: passing {} crashed the game, 2026-12-19), so the mod
 * writes <mod>\sc6hook_uicmd.txt and calls sc6hook_uicmd() on the game thread:
 *   lib <UMGUtilUIDataObjectLibrary object>
 *   parse <UFunction> <in offset> <return offset>   Parse (JSON text), or with "int" / "bool" instead of "parse" the
 *                                                   library's Conv_IntToUIDataObject / Conv_BooleanToUIDataObject: a bare
 *                                                   number through Parse made a value the settings store could not read
 *   target <object>   func <UFunction> <string offset> <param offset> <int offset or -1> <int value>
 *   cmd <command name>      json <parameter JSON, rest of the line>
 */
typedef struct { uint64_t lib, parse, target, func; int kind, pin, pout, ostr, oprm, oint, ival;   /* kind: 0 JSON, 1 int, 2 bool */ char cmd[128], json[1024]; } UiCmd;
/* 1 = every line present and sane */
static int uicmd_parse(const char *s, UiCmd *u) {
    memset(u, 0, sizeof(*u)); u->pin = u->pout = u->ostr = u->oprm = u->oint = -1;
    while (*s) {
        char line[1200]; size_t n = strcspn(s, "\r\n");
        if (n < sizeof(line)) {
            unsigned long long a = 0; memcpy(line, s, n); line[n] = 0;
            if (sscanf(line, "lib %llx", &a) == 1) u->lib = a;
            else if (sscanf(line, "parse %llx %d %d", &a, &u->pin, &u->pout) == 3) u->parse = a;
            else if (sscanf(line, "int %llx %d %d", &a, &u->pin, &u->pout) == 3) { u->parse = a; u->kind = 1; }
            else if (sscanf(line, "bool %llx %d %d", &a, &u->pin, &u->pout) == 3) { u->parse = a; u->kind = 2; }
            else if (sscanf(line, "target %llx", &a) == 1) u->target = a;
            else if (sscanf(line, "func %llx %d %d %d %d", &a, &u->ostr, &u->oprm, &u->oint, &u->ival) == 5) u->func = a;
            else if (!strncmp(line, "cmd ", 4)) { strncpy(u->cmd, line + 4, sizeof(u->cmd) - 1); }
            else if (!strncmp(line, "json ", 5)) { strncpy(u->json, line + 5, sizeof(u->json) - 1); }
        }
        s += n; while (*s == '\r' || *s == '\n') s++;
    }
    return u->lib && u->parse && u->target && u->func && u->cmd[0] && u->json[0] && u->pin >= 0 && u->pin < 256 && u->pout >= 0 &&
           u->pout < 256 && u->ostr >= 0 && u->ostr < 256 && u->oprm >= 0 && u->oprm < 256 && u->oint < 256;
}
#ifndef UICMD_TEST
static void uicmd_fstr(uint8_t *dst, const char *s, wchar_t *mem, int cap) {
    int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, mem, cap);
    *(wchar_t **)dst = mem; *(int32_t *)(dst + 8) = n; *(int32_t *)(dst + 12) = n;
}
__declspec(dllexport) int sc6hook_uicmd(void *L) {
    (void)L;
    wchar_t path[MAX_PATH]; swprintf(path, MAX_PATH, L"%ls\\sc6hook_uicmd.txt", g_dir);
    FILE *f = _wfopen(path, L"rb"); if (!f) return 0;
    static char txt[4096]; txt[fread(txt, 1, sizeof(txt) - 1, f)] = 0; fclose(f); _wremove(path);
    static UiCmd u;
    if (!uicmd_parse(txt, &u)) { hlog("uicmd: incomplete command file"); return 0; }
    uint8_t *pb = VirtualAlloc(NULL, 8192, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);   /* kept: the data object lives in it */
    if (!pb) return 0;
    ProcessEventFn pe = (ProcessEventFn)((uint8_t *)GetModuleHandleW(NULL) + RVA_PROCESS_EVENT);
    g_dfault[0] = 0;
    __try {
        if (u.kind == 1) *(int32_t *)(pb + u.pin) = atoi(u.json);
        else if (u.kind == 2) pb[u.pin] = !strcmp(u.json, "true");
        else uicmd_fstr(pb + u.pin, u.json, (wchar_t *)(pb + 2048), 1024);
        pe((void *)(uintptr_t)u.lib, (void *)(uintptr_t)u.parse, pb);
        uint8_t *call = pb + 1024;
        uicmd_fstr(call + u.ostr, u.cmd, (wchar_t *)(pb + 4608), 128);
        memcpy(call + u.oprm, pb + u.pout, 0x18);
        if (u.oint >= 0) *(int32_t *)(call + u.oint) = u.ival;
        pe((void *)(uintptr_t)u.target, (void *)(uintptr_t)u.func, call);
        hlog("uicmd: %s %s sent", u.cmd, u.json);
    } __except (direct_filter(GetExceptionInformation())) { hlog("uicmd: FAULT in %s: %s", u.cmd, g_dfault); }
    return 0;
}
/* the mod opens the game's own lists (move list, lessons, controls) from the hidden pause menu with these keys */
__declspec(dllexport) int sc6hook_key_down(void *L) { (void)L; ov_game_key(VK_DOWN); return 0; }
__declspec(dllexport) int sc6hook_key_up(void *L) { (void)L; ov_game_key(VK_UP); return 0; }
__declspec(dllexport) int sc6hook_key_enter(void *L) { (void)L; ov_game_key(VK_RETURN); return 0; }
/* Character Creation (main.lua): its list of fighters is open; step over the stickers page */
__declspec(dllexport) int sc6hook_creator_lock(void *L) { (void)L; InterlockedExchange64(&g_cre_lock, (LONG64)(GetTickCount64() + 1000)); return 0; }
/* a Creation scene is up: the game gets no connection out of this PC (netoff.inc.c) */
__declspec(dllexport) int sc6hook_net_off(void *L) { (void)L; InterlockedExchange64(&g_net_off, (LONG64)(GetTickCount64() + 3000)); return 0; }
static int cre_tap(WORD b) {
    int vk = cre_step_key((int)g_key_vk, (ULONGLONG)g_key_at, GetTickCount64());
    if (vk) { ov_game_key(vk); return 0; }
    InterlockedExchange(&g_tap_btn, b); InterlockedExchange64(&g_tap_at, (LONG64)GetTickCount64()); return 0;
}
__declspec(dllexport) int sc6hook_pad_lb(void *L) { (void)L; return cre_tap(0x0100); }
__declspec(dllexport) int sc6hook_pad_rb(void *L) { (void)L; return cre_tap(0x0200); }
/* Practice: reset the positions the way the game's own LB + RB does (autopad.inc.c g_reset_until) */
__declspec(dllexport) int sc6hook_pad_reset(void *L) {
    (void)L;
    InterlockedExchange64(&g_reset_until, (LONG64)(GetTickCount64() + PAD_RESET_MS));
    static int n; if (n++ < 20) hlog("practice: position reset - LB + RB for %d ms%s", PAD_RESET_MS, g_xget_real ? "" : " (XInput not hooked: no effect)");
    return 0;
}
#endif
