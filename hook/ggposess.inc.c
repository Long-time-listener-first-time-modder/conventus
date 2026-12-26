/* ggposess.inc.c - GGPO rollback session (mode=ggpo), #included by sc6hook.c after rblab.inc.c.
 *
 * GGPO (hook/ggpo, vendored pond3r/ggpo) owns the network protocol, input queues, prediction, rollback decisions and
 * time sync. This file maps its callbacks onto what the rollback lab proved in the game (MODLOG "Rollback research",
 * "Native re-simulation", "Re-sim cost", "Event de-duplication"):
 *   save_game_state  BattleSerialize + every rbfix=5 restore source + the manager tick block, into a ring of slots
 *   load_game_state  only RECORDS the frame: the game can't be stepped from inside a GGPO call
 *   advance_frame    writes the corrected inputs of that frame into the input-log ring (both players)
 * and after the GGPO call returns (still in the input fetch of the current frame) "commit" loads the newest usable
 * snapshot and arms the split re-sim: the battle tick of this frame then replays every frame since the snapshot from
 * the rewritten log, one step per inner tick, sound/effect events muted and flow/HUD events de-duplicated.
 *
 * Slots re-saved by GGPO while it replays are "virtual" (the game has not re-simulated them yet); the tick hook fills
 * them with real snapshots after each inner step of the re-sim. A rollback to a virtual slot falls back to the newest
 * real slot before it (always valid: the log ring holds every frame's corrected input).
 *
 * Frames: GGPO frame 0 = the first fetch outside the pre-fight intro (round 9); from then on one GGPO frame per new
 * (round, GameTime) key. Round changes stay in the session; a rollback can't cross into the previous round (the log
 * and InputTime restart), so it re-simulates from the round's first frame and counts the old-round part ("xround").
 *
 * Control (sc6hook_ctl.txt): mode=ggpo side=1|2 gport=<local UDP port> gremote=<remote port> [ghost=127.0.0.1]
 *   [gdelay=<local frame delay, default 1>] [gtest=1 gpdelay=<peer's frame delay>] [rbfix=5] [timeout=ms] [gspec=1]
 * gadapt=T1,T2,T3: at each round start, the local frame delay follows the round's average GGPO ping (ms): 1 up to
 * T1, 2 up to T2, 3 up to T3, else 4 (5 ms more to go up, 10 ms less to come back down). The round barrier is the
 * only place: nobody is fighting there, so the one input GGPO pads or drops for the change is never felt.
 * gspec=1 (tournament): every final frame's inputs (both players) go to the bridge in batches for spectators.
 * gtest=1: both players use the scripted inputs of ggpo_script.h (local side from the script instead of the pad) and
 * the DLL checks the input log 12 frames later against the script (verify ok / bad).
 */
#include <stdbool.h>
#include <limits.h>
#include "ggpo/ggponet.h"
#include "ggpo_script.h"
#pragma comment(lib, "winmm.lib")

#define GS_N 24
typedef struct {
    int frame, state;                     /* state 0 empty / unusable, 1 real, 2 virtual (waiting for the re-sim) */
    int32_t round, gt, it;
    SerStream *st;
    uint8_t *raw[2]; int raw_ok;
    uint8_t *pose[2][POSE_SUBS]; uint32_t pose_len[2][POSE_SUBS]; int pose_ok;
    uint8_t rng[RNG_LEN]; uint8_t wind[WIND_MAX][WIND_LEN]; uint8_t *wind_ptr[WIND_MAX]; int nwind;
    uint8_t *gust; uint8_t *gust_old[GUST_MAX]; int ngust; uint8_t wmgr[WMGR_HI - WMGR_LO];
    uint8_t tick[MGR_TICK_HI - MGR_TICK_LO]; uint64_t held[HELD_MAX]; int nheld; PadKeep pad;
    uint64_t sum;
} GSlot;
static GSlot g_gs[GS_N];

/* After the round's KO the game ignores both players' inputs until the next round, so a rollback whose oldest
 * corrected frame comes after the KO changes nothing: it is not re-simulated. Re-simulating it ran the game's
 * KO -> next-round transition inside a muted replayed step (live 100 ms test 2026-12-09: the next round started with
 * the old round's clock, then with the KO replay left on screen for the rest of the match). */
static volatile LONG g_ev_ko;                           /* events.inc.c: set when the battle phase becomes GAMESET (slot 11) */
static int g_gg_ko_F = -1;                              /* GGPO frame whose tick raised the KO, -1 = none this round */
static volatile LONG64 g_gg_kopause;                    /* rollbacks not re-simulated (all after the KO) */

static GGPOSession *g_gg;
static GGPOPlayerHandle g_gg_local = -1, g_gg_remote = -1;
static volatile LONG g_gg_wait = 30000;                 /* gwait=: ms to wait for the peer at connect / frame 0 */
static FILE *g_gg_sumf;                                 /* gsums=1: per-frame checksum of final frames */
static int g_gg_dump[4], g_gg_ndump;                    /* gdump=F1,F2..: write those frames' streams */
static volatile LONG g_gg_port = 7500, g_gg_rport = 7501, g_gg_delay = 1, g_gg_pdelay = 0, g_gg_test, g_gg_sums;
static char g_gg_host[32] = "127.0.0.1";
static char g_gg_mid[48];                               /* match id from the launcher, for the logs only */
static volatile LONG g_gg_open_req, g_gg_close_req;     /* set by the control thread, acted on by the game thread */
/* sc6hook_net.txt for the launcher (bridge): "open" when a session starts, "lost <why> frame=N" when it dies, so the
 * launcher can tell the player and the lobby server instead of leaving them on a frozen / opponent-less battle */
static void gg_net_state(const char *state, int frame) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_net.txt", g_dir);
    FILE *f = _wfopen(p, L"w"); if (f) { fprintf(f, "%s frame=%d\n", state, frame); fclose(f); }
}
/* input log of the battle that was running when mode=ggpo was written: no session for it (a rematch link arrives while the
 * previous battle is still being torn down; a session there used up the new peer). gnow=1 in the control file: allow it. */
static volatile LONG64 g_gg_stale_il;
static int g_gg_running, g_gg_started, g_gg_dead, g_gg_replaying, g_gg_fill;
static int g_gg_F = -1, g_gg_rf0, g_gg_rf;              /* current GGPO frame, first frame of this round, replay frame */
static int32_t g_gg_r = -1, g_gg_g = -1;                /* (round, GameTime) of g_gg_F */
static int g_gg_req = INT_MAX;                          /* oldest frame GGPO asked to load during this fetch */
static int g_gg_c = 1, g_gg_c_known;                    /* GameTime - InputTime at a real save */
static int g_gg_sleep_ms, g_gg_dbg;
static size_t g_gg_rawlen;
static int g_gg_lb_frame, g_gg_lb_it, g_gg_lb_ir, g_gg_lb_G, g_gg_lb_F, g_gg_lb_req, g_gg_slow_logged;   /* last base (diagnostics) */
static LONG64 g_gg_il;                                  /* input log the session was opened for (one session per battle) */
static volatile LONG64 g_gg_frames, g_gg_rollbacks, g_gg_rbframes, g_gg_maxdepth, g_gg_stalls, g_gg_stall_ms, g_gg_ts_ms,
    g_gg_xround, g_gg_nobase, g_gg_fallback, g_gg_filled, g_gg_fillfail, g_gg_vok, g_gg_vbad, g_gg_recmiss,
    g_gg_gtskip, g_gg_cdev, g_gg_asserts, g_gg_savefail, g_gg_vbad_logged;
static double g_gg_load_us_sum, g_gg_load_us_max, g_gg_resim_ms_max;
static int g_gg_ping, g_gg_kbps, g_gg_lbehind, g_gg_rbehind;
static volatile LONG g_gg_adapt;                         /* gadapt=: per-round frame delay from the measured ping */
static int g_gg_thr[3] = { 35, 80, 125 };
static LONG64 g_gg_psum; static int g_gg_pn;             /* this round's ping samples (one a second) */

void sc6_ggpo_assert(const char *msg) { InterlockedIncrement64(&g_gg_asserts); hlog("ggpo: ASSERT %s", msg); }

static int32_t gg_gt_of(int f) { return g_gg_g - (g_gg_F - f); }
static int gg_frame_of(int32_t gt) { return g_gg_F - (g_gg_g - gt); }

/* ---- slots: copy the rblab globals (filled by the rb_*_copy(0) save functions) into a slot and back ---- */
static void *gg_alloc(size_t n) { return VirtualAlloc(NULL, n, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE); }
static size_t gg_rawlen(void) {
    const RawRange *rr = g_rb_fix >= 2 ? RB_RAW2 : RB_RAW; size_t nr = g_rb_fix >= 2 ? RB_NRAW2 : RB_NRAW, n = 0;
    for (size_t i = 0; i < nr; i++) n += rr[i].len;
    return n;
}
static int gg_slot_alloc(GSlot *s) {
    if (!s->st && !(s->st = gg_alloc(sizeof(SerStream)))) return 0;
    if (!g_rb_fix) return 1;
    for (int i = 0; i < 2; i++) {
        if (!s->raw[i] && !(s->raw[i] = gg_alloc(PLAYER_SIZE))) return 0;
        for (int k = 0; k < POSE_SUBS; k++) if (!s->pose[i][k] && !(s->pose[i][k] = gg_alloc(0x18 + 3 * POSE_BUF_MAX))) return 0;
    }
    if (!s->gust && !(s->gust = gg_alloc((size_t)GUST_MAX * GUST_LEN))) return 0;
    return 1;
}
static void gg_capture(GSlot *s) {
    s->raw_ok = g_rb_raw_ok; s->pose_ok = g_rb_pose_ok;
    if (g_rb_fix && g_rb_raw_ok) for (int i = 0; i < 2; i++) memcpy(s->raw[i], g_rb_raw[i], g_gg_rawlen);
    if (g_rb_fix >= 5 && g_rb_pose_ok) for (int i = 0; i < 2; i++) for (int k = 0; k < POSE_SUBS; k++) {
        s->pose_len[i][k] = g_rb_pose_len[i][k];
        memcpy(s->pose[i][k], g_rb_pose[i][k], 0x18 + 3 * (size_t)g_rb_pose_len[i][k]);
    }
    if (g_rb_fix >= 3) {
        memcpy(s->rng, g_rb_rng, RNG_LEN); s->nwind = g_rb_nwind;
        memcpy(s->wind, g_rb_wind, sizeof(s->wind)); memcpy(s->wind_ptr, g_rb_wind_ptr, sizeof(s->wind_ptr));
    }
    if (g_rb_fix >= 4) {
        s->ngust = g_rb_ngust;
        if (g_rb_ngust > 0) { memcpy(s->gust, g_rb_gust, (size_t)g_rb_ngust * GUST_LEN); memcpy(s->gust_old, g_rb_gust_old, sizeof(s->gust_old)); }
        memcpy(s->wmgr, g_rb_wmgr, sizeof(s->wmgr));
    }
    memcpy(s->tick, g_rb_tick, sizeof(s->tick)); memcpy(s->held, g_rb_held, sizeof(s->held)); s->nheld = g_rb_nheld; s->pad = g_rb_pad;
}
static void gg_restore(const GSlot *s) {
    g_rb_raw_ok = s->raw_ok; g_rb_pose_ok = s->pose_ok;
    if (g_rb_fix && s->raw_ok) for (int i = 0; i < 2; i++) { if (g_rb_raw[i]) memcpy(g_rb_raw[i], s->raw[i], g_gg_rawlen); else g_rb_raw_ok = 0; }
    if (g_rb_fix >= 5 && s->pose_ok) for (int i = 0; i < 2; i++) for (int k = 0; k < POSE_SUBS; k++) {
        if (!g_rb_pose[i][k]) { g_rb_pose_ok = 0; continue; }
        g_rb_pose_len[i][k] = s->pose_len[i][k];
        memcpy(g_rb_pose[i][k], s->pose[i][k], 0x18 + 3 * (size_t)s->pose_len[i][k]);
    }
    if (g_rb_fix >= 3) {
        memcpy(g_rb_rng, s->rng, RNG_LEN); g_rb_nwind = s->nwind;
        memcpy(g_rb_wind, s->wind, sizeof(s->wind)); memcpy(g_rb_wind_ptr, s->wind_ptr, sizeof(s->wind_ptr));
    }
    if (g_rb_fix >= 4) {
        g_rb_ngust = s->ngust;
        if (s->ngust > 0) { memcpy(g_rb_gust, s->gust, (size_t)s->ngust * GUST_LEN); memcpy(g_rb_gust_old, s->gust_old, sizeof(s->gust_old)); }
        memcpy(g_rb_wmgr, s->wmgr, sizeof(s->wmgr));
    }
    memcpy(g_rb_tick, s->tick, sizeof(s->tick)); memcpy(g_rb_held, s->held, sizeof(s->held)); g_rb_nheld = s->nheld; g_rb_pad = s->pad;
}

/* snapshot the live battle into s (frame f, key round/gt) */
static int gg_save_into(GSlot *s, int f, int32_t round, int32_t gt) {
    s->frame = f; s->round = round; s->gt = gt; s->state = 0;
    if (!gg_slot_alloc(s) || !rb_save(s->st, NULL)) { InterlockedIncrement64(&g_gg_savefail); return 0; }
    if (g_rb_fix) {
        g_rb_raw_ok = rb_raw_copy(0);
        if (g_rb_fix >= 3) rb_global_copy(0);
        if (g_rb_fix >= 5) g_rb_pose_ok = rb_pose_copy(0);
        if (g_rb_fix >= 4) rb_gust_copy(0);
    }
    if (!rb_tick_copy(0)) { InterlockedIncrement64(&g_gg_savefail); return 0; }
    gg_capture(s);
    s->it = rb_mgr_i32(0x148C);
    s->sum = g_gg_sums ? rb_checksum(s->st) : 0;
    s->state = 1;
    return 1;
}
static int gg_load(const GSlot *s, double *us) {
    gg_restore(s);
    if (!rb_load_full(s->st, us, "GGPO")) return 0;
    return rb_tick_copy(1);
}

/* write the inputs GGPO settled on for frame f into both players' input-log records */
static void gg_write_inputs(int f, const uint16_t in[2]) {
    if (f < g_gg_rf0 || f >= g_gg_F) { InterlockedIncrement64(&g_gg_xround); return; }
    uint8_t *il = (uint8_t *)(uintptr_t)g_inputlog;
    int32_t gt = gg_gt_of(f);
    if (!il) return;
    __try {
        for (int p = 0; p < 2; p++) {
            uint8_t *rec = il + 0x3C0 + (size_t)p * 0x2000 + (size_t)(gt & 511) * 16;
            if (*(int32_t *)rec != g_gg_r || *(uint16_t *)(rec + 4) != (uint16_t)gt) { InterlockedIncrement64(&g_gg_recmiss); continue; }
            uint32_t *bits = (uint32_t *)(rec + 8);
            *bits = (*bits & 0xFFFF0000u) | in[p];
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { InterlockedIncrement64(&g_gg_recmiss); }
}

/* ---- GGPO callbacks (all run on the game thread, inside a GGPO call made from the input fetch) ---- */
static bool __cdecl gg_cb_begin(const char *game) { (void)game; return true; }
static bool __cdecl gg_cb_save(unsigned char **buf, int *len, int *checksum, int frame) {
    GSlot *s = &g_gs[(unsigned)frame % GS_N];
    if (g_gg_replaying) {
        /* GGPO re-saves every replayed frame. The game hasn't re-simulated them yet: mark them virtual (filled by the
         * tick hook during the re-sim). The round's first frame and older can't be replayed: keep what is there. */
        if (frame > g_gg_rf0) { s->frame = frame; s->state = 2; }
    } else {
        gg_save_into(s, frame, g_gg_r, g_gg_g);
        /* learn GameTime - InputTime from the second frame of a round on: at a round's first fetch the tick block still
         * holds the previous round's InputTime (the tick resets it when it sees the new round) */
        int c = g_gg_g - s->it;
        if (frame > g_gg_rf0 && s->state == 1) {
            if (!g_gg_c_known) { g_gg_c = c; g_gg_c_known = 1; hlog("ggpo: GameTime - InputTime at the fetch = %d", c); }
            else if (c != g_gg_c) InterlockedIncrement64(&g_gg_cdev);
        }
    }
    *buf = (unsigned char *)s; *len = (int)sizeof(GSlot); *checksum = (int)(uint32_t)s->sum;
    return true;
}
static bool __cdecl gg_cb_load(unsigned char *buf, int len) {
    (void)len;
    GSlot *s = (GSlot *)buf;
    g_gg_replaying = 1;
    g_gg_rf = s->frame;
    if (g_gg_dbg < 60) { g_gg_dbg++; hlog("ggpo dbg: load slot frame %d state %d at F=%d", s->frame, s->state, g_gg_F); }
    if (s->frame < g_gg_req) g_gg_req = s->frame;
    return true;
}
static bool __cdecl gg_cb_logstate(char *filename, unsigned char *buf, int len) { (void)filename; (void)buf; (void)len; return true; }
static void __cdecl gg_cb_free(void *buf) { (void)buf; }   /* slots are a fixed ring */

/* ---- gspec=1: inputs for spectators (tournament) ----
 * A frame is final 12 frames after it was played (as gg_sums assumes): its inputs, as GGPO last gave them (the frame's
 * own fetch, or the advance callback of a rollback that corrected it), go to the bridge in batches of SPEC_BATCH:
 * S6 type 7 INPUTS = 'S','6',1,7 | u32 first frame | u8 count | count x (u16 in1, u16 in2) | u64 checksum of the
 * last frame (0 = none). Built after this frame's GGPO calls and sent with one non-blocking loopback sendto: never on
 * the input path, never waited on. */
#define SPEC_RING 512
#define SPEC_BATCH 30
#define SPEC_MAX 120
static volatile LONG g_gg_spec;
static uint16_t g_spec_in[SPEC_RING][2];
static int g_spec_fr[SPEC_RING];
static int g_spec_next;                                /* first frame not sent yet */
static void ov_send(const uint8_t *b, int n);          /* overlay.inc.c: UDP to the bridge */
static void gg_spec_reset(void) { g_spec_next = 0; for (int i = 0; i < SPEC_RING; i++) g_spec_fr[i] = -1; }
static void gg_spec_store(int f, const uint16_t in[2]) {
    if (!g_gg_spec || f < 0) return;
    unsigned i = (unsigned)f % SPEC_RING;
    g_spec_fr[i] = f; g_spec_in[i][0] = in[0]; g_spec_in[i][1] = in[1];
}
static void gg_spec_flush(int upto, int force) {     /* send final frames g_spec_next..upto */
    if (!g_gg_spec) return;
    if (upto - g_spec_next + 1 > SPEC_RING - 16) g_spec_next = upto - (SPEC_RING - 16) + 1;   /* fell behind: skip (never) */
    while (upto - g_spec_next + 1 >= (force ? 1 : SPEC_BATCH)) {
        int c = upto - g_spec_next + 1; if (c > SPEC_MAX) c = SPEC_MAX;
        uint8_t b[9 + SPEC_MAX * 4 + 8] = { 'S', '6', 1, 7 };
        uint32_t from = (uint32_t)g_spec_next; memcpy(b + 4, &from, 4); b[8] = (uint8_t)c;
        for (int k = 0; k < c; k++) {
            int f = g_spec_next + k; unsigned i = (unsigned)f % SPEC_RING;
            uint16_t a = 0, d = 0;
            if (g_spec_fr[i] == f) { a = g_spec_in[i][0]; d = g_spec_in[i][1]; }
            memcpy(b + 9 + k * 4, &a, 2); memcpy(b + 11 + k * 4, &d, 2);
        }
        int last = g_spec_next + c - 1;
        GSlot *s = &g_gs[(unsigned)last % GS_N];
        uint64_t sum = (s->frame == last && s->state == 1) ? (uint64_t)s->sum : 0;
        memcpy(b + 9 + c * 4, &sum, 8);
        ov_send(b, 9 + c * 4 + 8);
        g_spec_next += c;
    }
}

static bool __cdecl gg_cb_advance(int flags) {
    (void)flags;
    uint16_t in[2] = { 0, 0 }; int disc = 0;
    ggpo_synchronize_input(g_gg, in, sizeof(in), &disc);
    if (g_gg_dbg < 60) { g_gg_dbg++; hlog("ggpo dbg: replay frame %d (F=%d) in %04x %04x", g_gg_rf, g_gg_F, in[0], in[1]); }
    gg_write_inputs(g_gg_rf, in);
    gg_spec_store(g_gg_rf, in);                            /* a corrected frame: its final inputs */
    g_gg_rf++;
    ggpo_advance_frame(g_gg);
    return true;
}
static bool __cdecl gg_cb_event(GGPOEvent *e) {
    switch (e->code) {
    case GGPO_EVENTCODE_CONNECTED_TO_PEER: hlog("ggpo: connected to peer"); break;
    case GGPO_EVENTCODE_SYNCHRONIZING_WITH_PEER: if (e->u.synchronizing.count == 1) hlog("ggpo: synchronizing with peer (%d steps)", e->u.synchronizing.total); break;
    case GGPO_EVENTCODE_SYNCHRONIZED_WITH_PEER: hlog("ggpo: synchronized with peer"); break;
    case GGPO_EVENTCODE_RUNNING: g_gg_running = 1; hlog("ggpo: RUNNING"); break;
    case GGPO_EVENTCODE_DISCONNECTED_FROM_PEER: hlog("ggpo: DISCONNECTED from peer at frame %d", g_gg_F); g_gg_dead = 1; gg_net_state("lost disconnected", g_gg_F); break;
    case GGPO_EVENTCODE_TIMESYNC: {
        int ms = e->u.timesync.frames_ahead * 1000 / 60;
        g_gg_sleep_ms += ms; if (g_gg_sleep_ms > 250) g_gg_sleep_ms = 250;
        InterlockedExchangeAdd64(&g_gg_ts_ms, ms);
        break;
    }
    case GGPO_EVENTCODE_CONNECTION_INTERRUPTED: hlog("ggpo: connection interrupted (disconnect in %d ms)", e->u.connection_interrupted.disconnect_timeout); break;
    case GGPO_EVENTCODE_CONNECTION_RESUMED: hlog("ggpo: connection resumed"); break;
    default: break;
    }
    return true;
}

static void gg_close(void) {
    if (g_gg_started && !g_gg_dead) gg_spec_flush(g_gg_F, 1);   /* the battle is over: the last frames too */
    if (g_gg_sumf) { fclose(g_gg_sumf); g_gg_sumf = NULL; }
    if (g_gg) { ggpo_close_session(g_gg); g_gg = NULL; hlog("ggpo: session closed at frame %d", g_gg_F); }
    g_gg_running = g_gg_started = g_gg_dead = g_gg_replaying = g_gg_fill = 0;
}
static void gg_open(void) {
    gg_close();
    static int wsa;
    if (!wsa) { WSADATA w; if (WSAStartup(MAKEWORD(2, 2), &w) != 0) { hlog("ggpo: WSAStartup failed"); return; } wsa = 1; }
    for (int i = 0; i < GS_N; i++) { g_gs[i].frame = -1; g_gs[i].state = 0; }
    g_gg_F = -1; g_gg_rf0 = 0; g_gg_r = g_gg_g = -1; g_gg_req = INT_MAX; g_gg_c_known = 0; g_gg_sleep_ms = 0;
    g_gg_rawlen = gg_rawlen();
    if (!ck_find(CK_EXE() + RVA_CK_SAVE, CK_EXE() + RVA_CK_LOAD)) hlog("camkeep: other game code than expected - the camera follows a rollback");
    g_gg_il = g_inputlog;
    if (g_gg_sums) {
        wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_sums.txt", g_dir);
        g_gg_sumf = _wfopen(p, L"w");
        if (g_gg_sumf && g_gg_mid[0]) fprintf(g_gg_sumf, "# match=%s side=%ld\n", g_gg_mid, g_side);
    }
    g_gg_frames = g_gg_rollbacks = g_gg_rbframes = g_gg_maxdepth = g_gg_stalls = g_gg_stall_ms = g_gg_ts_ms = 0;
    g_gg_psum = 0; g_gg_pn = 0;
    g_gg_xround = g_gg_nobase = g_gg_fallback = g_gg_filled = g_gg_fillfail = g_gg_vok = g_gg_vbad = g_gg_recmiss = 0;
    g_gg_gtskip = g_gg_cdev = g_gg_savefail = g_gg_vbad_logged = 0;
    g_gg_load_us_sum = g_gg_load_us_max = g_gg_resim_ms_max = 0;
    GGPOSessionCallbacks cb = { gg_cb_begin, gg_cb_save, gg_cb_load, gg_cb_logstate, gg_cb_free, gg_cb_advance, gg_cb_event };
    GGPOErrorCode e = ggpo_start_session(&g_gg, &cb, "sc6", 2, (int)sizeof(uint16_t), (unsigned short)g_gg_port);
    if (!GGPO_SUCCEEDED(e) || !g_gg) { hlog("ggpo: start_session failed %d (port %ld)", (int)e, g_gg_port); g_gg = NULL; return; }
    ggpo_set_disconnect_timeout(g_gg, 5000); gg_net_state("open", 0);
    ggpo_set_disconnect_notify_start(g_gg, 1000);
    GGPOPlayer pl; memset(&pl, 0, sizeof(pl));
    pl.size = sizeof(pl); pl.type = GGPO_PLAYERTYPE_LOCAL; pl.player_num = (int)g_side;
    e = ggpo_add_player(g_gg, &pl, &g_gg_local);
    GGPOPlayer pr; memset(&pr, 0, sizeof(pr));
    pr.size = sizeof(pr); pr.type = GGPO_PLAYERTYPE_REMOTE; pr.player_num = 3 - (int)g_side;
    strcpy(pr.u.remote.ip_address, g_gg_host); pr.u.remote.port = (unsigned short)g_gg_rport;
    GGPOErrorCode e2 = ggpo_add_player(g_gg, &pr, &g_gg_remote);
    if (!GGPO_SUCCEEDED(e) || !GGPO_SUCCEEDED(e2)) { hlog("ggpo: add_player failed %d / %d", (int)e, (int)e2); gg_close(); return; }
    ggpo_set_frame_delay(g_gg, g_gg_local, (int)g_gg_delay);
    hlog("ggpo: session open: side %ld, local UDP %ld -> remote %s:%ld, frame delay %ld, rbfix %ld, test %ld, match %s",
         g_side, g_gg_port, g_gg_host, g_gg_rport, g_gg_delay, g_rb_fix, g_gg_test, g_gg_mid[0] ? g_gg_mid : "-");
}

/* gadapt: the delay for the round that starts now, from the last round's average ping (see the header) */
static void gg_adapt_delay(void) {
    int n = g_gg_pn; LONG64 sum = g_gg_psum; g_gg_psum = 0; g_gg_pn = 0;
    if (!g_gg_adapt || n < 3) return;
    int avg = (int)(sum / n), cur = (int)g_gg_delay, want = 1;
    for (int k = 0; k < 3; k++) if (avg > g_gg_thr[k] + (cur > k + 1 ? -10 : 5)) want = k + 2;
    if (want == cur) return;
    if (GGPO_SUCCEEDED(ggpo_set_frame_delay(g_gg, g_gg_local, want))) {
        hlog("ggpo: frame delay %d -> %d at frame %d (round ping avg %d ms over %d s)", cur, want, g_gg_F, avg, n);
        InterlockedExchange(&g_gg_delay, want);
    }
}

/* After the GGPO calls of this fetch: load the newest usable snapshot at or before the oldest requested frame and arm
 * the split re-sim for this frame's battle tick. */
static int fi_lose(double seconds); static void fi_stalled(double seconds);      /* interp.inc.c: extra pictures keep their pace */
static void gg_commit(void) {
    if (g_gg_req == INT_MAX) { g_gg_replaying = 0; return; }
    int req = g_gg_req;
    g_gg_req = INT_MAX; g_gg_replaying = 0;
    if (g_gg_ko_F >= 0 && req > g_gg_ko_F) { InterlockedIncrement64(&g_gg_kopause); return; }
    /* A correction before the round-over frame re-simulates it: the event fires again (or not, if the KO was
     * mispredicted). One AT that frame starts from a snapshot that already has it: keep the mark (live 150 ms run
     * 2026-12-10: clearing it there let re-sims back into the KO pause until the game's replay raised it again). */
    if (g_gg_ko_F >= 0 && req < g_gg_ko_F) {
        hlog("ggpo: correction at frame %d before the round over (frame %d): re-simulated, round-over mark cleared", req, g_gg_ko_F);
        g_gg_ko_F = -1; InterlockedExchange(&g_ev_ko, 0);
    } else if (g_gg_ko_F >= 0) { InterlockedIncrement64(&g_gg_kopause); return; }
    /* The round's first frame is never a base: its tick block still holds the previous round's InputTime (the tick
     * resets it when it sees the new round), so loading it re-simulated the whole previous round (~2200 steps, 417 ms,
     * from a 512-frame log: in-game run 2). Corrections that reach it re-simulate from the frame after (xround). */
    int lo = req <= g_gg_rf0 ? g_gg_rf0 + 1 : req;
    if (req <= g_gg_rf0) InterlockedIncrement64(&g_gg_xround);
    if (lo > g_gg_F) return;                              /* only the round's first frame was affected */
    GSlot *b = NULL;
    for (int f = lo; f > g_gg_rf0 && f > g_gg_F - GS_N; f--) {
        GSlot *s = &g_gs[(unsigned)f % GS_N];
        if (s->frame == f && s->state == 1) { b = s; break; }
    }
    if (!b) { InterlockedIncrement64(&g_gg_nobase); hlog("ggpo: rollback to frame %d at %d: no usable snapshot", req, g_gg_F); return; }
    if (b->frame < lo) InterlockedIncrement64(&g_gg_fallback);
    double us = 0;
    ck_take();                                            /* the camera stays where it is (camkeep.inc.c) */
    if (!gg_load(b, &us)) { ck_drop(); hlog("ggpo: snapshot load FAILED (frame %d) - session stopped", b->frame); g_gg_dead = 1; gg_net_state("lost desync", g_gg_F); return; }
    g_gg_load_us_sum += us; if (us > g_gg_load_us_max) g_gg_load_us_max = us;
    for (int f = b->frame + 1; f <= g_gg_F; f++) {
        GSlot *s = &g_gs[(unsigned)f % GS_N];
        if (s->frame == f && s->state == 1) s->state = 2;
    }
    g_gg_lb_frame = b->frame; g_gg_lb_it = rb_mgr_i32(0x148C); g_gg_lb_ir = rb_mgr_i32(0x1488); g_gg_lb_F = g_gg_F; g_gg_lb_req = req;
    { uint8_t *il = (uint8_t *)(uintptr_t)g_inputlog; g_gg_lb_G = -1; __try { g_gg_lb_G = *(int32_t *)(il + 0x3A4); } __except (EXCEPTION_EXECUTE_HANDLER) {} }
    int depth = g_gg_F - b->frame;
    InterlockedIncrement64(&g_gg_rollbacks); InterlockedExchangeAdd64(&g_gg_rbframes, depth);
    if (depth > g_gg_maxdepth) InterlockedExchange64(&g_gg_maxdepth, depth);
    g_gg_fill = 1;
    InterlockedExchange(&g_tick_split_pending, 1);
}

/* Called by the tick hook after each inner (replayed) step of a split re-sim: the live state now equals the
 * fetch-time state of the frame whose GameTime = InputTime + c; fill that frame's slot if it is virtual. */
static void gg_after_inner_step(void *mgr) {
    if (!g_gg_fill) return;
    int32_t it = *(int32_t *)((uint8_t *)mgr + 0x148C);
    int f = gg_frame_of(it + g_gg_c);
    if (f <= g_gg_rf0 || f > g_gg_F) return;
    GSlot *s = &g_gs[(unsigned)f % GS_N];
    if (s->frame != f || s->state != 2) return;
    if (gg_save_into(s, f, g_gg_r, it + g_gg_c)) InterlockedIncrement64(&g_gg_filled); else InterlockedIncrement64(&g_gg_fillfail);
}
static void gg_after_tick(int split_calls, double us) {
    if (!g_gg_fill) return;
    g_gg_fill = 0;
    if (split_calls > 0 && us / 1000.0 > g_gg_resim_ms_max) g_gg_resim_ms_max = us / 1000.0;
    if (us > 20000.0 && g_gg_slow_logged++ < 10)
        hlog("ggpo: SLOW re-sim %.1f ms, %d inner steps: at F=%d (round %d gt %d) req %d base frame %d (slot gt %d it %d) "
             "restored InputRound %d InputTime %d, GameTime at commit %d, rf0 %d", us / 1000.0, split_calls, g_gg_lb_F, g_gg_r, g_gg_g,
             g_gg_lb_req, g_gg_lb_frame, g_gs[(unsigned)g_gg_lb_frame % GS_N].gt, g_gs[(unsigned)g_gg_lb_frame % GS_N].it,
             g_gg_lb_ir, g_gg_lb_it, g_gg_lb_G, g_gg_rf0);
}

/* gsums=1: 12 frames after a frame was played it is final (confirmed, any rollback over it done and its slot
 * re-filled): write "frame round gt state checksum" (state 1 = real snapshot; 2 = never re-filled). Two games of one
 * GGPO match must write the same checksums. gdump=F: also write frame F's serialized stream. */
static void gg_sums(void) {
    int v = g_gg_F - 12;
    if (!g_gg_sumf || v < 0) return;
    GSlot *s = &g_gs[(unsigned)v % GS_N];
    if (s->frame != v) { fprintf(g_gg_sumf, "%d - - 0 0\n", v); return; }
    fprintf(g_gg_sumf, "%d %d %d %d %016llx\n", v, s->round, s->gt, s->state, (unsigned long long)s->sum);
    for (int i = 0; i < g_gg_ndump; i++) if (g_gg_dump[i] == v && s->st) {
        wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_ggpo_f%d.bin", g_dir, v);
        FILE *f = _wfopen(p, L"wb");
        if (f) { fwrite(s->st->buf, 1, (size_t)(s->st->wpos < STREAM_CAP ? s->st->wpos : STREAM_CAP), f); fclose(f); }
    }
    if ((v % 600) == 0) fflush(g_gg_sumf);
}

/* Live desync check: once a second the checksum of a long-confirmed frame (12 frames back, a real snapshot) goes to
 * the bridge, which swaps it with the opponent's and compares: S6 type 13 SUM = 'S','6',1,13 | u32 frame | u64 checksum.
 * One non-blocking loopback sendto, never on the input path. Needs gsums=1 (the checksums are only computed then). */
static void gg_sum_send(void) {
    int v = g_gg_F - 12;
    if (!g_gg_sums || v < 0 || (v % 60) != 0) return;
    GSlot *s = &g_gs[(unsigned)v % GS_N];
    if (s->frame != v || s->state != 1) return;
    uint8_t b[16] = { 'S', '6', 1, 13 };
    uint32_t fr = (uint32_t)v; uint64_t sum = (uint64_t)s->sum;
    memcpy(b + 4, &fr, 4); memcpy(b + 8, &sum, 8);
    ov_send(b, 16);
}

/* gtest: 12 frames after a frame was played it is long confirmed: its log records must hold the scripted inputs */
static void gg_verify(void) {
    int v = g_gg_F - 12;
    if (!g_gg_test || v < g_gg_rf0 || v < 0) return;
    uint8_t *il = (uint8_t *)(uintptr_t)g_inputlog;
    int32_t gt = gg_gt_of(v);
    int ls = (int)g_side, rs = 3 - ls;
    uint16_t want[2];
    want[ls - 1] = gg_script(ls, v - (int)g_gg_delay);
    want[rs - 1] = gg_script(rs, v - (int)g_gg_pdelay);
    __try {
        for (int p = 0; p < 2; p++) {
            uint8_t *rec = il + 0x3C0 + (size_t)p * 0x2000 + (size_t)(gt & 511) * 16;
            if (*(int32_t *)rec != g_gg_r || *(uint16_t *)(rec + 4) != (uint16_t)gt) continue;
            uint16_t got = (uint16_t)(*(uint32_t *)(rec + 8) & 0xFFFF);
            if (got == want[p]) InterlockedIncrement64(&g_gg_vok);
            else {
                InterlockedIncrement64(&g_gg_vbad);
                if (g_gg_vbad_logged++ < 12) hlog("ggpo: VERIFY frame %d (round %d gt %d) player %d: log has %04x, script %04x", v, g_gg_r, gt, p + 1, got, want[p]);
            }
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) {}
}

/* One new frame (round r, GameTime gt) at the player-0 input fetch. local = the local pad. Fills g_out[0..1]. */
static void ggpo_frame(uint32_t local, int32_t r, int32_t gt) {
    if (InterlockedExchange(&g_gg_close_req, 0)) gg_close();
    if (InterlockedExchange(&g_gg_open_req, 0) && !(g_gg && !g_gg_dead && g_gg_il == g_inputlog)) {
        if (g_inputlog && g_inputlog == g_gg_stale_il) { static LONG64 said; if (said != g_inputlog) { said = g_inputlog; hlog("ggpo: no session for the battle that was already running at link time (waiting for the next battle)"); } }
        else gg_open();
    }
    g_out[0] = g_out[1] = 0;
    if (!g_gg || g_gg_dead) {                             /* no session: the local pad drives the local side */
        g_out[g_side - 1] = local & 0xFFFF;
        return;
    }
    if (!g_gg_started) {
        /* only before frame 0: once running, the first GGPO call of a fetch must be ggpo_advance_frame (it ends the
         * frame the game just played; a poll before it would roll back as if that frame had not been played) */
        ggpo_idle(g_gg, 0);
        if (r == 9) return;                               /* pre-fight intro: neutral, PCs arrive at different times */
        ULONGLONG t0 = GetTickCount64();
        while (!g_gg_running && !g_gg_dead) {             /* first fight frame: wait for the peer (loads may differ) */
            /* the launcher turned netplay off meanwhile (the rematch series ended): stop waiting, the game runs on */
            if (g_gg_close_req) { hlog("ggpo: netplay off while waiting for the peer - session stopped"); g_gg_dead = 1; break; }
            if ((LONG)(GetTickCount64() - t0) > g_gg_wait) { hlog("ggpo: peer never connected (%ld ms) - session stopped", g_gg_wait); g_gg_dead = 1; gg_net_state("lost never-connected", g_gg_F); break; }
            ggpo_idle(g_gg, 1); Sleep(1);
        }
        if (g_gg_dead) { g_out[g_side - 1] = local & 0xFFFF; return; }
        g_gg_started = 1; g_gg_F = 0; g_gg_rf0 = 0; g_gg_r = r; g_gg_g = gt;
        g_gg_ko_F = -1; InterlockedExchange(&g_ev_ko, 0);
        gg_spec_reset();
        hlog("ggpo: frame 0 = round %d GameTime %d", r, gt);
    } else {
        int prev_r = g_gg_r;
        if (InterlockedExchange(&g_ev_ko, 0) && g_gg_ko_F < 0) { g_gg_ko_F = g_gg_F; hlog("ggpo: round over (GAMESET) at frame %d (round %d): no re-sim until the next round", g_gg_F, prev_r); }
        if (r != prev_r) { g_gg_ko_F = -1; InterlockedExchange(&g_ev_ko, 0); }
        if (r != prev_r) { g_gg_rf0 = g_gg_F + 1; hlog("ggpo: round %d -> %d at frame %d (GameTime %d)", prev_r, r, g_gg_rf0, gt); }
        else if (gt != g_gg_g + 1) InterlockedIncrement64(&g_gg_gtskip);
        g_gg_F++; g_gg_r = r; g_gg_g = gt;
        ggpo_advance_frame(g_gg);                         /* end of the previous frame: saves this one, may roll back */
    }
    uint16_t li = g_gg_test ? gg_script((int)g_side, g_gg_F) : (uint16_t)(local & 0xFFFF);
    ULONGLONG t0 = GetTickCount64(); int stalled = 0; double w = fi_qpc();
    LONG limit = g_gg_F < 300 ? g_gg_wait : (g_timeout_ms > 0 ? g_timeout_ms : 5000);
    for (;;) {
        GGPOErrorCode e = ggpo_add_local_input(g_gg, g_gg_local, &li, sizeof(li));
        if (GGPO_SUCCEEDED(e)) break;
        if (e != GGPO_ERRORCODE_PREDICTION_THRESHOLD && e != GGPO_ERRORCODE_NOT_SYNCHRONIZED) { hlog("ggpo: add_local_input error %d at frame %d", (int)e, g_gg_F); break; }
        if (!stalled) { stalled = 1; InterlockedIncrement64(&g_gg_stalls); }
        if ((LONG)(GetTickCount64() - t0) > limit || g_gg_dead) { hlog("ggpo: stalled %ld ms at frame %d - session stopped", limit, g_gg_F); g_gg_dead = 1; gg_net_state("lost stalled", g_gg_F); break; }
        ggpo_idle(g_gg, 1);
        if (e == GGPO_ERRORCODE_NOT_SYNCHRONIZED) Sleep(1);
    }
    if (stalled) InterlockedExchangeAdd64(&g_gg_stall_ms, (LONG64)(GetTickCount64() - t0));
    if (g_gg_F == 0 && !g_gg_dead) {
        /* start together: our frame-0 input is sent; play frame 0 only once the peer's first input has arrived, so
         * the PC that reached the fight first does not run ahead to the prediction limit (permanent 8-frame rollbacks) */
        ULONGLONG w0 = GetTickCount64(); int last = -1;
        while (GGPO_SUCCEEDED(ggpo_get_last_frame(g_gg, g_gg_remote, &last)) && last < 0) {
            if (g_gg_close_req) { hlog("ggpo: netplay off while waiting for the peer's first input - session stopped"); g_gg_dead = 1; break; }
            if ((LONG)(GetTickCount64() - w0) > g_gg_wait) { hlog("ggpo: peer never started (%ld ms) - session stopped", g_gg_wait); g_gg_dead = 1; gg_net_state("lost never-started", g_gg_F); break; }
            ggpo_idle(g_gg, 1);
        }
        hlog("ggpo: start: waited %llu ms for the peer's first input", (unsigned long long)(GetTickCount64() - w0));
    }
    if (g_gg_F > 0 && g_gg_F == g_gg_rf0 && !g_gg_dead) {
        /* round barrier: play a round's first frame only with the peer's inputs up to it. Every correction of the old
         * round is then found here (rollback request <= rf0 at F = rf0: nothing to re-simulate, old round = KO pause)
         * and no later rollback reaches the round's first frame, whose snapshot can't be a base (see gg_commit). */
        ULONGLONG w0 = GetTickCount64(); int last = -1;
        while (!g_gg_dead && GGPO_SUCCEEDED(ggpo_get_last_frame(g_gg, g_gg_remote, &last)) && last < g_gg_F) {   /* a dead link: stop waiting */
            if (GetTickCount64() - w0 > 5000) { hlog("ggpo: round barrier timed out at frame %d", g_gg_F); break; }
            ggpo_idle(g_gg, 1);
        }
        gg_commit();                                      /* corrections found while waiting (old round: no re-sim) */
        gg_adapt_delay();
        hlog("ggpo: round barrier at frame %d: waited %llu ms", g_gg_F, (unsigned long long)(GetTickCount64() - w0));
    }
    if (stalled || g_gg_F == g_gg_rf0) fi_stalled(fi_qpc() - w);
    uint16_t in[2] = { 0, 0 }; int disc = 0;
    if (!g_gg_dead && GGPO_SUCCEEDED(ggpo_synchronize_input(g_gg, in, sizeof(in), &disc))) { g_out[0] = in[0]; g_out[1] = in[1]; gg_spec_store(g_gg_F, in); }
    else g_out[g_side - 1] = li;
    gg_commit();
    InterlockedIncrement64(&g_gg_frames);
    gg_verify();
    gg_sums();
    gg_sum_send();
    gg_spec_flush(g_gg_F - 12, 0);
    if ((g_gg_F % 60) == 0) {
        GGPONetworkStats ns; memset(&ns, 0, sizeof(ns));
        if (GGPO_SUCCEEDED(ggpo_get_network_stats(g_gg, g_gg_remote, &ns))) {
            g_gg_ping = ns.network.ping; g_gg_kbps = ns.network.kbps_sent;
            if (ns.network.ping > 0 && ns.network.ping < 2000) { g_gg_psum += ns.network.ping; g_gg_pn++; }
            g_gg_lbehind = ns.timesync.local_frames_behind; g_gg_rbehind = ns.timesync.remote_frames_behind;
        }
    }
    if (g_gg_sleep_ms > 0 && fi_lose(g_gg_sleep_ms / 1000.0)) g_gg_sleep_ms = 0;
    if (g_gg_sleep_ms > 0) { int s = g_gg_sleep_ms > 4 ? 4 : g_gg_sleep_ms; Sleep((DWORD)s); g_gg_sleep_ms -= s; }
}

/* Frame interpolation asks before the tick that runs the next frame: would its input fetch block for the other player (a
 * round's first frame, or the prediction limit)? Then more pictures come first instead of one long gap. Only receives and
 * looks: GGPO itself goes on in the fetch, whose first call must be ggpo_advance_frame. After a second the fetch waits, with
 * its own time limits. */
static int gg_hold(void) {
    static ULONGLONG since; int32_t r, gt; int got = -1;
    if (g_mode != MODE_GGPO || !g_gg || g_gg_dead || !g_gg_started || g_gg_close_req || !read_key(&r, &gt)
        || !GGPO_SUCCEEDED(ggpo_get_received_frame(g_gg, g_gg_remote, &got)) || got >= (r != g_gg_r ? g_gg_F + 1 : g_gg_F + 2 - GGPO_MAX_PREDICTION_FRAMES)) { since = 0; return 0; }
    ULONGLONG t = GetTickCount64();
    if (!since) { since = t; InterlockedIncrement64(&g_gg_stalls); }
    return t - since < 1000;
}

static void gg_report(void) {
    if (!g_gg_started) return;
    hlog("ggpo: frame=%d rollbacks=%lld resim_frames=%lld (avg %.1f, max %lld) load avg %.0f us max %.0f us, resim tick max %.2f ms;"
         " stalls=%lld (%lld ms) timesync_sleep=%lld ms; ping=%d ms kbps=%d behind local %d remote %d;"
         " filled=%lld fillfail=%lld fallback=%lld nobase=%lld xround=%lld recmiss=%lld gtskip=%lld cdev=%lld savefail=%lld asserts=%lld;"
         " verify ok=%lld bad=%lld",
         g_gg_F, g_gg_rollbacks, g_gg_rbframes, g_gg_rollbacks ? (double)g_gg_rbframes / (double)g_gg_rollbacks : 0.0, g_gg_maxdepth,
         g_gg_rollbacks ? g_gg_load_us_sum / (double)g_gg_rollbacks : 0.0, g_gg_load_us_max, g_gg_resim_ms_max,
         g_gg_stalls, g_gg_stall_ms, g_gg_ts_ms, g_gg_ping, g_gg_kbps, g_gg_lbehind, g_gg_rbehind,
         g_gg_filled, g_gg_fillfail, g_gg_fallback, g_gg_nobase, g_gg_xround, g_gg_recmiss, g_gg_gtskip, g_gg_cdev, g_gg_savefail, g_gg_asserts,
         g_gg_vok, g_gg_vbad);
}
