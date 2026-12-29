/* SPDX-License-Identifier: MIT */
/* test_replay.c - unit test of the spectator replay (replay.inc.c) without the game. Exit code 0 = pass. */
#include <windows.h>
#include <stdio.h>
#include <stdint.h>
#include <stdarg.h>
#include <string.h>

static uint32_t g_out[2];
static uint8_t g_sent[64]; static int g_sent_n;
static void ov_send(const uint8_t *b, int n) { if (n <= 64) { memcpy(g_sent, b, n); g_sent_n = n; } }
static void hlog(const char *f, ...) { va_list a; va_start(a, f); printf("  log: "); vprintf(f, a); va_end(a); printf("\n"); }
#include "replay.inc.c"

static int fails;
#define CHECK(c, ...) do { if (!(c)) { fails++; printf("FAIL %s:%d: ", __FILE__, __LINE__); printf(__VA_ARGS__); printf("\n"); } } while (0)

static int pkt(uint8_t *b, uint32_t from, int count, uint16_t base) {   /* type 8: in1 = base+f, in2 = ~(base+f) */
    b[0] = 'S'; b[1] = '6'; b[2] = 1; b[3] = 8; memcpy(b + 4, &from, 4); b[8] = (uint8_t)count;
    for (int k = 0; k < count; k++) { uint16_t a = (uint16_t)(base + from + k), d = (uint16_t)~a; memcpy(b + 9 + k * 4, &a, 2); memcpy(b + 11 + k * 4, &d, 2); }
    memset(b + 9 + count * 4, 0, 8);
    return 9 + count * 4 + 8;
}
static void feed(uint32_t from, int count) { uint8_t b[600]; int n = pkt(b, from, count, 0x100); rp_feed(b, n); }

static DWORD WINAPI late_feed(LPVOID p) { Sleep(40); feed((uint32_t)(uintptr_t)p, 1); return 0; }

int main(void) {
    /* 1: pre-fight intro (round 9) is neutral and does not start the replay */
    rp_reset(4); g_rp_wait0 = 50; g_rp_wait = 2000;
    g_out[0] = g_out[1] = 0xAAAA;
    replay_frame(9, 0);
    CHECK(g_out[0] == 0 && g_out[1] == 0, "intro neutral");
    CHECK(g_rp_F == -1, "not started in the intro");

    /* 2: frame 0 waits for rbuf frames; too few in time -> stopped, neutral */
    feed(0, 2);
    replay_frame(1, 0);
    CHECK(g_rp_dead, "stopped when the buffer never fills");
    CHECK(g_out[0] == 0 && g_out[1] == 0, "neutral after stop");

    /* 3: a full buffer plays every frame with both players' inputs, in order, one per new key */
    rp_reset(4); g_rp_wait0 = 2000;
    feed(0, 10);
    for (int f = 0; f < 10; f++) {
        replay_frame(1, f);
        CHECK(g_out[0] == (uint32_t)(0x100 + f) && g_out[1] == (uint32_t)(uint16_t)~(0x100 + f), "frame %d inputs %04x %04x", f, g_out[0], g_out[1]);
    }
    CHECK(g_rp_F == 9, "frame counter %d", g_rp_F);

    /* 4: a missing frame holds the game (blocks) until it arrives, then plays it - never a guess */
    ULONGLONG t0 = GetTickCount64();
    HANDLE th = CreateThread(NULL, 0, late_feed, (LPVOID)(uintptr_t)10, 0, NULL);
    replay_frame(1, 10);
    ULONGLONG waited = GetTickCount64() - t0;
    WaitForSingleObject(th, INFINITE); CloseHandle(th);
    CHECK(waited >= 30, "held %llu ms for the missing frame", waited);
    CHECK(g_out[0] == 0x10A, "late frame inputs %04x", g_out[0]);
    CHECK(!g_rp_dead, "still running after the hold");

    /* 5: a frame that never comes stops the replay after g_rp_wait (no guessing) */
    g_rp_wait = 30;
    replay_frame(1, 11);
    CHECK(g_rp_dead, "stopped after the hold timed out");
    CHECK(g_out[0] == 0 && g_out[1] == 0, "neutral, not predicted");

    /* 6: duplicates and old batches do not change frames already held; short packets are ignored */
    rp_reset(2); g_rp_wait = 2000;
    feed(0, 4);
    { uint8_t b[64]; int n = pkt(b, 0, 4, 0x900); rp_feed(b, n); rp_feed(b, 10); }
    replay_frame(1, 0);
    CHECK(g_out[0] == 0x100, "first copy of a frame wins (%04x)", g_out[0]);

    /* 7: the DLL tells the bridge the first frame it still needs (a reset or a lost packet -> resend from there) */
    rp_reset(4);
    CHECK(rp_need() == 0, "empty buffer needs frame 0");
    feed(0, 10); feed(11, 1);
    CHECK(rp_need() == 10, "first missing frame is 10 (got %d)", rp_need());
    g_sent_n = 0; rp_tick(1000); rp_tick(1100);
    CHECK(g_sent_n == 12 && g_sent[3] == 9 && *(uint32_t *)(g_sent + 4) == 10, "NEED 10 sent (n %d)", g_sent_n);
    CHECK(*(int32_t *)(g_sent + 8) == -1, "not started: playhead -1 (got %d)", *(int32_t *)(g_sent + 8));
    replay_frame(1, 0); replay_frame(1, 1);
    g_sent_n = 0; rp_tick(1400);
    CHECK(g_sent_n == 12 && *(int32_t *)(g_sent + 8) == 1, "playhead 1 sent (got %d)", *(int32_t *)(g_sent + 8));
    g_sent_n = 0; rp_tick(1500);
    CHECK(g_sent_n == 0, "at most every 250 ms");
    g_rp_active = 0; rp_tick(5000);
    CHECK(g_sent_n == 0, "silent when replay is off");

    printf(fails ? "test_replay: %d FAILED\n" : "test_replay: all passed\n", fails);
    return fails ? 1 : 0;
}
