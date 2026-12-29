/* SPDX-License-Identifier: MIT */
/* test_ggpo.exe - stand-ins for GGPO sessions of sc6hook.dll (mode=ggpo).
 *
 *  dll   <dir> <side> <gport> <gremote> <frames> <change> <intro> <late_ms> <gdelay> <pdelay> [extra ctl keys]
 *        A toy battle with the game's shapes, driving sc6hook.dll exactly like the game does: input log (round +0x3A0,
 *        GameTime +0x3A4, two 512 x 16-byte record rings at +0x3C0 / +0x23C0), battle manager (log pointer +0x478,
 *        tick block +0x1488.., held TArray +0x14A8), FetchPlayerInput and battle tick with the game's prologues, and a
 *        fake BattleSerialize/Deserialize. Per frame: fetch both players, write their log records, then the tick
 *        simulates every step from InputTime+1 to GameTime from the records. 60 frames per second.
 *        Round 9 intro (intro frames), round 0 for <change> fight frames, then round 1. The last 30 frames of round 0
 *        ignore input (the KO pause of a real round end). Prints the digest of the per-step toy state hashes.
 *  peer  <side> <gport> <gremote> <seconds> <pdelay>
 *        A GGPO peer without a game (the opponent for the in-game test): scripted inputs, 60 frames per second.
 *  truth <frames> <change> <delay1> <delay2>
 *        The digest the dll mode must reach: the toy sim fed the scripted inputs directly.
 */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include "ggpo/ggponet.h"
#include "ggpo_script.h"
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "winmm.lib")

void sc6_ggpo_assert(const char *msg) { printf("GGPO ASSERT %s\n", msg); fflush(stdout); }

/* ---------------------------------------------------------------- toy battle */
typedef struct { uint64_t h; int32_t x[2], hp[2]; uint32_t steps; } Toy;
static Toy g_toy;
#define MAXF 20000
static uint64_t g_hat[2][MAXF];            /* hash after the step of (round, gt): recorded output, not state */
static int g_change, g_miss;

static void toy_step(int32_t r, int32_t t, uint32_t in0, uint32_t in1) {
    if (r == 0 && t >= g_change - 30) in0 = in1 = 0;          /* KO pause: input ignored */
    uint32_t in[2] = { in0, in1 };
    for (int p = 0; p < 2; p++) {
        if (in[p] & 0x400) g_toy.x[p] += 3;
        if (in[p] & 0x800) g_toy.x[p] -= 3;
        if (in[p] & 0x7) g_toy.hp[1 - p] -= 1 + (int32_t)((g_toy.h >> 13) & 7);
    }
    uint64_t v[4] = { (uint64_t)(uint32_t)r, (uint64_t)(uint32_t)t, in0, in1 };
    for (int i = 0; i < 4; i++) { g_toy.h ^= v[i] + 0x9E3779B97F4A7C15ull + (g_toy.h << 6) + (g_toy.h >> 2); g_toy.h *= 1099511628211ull; }
    g_toy.h ^= (uint64_t)(uint32_t)g_toy.x[0] << 32 ^ (uint32_t)g_toy.hp[1];
    g_toy.steps++;
    if (r >= 0 && r < 2 && t >= 0 && t < MAXF) g_hat[r][t] = g_toy.h;
}
static uint64_t digest(int frames, int skip_tail) {
    uint64_t d = 1469598103934665603ull;
    for (int f = 0; f < frames - skip_tail; f++) {
        int r = f < g_change ? 0 : 1, t = f < g_change ? f : f - g_change;
        d ^= g_hat[r][t]; d *= 1099511628211ull;
    }
    return d;
}

typedef struct { void *vt; uint64_t wpos; uint64_t rpos; uint8_t buf[0x28000]; } Stream;
static void fake_ser(Stream *s) { memcpy(s->buf, &g_toy, sizeof(g_toy)); s->wpos = sizeof(g_toy); }
static void fake_deser(Stream *s) { memcpy(&g_toy, s->buf, sizeof(g_toy)); s->rpos = sizeof(g_toy); }

static uint8_t *g_il, *g_mgr;
static uint64_t toy_tick(uint8_t *mgr) {
    uint8_t *il = *(uint8_t **)(mgr + 0x478);
    int32_t G = *(int32_t *)(il + 0x3A4), I = *(int32_t *)(mgr + 0x148C), r = *(int32_t *)(il + 0x3A0);
    uint64_t *held = *(uint64_t **)(mgr + 0x14A8);
    if (I > G) I = G;
    for (int32_t t = I + 1; t <= G; t++) {
        uint32_t in[2];
        for (int p = 0; p < 2; p++) {
            uint8_t *rec = il + 0x3C0 + (size_t)p * 0x2000 + (size_t)(t & 511) * 16;
            if (*(int32_t *)rec == r && *(uint16_t *)(rec + 4) == (uint16_t)t) in[p] = *(uint32_t *)(rec + 8) & 0xFFFF;
            else { in[p] = 0; g_miss++; }
            held[p] = in[p];
        }
        toy_step(r, t, in[0], in[1]);
        *(int32_t *)(mgr + 0x1490) += 1;
        *(int32_t *)(mgr + 0x148C) = t;
    }
    return 0;
}

typedef uint8_t (*FetchFn)(void *src, int idx, uint32_t *out);
typedef uint64_t (*TickFn)(void *mgr);
static volatile uint32_t g_pad;
static void write_file(const char *path, const char *text) { FILE *f = fopen(path, "w"); if (f) { fputs(text, f); fclose(f); } }

static void pace(LARGE_INTEGER *next, double frame_s) {
    static LARGE_INTEGER fq; if (!fq.QuadPart) QueryPerformanceFrequency(&fq);
    LARGE_INTEGER now; QueryPerformanceCounter(&now);
    if (!next->QuadPart) *next = now;
    next->QuadPart += (LONGLONG)(frame_s * (double)fq.QuadPart);
    for (;;) {
        QueryPerformanceCounter(&now);
        LONGLONG left = next->QuadPart - now.QuadPart;
        if (left <= 0) break;
        if (left > fq.QuadPart / 500) Sleep(1); else SwitchToThread();
    }
    /* a frame that ends more than one frame late (stall, time-sync sleep) is not made up; small lateness (timer
     * jitter) is, so the long-run rate stays 60 fps like a vsync-paced game */
    if (now.QuadPart - next->QuadPart > (LONGLONG)(frame_s * (double)fq.QuadPart)) *next = now;
}

static int run_dll(int argc, char **argv) {
    if (argc < 12) { printf("usage: test_ggpo dll dir side gport gremote frames change intro late_ms gdelay pdelay\n"); return 2; }
    const char *dir = argv[2];
    int side = atoi(argv[3]), gport = atoi(argv[4]), grem = atoi(argv[5]), frames = atoi(argv[6]);
    g_change = atoi(argv[7]); int intro = atoi(argv[8]), late = atoi(argv[9]), gdelay = atoi(argv[10]), pdelay = atoi(argv[11]);
    if (frames > 2 * MAXF - 1) frames = 2 * MAXF - 1;
    char path[MAX_PATH], text[1024];
    uint8_t *code = VirtualAlloc(NULL, 8192, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    /* FetchPlayerInput stand-in: the game's 15-byte prologue, then *out = g_pad, return 0 (the game ignores AL) */
    uint8_t fcode[] = {
        0x48, 0x89, 0x5C, 0x24, 0x08, 0x48, 0x89, 0x74, 0x24, 0x10, 0x57, 0x48, 0x83, 0xEC, 0x20,
        0x48, 0xB8, 0, 0, 0, 0, 0, 0, 0, 0, 0x8B, 0x00, 0x41, 0x89, 0x00, 0xB0, 0x00,
        0x48, 0x83, 0xC4, 0x20, 0x5F, 0x48, 0x8B, 0x5C, 0x24, 0x08, 0x48, 0x8B, 0x74, 0x24, 0x10, 0xC3
    };
    uint64_t padaddr = (uint64_t)(uintptr_t)&g_pad; memcpy(fcode + 17, &padaddr, 8);
    memcpy(code, fcode, sizeof(fcode));
    /* battle tick stand-in at code+0x100: the game's 18-byte prologue (mov r11,rsp; push rbx; sub rsp,0xE0;
     * mov rax,[rip+cookie]), then undo it and jump to toy_tick (rcx = manager is untouched). */
    uint8_t *tk = code + 0x100;
    uint8_t tcode[] = { 0x4C, 0x8B, 0xDC, 0x53, 0x48, 0x81, 0xEC, 0xE0, 0x00, 0x00, 0x00, 0x48, 0x8B, 0x05, 0, 0, 0, 0,
                        0x48, 0x81, 0xC4, 0xE0, 0x00, 0x00, 0x00, 0x5B, 0xFF, 0x25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
    int32_t disp = 0x80 - 18; memcpy(tcode + 14, &disp, 4);       /* cookie at tk+0x80 */
    uint64_t dst = (uint64_t)(uintptr_t)toy_tick; memcpy(tcode + 32, &dst, 8);
    memcpy(tk, tcode, sizeof(tcode));
    *(uint64_t *)(tk + 0x80) = 0x2B992DDFA232ull;
    FlushInstructionCache(GetCurrentProcess(), code, 8192);
    FetchFn fetch = (FetchFn)code; TickFn tick = (TickFn)tk;

    g_il = VirtualAlloc(NULL, 0x5000, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    g_mgr = VirtualAlloc(NULL, 0x2000, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    *(uint8_t **)(g_mgr + 0x478) = g_il;
    *(uint64_t **)(g_mgr + 0x14A8) = (uint64_t *)(g_mgr + 0x1800); *(int32_t *)(g_mgr + 0x14B0) = 2;
    volatile int32_t *round = (volatile int32_t *)(g_il + 0x3A0), *gt = (volatile int32_t *)(g_il + 0x3A4);

    sprintf(path, "%s/sc6hook_cfg.txt", dir);
    sprintf(text, "target=%llx\nrb_ser=%llx\nrb_deser=%llx\ntick=%llx\n", (unsigned long long)(uintptr_t)code,
            (unsigned long long)(uintptr_t)fake_ser, (unsigned long long)(uintptr_t)fake_deser, (unsigned long long)(uintptr_t)tk);
    write_file(path, text);
    sprintf(path, "%s/sc6hook_battle.txt", dir);
    sprintf(text, "inputlog=%llx manager=%llx\n", (unsigned long long)(uintptr_t)g_il, (unsigned long long)(uintptr_t)g_mgr);
    write_file(path, text);
    sprintf(path, "%s/sc6hook_ctl.txt", dir);
    sprintf(text, "mode=ggpo side=%d gport=%d gremote=%d gdelay=%d gpdelay=%d gtest=1 gsums=1 rbfix=0 timeout=8000 mid=test-Match_1 %s\n", side, gport, grem, gdelay, pdelay, argc >= 13 ? argv[12] : "");
    write_file(path, text);
    sprintf(path, "%s/sc6hook.dll", dir);
    if (!LoadLibraryA(path)) { printf("LoadLibrary failed %lu\n", GetLastError()); return 1; }
    Sleep(1500);                                  /* control file read, hooks installed */
    Sleep((DWORD)late);                           /* this PC reaches the battle later */

    LARGE_INTEGER next = { 0 };
    int32_t r = 9, g = 0, total = 0;
    *(int32_t *)(g_mgr + 0x1488) = 9; *(int32_t *)(g_mgr + 0x148C) = -1;
    uint32_t ticks = 0;
    for (;;) {
        if (r == 9 && g >= intro) { r = 0; g = 0; *(int32_t *)(g_mgr + 0x1488) = 0; *(int32_t *)(g_mgr + 0x148C) = -1; }
        if (r == 0 && g >= g_change) { r = 1; g = 0; *(int32_t *)(g_mgr + 0x1488) = 1; *(int32_t *)(g_mgr + 0x148C) = -1; }
        if (r != 9 && total >= frames) break;
        *round = r; *gt = g;
        g_pad = 0x1234;
        uint32_t o0 = 0, o1 = 0;
        fetch(NULL, 0, &o0);
        fetch(NULL, 1, &o1);
        uint32_t o[2] = { o0 & 0xFFFF, o1 & 0xFFFF };
        for (int p = 0; p < 2; p++) {
            uint8_t *rec = g_il + 0x3C0 + (size_t)p * 0x2000 + (size_t)(g & 511) * 16;
            *(int32_t *)rec = r; *(uint16_t *)(rec + 4) = (uint16_t)g; *(uint32_t *)(rec + 8) = o[p]; *(int32_t *)(rec + 12) = 1;
        }
        if (r != 9) { tick(g_mgr); total++; ticks++; }
        g++;
        pace(&next, 1.0 / 60.0);
    }
    Sleep(1200);                                  /* last stats line */
    printf("RESULT side=%d frames=%d steps=%u misses=%d digest=%016llx\n", side, total, g_toy.steps, g_miss,
           (unsigned long long)digest(frames, 40));
    return 0;
}

static int run_truth(int argc, char **argv) {
    if (argc < 6) return 2;
    int frames = atoi(argv[2]); g_change = atoi(argv[3]); int d1 = atoi(argv[4]), d2 = atoi(argv[5]);
    for (int f = 0; f < frames; f++) {
        int r = f < g_change ? 0 : 1, t = f < g_change ? f : f - g_change;
        toy_step(r, t, gg_script(1, f - d1), gg_script(2, f - d2));
    }
    printf("TRUTH digest=%016llx\n", (unsigned long long)digest(frames, 40));
    return 0;
}

/* ---------------------------------------------------------------- peer (no game) */
static GGPOSession *g_p;
static int g_p_running, g_p_sleep;
static bool __cdecl p_begin(const char *g) { (void)g; return true; }
static bool __cdecl p_save(unsigned char **buf, int *len, int *cs, int frame) { *buf = malloc(4); memcpy(*buf, &frame, 4); *len = 4; *cs = 0; return true; }
static bool __cdecl p_load(unsigned char *buf, int len) { (void)buf; (void)len; return true; }
static bool __cdecl p_log(char *f, unsigned char *b, int l) { (void)f; (void)b; (void)l; return true; }
static void __cdecl p_free(void *b) { free(b); }
static bool __cdecl p_adv(int flags) { (void)flags; uint16_t in[2]; int d; ggpo_synchronize_input(g_p, in, sizeof(in), &d); ggpo_advance_frame(g_p); return true; }
static bool __cdecl p_event(GGPOEvent *e) {
    if (e->code == GGPO_EVENTCODE_RUNNING) { g_p_running = 1; printf("peer: RUNNING\n"); }
    else if (e->code == GGPO_EVENTCODE_TIMESYNC) g_p_sleep += e->u.timesync.frames_ahead * 1000 / 60;
    else if (e->code == GGPO_EVENTCODE_DISCONNECTED_FROM_PEER) printf("peer: DISCONNECTED\n");
    else if (e->code == GGPO_EVENTCODE_CONNECTED_TO_PEER) printf("peer: connected\n");
    fflush(stdout);
    return true;
}
static int run_peer(int argc, char **argv) {
    if (argc < 7) { printf("usage: test_ggpo peer side gport gremote seconds pdelay\n"); return 2; }
    int side = atoi(argv[2]), gport = atoi(argv[3]), grem = atoi(argv[4]), secs = atoi(argv[5]), pd = atoi(argv[6]);
    /* "chase" (7th argument): the attacker for live tests - forward + horizontal attacks only, so fights end fast; a game checking the script (gtest=1) must not be used with it */
    int chase = argc >= 8 && !strcmp(argv[7], "chase");
    WSADATA w; WSAStartup(MAKEWORD(2, 2), &w);
    GGPOSessionCallbacks cb = { p_begin, p_save, p_load, p_log, p_free, p_adv, p_event };
    ggpo_start_session(&g_p, &cb, "sc6", 2, (int)sizeof(uint16_t), (unsigned short)gport);
    ggpo_set_disconnect_timeout(g_p, 10000);
    GGPOPlayer a; memset(&a, 0, sizeof(a)); a.size = sizeof(a); a.type = GGPO_PLAYERTYPE_LOCAL; a.player_num = side;
    GGPOPlayer b; memset(&b, 0, sizeof(b)); b.size = sizeof(b); b.type = GGPO_PLAYERTYPE_REMOTE; b.player_num = 3 - side;
    strcpy(b.u.remote.ip_address, "127.0.0.1"); b.u.remote.port = (unsigned short)grem;
    GGPOPlayerHandle hl, hr;
    ggpo_add_player(g_p, &a, &hl); ggpo_add_player(g_p, &b, &hr);
    ggpo_set_frame_delay(g_p, hl, pd);
    printf("peer: side %d port %d -> %d, %d s, delay %d\n", side, gport, grem, secs, pd); fflush(stdout);
    ULONGLONG t0 = GetTickCount64(), lastp = t0;
    LARGE_INTEGER next = { 0 };
    int f = 0, stalls = 0, started = 0;
    /* SC6_PEER_PAUSE=ms: a PC that hitches every 10 s, so the other side runs ahead and has to give time back */
    int hang = getenv("SC6_PEER_PAUSE") ? atoi(getenv("SC6_PEER_PAUSE")) : 0, hung = 0;
    while (GetTickCount64() - t0 < (ULONGLONG)secs * 1000) {
        ggpo_idle(g_p, 0);
        if (g_p_running) {
            uint16_t li = gg_script(side, f);
            /* chase: walk forward (0x400 right, 0x800 left) and tap A (0x1, a horizontal) every 12 frames */
            if (chase) li = (uint16_t)((side == 2 ? 0x800 : 0x400) | (((f / 6) % 2) ? 0x1 : 0));
            if (GGPO_SUCCEEDED(ggpo_add_local_input(g_p, hl, &li, sizeof(li)))) {
                if (!started) {           /* same start barrier as the DLL: frame 0 only after the peer's first input */
                    int last = -1;
                    while (GGPO_SUCCEEDED(ggpo_get_last_frame(g_p, hr, &last)) && last < 0 && GetTickCount64() - t0 < (ULONGLONG)secs * 1000)
                        ggpo_idle(g_p, 1);
                    started = 1;
                    printf("peer: start (peer's first input arrived)\n");
                }
                uint16_t in[2]; int d;
                if (GGPO_SUCCEEDED(ggpo_synchronize_input(g_p, in, sizeof(in), &d))) { ggpo_advance_frame(g_p); f++; }
            } else stalls++;
        }
        if (g_p_sleep > 0) { int s = g_p_sleep > 4 ? 4 : g_p_sleep; Sleep((DWORD)s); g_p_sleep -= s; }
        if (GetTickCount64() - lastp > 5000) {
            lastp = GetTickCount64();
            GGPONetworkStats ns; memset(&ns, 0, sizeof(ns)); ggpo_get_network_stats(g_p, hr, &ns);
            printf("peer: frame %d stalls %d ping %d behind %d/%d\n", f, stalls, ns.network.ping, ns.timesync.local_frames_behind, ns.timesync.remote_frames_behind);
            fflush(stdout);
        }
        if (hang > 0 && f > 0 && f % 600 == 0 && f != hung) { hung = f; Sleep((DWORD)hang); printf("peer: paused %d ms at frame %d\n", hang, f); fflush(stdout); }
        pace(&next, 1.0 / 60.0);
    }
    printf("peer: done at frame %d, stalls %d\n", f, stalls);
    ggpo_close_session(g_p);
    return 0;
}

int main(int argc, char **argv) {
    setvbuf(stdout, NULL, _IONBF, 0);
    timeBeginPeriod(1);                 /* Sleep(1) = 1 ms, not 15.6 ms (the peer ran at ~44 fps without it) */
    if (argc >= 2 && !strcmp(argv[1], "dll")) return run_dll(argc, argv);
    if (argc >= 2 && !strcmp(argv[1], "truth")) return run_truth(argc, argv);
    if (argc >= 2 && !strcmp(argv[1], "peer")) return run_peer(argc, argv);
    printf("usage: test_ggpo dll|truth|peer ...\n");
    return 2;
}
