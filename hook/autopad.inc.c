/* SPDX-License-Identifier: MIT */
/* autopad.inc.c - virtual gamepads for unattended runs, #included by sc6hook.c.
 *
 * The game imports XInputGetState from xinput1_3.dll by ordinal 2. We patch that one import-table slot. While the
 * autopilot is on, pads 0 and 1 are reported as connected virtual pads whose buttons come from a command script;
 * pads 2-3 and everything while it is off pass straight through to the real XInputGetState.
 *
 * Command file sc6hook_pad.txt (written by tools/autorun.py), polled every 50 ms:
 *   line 1: "seq=N on" | "seq=N off"      a new N starts the script below (on) or ends the autopilot (off)
 *   then one command per line:
 *     <pad> <BUTTON[+BUTTON...]> <ms>     pad = 0, 1 or both; hold for ms, then release for 120 ms
 *     wait <ms>
 *   BUTTON: A B X Y START BACK UP DOWN LEFT RIGHT LB RB LT RT LS RS
 * When the script has run, sc6hook_padack.txt gets "seq=N done". Turning on/off posts WM_DEVICECHANGE to the game
 * window so UE's XInput layer re-checks which pads are connected.
 */
#include <dbt.h>

typedef struct { WORD wButtons; BYTE bLeftTrigger, bRightTrigger; SHORT sThumbLX, sThumbLY, sThumbRX, sThumbRY; } XPad;
typedef struct { DWORD dwPacketNumber; XPad Gamepad; } XState;
typedef DWORD (WINAPI *XGetStateFn)(DWORD, XState *);

static XGetStateFn g_xget_real;
static void **g_xget_slot;
static volatile LONG g_pad_on;
static volatile LONG g_pad_btn[2], g_pad_trig[2];   /* trig: bit0 LT, bit1 RT */
static volatile LONG g_pad_packet;

static volatile LONG g_ov_capture;     /* overlay.inc.c: the launcher's overlay is up - the game gets idle pads */
static volatile LONG g_ov_watching;    /* overlay.inc.c: a spectator's watch view is up - the player's pads stay away from the game */
static volatile LONG g_tune_idle;      /* sc6hook.c window_poll: HDR tuning ('tune') - the pad drives the launcher's panel, not the fighter */
static volatile LONG g_dc_lost;        /* overlay.inc.c device filter: slots the game itself read as not connected */
/* Practice position reset (2026-12-21): until this tick the game sees LB + RB and nothing else, the game's own reset
 * combo, instant and with control at once. TrainingModePositionReset (what the mod called before) left the fighters
 * without control for a second or two. Set by sc6hook_pad_reset (uicmd.inc.c), which the mod calls. */
static volatile LONG64 g_reset_until;
#define PAD_RESET_MS 100
static volatile LONG64 g_tap_at; static volatile LONG g_tap_btn;   /* one press for the game: 70 ms of nothing, then the button for 80 ms */
static DWORD xget_read(DWORD idx, XState *st);
static DWORD WINAPI xget_hook(DWORD idx, XState *st) {
    DWORD r = xget_read(idx, st);
    if (idx == 0) fi_mark(0);
    if (r == ERROR_DEVICE_NOT_CONNECTED && idx < 4) InterlockedOr(&g_dc_lost, 1L << idx);
    static WORD stuck[4];
    if (r == ERROR_SUCCESS && idx < 4 && st) st->Gamepad.wButtons = pm_release(st->Gamepad.wButtons, g_ov_capture, &stuck[idx]);
    /* while watching, only the autopilot's virtual pads (indexes 0-1 while it runs) reach the game */
    if (r == ERROR_SUCCESS && idx < 4 && st && (g_ov_capture || ((g_ov_watching || g_tune_idle || g_pm_hidden) && !(g_pad_on && idx < 2)))) memset(&st->Gamepad, 0, sizeof(st->Gamepad));
    else if (r == ERROR_SUCCESS && idx < 4 && st) {
        st->Gamepad.wButtons = pm_mask(st->Gamepad.wButtons, g_pm_flags);
        if ((ULONGLONG)g_reset_until > GetTickCount64()) st->Gamepad.wButtons = 0x0100 | 0x0200;   /* LB + RB: the game's reset */
        ULONGLONG t = GetTickCount64();
        if ((ULONGLONG)g_cre_lock > t) st->Gamepad.wButtons = cre_mask(st->Gamepad.wButtons);
        if ((ULONGLONG)g_tap_at + 150 > t) st->Gamepad.wButtons = t >= (ULONGLONG)g_tap_at + 70 ? (WORD)g_tap_btn : 0;
    }
    /* the launcher's bindings (sc6hook.c, binds.inc.c): what this slot gave the game, and the left stick switched off */
    if (idx < 4) InterlockedExchange(&g_bind_conn[idx], r == ERROR_SUCCESS);
    if (idx < 4) InterlockedExchange(&g_bind_seen[idx], r == ERROR_SUCCESS && st ? (LONG)binds_pad(st->Gamepad.wButtons, st->Gamepad.bLeftTrigger, st->Gamepad.bRightTrigger) : 0);
    if (r == ERROR_SUCCESS && idx < 4 && st) { Binds b = binds_now(); if (binds_stick_off(&b, g_inputlog != 0)) st->Gamepad.sThumbLX = st->Gamepad.sThumbLY = 0; }
    return r;
}
/* pad state before the overlay's capture: the virtual pad while the autopilot runs, else the real XInputGetState */
static DWORD xget_read(DWORD idx, XState *st) {
    if (g_pad_on && idx < 2 && st) {
        memset(st, 0, sizeof(*st));
        st->dwPacketNumber = (DWORD)g_pad_packet;
        st->Gamepad.wButtons = (WORD)g_pad_btn[idx];
        st->Gamepad.bLeftTrigger = (g_pad_trig[idx] & 1) ? 255 : 0;
        st->Gamepad.bRightTrigger = (g_pad_trig[idx] & 2) ? 255 : 0;
        return ERROR_SUCCESS;
    }
    { PadX p; DWORD n;                                   /* a controller that is not Xbox-type, in this slot (padsdev.inc.c) */
      if (st && pd_get(idx, &p, &n)) {
          memset(st, 0, sizeof(*st));
          st->dwPacketNumber = n; st->Gamepad.wButtons = p.buttons; st->Gamepad.bLeftTrigger = p.lt; st->Gamepad.bRightTrigger = p.rt;
          st->Gamepad.sThumbLX = p.lx; st->Gamepad.sThumbLY = p.ly; st->Gamepad.sThumbRX = p.rx; st->Gamepad.sThumbRY = p.ry;
          return ERROR_SUCCESS;
      } }
    { DWORD r = g_xget_real ? g_xget_real(idx, st) : ERROR_DEVICE_NOT_CONNECTED;
      if (r == ERROR_SUCCESS && st && st->Gamepad.wButtons) pd_real_used();       /* the overlay's icons follow the pad in use */
      return r; }
}
static int pd_real(DWORD slot) { XState st; return g_xget_real && g_xget_real(slot, &st) == ERROR_SUCCESS; }

static int pad_patch_iat(void) {
    uint8_t *base = (uint8_t *)GetModuleHandleW(NULL);
    __try {
        IMAGE_DOS_HEADER *dos = (IMAGE_DOS_HEADER *)base;
        IMAGE_NT_HEADERS64 *nt = (IMAGE_NT_HEADERS64 *)(base + dos->e_lfanew);
        IMAGE_DATA_DIRECTORY dd = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
        for (IMAGE_IMPORT_DESCRIPTOR *d = (IMAGE_IMPORT_DESCRIPTOR *)(base + dd.VirtualAddress); d->Name; d++) {
            if (_stricmp((const char *)(base + d->Name), "xinput1_3.dll")) continue;
            IMAGE_THUNK_DATA64 *o = (IMAGE_THUNK_DATA64 *)(base + d->OriginalFirstThunk);
            void **f = (void **)(base + d->FirstThunk);
            for (; o->u1.Ordinal; o++, f++) {
                if (IMAGE_SNAP_BY_ORDINAL64(o->u1.Ordinal) && IMAGE_ORDINAL64(o->u1.Ordinal) == 2) {
                    DWORD old;
                    if (!VirtualProtect(f, sizeof(void *), PAGE_READWRITE, &old)) return 0;
                    g_xget_real = (XGetStateFn)*f;
                    InterlockedExchangePointer(f, (void *)xget_hook);
                    VirtualProtect(f, sizeof(void *), old, &old);
                    g_xget_slot = f;
                    return 1;
                }
            }
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { return 0; }
    return 0;
}

static BOOL CALLBACK pad_devchange_cb(HWND w, LPARAM lp) {
    DWORD pid = 0; GetWindowThreadProcessId(w, &pid);
    if (pid == GetCurrentProcessId()) PostMessageW(w, WM_DEVICECHANGE, DBT_DEVNODES_CHANGED, 0);
    (void)lp; return TRUE;
}
static volatile LONG g_dc_pass;          /* overlay.inc.c device filter: the next WM_DEVICECHANGE goes through */
static void pad_devchange(void) { InterlockedExchange(&g_dc_pass, 1); EnumWindows(pad_devchange_cb, 0); }

static void pad_set(int which, WORD btn, LONG trig) {
    for (int p = 0; p < 2; p++) if (which == p || which == 2) { InterlockedExchange(&g_pad_btn[p], btn); InterlockedExchange(&g_pad_trig[p], trig); }
    InterlockedIncrement(&g_pad_packet);
}

static int pad_parse_buttons(char *s, WORD *btn, LONG *trig) {
    static const struct { const char *n; WORD b; } T[] = {
        {"A", 0x1000}, {"B", 0x2000}, {"X", 0x4000}, {"Y", 0x8000}, {"START", 0x10}, {"BACK", 0x20},
        {"UP", 0x1}, {"DOWN", 0x2}, {"LEFT", 0x4}, {"RIGHT", 0x8}, {"LB", 0x100}, {"RB", 0x200}, {"LS", 0x40}, {"RS", 0x80} };
    *btn = 0; *trig = 0;
    for (char *t = strtok(s, "+"); t; t = strtok(NULL, "+")) {
        int ok = 0;
        if (!_stricmp(t, "LT")) { *trig |= 1; ok = 1; }
        else if (!_stricmp(t, "RT")) { *trig |= 2; ok = 1; }
        else for (size_t i = 0; i < sizeof(T) / sizeof(T[0]); i++) if (!_stricmp(t, T[i].n)) { *btn |= T[i].b; ok = 1; break; }
        if (!ok) return 0;
    }
    return 1;
}

static void pad_ack(long seq, const char *what) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_padack.txt", g_dir);
    FILE *f = _wfopen(p, L"w"); if (f) { fprintf(f, "seq=%ld %s\n", seq, what); fclose(f); }
}

/* a hold that a newer script (another seq in sc6hook_pad.txt) cuts short; 1 if it was cut */
static int pad_hold(DWORD ms, long seq) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_pad.txt", g_dir);
    for (ULONGLONG end = GetTickCount64() + ms; GetTickCount64() < end; ) {
        Sleep(50);
        FILE *f = _wfopen(p, L"r"); long cur = -1; char line[64];
        if (f) { if (fgets(line, sizeof(line), f)) sscanf(line, "seq=%ld", &cur); fclose(f); }
        if (cur != -1 && cur != seq) return 1;
    }
    return 0;
}

/* The mod presses START at the title once a second (main.lua, seq 1800000001..1800000040) until the title moves on.
 * The scene it sees still says "title" for a moment after the title took a press, so one or two more presses landed on
 * the main menu and opened its first item, Libra of Souls (2026-12-11). Once the game has asked for the main menu
 * (the ChangeScene recorder, direct.inc.c) those scripts are dropped; a ChangeScene("title") allows them again. */
static volatile LONG g_title_left;
#define PAD_TITLE_SEQ(s) ((s) >= 1800000001L && (s) <= 1800000040L)

static DWORD WINAPI pad_thread(LPVOID arg) {
    (void)arg;
    long last_seq = -1;
    for (;;) {
        Sleep(50);
        wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_pad.txt", g_dir);
        FILE *f = _wfopen(p, L"r");
        if (!f) continue;
        char line[256]; long seq = -1; char onoff[8] = "";
        if (!fgets(line, sizeof(line), f) || sscanf(line, "seq=%ld %7s", &seq, onoff) < 2 || seq == last_seq) { fclose(f); continue; }
        last_seq = seq;
        if (!_stricmp(onoff, "off")) {
            fclose(f);
            pad_set(2, 0, 0);
            if (g_pad_on) { InterlockedExchange(&g_pad_on, 0); pad_devchange(); hlog("autopad: off (seq %ld)", seq); }
            pad_ack(seq, "done");
            continue;
        }
        if (PAD_TITLE_SEQ(seq) && g_title_left) {
            fclose(f);
            hlog("autopad: seq %ld (START at the title) dropped - the game already left the title", seq);
            pad_ack(seq, "done");
            continue;
        }
        if (!g_pad_on) {
            pad_set(2, 0, 0);
            InterlockedExchange(&g_pad_on, 1); pad_devchange();
            hlog("autopad: on (seq %ld), real XInputGetState %p", seq, (void *)g_xget_real);
            Sleep(300);
        }
        int n = 0, bad = 0;
        while (fgets(line, sizeof(line), f)) {
            char a[32] = "", b[96] = ""; int ms = 0;
            int k = sscanf(line, "%31s %95s %d", a, b, &ms);
            if (k <= 0 || a[0] == '#') continue;
            if (!_stricmp(a, "wait") && k >= 2) { Sleep((DWORD)atoi(b)); n++; continue; }
            if (k < 3) { bad++; continue; }
            int which = !_stricmp(a, "both") ? 2 : atoi(a);
            WORD btn; LONG trig;
            if (which < 0 || which > 2 || !pad_parse_buttons(b, &btn, &trig)) { bad++; continue; }
            if (PAD_TITLE_SEQ(seq) && g_title_left) break;        /* the title moved on while this script waited */
            pad_set(which, btn, trig);
            int cut = pad_hold((DWORD)(ms > 0 ? ms : 100), seq);
            pad_set(which, 0, 0);
            if (cut) { hlog("autopad: seq %ld cut short by a newer script", seq); break; }
            Sleep(120);
            n++;
        }
        fclose(f);
        hlog("autopad: seq %ld ran %d command(s)%s", seq, n, bad ? " (some lines not understood)" : "");
        pad_ack(seq, bad ? "done-with-errors" : "done");
    }
}

static void pad_init(void) {
    hlog("creator offline: %d of the game's network calls guarded", net_patch((uint8_t *)GetModuleHandleW(NULL)));
    if (pad_patch_iat()) {
        hlog("autopad: XInputGetState import patched (slot %p, real %p)", (void *)g_xget_slot, (void *)g_xget_real);
        HANDLE t = CreateThread(NULL, 0, pads_thread, NULL, 0, NULL); if (t) CloseHandle(t);
        di_patch();
        t = CreateThread(NULL, 0, pad_thread, NULL, 0, NULL);
        if (t) CloseHandle(t);
    } else hlog("autopad: XInputGetState import not found; autopilot unavailable");
}
