/* SPDX-License-Identifier: MIT */
/* replay.inc.c - spectator replay (mode=replay), #included by sc6hook.c after ggposess.inc.c.
 *
 * A tournament spectator's game plays a match it is not part of, from the players' final inputs. The players' DLLs
 * send their confirmed frames (gspec=1, S6 type 7) to their bridges; the lobby server relays them; the spectator's
 * bridge feeds them to this DLL as S6 type 8 (same body: u32 first frame | u8 count | count x (u16 in1, u16 in2) |
 * u64 checksum), received on the overlay socket (rp_feed). No GGPO session, no local pad.
 *
 * Frames count as in GGPO mode: frame 0 = the first fetch outside the pre-fight intro (round 9), then one frame per
 * new (round, GameTime) key, so frame F here is frame F of the players' session. Frame 0 waits until rbuf frames are
 * buffered (the spectator's delay, about 2 s); a frame whose inputs have not arrived holds the game (the fetch blocks)
 * until they do. Nothing is ever predicted. A hold longer than g_rp_wait stops the replay (neutral inputs).
 *
 * Control: mode=replay rbuf=<frames, default 120> rid=<match id: a new battle resets the buffer>
 *
 * Every 250 ms (overlay thread, rp_tick) the DLL tells the bridge the first frame it still needs: S6 type 9 NEED =
 * 'S','6',1,9 | u32 frame | i32 frame being played (-1 = frame 0 has not started: loading, stage intro). The bridge sends a window of frames from there, so a reset buffer or a lost loopback
 * packet is simply sent again.
 */
#define RP_RING 65536                                   /* 18 minutes of frames: a whole game fits */
static volatile LONG g_rp_fr[RP_RING];                  /* frame + 1 held in the slot (0 = empty); written last */
static uint16_t g_rp_in[RP_RING][2];
static volatile LONG g_rp_max = -1;                     /* highest frame received */
static volatile LONG g_rp_buf = 120;
static LONG g_rp_wait0 = 150000, g_rp_wait = 10000;     /* ms: frame 0 waits for the buffer; later frames hold */
static int g_rp_F = -1, g_rp_dead;
static volatile LONG g_rp_active;                       /* replay mode on (NEED reports) */
static void ov_send(const uint8_t *b, int n);           /* overlay.inc.c: UDP to the bridge */

/* bridge thread side (overlay socket): store a type-8 batch. The first copy of a frame wins. */
static void rp_feed(const uint8_t *b, int n) {
    if (n < 17) return;
    uint32_t from; memcpy(&from, b + 4, 4);
    int c = b[8];
    if (n < 17 + c * 4) return;
    for (int k = 0; k < c; k++) {
        LONG f = (LONG)(from + (uint32_t)k);
        if (f < 0) return;
        unsigned i = (unsigned)f % RP_RING;
        if (g_rp_fr[i] == f + 1) continue;
        memcpy(&g_rp_in[i][0], b + 9 + k * 4, 2); memcpy(&g_rp_in[i][1], b + 11 + k * 4, 2);
        MemoryBarrier();
        InterlockedExchange(&g_rp_fr[i], f + 1);
        if (f > g_rp_max) InterlockedExchange(&g_rp_max, f);
    }
}

/* a new battle to watch (control thread, before its first batch arrives) */
static void rp_reset(LONG rbuf) {
    for (int i = 0; i < RP_RING; i++) g_rp_fr[i] = 0;
    InterlockedExchange(&g_rp_max, -1);
    InterlockedExchange(&g_rp_buf, rbuf > 0 ? rbuf : 120);
    g_rp_F = -1; g_rp_dead = 0;
    InterlockedExchange(&g_rp_active, 1);
}

static int rp_have(int f) { return g_rp_fr[(unsigned)f % RP_RING] == f + 1; }

/* first frame from the one being played that is not buffered yet (looks at most 1200 frames ahead) */
static LONG rp_need(void) {
    LONG f = g_rp_F < 0 ? 0 : g_rp_F;
    for (int k = 0; k < 1200 && rp_have(f); k++) f++;
    return f;
}

static void rp_tick(ULONGLONG now) {
    static ULONGLONG at;
    if (!g_rp_active || (at && now - at < 250)) return;
    at = now;
    uint8_t b[12] = { 'S', '6', 1, 9 };
    LONG f = rp_need(), at_f = g_rp_F; memcpy(b + 4, &f, 4); memcpy(b + 8, &at_f, 4);
    ov_send(b, 12);
}

/* One new frame (round r, GameTime gt) at the player-0 input fetch. Fills g_out[0..1] with both players' inputs. */
static void replay_frame(int32_t r, int32_t gt) {
    (void)gt;
    g_out[0] = g_out[1] = 0;
    if (g_rp_dead) return;
    if (g_rp_F < 0) {
        if (r == 9) return;                              /* pre-fight intro: neutral, as for the players */
        ULONGLONG t0 = GetTickCount64();
        while (g_rp_max < g_rp_buf - 1) {
            if ((LONG)(GetTickCount64() - t0) > g_rp_wait0) { hlog("replay: only %ld frames arrived in %ld ms - stopped", g_rp_max + 1, g_rp_wait0); g_rp_dead = 1; return; }
            Sleep(1);
        }
        g_rp_F = 0;
        hlog("replay: frame 0 = round %d GameTime %d (%ld frames buffered)", r, gt, g_rp_max + 1);
    } else g_rp_F++;
    if (!rp_have(g_rp_F)) {
        ULONGLONG t0 = GetTickCount64();
        while (!rp_have(g_rp_F)) {
            if ((LONG)(GetTickCount64() - t0) > g_rp_wait) { hlog("replay: no inputs for frame %d in %ld ms - stopped", g_rp_F, g_rp_wait); g_rp_dead = 1; return; }
            Sleep(1);
        }
    }
    MemoryBarrier();
    unsigned i = (unsigned)g_rp_F % RP_RING;
    g_out[0] = g_rp_in[i][0]; g_out[1] = g_rp_in[i][1];
}
