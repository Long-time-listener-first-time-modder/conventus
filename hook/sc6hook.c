/* SPDX-License-Identifier: MIT */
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
 *
 * Netplay (mode=netplay side=1|2 delay=D bridge=PORT [timeout=ms] [trace=1]):
 *  Frame key = (round, GameTime) read from the battle's input log (address in sc6hook_battle.txt, written by the mod).
 *  Each new frame k: the local pad (read via player index 0) is scheduled for k+D, stored and sent to the bridge
 *  (127.0.0.1:PORT) with the previous 7 entries for loss tolerance. The game is fed local[k] / remote[k]; if remote[k]
 *  has not arrived the game thread waits (lockstep stall) up to `timeout` ms, then uses 0 and counts a timeout.
 *  Frames with GameTime < D use 0 on both sides. Side 1: local drives player index 0; side 2: local drives index 1.
 *  Packet: 'S' '6' ver=1 type, then type 1 HELLO (no body) | type 2 INPUTS: i32 round, i32 first_gt, u8 n, u32 bits[n].
 *
 * Rollback lab (mode=rblab rbhash=0|1 rbdet=K rbreps=N): calls the game's own battle serializer / deserializer to
 * measure state size, save/load cost and determinism. See rblab.inc.c.
 */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <tlhelp32.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <ctype.h>
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "user32.lib")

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
static int g_inst;              /* 0 = first game process using this mod folder; 1 = a second one (files in inst1\) */
static HANDLE g_inst_lock;
static void scene_hook_init(void);
/* frame interpolation (interp.inc.c): when the pad was read [0] and the input fetched [1]; nothing until it is asked for */
static volatile LONG g_fi_started;
static volatile double g_fi_t[2];
static double fi_qpc(void) {
    static LARGE_INTEGER f; LARGE_INTEGER t;
    if (!f.QuadPart) QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart / (double)f.QuadPart;
}
static void fi_mark(int i) { if (g_fi_started) g_fi_t[i] = fi_qpc(); }
/* Build stamp (version guard, docs/design/specs/2026-12-10-version-guard-design.md). Bump SC6_NETCODE together with
 * NETCODE in bridge/src/config.js, MOD_NETCODE in main.lua and NETCODE in rust-server hub/mod.rs whenever the netcode,
 * the input format, a control file format or the bridge protocol changes: builds with different numbers never play
 * each other. The exported marker is how the launcher reads the stamp from the file on disk. */
#define SC6_NETCODE 1
#define SC6_STR2(x) #x
#define SC6_STR(x) SC6_STR2(x)
__declspec(dllexport) const char sc6hook_build[] = "SC6HOOK-BUILD netcode=" SC6_STR(SC6_NETCODE) ";";
/* sc6hook_info.txt: what this game process loaded (netcode) and whether the input hook went in (hooks=ok|refused:
 * refused = the game code is not the one this build knows, i.e. SOULCALIBUR VI was updated). */
static void write_info(const char *hooks);
static void transition_hook_init(void);
static volatile LONG g_two_inst;   /* instance 0: a second instance is running (the shared battle file is not ours) */
static uint8_t *g_target;
static uint8_t *g_tramp;
static uint8_t g_saved[PATCH_LEN];
static volatile LONG g_installed;

/* control state, written by the control thread, read by the hook */
enum { MODE_OFF = 0, MODE_TEST = 1, MODE_NETPLAY = 2, MODE_RBLAB = 3, MODE_GGPO = 4, MODE_REPLAY = 5 };
static volatile LONG g_mode = MODE_OFF;
static volatile LONG g_player = 1;
#define MAX_PHASES 8
static volatile LONG g_nphases;
static uint32_t g_phase_val[MAX_PHASES];
static uint32_t g_phase_ms[MAX_PHASES];
static volatile LONG64 g_test_start;

static volatile LONG64 g_calls[2];
static volatile LONG64 g_injected;

/* ---- netplay state ---- */
static volatile LONG g_side = 1, g_delay = 3, g_bridge_port = 7471, g_timeout_ms = 5000, g_trace;
static volatile LONG64 g_inputlog;               /* address of ALuxBattleFrameInputLog (from sc6hook_battle.txt) */
static volatile LONG64 g_manager;                /* address of ALuxBattleManager (from sc6hook_battle.txt, may be 0) */
static SOCKET g_sock = INVALID_SOCKET;
static struct sockaddr_in g_bridge;
#define RING 1024
typedef struct { volatile LONG64 tag; volatile LONG bits; } Slot;   /* tag = (round << 32) | (gt + 1), 0 = empty */
static Slot g_local[RING], g_remote[RING];
static int32_t g_kround = -1, g_kgt = -1;        /* current frame key (game thread only) */
static uint32_t g_out[2];
static volatile LONG g_frame_ok;
static volatile LONG64 g_frames, g_stall_frames, g_stall_ms, g_timeouts, g_pkts_in, g_pkts_out, g_max_wait_ms;
static volatile LONG64 g_last_sent, g_last_sent_tick;   /* newest scheduled (round << 32 | gt) and when */
static volatile LONG64 g_local_active;                   /* fight frames where the local pad (slot 0) was non-zero */
#define TRACE_MAX 65536
typedef struct { int32_t r, gt; uint32_t o0, o1; } TraceRec;
static TraceRec g_trace_buf[TRACE_MAX];
static volatile LONG g_trace_w, g_trace_r;

/* ------------------------------------------------------------------ logging */
static void hlog(const char *fmt, ...) {
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\sc6hook.log", g_dir);
    FILE *f = _wfopen(path, L"a");
    if (!f) return;
    SYSTEMTIME t; GetLocalTime(&t);
    fprintf(f, "[%04d-%02d-%02d %02d:%02d:%02d.%03d] ", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds);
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

static LONG64 slot_tag(int32_t r, int32_t gt) { return ((LONG64)(uint32_t)r << 32) | (uint32_t)(gt + 1); }

static void slot_put(Slot *t, int32_t r, int32_t gt, uint32_t bits) {
    Slot *s = &t[(uint32_t)gt % RING];
    InterlockedExchange64(&s->tag, 0);               /* invalidate while the value changes */
    InterlockedExchange(&s->bits, (LONG)bits);
    InterlockedExchange64(&s->tag, slot_tag(r, gt));
}

static int slot_get(Slot *t, int32_t r, int32_t gt, uint32_t *bits) {
    Slot *s = &t[(uint32_t)gt % RING];
    LONG64 want = slot_tag(r, gt);
    if (InterlockedCompareExchange64(&s->tag, 0, 0) != want) return 0;
    *bits = (uint32_t)InterlockedCompareExchange(&s->bits, 0, 0);
    /* re-check: a newer frame may have reused the slot while we read */
    return InterlockedCompareExchange64(&s->tag, 0, 0) == want;
}

static int read_key(int32_t *r, int32_t *gt) {
    uint8_t *il = (uint8_t *)(uintptr_t)g_inputlog;
    if (!il) return 0;
    __try {
        *r = *(volatile int32_t *)(il + 0x3A0);
        *gt = *(volatile int32_t *)(il + 0x3A4);
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        InterlockedExchange64(&g_inputlog, 0);
        return 0;
    }
    return *r >= 0 && *r <= 9 && *gt >= 0 && *gt < 10000000;
}

static void send_inputs(int32_t r, int32_t last_gt) {
    if (g_sock == INVALID_SOCKET) return;
    uint8_t pkt[13 + 4 * 8];
    uint32_t bits[8];
    int32_t first = last_gt - 7;
    if (first < 0) first = 0;
    uint8_t n = 0;
    for (int32_t gt = first; gt <= last_gt; gt++) {
        uint32_t b;
        if (!slot_get(g_local, r, gt, &b)) {
            if (n == 0) { first = gt + 1; continue; }   /* skip leading gaps (round start) */
            break;
        }
        bits[n++] = b;
    }
    if (!n) return;
    pkt[0] = 'S'; pkt[1] = '6'; pkt[2] = 1; pkt[3] = 2;
    memcpy(pkt + 4, &r, 4); memcpy(pkt + 8, &first, 4); pkt[12] = n;
    memcpy(pkt + 13, bits, 4u * n);
    sendto(g_sock, (const char *)pkt, 13 + 4 * n, 0, (struct sockaddr *)&g_bridge, sizeof(g_bridge));
    InterlockedIncrement64(&g_pkts_out);
}

static uint32_t wait_remote(int32_t r, int32_t gt) {
    uint32_t b;
    if (slot_get(g_remote, r, gt, &b)) return b;
    ULONGLONG t0 = GetTickCount64();
    InterlockedIncrement64(&g_stall_frames);
    /* The first frames of a round may wait much longer: the two PCs finish loading / intros at different times and
     * this wait is what lines them up. Later frames use the normal timeout. */
    LONG limit = gt < g_delay + 120 ? (g_timeout_ms > 20000 ? g_timeout_ms : 20000) : g_timeout_ms;
    for (int spins = 0;; spins++) {
        if (slot_get(g_remote, r, gt, &b)) break;
        if ((LONG)(GetTickCount64() - t0) > limit) { InterlockedIncrement64(&g_timeouts); b = 0; break; }
        if (spins < 2000) SwitchToThread(); else Sleep(1);
    }
    LONG64 waited = (LONG64)(GetTickCount64() - t0);
    InterlockedExchangeAdd64(&g_stall_ms, waited);
    if (waited > g_max_wait_ms) InterlockedExchange64(&g_max_wait_ms, waited);
    return b;
}

static void netplay_frame(uint32_t local_raw, int32_t r, int32_t gt) {
    LONG d = g_delay;
    uint32_t lo = 0, re = 0;
    if (r == 9) {
        /* Pre-fight (stage/player intros): neutral input for both players, no network. The PCs see the battle start
         * at different frames, so lockstep only begins at round 0 frame 0, a point both reach. This also stops one
         * player skipping the intro on their PC only. */
        g_out[0] = g_out[1] = 0;
        InterlockedIncrement64(&g_frames);
        goto trace;
    }
    slot_put(g_local, r, gt + d, local_raw & 0xFFFF);
    if (local_raw & 0xFFFF) InterlockedIncrement64(&g_local_active);   /* diagnostic: frames the local pad had input */
    send_inputs(r, gt + d);
    /* remember the newest scheduled frame: resend_thread repeats it so a lost final packet is still delivered */
    InterlockedExchange64(&g_last_sent, ((LONG64)(uint32_t)r << 32) | (uint32_t)(gt + d));
    InterlockedExchange64(&g_last_sent_tick, (LONG64)GetTickCount64());
    if (gt >= d) {
        if (!slot_get(g_local, r, gt, &lo)) lo = 0;
        re = wait_remote(r, gt);
    }
    if (g_side == 1) { g_out[0] = lo; g_out[1] = re; } else { g_out[0] = re; g_out[1] = lo; }
    InterlockedIncrement64(&g_frames);
trace:
    if (g_trace) {
        LONG w = g_trace_w;
        if (w - g_trace_r < TRACE_MAX) {
            TraceRec *t = &g_trace_buf[w % TRACE_MAX];
            t->r = r; t->gt = gt; t->o0 = g_out[0]; t->o1 = g_out[1];
            InterlockedExchange(&g_trace_w, w + 1);
        }
    }
}

#include "rblab.inc.c"
#include "practice.inc.c"
/* the launcher's button bindings (binds.inc.c): written by the worker loop from sc6hook_binds.txt, read on the game's
 * thread. g_bind_seen: each controller slot as the game was last given it (after the overlay's capture and the Practice
 * menu's mask), so a button the game may not see presses nothing through the bindings either. */
#include "binds.inc.c"
static volatile LONG g_bind_acts, g_bind_flags = 2;   /* flags: bit0 bindings on, bit1 the left stick moves */
static volatile LONG g_bind_seen[4], g_bind_conn[4];
static Binds binds_now(void) {
    Binds b; LONG f = g_bind_flags;
    b.on = f & 1; b.stick = (f >> 1) & 1; b.acts = (uint32_t)g_bind_acts;
    return b;
}
/* the local pad's word for a launcher fight (lockstep / GGPO): every connected controller, one player per PC */
static uint32_t binds_local(uint32_t word) {
    Binds b = binds_now();
    if (!b.on) return word;
    uint32_t pad = 0;
    for (int i = 0; i < 4; i++) pad |= (uint32_t)g_bind_seen[i];
    static ULONGLONG held_at;                /* when a bound button was last down (the game's thread only) */
    ULONGLONG now = GetTickCount64();
    if (binds_held(pad)) held_at = now;
    ULONGLONG idle = now - held_at;
    return binds_local_word(&b, word, pad, idle > 60000 ? 60000 : (uint32_t)idle);
}
static uint32_t binds_practice(uint32_t word) {
    uint32_t pad = 0; int pads = 0;
    for (int i = 0; i < 4; i++) { pad |= (uint32_t)g_bind_seen[i]; pads += g_bind_conn[i] != 0; }
    return binds_not_ours(word, pad, pads) ? word : binds_local(word);
}
static void binds_poll(void) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_binds.txt", g_dir);
    char s[256] = ""; FILE *f = _wfopen(p, L"r"); Binds b;
    if (f) { if (!fgets(s, sizeof(s), f)) s[0] = 0; fclose(f); }
    for (char *e = s + strlen(s); e > s && (e[-1] == '\n' || e[-1] == '\r' || e[-1] == ' '); ) *--e = 0;
    binds_parse(s, &b);
    LONG flags = (b.on ? 1 : 0) | (b.stick ? 2 : 0);
    if (flags == g_bind_flags && (LONG)b.acts == g_bind_acts) return;
    InterlockedExchange(&g_bind_acts, (LONG)b.acts);
    InterlockedExchange(&g_bind_flags, flags);
    if (b.on) hlog("binds: launcher bindings (%s)", s);
    else hlog("binds: the game's own button settings");
}
/* controllers that are not Xbox-type: read here, shown to the game as Xbox pads (pads.inc.c, padsdev.inc.c, padsdi.inc.c) */
#include "pads.inc.c"
static int pd_real(DWORD slot);
static void pd_new(void);
#include "padsdev.inc.c"
#include "padsdi.inc.c"
#include "netoff.inc.c"
#include "autopad.inc.c"
#include "ggposess.inc.c"
#include "replay.inc.c"

/* the overlay (overlay.inc.c): what it needs from the rest of the DLL */
static BOOL CALLBACK window_enum(HWND h, LPARAM lp);
static HWND ov_find_game(void) { HWND h = NULL; EnumWindows(window_enum, (LPARAM)&h); return h; }
/* the overlay reads every connected controller (one player per PC; the pad may sit at any XInput index) */
static DWORD ov_read_pad(XState *st) {
    DWORD r = ERROR_DEVICE_NOT_CONNECTED; XState one;
    memset(st, 0, sizeof(*st));
    for (DWORD i = 0; i < 4; i++) {
        if (xget_read(i, &one) != ERROR_SUCCESS) continue;
        r = ERROR_SUCCESS;
        st->Gamepad.wButtons |= one.Gamepad.wButtons;
        if (abs(one.Gamepad.sThumbLX) > abs(st->Gamepad.sThumbLX)) st->Gamepad.sThumbLX = one.Gamepad.sThumbLX;
        if (abs(one.Gamepad.sThumbLY) > abs(st->Gamepad.sThumbLY)) st->Gamepad.sThumbLY = one.Gamepad.sThumbLY;
    }
    return r;
}
static int ov_bridge_port(void) { return (int)g_bridge_port; }
static int ov_game_focused(HWND g) { return GetForegroundWindow() == g; }
static int ov_hello_ok(void) { return g_mode != MODE_NETPLAY; }   /* lockstep netplay owns the DLL address at the bridge */
static int ov_settings_path(wchar_t *p, size_t cap) {
    wchar_t la[MAX_PATH]; DWORD n = GetEnvironmentVariableW(L"LOCALAPPDATA", la, MAX_PATH);
    if (!n || n >= MAX_PATH) return 0;
    swprintf(p, cap, L"%ls\\SoulcaliburVI\\Saved\\Config\\WindowsNoEditor\\GameUserSettings.ini", la);
    return 1;
}
static int ov_pad_family(void) { return pd_family(); }        /* whose button icons */
#include "overlay.inc.c"
/* a slot came or went: the device filter looks at once, whatever Windows reported before the controller was read */
static void pd_new(void) { InterlockedExchange64(&g_dc_at, (LONG64)GetTickCount64()); InterlockedExchange(&g_dc_pending, 1); }
static void ov_stats(OvStats *o) {
    o->running = g_mode == MODE_GGPO && g_gg && g_gg_running && !g_gg_dead;
    o->ping = g_gg_ping; o->rollbacks = g_gg_rollbacks; o->rbframes = g_gg_rbframes; o->stalls = g_gg_stalls;
}

static void ov_perf(OvPerf *o) { pf_read(fi_qpc(), o); }
/* what the session adds to a button's wait */
static int pf_extra(void) { return g_mode == MODE_GGPO ? (g_gg && g_gg_running && !g_gg_dead ? (int)g_gg_delay : 0) : g_mode == MODE_NETPLAY ? (int)g_delay : 0; }

static volatile LONG g_rb_reset_req;
static uint32_t g_last_pad1;
static int g_rb_scripted;

static uint8_t hook_fetch(void *src, int idx, uint32_t *out) {
    uint8_t r = ((FetchFn)g_tramp)(src, idx, out);
    if (idx == 0) fi_mark(1);
    if (idx == 0 || idx == 1) InterlockedIncrement64(&g_calls[idx]);
    if (!out) return r;
    /* Practice is the game's own Training mode: no netplay frame below, so the bindings go on the game's word right here */
    if (g_mode == MODE_OFF && idx == 0 && (g_pm_flags & PM_ON) && g_inputlog) { *out = binds_practice(*out); return r; }
    if (g_mode == MODE_TEST && idx == g_player) {
        *out = pattern_now();
        InterlockedIncrement64(&g_injected);
        return 1;
    }
    if (g_mode == MODE_NETPLAY) {
        if (idx == 0) {
            int32_t kr, kgt;
            if (!read_key(&kr, &kgt)) { InterlockedExchange(&g_frame_ok, 0); return r; }
            if (kr != g_kround || kgt != g_kgt) {
                g_kround = kr; g_kgt = kgt;
                /* Use *out whatever the return value: the game's caller ignores AL and always reads the output word
                 * (MOV EDX,[RSP+0x40] right after the call). Gating on r dropped the local pad (in-game test 08:03). */
                netplay_frame(binds_local(*out), kr, kgt);
            }
            InterlockedExchange(&g_frame_ok, 1);
            *out = g_out[0];
            return 1;
        }
        if (idx == 1 && g_frame_ok) { *out = g_out[1]; return 1; }
    }
    if (g_mode == MODE_GGPO) {
        if (idx == 0) {
            int32_t kr, kgt;
            if (!read_key(&kr, &kgt)) { InterlockedExchange(&g_frame_ok, 0); return r; }
            if (kr != g_kround || kgt != g_kgt) {
                g_kround = kr; g_kgt = kgt;
                ggpo_frame(binds_local(*out), kr, kgt);   /* *out = the local pad (slot 0), as in lockstep netplay; buttons as bound */
            }
            InterlockedExchange(&g_frame_ok, 1);
            *out = g_out[0];
            return 1;
        }
        if (idx == 1 && g_frame_ok) { *out = g_out[1]; return 1; }
    }
    if (g_mode == MODE_REPLAY) {             /* tournament spectator: both sides from the relayed inputs (replay.inc.c) */
        if (idx == 0) {
            int32_t kr, kgt;
            if (!read_key(&kr, &kgt)) { InterlockedExchange(&g_frame_ok, 0); return r; }
            if (kr != g_kround || kgt != g_kgt) { g_kround = kr; g_kgt = kgt; replay_frame(kr, kgt); }
            InterlockedExchange(&g_frame_ok, 1);
            *out = g_out[0];
            return 1;
        }
        if (idx == 1 && g_frame_ok) { *out = g_out[1]; return 1; }
    }
    if (g_mode == MODE_RBLAB) {
        if (idx == 0) {
            if (InterlockedExchange(&g_rb_reset_req, 0)) { rb_reset_experiment(); g_kround = -1; g_kgt = -1; }
            int32_t kr, kgt;
            if (!read_key(&kr, &kgt)) { g_rb_scripted = 0; return r; }
            if (kr != g_kround || kgt != g_kgt) {
                g_kround = kr; g_kgt = kgt;
                g_rb_scripted = rblab_frame(kr, kgt, *out & 0xFFFF, g_last_pad1, g_out);
            }
            if (g_rb_scripted) { *out = g_out[0]; return 1; }
        } else if (idx == 1) {
            g_last_pad1 = *out & 0xFFFF;
            if (g_rb_scripted) { *out = g_out[1]; return 1; }
        }
    }
    return r;
}

/* ---- tail-loss cover: re-send the newest inputs every 8 ms for up to 2 s after the last new frame ---- */
static DWORD WINAPI resend_thread(LPVOID arg) {
    (void)arg;
    for (;;) {
        Sleep(8);
        if (g_mode != MODE_NETPLAY || g_sock == INVALID_SOCKET) continue;
        LONG64 last = g_last_sent, tick = g_last_sent_tick;
        if (!tick || (LONG64)GetTickCount64() - tick > 2000) continue;
        send_inputs((int32_t)(last >> 32), (int32_t)(uint32_t)last);
    }
    return 0;
}

/* ---- netplay socket + receive thread ---- */
static DWORD WINAPI recv_thread(LPVOID arg) {
    (void)arg;
    uint8_t buf[512];
    for (;;) {
        SOCKET s = g_sock;
        if (s == INVALID_SOCKET) { Sleep(50); continue; }
        int n = recv(s, (char *)buf, sizeof(buf), 0);
        if (n <= 0) { Sleep(1); continue; }
        if (n < 13 || buf[0] != 'S' || buf[1] != '6' || buf[2] != 1 || buf[3] != 2) continue;
        int32_t r, first;
        memcpy(&r, buf + 4, 4); memcpy(&first, buf + 8, 4);
        int cnt = buf[12];
        if (cnt > 8 || n < 13 + 4 * cnt || r < 0 || r > 9 || first < 0) continue;
        for (int i = 0; i < cnt; i++) {
            uint32_t b; memcpy(&b, buf + 13 + 4 * i, 4);
            uint32_t have;
            if (!slot_get(g_remote, r, first + i, &have)) slot_put(g_remote, r, first + i, b);
        }
        InterlockedIncrement64(&g_pkts_in);
    }
    return 0;
}

static void netplay_open(void) {
    static int wsa;
    if (!wsa) {
        WSADATA w;
        if (WSAStartup(MAKEWORD(2, 2), &w) != 0) { hlog("netplay: WSAStartup failed"); return; }
        wsa = 1;
    }
    if (g_sock == INVALID_SOCKET) {
        SOCKET s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        struct sockaddr_in me; memset(&me, 0, sizeof(me));
        me.sin_family = AF_INET; me.sin_addr.s_addr = htonl(INADDR_LOOPBACK); me.sin_port = 0;
        if (s == INVALID_SOCKET || bind(s, (struct sockaddr *)&me, sizeof(me)) != 0) {
            hlog("netplay: socket/bind failed %d", WSAGetLastError());
            return;
        }
        g_sock = s;
        HANDLE t = CreateThread(NULL, 0, recv_thread, NULL, 0, NULL);
        if (t) CloseHandle(t);
        t = CreateThread(NULL, 0, resend_thread, NULL, 0, NULL);
        if (t) CloseHandle(t);
    }
    memset(&g_bridge, 0, sizeof(g_bridge));
    g_bridge.sin_family = AF_INET;
    g_bridge.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    g_bridge.sin_port = htons((u_short)g_bridge_port);
    memset((void *)g_local, 0, sizeof(g_local));
    memset((void *)g_remote, 0, sizeof(g_remote));
    g_kround = -1; g_kgt = -1;
}

static void netplay_hello(void) {
    if (g_sock == INVALID_SOCKET) return;
    uint8_t pkt[4] = { 'S', '6', 1, 1 };
    sendto(g_sock, (const char *)pkt, 4, 0, (struct sockaddr *)&g_bridge, sizeof(g_bridge));
}

static void flush_trace(void) {
    if (g_trace_r == g_trace_w) return;
    wchar_t path[MAX_PATH];
    swprintf(path, MAX_PATH, L"%ls\\sc6hook_trace.txt", g_dir);
    FILE *f = _wfopen(path, L"a");
    if (!f) return;
    while (g_trace_r != g_trace_w) {
        TraceRec *t = &g_trace_buf[g_trace_r % TRACE_MAX];
        fprintf(f, "%d %d %04x %04x\n", t->r, t->gt, t->o0, t->o1);
        InterlockedIncrement(&g_trace_r);
    }
    fclose(f);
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

/* frame interpolation: pictures at the screen's rate, the fight at 60 (off unless sc6hook_interp.txt asks for it) */
#include "interp.inc.c"
#include "ticktime.inc.c"
#include "events.inc.c"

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

/* sc6hook_window.txt: "hide" | "show" | "side" | "full" (written by the launcher/bridge). hide keeps the game window
 * (this process's top-level UnrealWindow) hidden, re-applied whenever the game shows it again (it is created after the
 * DLL loads); show makes it visible and brings it to the front once per change. side / full are the spectator watch
 * view (dock.inc.c): the window is placed beside the launcher's chat column or over the whole monitor, topmost, and
 * never takes the foreground (the launcher keeps it). Leaving side / full gives a normal whole-monitor window back. */
static BOOL CALLBACK window_enum(HWND h, LPARAM lp) {
    DWORD pid = 0; char cls[64] = "";
    GetWindowThreadProcessId(h, &pid);
    if (pid != GetCurrentProcessId() || GetWindow(h, GW_OWNER)) return TRUE;
    GetClassNameA(h, cls, sizeof(cls));
    if (strcmp(cls, "UnrealWindow")) return TRUE;
    *(HWND *)lp = h;
    return FALSE;
}
/* This process's own audio sessions (Windows per-app volume; nothing else on the PC is touched).
 * Sessions appear while the game boots, so the volume is re-applied. */
#include <mmdeviceapi.h>
#include <audiopolicy.h>
#pragma comment(lib, "ole32.lib")
static const GUID SC6_CLSID_MMDeviceEnumerator = { 0xBCDE0395, 0xE52F, 0x467C, { 0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E } };
static const GUID SC6_IID_IMMDeviceEnumerator = { 0xA95664D2, 0x9614, 0x4F35, { 0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6 } };
static const GUID SC6_IID_IAudioSessionManager2 = { 0x77AA99A0, 0x1BD6, 0x484F, { 0x8B, 0xC7, 0x2C, 0x65, 0x4C, 0x9A, 0x9B, 0x6F } };
static const GUID SC6_IID_IAudioSessionControl2 = { 0xBFB7FF88, 0x7239, 0x4FC9, { 0x8F, 0xA2, 0x07, 0xC9, 0x50, 0xBE, 0x9C, 0x6D } };
static const GUID SC6_IID_ISimpleAudioVolume = { 0x87CE5498, 0x68D6, 0x44E5, { 0x92, 0x15, 0x6D, 0xA4, 0x7E, 0xF8, 0x83, 0xD8 } };
/* Game sound follows the launcher: hidden -> master volume ramps to 0, shown -> ramps up to the Options volume
 * (sc6hook_volume.txt, 0-100) over AUD_FADE_MS, so the game's music crossfades with the launcher's instead of cutting in.
 * One thread owns this process's session volume (no SetMute, no second writer): it steps every 30 ms while a ramp
 * runs and re-applies every 2 s otherwise, since the game opens its audio sessions while it loads. */
#define AUD_FADE_MS 1500.0f
static volatile LONG g_aud_hide = -1;     /* -1 unknown yet, 0 shown, 1 hidden by the launcher */
static int aud_apply(float want) {        /* sets every session of this process to want; returns sessions changed */
    IMMDeviceEnumerator *en = NULL; IMMDevice *dev = NULL; IAudioSessionManager2 *mgr = NULL; IAudioSessionEnumerator *se = NULL;
    int n = 0, hit = 0;
    if (FAILED(CoCreateInstance(&SC6_CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &SC6_IID_IMMDeviceEnumerator, (void **)&en))) return 0;
    if (SUCCEEDED(en->lpVtbl->GetDefaultAudioEndpoint(en, eRender, eMultimedia, &dev)) &&
        SUCCEEDED(dev->lpVtbl->Activate(dev, &SC6_IID_IAudioSessionManager2, CLSCTX_ALL, NULL, (void **)&mgr)) &&
        SUCCEEDED(mgr->lpVtbl->GetSessionEnumerator(mgr, &se)) && SUCCEEDED(se->lpVtbl->GetCount(se, &n))) {
        for (int i = 0; i < n; i++) {
            IAudioSessionControl *c = NULL; IAudioSessionControl2 *c2 = NULL; ISimpleAudioVolume *v = NULL; DWORD pid = 0;
            if (FAILED(se->lpVtbl->GetSession(se, i, &c))) continue;
            if (SUCCEEDED(c->lpVtbl->QueryInterface(c, &SC6_IID_IAudioSessionControl2, (void **)&c2)) &&
                SUCCEEDED(c2->lpVtbl->GetProcessId(c2, &pid)) && pid == GetCurrentProcessId() &&
                SUCCEEDED(c->lpVtbl->QueryInterface(c, &SC6_IID_ISimpleAudioVolume, (void **)&v))) {
                BOOL m = FALSE; v->lpVtbl->GetMute(v, &m);
                if (m) v->lpVtbl->SetMute(v, FALSE, NULL);           /* undo a mute from an older build */
                float cur = -1; v->lpVtbl->GetMasterVolume(v, &cur);
                if (cur < want - 0.002f || cur > want + 0.002f) { v->lpVtbl->SetMasterVolume(v, want, NULL); hit++; }
            }
            if (v) v->lpVtbl->Release(v);
            if (c2) c2->lpVtbl->Release(c2);
            c->lpVtbl->Release(c);
        }
    }
    if (se) se->lpVtbl->Release(se);
    if (mgr) mgr->lpVtbl->Release(mgr);
    if (dev) dev->lpVtbl->Release(dev);
    en->lpVtbl->Release(en);
    return hit;
}
static int aud_read_pct(void) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_volume.txt", g_dir);
    FILE *f = _wfopen(p, L"r"); if (!f) return -1;
    int pct = -1; if (fscanf(f, "%d", &pct) != 1) pct = -1; fclose(f);
    return pct < 0 || pct > 100 ? -1 : pct;
}
static DWORD WINAPI audio_thread(LPVOID unused) {
    (void)unused;
    CoInitializeEx(NULL, COINIT_MULTITHREADED);
    float fade = -1;                       /* 0 silent .. 1 full; -1 until the launcher's state is known */
    int pct = -1, logged_pct = -2, owned = 0, was_ramping = 0;
    ULONGLONG last_read = 0, last_apply = 0, prev = GetTickCount64(), ramp_start = 0;
    while (g_installed) {
        ULONGLONG now = GetTickCount64(); float dt = (float)(now - prev); prev = now;
        if (dt > 40) dt = 40;                  /* a ramp starts after an idle 250 ms poll: don't count that wait */
        if (now - last_read >= 2000 || !last_read) { pct = aud_read_pct(); last_read = now; }
        int hide = (int)g_aud_hide, moved = 0;
        if (hide >= 0) {
            float target = hide ? 0.0f : 1.0f, was = fade;
            if (fade < 0) fade = target;                               /* first state: no ramp from nothing */
            else if (fade < target) { fade += dt / AUD_FADE_MS; if (fade > target) fade = target; }
            else if (fade > target) { fade -= dt / AUD_FADE_MS; if (fade < target) fade = target; }
            moved = fade != was;
            if (hide) owned = 1;
        }
        int ramping = fade >= 0 && fade != (hide > 0 ? 0.0f : 1.0f);
        if (ramping && !was_ramping) { ramp_start = now; hlog("audio: game fading %s", hide ? "out (window hidden by the launcher)" : "in"); }
        if (!ramping && was_ramping) hlog("audio: game faded %s (%llu ms)", hide ? "out" : "in", now - ramp_start);
        was_ramping = ramping;
        /* leave the game's audio alone unless the launcher set a volume or has hidden the game at some point */
        if ((pct >= 0 || owned) && fade >= 0 && (moved || now - last_apply >= 2000)) {
            float level = (pct >= 0 ? pct : 100) / 100.0f;
            int hit = aud_apply(level * fade * fade);                  /* squared: an even-sounding fade */
            last_apply = now;
            if (pct != logged_pct) {
                if (pct >= 0) hlog("audio: game volume %d%% (%d session(s) set)", pct, hit);
                else hlog("audio: no launcher volume set: full volume (%d session(s) set)", hit);
                logged_pct = pct;
            }
        }
        Sleep(ramping ? 30 : 250);
    }
    return 0;
}
static void audio_poll(int want_hide) { InterlockedExchange(&g_aud_hide, want_hide ? 1 : 0); }

/* DWM cloak: hides / shows the window at the compositor right away, from any thread. ShowWindow has to wait for the
 * game's window thread, which is busy loading during boot (the window stayed visible ~1.3 s, 2026-11-25). The system
 * dwmapi.dll is loaded by full path (the one next to the game is UE4SS's proxy). */
static void window_cloak(HWND h, BOOL cloak) {
    typedef HRESULT (WINAPI *SetAttrFn)(HWND, DWORD, LPCVOID, DWORD);
    static SetAttrFn set;
    if (!set) {
        wchar_t sys[MAX_PATH]; GetSystemDirectoryW(sys, MAX_PATH); wcscat(sys, L"\\dwmapi.dll");
        HMODULE m = LoadLibraryW(sys);
        if (m) set = (SetAttrFn)GetProcAddress(m, "DwmSetWindowAttribute");
        if (!set) return;
    }
    set(h, 13 /* DWMWA_CLOAK */, &cloak, sizeof(cloak));
}

#include "fade.inc.c"
#include "dock.inc.c"
#include "screens.inc.c"

/* places the game window as `d` says on its monitor; only when it is not there yet (or force). 1 = moved */
static int window_place(HWND h, DockPlan d, int force) {
    MONITORINFO mi;
    if (!screen_monitor(h, &mi)) return 0;           /* the chosen screen (Options > Game > Screen), else the window's own */
    RECT m = mi.rcMonitor, r = { 0, 0, m.right - m.left, m.bottom - m.top }, cur;
    if (d.side == 2) tune_rect(m.right - m.left, m.bottom - m.top, &r);
    else if (d.side) dock_rect(m.right - m.left, m.bottom - m.top, &r);
    OffsetRect(&r, m.left, m.top);
    int top = (GetWindowLongW(h, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
    if (!force && GetWindowRect(h, &cur) && EqualRect(&cur, &r) && top == d.topmost) return 0;
    SetWindowPos(h, d.topmost ? HWND_TOPMOST : HWND_NOTOPMOST, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOACTIVATE);
    return 1;
}

/* HDR tuning: the game window takes no keyboard or mouse (disabled, the focus on the launcher's panel), so keys cannot
 * leave Practice for the game's menus behind the launcher. 1 = the game window was disabled here. */
static void window_tune_input(HWND h, int tune) {
    static int off, moved; static RECT was; static HWND moved_l;
    if (tune && !off) {
        EnableWindow(h, FALSE);
        HWND l = ov_find_launcher(); MONITORINFO mi; RECT lr, to;
        /* the game on another screen (Options > Game > Screen): the launcher goes there too, back when tuning ends */
        if (l && screen_monitor(h, &mi) && GetWindowRect(l, &lr) && tune_launcher_rect(lr, mi.rcMonitor, &to)) {
            was = lr; moved_l = l; moved = 1;
            SetWindowPos(l, NULL, to.left, to.top, to.right - to.left, to.bottom - to.top, SWP_NOZORDER | SWP_NOACTIVATE);
            hlog("window: HDR tuning - launcher moved to the game's screen (%ld,%ld)", to.left, to.top);
        }
        ov_focus(l, "launcher"); off = 1; hlog("window: HDR tuning - game input off, focus to the launcher");
    } else if (!tune && off) {
        EnableWindow(h, TRUE); off = 0; hlog("window: HDR tuning over - game input back");
        if (moved && IsWindow(moved_l)) {
            SetWindowPos(moved_l, NULL, was.left, was.top, was.right - was.left, was.bottom - was.top, SWP_NOZORDER | SWP_NOACTIVATE);
            hlog("window: HDR tuning over - launcher back on its screen");
        }
        moved = 0;
    }
}

static int g_window_waiting;          /* hide wanted, game window not created yet: poll fast to catch it at once */

/* The launcher keeps the foreground while the game is hidden (2026-12-21). A (re)started game takes the foreground as its
 * window opens, and while a hidden window has it the launcher gets no pad (its browser reads the pad only in the focused
 * window) until the player clicks it. The launcher could not take it back itself (Windows lets only the foreground
 * process hand the foreground on), but this process can: whenever the game is hidden and the foreground is one of this
 * process's windows or nobody's, it goes to the launcher. For 20 s after a new game window it is also taken back from any
 * other window (Steam's, a console) when the launcher had it just before the game's window opened. */
static HWND g_lf_before;              /* the foreground while the hidden game had no window yet (not this process's) */
static ULONGLONG g_lf_until;          /* until then the launcher takes the foreground back from any window */
static void window_note_foreground(void) {
    HWND fg = GetForegroundWindow(); DWORD pid = 0;
    if (fg) GetWindowThreadProcessId(fg, &pid);
    if (pid != GetCurrentProcessId()) g_lf_before = fg;
}
static void window_launcher_focus(int fresh) {
    static ULONGLONG last; static int logged;
    ULONGLONG now = GetTickCount64();
    if (fresh && (!g_lf_before || ov_is_launcher(g_lf_before))) g_lf_until = now + 20000;
    HWND fg = GetForegroundWindow();
    if (ov_is_launcher(fg) || now - last < 1000) return;
    DWORD pid = 0, ft = fg ? GetWindowThreadProcessId(fg, &pid) : 0, me = GetCurrentThreadId();
    int ours = !fg || pid == GetCurrentProcessId();
    if (!ours && now >= g_lf_until) return;       /* the player is in another app: left alone */
    HWND l = ov_find_launcher();
    if (!l) return;
    last = now;
    if (ft && ft != me) AttachThreadInput(me, ft, TRUE);
    if (IsIconic(l)) ShowWindow(l, SW_RESTORE);
    BOOL ok = SetForegroundWindow(l);
    if (ft && ft != me) AttachThreadInput(me, ft, FALSE);
    ok = ok && GetForegroundWindow() == l;
    if (logged++ < 30) {
        char cls[64] = ""; if (fg) GetClassNameA(fg, cls, sizeof(cls));
        hlog("window: game hidden - foreground to the launcher (from %s%s, pid %lu): %s", fg ? cls : "nobody",
             ours && fg ? " in the game" : "", pid, ok ? "ok" : "refused");
    }
}
static void window_poll(void) {
    static char applied[8]; static HWND applied_h; static int docked;   /* docked: side / full applied */
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_window.txt", g_dir);
    char s[16] = ""; FILE *f = _wfopen(p, L"r");
    static ULONGLONG gone;   /* no window file for 3 s (launcher closed cleanly while HDR tuning): the game's input and window back */
    if (!f) {
        audio_poll(0); InterlockedExchange(&g_pm_hidden, 0);
        if (!gone) gone = GetTickCount64();
        if (g_tune_idle && GetTickCount64() - gone > 3000) {
            HWND t = NULL; EnumWindows(window_enum, (LPARAM)&t);
            InterlockedExchange(&g_tune_idle, 0);
            if (t) { window_tune_input(t, 0); window_place(t, dock_plan(WMODE_SHOW, 0), 1); }
            docked = 0; applied[0] = 0; hlog("window: no window file while HDR tuning - a normal window again");
        }
        return;
    }
    gone = 0;
    fgets(s, sizeof(s), f); fclose(f);
    for (char *e = s + strlen(s); e > s && (e[-1] == '\n' || e[-1] == '\r' || e[-1] == ' '); ) *--e = 0;
    int mode = window_mode(s), hide = mode == WMODE_HIDE, dock = mode == WMODE_SIDE || mode == WMODE_FULL || mode == WMODE_TUNE;
    if (!mode) { audio_poll(0); return; }
    int stale = 0;
    if (mode != WMODE_SHOW) {   /* the launcher rewrites the file every second: an old one is left over (launcher gone) -> a normal window */
        WIN32_FILE_ATTRIBUTE_DATA fa; FILETIME now; GetSystemTimeAsFileTime(&now);
        if (GetFileAttributesExW(p, GetFileExInfoStandard, &fa)) {
            ULONGLONG t = ((ULONGLONG)fa.ftLastWriteTime.dwHighDateTime << 32) | fa.ftLastWriteTime.dwLowDateTime;
            ULONGLONG n = ((ULONGLONG)now.dwHighDateTime << 32) | now.dwLowDateTime;
            stale = n > t && n - t > 8ull * 10000000ull;
        }
    }
    InterlockedExchange(&g_tune_idle, dock_plan(mode, stale).idle);   /* idle pads for the game while HDR tuning */
    InterlockedExchange(&g_pm_hidden, hide && !stale);   /* idle pads too: launcher navigation must not move the game's menus */
    audio_poll(hide && !stale);        /* muted while the launcher keeps the game hidden (also before its window exists) */
    HWND h = NULL; EnumWindows(window_enum, (LPARAM)&h);
    g_window_waiting = !h && hide && !stale;
    if (g_window_waiting) window_note_foreground();
    if (!h) return;
    if (stale) {
        if (strcmp(applied, "stale")) {
            window_tune_input(h, 0);
            if (docked) { window_place(h, dock_plan(mode, 1), 1); docked = 0; }   /* back to a normal whole-monitor window */
            window_cloak(h, FALSE); ShowWindow(h, SW_SHOW); hlog("window: stale %s file (launcher gone) - window shown", s); strcpy(applied, "stale"); applied_h = h;
        }
        return;
    }
    int changed = strcmp(s, applied) || h != applied_h;
    if (g_fade_active) return;                          /* a fade owns the game window right now */
    if (!dock && !docked && g_inst == 0) {              /* a chosen screen: the whole of it, also while hidden (shown there later) */
        char dev[32];
        if (screen_choice(dev, sizeof(dev)) && window_place(h, dock_plan(WMODE_SHOW, 0), 0)) { static int moved; if (moved++ < 20) hlog("window: placed on the chosen screen %s (%d)", dev, moved); }
    }
    window_tune_input(h, dock_plan(mode, 0).idle);   /* only while 'tune' */
    if (!dock && docked) { window_place(h, dock_plan(mode, 0), 1); docked = 0; hlog("window: watch view off - whole monitor, not topmost"); }
    if (dock) {
        if (changed) {
            int from_hide = !strcmp(applied, "hide") || !IsWindowVisible(h);
            window_cloak(h, FALSE);
            if (IsIconic(h) || !IsWindowVisible(h)) ShowWindow(h, IsIconic(h) ? SW_SHOWNOACTIVATE : SW_SHOWNA);
            window_place(h, dock_plan(mode, 0), 1);
            hlog("window: watch view %s (hwnd %p)", s, (void *)h);
            if (from_hide) fade_reveal(h);              /* black -> game */
        } else if (window_place(h, dock_plan(mode, 0), 0)) {
            static int replaced; if (replaced++ < 20) hlog("window: the game moved its window - placed again (%s, %d)", s, replaced);
        }
        docked = 1; strcpy(applied, s); applied_h = h; return;
    }
    if (hide && changed && (!strcmp(applied, "show") || !strcmp(applied, "side") || !strcmp(applied, "full") || !strcmp(applied, "tune")) && h == applied_h && IsWindowVisible(h)) {
        fade_conceal_hide(h);                           /* game -> black, then hidden: the launcher behind it fades in */
        hlog("window: hide with fade (hwnd %p)", (void *)h);
        strcpy(applied, s); applied_h = h; return;
    }
    if (hide) {
        if (changed || IsWindowVisible(h)) { static int rehides; window_cloak(h, TRUE); ShowWindowAsync(h, SW_HIDE); if (changed) hlog("window: hide (hwnd %p)", (void *)h); else if (rehides++ < 20) hlog("window: the game showed its window again - hidden (%d)", rehides); }
        window_launcher_focus(h != applied_h);
    } else if (changed) {
        window_cloak(h, FALSE);
        ShowWindow(h, IsIconic(h) ? SW_RESTORE : SW_SHOW);
        if (!SetForegroundWindow(h)) {            /* foreground lock: an Alt tap lets this process take the foreground */
            keybd_event(VK_MENU, 0, 0, 0); keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0);
            SetForegroundWindow(h);
        }
        hlog("window: show (hwnd %p, foreground %s)", (void *)h, GetForegroundWindow() == h ? "yes" : "no");
        fade_reveal(h);                                 /* black -> game */
    }
    strcpy(applied, s); applied_h = h;
}

#include "ctlkey.inc.c"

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
        else if (!strncmp(m + 5, "netplay", 7)) mode = MODE_NETPLAY;
        else if (!strncmp(m + 5, "rblab", 5)) mode = MODE_RBLAB;
        else if (!strncmp(m + 5, "ggpo", 4)) mode = MODE_GGPO;
        else if (!strncmp(m + 5, "replay", 6)) mode = MODE_REPLAY;
        else if (!strncmp(m + 5, "unhook", 6)) unhook = 1;
    }
    const char *v;
    if ((v = strstr(buf, "side="))) InterlockedExchange(&g_side, atoi(v + 5) == 2 ? 2 : 1);
    if ((v = ctl_key(buf, "delay="))) { int d = atoi(v); InterlockedExchange(&g_delay, d < 0 ? 0 : d > 30 ? 30 : d); }
    if ((v = strstr(buf, "bridge="))) InterlockedExchange(&g_bridge_port, atoi(v + 7));
    if ((v = strstr(buf, "timeout="))) InterlockedExchange(&g_timeout_ms, atoi(v + 8));
    InterlockedExchange(&g_trace, strstr(buf, "trace=1") != NULL);
    InterlockedExchange(&g_rb_hash_every, strstr(buf, "rbhash=1") != NULL);
    InterlockedExchange(&g_rb_det_k, (v = strstr(buf, "rbdet=")) ? atoi(v + 6) : 0);
    InterlockedExchange(&g_rb_resim, (v = strstr(buf, "rbresim=")) ? atoi(v + 8) : 0);
    {   /* rbresim=8,30,150 : one burst frame per rep, cycled */
        LONG n = 0;
        if (v) { char *q = (char *)v + 8; while (n < 8) { long x = strtol(q, &q, 10); if (x <= 0) break; g_rb_resim_list[n++] = x; if (*q != ',') break; q++; } }
        InterlockedExchange(&g_rb_resim_n, n);
    }
    InterlockedExchange(&g_rb_perturb, (v = strstr(buf, "rbperturb=")) ? atoi(v + 10) : 0);
    InterlockedExchange(&g_rb_split, (v = strstr(buf, "rbsplit=")) ? atoi(v + 8) : 0);
    InterlockedExchange(&g_rb_quiet, (v = strstr(buf, "rbquiet=")) ? atoi(v + 8) : 0);
    InterlockedExchange(&g_rb_evlog, (v = strstr(buf, "rbevlog=")) ? atoi(v + 8) : 0);
    InterlockedExchange(&g_rb_ko, (v = strstr(buf, "rbko=")) ? atoi(v + 5) : 0);
    InterlockedExchange(&g_ev_dedupe, (v = strstr(buf, "rbdedupe=")) ? atoi(v + 9) : 0);
    InterlockedExchange(&g_rb_rewrite, (v = strstr(buf, "rbrewrite=")) ? atoi(v + 10) : 0);
    InterlockedExchange(&g_rb_hudtest, (v = strstr(buf, "rbhudtest=")) ? atoi(v + 10) : 0);
    if ((v = strstr(buf, "rbmute="))) {   /* rbmute=<hex slot mask> : mute these listener slots on replayed steps (needs rbsplit=1) */
        unsigned long long mm7 = strtoull(v + 7, NULL, 16);
        InterlockedExchange(&g_ev_mute_mask_lo, (LONG)(mm7 & 0xFFFFFFFFu)); InterlockedExchange(&g_ev_mute_mask_hi, (LONG)(mm7 >> 32));
        InterlockedExchange(&g_rb_mute_resim, mm7 != 0);
    } else InterlockedExchange(&g_rb_mute_resim, 0);
    InterlockedExchange(&g_rb_fix, (v = strstr(buf, "rbfix=")) ? atoi(v + 6) : 0);
    InterlockedExchange(&g_rb_objdump, strstr(buf, "rbdump=1") != NULL);
    if ((v = strstr(buf, "rbreps="))) InterlockedExchange(&g_rb_reps, atoi(v + 7) > 0 ? atoi(v + 7) : 1);
    if (mode == MODE_GGPO) {   /* GGPO: rollback needs the full restore set, de-duplicated events, muted presentation */
        if ((v = strstr(buf, "gport="))) InterlockedExchange(&g_gg_port, atoi(v + 6));
        if ((v = strstr(buf, "gremote="))) InterlockedExchange(&g_gg_rport, atoi(v + 8));
        if ((v = strstr(buf, "ghost="))) { int n = 0; v += 6; while (n < 31 && (isdigit((unsigned char)v[n]) || v[n] == '.')) n++; memcpy(g_gg_host, v, (size_t)n); g_gg_host[n] = 0; }
        {   int n = 0;   /* mid=<match id>: only written to the logs, to pair the two players' reports */
            if ((v = ctl_key(buf, "mid="))) while (n < (int)sizeof(g_gg_mid) - 1 && (isalnum((unsigned char)v[n]) || v[n] == '-' || v[n] == '_')) { g_gg_mid[n] = v[n]; n++; }
            g_gg_mid[n] = 0;
        }
        InterlockedExchange(&g_gg_delay, (v = strstr(buf, "gdelay=")) ? atoi(v + 7) : 1);
        InterlockedExchange(&g_gg_pdelay, (v = strstr(buf, "gpdelay=")) ? atoi(v + 8) : 0);
        InterlockedExchange(&g_gg_test, strstr(buf, "gtest=1") != NULL);
        InterlockedExchange(&g_gg_sums, strstr(buf, "gsums=1") != NULL);
        {   int t[3];   /* gadapt=T1,T2,T3: per-round frame delay from the ping (ggposess.inc.c) */
            if ((v = ctl_key(buf, "gadapt=")) && sscanf(v, "%d,%d,%d", &t[0], &t[1], &t[2]) == 3 && t[0] > 0 && t[0] < t[1] && t[1] < t[2] && t[2] < 1000) {
                memcpy(g_gg_thr, t, sizeof(t)); InterlockedExchange(&g_gg_adapt, 1);
            } else InterlockedExchange(&g_gg_adapt, 0);
        }
        InterlockedExchange(&g_gg_spec, strstr(buf, "gspec=1") != NULL);
        InterlockedExchange(&g_gg_wait, (v = strstr(buf, "gwait=")) ? atoi(v + 6) : 30000);
        {   int n = 0;
            if ((v = strstr(buf, "gdump="))) { char *q = (char *)v + 6; while (n < 4) { long x = strtol(q, &q, 10); g_gg_dump[n++] = (int)x; if (*q != ',') break; q++; } }
            g_gg_ndump = n;
        }
        if (!strstr(buf, "rbfix=")) InterlockedExchange(&g_rb_fix, 5);
        if (!strstr(buf, "rbdedupe=")) InterlockedExchange(&g_ev_dedupe, 1);
        if (!strstr(buf, "rbmute=")) {
            unsigned long long mm = 0x3002B600E6ull;   /* presentation slots (MODLOG "Listener slot classification") */
            InterlockedExchange(&g_ev_mute_mask_lo, (LONG)(mm & 0xFFFFFFFFu)); InterlockedExchange(&g_ev_mute_mask_hi, (LONG)(mm >> 32));
            InterlockedExchange(&g_rb_mute_resim, 1);
        }
        g_kround = -1; g_kgt = -1;
        InterlockedExchange64(&g_gg_stale_il, (g_mode == MODE_GGPO || strstr(buf, "gnow=1")) ? 0 : g_inputlog);
        InterlockedExchange(&g_gg_open_req, 1);
    } else if (g_mode == MODE_GGPO) InterlockedExchange(&g_gg_close_req, 1);
    const char *p = strstr(buf, "player=");
    if (p) InterlockedExchange(&g_player, atoi(p + 7) ? 1 : 0);
    const char *pt = strstr(buf, "pattern=");
    parse_pattern(pt ? pt + 8 : "8:4,400:4,0:4");
    if (unhook) { uninstall(); return; }
    if (mode == MODE_TEST && g_mode != MODE_TEST) InterlockedExchange64(&g_test_start, (LONG64)GetTickCount64());
    if (mode == MODE_NETPLAY) { InterlockedExchange(&g_mode, MODE_OFF); netplay_open(); netplay_hello(); }
    if (mode == MODE_RBLAB) InterlockedExchange(&g_rb_reset_req, 1);
    if (mode != MODE_REPLAY) InterlockedExchange(&g_rp_active, 0);
    if (mode == MODE_REPLAY) { rp_reset((v = strstr(buf, "rbuf=")) ? atoi(v + 5) : 120); g_kround = -1; g_kgt = -1; }
    InterlockedExchange(&g_mode, mode);
    hlog("control: mode=%s player=%ld phases=%ld side=%ld delay=%ld bridge=%ld timeout=%ld trace=%ld rbhash=%ld rbdet=%ld rbreps=%ld rbfix=%ld rbresim=%ld rbperturb=%ld",
         mode == MODE_TEST ? "test" : mode == MODE_NETPLAY ? "netplay" : mode == MODE_RBLAB ? "rblab" : mode == MODE_GGPO ? "ggpo" : mode == MODE_REPLAY ? "replay" : "off", g_player,
         g_nphases, g_side, g_delay, g_bridge_port, g_timeout_ms, g_trace, g_rb_hash_every, g_rb_det_k, g_rb_reps, g_rb_fix, g_rb_resim, g_rb_perturb);
}

#include "dlc.inc.c"
#include "sound.inc.c"

static DWORD WINAPI worker(LPVOID arg) {
    (void)arg;
    wchar_t cfg[MAX_PATH];
    swprintf(cfg, MAX_PATH, L"%ls\\sc6hook_cfg.txt", g_dir);
    g_target = (uint8_t *)GetModuleHandleW(NULL) + TARGET_RVA;
    FILE *f = _wfopen(cfg, L"r");
    char cbuf[512] = {0};
    if (f) { fread(cbuf, 1, sizeof(cbuf) - 1, f); fclose(f); }
    {
        unsigned long long a = 0;
        if (sscanf(cbuf, "target=%llx", &a) == 1 && a) g_target = (uint8_t *)(uintptr_t)a;
        const char *tk = strstr(cbuf, "tick=");
        if (tk) g_tick_override = (uint8_t *)(uintptr_t)_strtoui64(tk + 5, NULL, 16);
    }
    hlog("sc6hook loaded (pid %lu), target %p, instance %d", GetCurrentProcessId(), g_target, g_inst);
    rb_init(cbuf);
    if (!install()) { write_info("refused"); return 0; }
    write_info("ok");
    pad_init();
    ov_init();
    tick_init();
    ev_init();
    CloseHandle(CreateThread(NULL, 0, audio_thread, NULL, 0, NULL));
    scene_hook_init();
    transition_hook_init();
    LONG64 last_calls0 = 0, last_calls1 = 0, last_inj = 0;
    ULONGLONG last_report = GetTickCount64();
    while (g_installed) {
        read_ctl();
        binds_poll();
        fi_poll();
        {   /* the performance panel: the numbers its file names (bridge/src/agent.js setGamePerf) */
            wchar_t pp[MAX_PATH]; swprintf(pp, MAX_PATH, L"%ls\\sc6hook_perf.txt", g_dir);
            char pw[64] = { 0 }; FILE *pf = GetFileAttributesW(pp) != INVALID_FILE_ATTRIBUTES ? _wfopen(pp, L"r") : NULL;
            if (pf) { fread(pw, 1, sizeof(pw) - 1, pf); fclose(pf); }
            pf_switch(pf_words(pw));
        }
        window_poll();
        dc_poll();
        dlc_poll();
        screens_poll();
        sound_poll();
        if (g_inst == 0) {
            wchar_t lp1[MAX_PATH]; swprintf(lp1, MAX_PATH, L"%ls\\sc6hook_inst1.lock", g_dir);
            LONG two = GetFileAttributesW(lp1) != INVALID_FILE_ATTRIBUTES;
            if (two != g_two_inst) { InterlockedExchange(&g_two_inst, two); hlog("instances: second game instance %s", two ? "present: battle addresses from the battle tick" : "gone"); }
        }
        if (g_inst == 0 && !g_two_inst) {   /* battle file: inputlog=0x... (written by the mod at STAGE_INTRO, removed at battle end) */
            wchar_t bp[MAX_PATH]; swprintf(bp, MAX_PATH, L"%ls\\sc6hook_battle.txt", g_dir);
            unsigned long long a = 0, m = 0; FILE *bf = _wfopen(bp, L"r");
            if (bf) { if (fscanf(bf, "inputlog=%llx manager=%llx", &a, &m) < 1) a = 0; fclose(bf); }
            {   /* a file left by an earlier game session (closed mid-battle) holds dead addresses: ignore it */
                static FILETIME pstart; FILETIME e1, e2, e3; WIN32_FILE_ATTRIBUTE_DATA fa;
                if (!pstart.dwHighDateTime) GetProcessTimes(GetCurrentProcess(), &pstart, &e1, &e2, &e3);
                if (a && GetFileAttributesExW(bp, GetFileExInfoStandard, &fa) && CompareFileTime(&fa.ftLastWriteTime, &pstart) < 0) {
                    static int warned; if (!warned++) hlog("battle: ignoring a battle file older than this game process");
                    a = m = 0;
                }
            }
            if ((LONG64)a != g_inputlog) {
                InterlockedExchange64(&g_inputlog, (LONG64)a); hlog("battle: input log %p", (void *)(uintptr_t)a);
                if (!a) InterlockedExchange64(&g_gg_stale_il, 0);   /* that battle ended: an in-place rematch may reuse its address */
                if (g_mode == MODE_GGPO) InterlockedExchange(a ? &g_gg_open_req : &g_gg_close_req, 1);   /* one session per battle */
            }
            if ((LONG64)m != g_manager) { InterlockedExchange64(&g_manager, (LONG64)m); hlog("battle: manager %p", (void *)(uintptr_t)m); }
        }
        if (g_mode == MODE_NETPLAY) { static ULONGLONG lh; if (GetTickCount64() - lh > 1000) { lh = GetTickCount64(); netplay_hello(); } }
        flush_trace();
        rb_flush();
        ULONGLONG now = GetTickCount64();
        if (now - last_report >= 5000) {
            LONG64 c0 = g_calls[0], c1 = g_calls[1], inj = g_injected;
            if (c0 != last_calls0 || c1 != last_calls1 || inj != last_inj)
                hlog("stats: calls p0=%lld p1=%lld injected=%lld (last 5 s: +%lld/+%lld/+%lld)",
                     c0, c1, inj, c0 - last_calls0, c1 - last_calls1, inj - last_inj);
            if (g_mode == MODE_NETPLAY)
                hlog("netplay: frames=%lld local_pad_active=%lld stalls=%lld stall_ms=%lld max_wait_ms=%lld timeouts=%lld pkts out=%lld in=%lld",
                     g_frames, g_local_active, g_stall_frames, g_stall_ms, g_max_wait_ms, g_timeouts, g_pkts_out, g_pkts_in);
            if (g_mode == MODE_GGPO) gg_report();
            last_calls0 = c0; last_calls1 = c1; last_inj = inj; last_report = now;
        }
        Sleep(g_window_waiting ? 30 : 250);
    }
    return 0;
}

static void write_info(const char *hooks) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_info.txt", g_dir);
    FILE *f = _wfopen(p, L"w");
    if (!f) return;
    fprintf(f, "netcode=%d\nhooks=%s\npid=%lu\n", SC6_NETCODE, hooks, GetCurrentProcessId());
    fclose(f);
    hlog("build: netcode %d, hooks %s", SC6_NETCODE, hooks);
}

#include "direct.inc.c"
#include "uicmd.inc.c"
#include "creation.inc.c"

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
        /* Two game processes on one PC (two-game GGPO test) share the mod folder: the first one holds an exclusive
         * lock file; a second one works in <mod>\inst1 (own control, log, pad and output files) and takes the battle
         * addresses from its own battle tick instead of the mod's shared sc6hook_battle.txt. */
        for (int i = 0; i < 2; i++) {
            wchar_t lp[MAX_PATH];
            swprintf(lp, MAX_PATH, L"%ls\\sc6hook_inst%d.lock", g_dir, i);
            g_inst_lock = CreateFileW(lp, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_FLAG_DELETE_ON_CLOSE, NULL);
            if (g_inst_lock != INVALID_HANDLE_VALUE) { g_inst = i; break; }
        }
        if (g_inst == 1) {
            wcscat(g_dir, L"\\inst1");
            CreateDirectoryW(g_dir, NULL);
        }
        HANDLE t = CreateThread(NULL, 0, worker, NULL, 0, NULL);
        if (t) CloseHandle(t);
    }
    return TRUE;
}
