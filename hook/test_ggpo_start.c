/* SPDX-License-Identifier: MIT */
/* test_ggpo_start.exe - two honest sessions over loopback must start and run at every input delay the launcher uses.
 * With a frame delay of d the first input a session sends is frame d, not frame 0: a check that only accepted frame 0
 * kept every online match waiting at its first frame (found in the real game 2026-12-22). Prints PASS or FAIL. */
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
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "winmm.lib")

void sc6_ggpo_assert(const char *msg) { printf("GGPO assert: %s\n", msg); }

typedef struct { GGPOSession *s; GGPOPlayerHandle local, remote; int frame, running, lost; } Side;
static Side g_side[2];
static Side *g_cur;   /* the session being called: GGPO's callbacks carry no user pointer */

static bool __cdecl s_begin(const char *g) { (void)g; return true; }
static bool __cdecl s_save(unsigned char **buf, int *len, int *cs, int frame) { *buf = malloc(4); memcpy(*buf, &frame, 4); *len = 4; *cs = 0; return true; }
static bool __cdecl s_load(unsigned char *buf, int len) { (void)buf; (void)len; return true; }
static bool __cdecl s_log(char *f, unsigned char *b, int l) { (void)f; (void)b; (void)l; return true; }
static void __cdecl s_free(void *b) { free(b); }
static bool __cdecl s_adv(int flags) {
    uint16_t in[2]; int d; (void)flags;
    ggpo_synchronize_input(g_cur->s, in, sizeof(in), &d);
    ggpo_advance_frame(g_cur->s);
    return true;
}
static bool __cdecl s_event(GGPOEvent *e) {
    if (e->code == GGPO_EVENTCODE_RUNNING) g_cur->running = 1;
    if (e->code == GGPO_EVENTCODE_DISCONNECTED_FROM_PEER) g_cur->lost = 1;
    return true;
}

/* 1 = both sides received the other's inputs and reached the frame count */
static int play(int delay1, int delay2, unsigned short port, int frames) {
    GGPOSessionCallbacks cb = { s_begin, s_save, s_load, s_log, s_free, s_adv, s_event };
    int delay[2] = { delay1, delay2 }, ok = 1, last[2] = { -1, -1 };
    memset(g_side, 0, sizeof(g_side));
    for (int i = 0; i < 2; i++) {
        Side *p = g_cur = &g_side[i];
        if (!GGPO_SUCCEEDED(ggpo_start_session(&p->s, &cb, "sc6", 2, (int)sizeof(uint16_t), (unsigned short)(port + i)))) return 0;
        ggpo_set_disconnect_timeout(p->s, 5000);
        GGPOPlayer a; memset(&a, 0, sizeof(a)); a.size = sizeof(a); a.type = GGPO_PLAYERTYPE_LOCAL; a.player_num = i + 1;
        GGPOPlayer b; memset(&b, 0, sizeof(b)); b.size = sizeof(b); b.type = GGPO_PLAYERTYPE_REMOTE; b.player_num = 2 - i;
        strcpy(b.u.remote.ip_address, "127.0.0.1"); b.u.remote.port = (unsigned short)(port + 1 - i);
        ggpo_add_player(p->s, &a, &p->local); ggpo_add_player(p->s, &b, &p->remote);
        ggpo_set_frame_delay(p->s, p->local, delay[i]);
    }
    ULONGLONG t0 = GetTickCount64();
    while (GetTickCount64() - t0 < 8000 && (g_side[0].frame < frames || g_side[1].frame < frames)) {
        for (int i = 0; i < 2; i++) {
            Side *p = g_cur = &g_side[i];
            ggpo_idle(p->s, 0);
            if (!p->running || p->lost || p->frame >= frames) continue;
            uint16_t li = (uint16_t)(p->frame & 0x3FF), in[2]; int d;
            if (GGPO_SUCCEEDED(ggpo_add_local_input(p->s, p->local, &li, sizeof(li))) &&
                GGPO_SUCCEEDED(ggpo_synchronize_input(p->s, in, sizeof(in), &d))) { ggpo_advance_frame(p->s); p->frame++; }
        }
        Sleep(1);
    }
    for (int i = 0; i < 2; i++) {
        g_cur = &g_side[i];
        ggpo_get_last_frame(g_cur->s, g_cur->remote, &last[i]);
        if (g_cur->lost || g_cur->frame < frames || last[i] < 0) ok = 0;
    }
    if (!ok) printf("FAIL: delay %d / %d: frames %d / %d, last input received %d / %d, lost %d / %d\n", delay1, delay2,
                    g_side[0].frame, g_side[1].frame, last[0], last[1], g_side[0].lost, g_side[1].lost);
    for (int i = 0; i < 2; i++) { g_cur = &g_side[i]; ggpo_close_session(g_cur->s); }
    return ok;
}

int main(void) {
    WSADATA w; WSAStartup(MAKEWORD(2, 2), &w);
    unsigned short port = (unsigned short)(47900 + GetTickCount() % 300);
    int bad = 0;
    for (int d = 0; d <= 8; d++, port += 2) if (!play(d, d, port, 120)) bad++;
    if (!play(1, 4, port, 120)) bad++;                /* each PC picks its own delay */
    if (bad) { fflush(stdout); return 1; }
    printf("PASS (test_ggpo_start)\n");
    return 0;
}
