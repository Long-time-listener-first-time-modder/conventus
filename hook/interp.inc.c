/* SPDX-License-Identifier: MIT */
/* interp.inc.c - frame interpolation (#included by sc6hook.c before ticktime.inc.c). Design, test order and what is still
 * unproven: docs/design/specs/2026-12-25-frame-interpolation-design.md. Sums: interp_core.h.
 *
 * How it works: the engine's main loop is let run at the screen's rate, but UGameEngine::Tick (world, fight, animation,
 * effects, the mod's Lua) is only passed on 60 times a second. In the frames between, only UEngine::RedrawViewports is
 * called: the same frozen world is drawn again, with the camera and the fighters' bones set part of the way between
 * the last two fight frames and put back right after. The Sc fight, its log, its snapshots and its checksum are never
 * written (only "lead=1" writes one value, InputLog.InputDelay, and only outside online modes).
 *
 * Nothing here runs, and no pointer of the game is changed, until <mod>/sc6hook_interp.txt exists and asks for it, and
 * then only in a fight whose input log is the game's offline class (the Lua lists nothing else, and every tick is compared
 * with that list). A Conventus match against another player is such a fight: there only pictures are added, `lead` and the
 * probe stay out, so nobody's buttons count sooner. The game's own online modes, spectating and replays are never touched:
 *   mode=off|probe|gate|blend   probe: measure only. gate: extra pictures without blending. blend: the feature
 *   hz=<n>        pictures per second; 0 = the screen's own rate
 *   style=hold|ahead            between the last two poses, or past the newest one (a guess)
 *   lead=0|1|2    1: take out the game's own one-frame input wait (offline only). 2: also in the rollback lab, to test it
 *   cam= bones= bidx= c2w= (hex offsets)  dyn= xf= (vtable slots): from the probe's report, once checked. 0 = leave that part out.
 *                 bidx: where the component keeps the number (0/1) of the bone array in use, when it has two
 *   tick=77 rate=78 draw=130    UEngine vtable slots of Tick, GetMaxTickRate, RedrawViewports. Without them the slots are
 *                 counted from ProcessEvent, whose address the mod already knows
 *   sync=0|1 phase=<ms>         fixed-refresh screens: start each picture `phase` ms after the refresh
 *   uncap=0|1     probe: 3 s with the engine at 120 to see what the fight does (it may run at double speed meanwhile)
 *   alt=1         proof run with the rollback lab (mode=rblab rbdet=K): blending only during the lab's second run, so its
 *                 checksums compare the same fight without and with the feature
 *   seq=<n>       any change re-reads the file; a new number runs the probe again
 * Output: sc6hook_interp_report.txt (probe) and "interp:" lines in sc6hook.log.
 */
#include "interp_core.h"
#include <mmsystem.h>
#pragma comment(lib, "winmm.lib")
#define FI_RVA_PROCESS_EVENT 0xF71540         /* UObject::ProcessEvent, as in direct.inc.c */
enum { FI_OFF = 0, FI_PROBE, FI_GATE, FI_BLEND };
#define FI_COMPS 128
#define FI_FIXED_BITS 0x648                    /* UEngine: bit 0x40 = bUseFixedFrameRate (on in this game) */
#define FI_FIXED_RATE 0x64C                    /* FixedFrameRate (60). The limiter, exe+0x2189221, takes it instead of GetMaxTickRate's answer */
#define FI_BONES 1024
#define FI_VT 512

typedef struct {
    int mode, ahead, lead, uncap, alt, seq, dyn, xf, s_tick, s_rate, s_draw, sync;
    int cam, bones, bidx, c2w;
    double hz, phase; int auto_hz;
} FiCfg;
typedef struct { uint8_t *obj; void *vt; int skinned; char cls[64], owner[64]; } FiComp;
typedef struct { uint8_t *engine, *mgr, *log; FiComp cam; int camoff; void *fn_camloc, *fn_camrot, *fn_c2w; int n; FiComp c[FI_COMPS]; } FiMap;
typedef struct {                               /* one component's history (game thread) */
    uint8_t *obj; int n, have, stale;          /* have: 0 none, 1 only cur, 2 prev and cur. stale: the renderer was last given a blended place */
    FiXf *prev, *cur, *save;                   /* bones */
    FiXf pc2w, cc2w, sc2w; int bones_out, c2w_out;
} FiHist;

typedef float (*FiRateFn)(void *, float, uint8_t);
typedef void (*FiTickFn)(void *, float, uint8_t);
typedef void (*FiDrawFn)(void *, uint8_t);
typedef void (*FiSendFn)(void *);

static FiCfg g_fi_cfg;                         /* owned by the interp thread; the game thread copies it under g_fi_cs */
static FiMap g_fi_map;
static CRITICAL_SECTION g_fi_cs;
static volatile LONG g_fi_ver, g_fi_fault, g_fi_aborted;
static FiCfg g_fc; static FiMap g_fm; static LONG g_fver = -1;      /* the game thread's copies */

static void **g_fi_vt;                         /* the engine's vtable while hooked */
static FiRateFn g_fi_orate; static FiTickFn g_fi_otick; static FiDrawFn g_fi_odraw;
static int g_fi_slots[3];

static FiSched g_fi_s;
static int g_fi_on, g_fi_waited, g_fi_battle, g_fi_live;               /* live: the last engine tick ran the listed battle */
static volatile LONG g_fi_vb_ok; static double g_fi_vb;                /* sync=1: a recent refresh of the screen */
static float g_fi_alpha = 1;
static int g_fi_in_tick, g_fi_ticked;          /* ticked: a fight frame ran since the last capture */
static FiHist g_fi_h[FI_COMPS];
static FiCam g_fi_pcam, g_fi_ccam, g_fi_scam; static int g_fi_camhave, g_fi_camout;
static volatile LONG g_fi_force_hz;            /* probe: GetMaxTickRate answer during the uncap trial */

/* measurements */
typedef struct {
    volatile LONG64 eticks, bticks, bsteps, draws, extra;           /* engine ticks, battle ticks, sim steps, pictures, pictures without a tick */
    volatile LONG64 us_tick, us_draw, us_max_tick, us_max_draw;
    volatile LONG64 odd, lab, blended;                              /* battle ticks that ran other than one step; blended pictures in the lab's second run; all blended pictures */
    double pad_fetch, fetch_tick; int npf, nft;
    float rate_min, rate_max, dt_min, dt_max;
    FiLag lag[2];
    double iv[8192]; volatile LONG niv; double last;
} FiStat;
static FiStat g_fs;

#define fi_now fi_qpc

/* ------------------------------------------------------------------ battle tick (called from ticktime.inc.c, every tick) */
static uint8_t *g_fi_lead_il;                  /* the log whose InputDelay we changed */
static int32_t g_fi_lead_was, g_fi_lead_r, g_fi_lead_g; static double g_fi_lead_at;      /* round, GameTime and moment of the last tick with the wait out */
/* Is `il` still the log we changed? Its address may have been given to a later battle's log (an online one's, say): then
 * some time has passed and its round and GameTime do not go on from where ours stood. A pause alone changes neither. */
static int fi_lead_ours(uint8_t *il) {
    int32_t r = *(int32_t *)(il + 0x3A0), g = *(int32_t *)(il + 0x3A4);
    return fi_qpc() - g_fi_lead_at < 2 || r == g_fi_lead_r + 1 || (r == g_fi_lead_r && g >= g_fi_lead_g && g - g_fi_lead_g < 60);
}
static int fi_offline(void) { return g_mode == MODE_OFF || g_mode == MODE_TEST; }      /* may the fight's input wait be touched? */
static int fi_pictures(void) { return fi_offline() || g_mode == MODE_RBLAB || g_mode == MODE_GGPO; }      /* may pictures be added? */
static int fi_may_draw(void) {
    if (g_fc.alt) return g_mode == MODE_RBLAB && g_rb_state == RB_RUN2;
    return fi_pictures();
}
/* the running battle is the one the Lua listed: same manager, same (offline) input log */
static int fi_listed(void *mgr, uint8_t *il) { return g_fm.mgr && g_fm.log && (uint8_t *)mgr == g_fm.mgr && il == g_fm.log; }

static uint32_t fi_word(uint8_t *il, int p, int32_t r, int32_t g, int *ok) {
    uint8_t *rec = il + 0x3C0 + (size_t)p * 0x2000 + (size_t)(g & 511) * 16;
    *ok = g >= 0 && *(int32_t *)rec == r && *(uint16_t *)(rec + 4) == (uint16_t)g;
    return *(uint32_t *)(rec + 8) & 0xFFFF;
}
/* Switching the wait on or off skips or repeats one record, so it waits until nobody is pressing anything new. Going
 * online never waits: the value is back before that tick's first step. */
static int fi_calm(uint8_t *il) {
    int32_t r = *(int32_t *)(il + 0x3A0), g = *(int32_t *)(il + 0x3A4);
    for (int p = 0; p < 2; p++) {
        int a, b, c; uint32_t x = fi_word(il, p, r, g - 1, &a), y = fi_word(il, p, r, g - 2, &b), z = fi_word(il, p, r, g - 3, &c);
        if ((a && b && x != y) || (b && c && y != z)) return 0;
    }
    return 1;
}
static void fi_refresh(void);
static void fi_before_battle_tick(void *mgr) {
    if (!g_fi_started) return;
    if (!g_fi_vt) fi_refresh();                /* no engine hook to notice a new setting: `lead` must still go back */
    if (g_fi_t[1]) { double d = (fi_qpc() - g_fi_t[1]); if (d < 0.1) { g_fs.fetch_tick += d; g_fs.nft++; } }
    __try {
        uint8_t *il = *(uint8_t **)((uint8_t *)mgr + 0x478);
        int want = g_fc.lead && g_fc.mode >= FI_GATE && !g_fi_fault && fi_listed(mgr, il) && (fi_offline() || (g_fc.lead == 2 && g_mode == MODE_RBLAB));
        int32_t *d = (int32_t *)(il + 0x390);
        /* another log object: the old one's battle is over and its memory may be gone */
        if (g_fi_lead_il && (g_fi_lead_il != il || !fi_lead_ours(il))) g_fi_lead_il = NULL;
        if (want && *d == 1 && fi_calm(il)) {
            if (g_fi_lead_il != il) hlog("interp: input wait 1 -> 0 (offline)");
            g_fi_lead_was = 1; g_fi_lead_il = il; *d = 0;
        } else if (!want && g_fi_lead_il) {
            if (*d == 0 && fi_offline() && !fi_calm(il)) { g_fi_lead_r = *(int32_t *)(il + 0x3A0); g_fi_lead_g = *(int32_t *)(il + 0x3A4); g_fi_lead_at = fi_qpc(); return; }
            if (*d == 0) { *d = g_fi_lead_was; hlog("interp: input wait back to %d", g_fi_lead_was); }
            g_fi_lead_il = NULL;
        }
        if (g_fi_lead_il) { g_fi_lead_r = *(int32_t *)(il + 0x3A0); g_fi_lead_g = *(int32_t *)(il + 0x3A4); g_fi_lead_at = fi_qpc(); }
    } __except (EXCEPTION_EXECUTE_HANDLER) { g_fi_lead_il = NULL; }
}
static double g_fi_step_us;
static void fi_after_battle_tick(void *mgr, int steps) {
    if (!g_fi_started) return;
    g_fs.bticks++; if (steps > 0) g_fs.bsteps += steps;
    __try { g_fi_battle = fi_listed(mgr, *(uint8_t **)((uint8_t *)mgr + 0x478)); } __except (EXCEPTION_EXECUTE_HANDLER) { g_fi_battle = 0; }
    if (steps != 1) { g_fs.odd++; return; }
    __try {                                    /* which log record did this step read? (read only) */
        uint8_t *m = (uint8_t *)mgr, *il = *(uint8_t **)(m + 0x478);
        uint64_t *held = *(uint64_t **)(m + 0x14A8); int nh = *(int32_t *)(m + 0x14B0);
        int32_t r = *(int32_t *)(il + 0x3A0), gt = *(int32_t *)(il + 0x3A4);
        for (int p = 0; held && p < 2 && p < nh; p++) {
            uint32_t w[FI_LAGS]; int ok[FI_LAGS];
            for (int i = 0; i < FI_LAGS; i++) {
                w[i] = fi_word(il, p, r, gt - i, &ok[i]);
            }
            fi_lag_add(&g_fs.lag[p], (uint32_t)held[p] & 0xFFFF, w, ok);
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) {}
}

/* ------------------------------------------------------------------ poses: read, set, put back (game thread) */
static int fi_alive(const FiComp *c) {         /* same object as when the Lua listed it, not being destroyed */
    __try { return *(void **)c->obj == c->vt && !(*(uint32_t *)(c->obj + 8) & 0x18000); } __except (EXCEPTION_EXECUTE_HANDLER) { return 0; }
}
static int fi_bone_array(uint8_t *obj, int off, FiXf **d) {
    if (g_fc.bidx && off == g_fc.bones) {      /* two arrays in turn: the one the renderer reads now */
        int32_t i = *(int32_t *)(obj + g_fc.bidx); if (i != 0 && i != 1) return 0;
        off += i * 16;
    }
    *d = *(FiXf **)(obj + off);
    int n = *(int32_t *)(obj + off + 8), mx = *(int32_t *)(obj + off + 12);
    return *d && !((uintptr_t)*d & 15) && n > 0 && n <= FI_BONES && n <= mx ? n : 0;
}
static void fi_forget(void) { for (int i = 0; i < FI_COMPS; i++) g_fi_h[i].have = 0; g_fi_camhave = 0; }

static void fi_capture(void) {                 /* after a fight frame: the newest poses become "cur" */
    __try {
        if (g_fc.cam && g_fm.cam.obj && !fi_alive(&g_fm.cam)) g_fi_camhave = 0;
        else if (g_fc.cam && g_fm.cam.obj) {
            g_fi_pcam = g_fi_ccam; memcpy(&g_fi_ccam, g_fm.cam.obj + g_fc.cam, sizeof(FiCam));
            g_fi_camhave = g_fi_camhave ? 2 : 1;
            if (g_fi_camhave == 2 && fi_cam_cut(&g_fi_pcam, &g_fi_ccam)) g_fi_camhave = 1;
        }
        for (int i = 0; i < g_fm.n; i++) {
            FiComp *c = &g_fm.c[i]; FiHist *h = &g_fi_h[i];
            if (h->obj != c->obj) { h->obj = c->obj; h->have = 0; h->stale = 0; }
            if (!fi_alive(c)) { h->have = 0; h->obj = NULL; continue; }
            int have = h->have; FiXf *src = NULL; int n = c->skinned && g_fc.bones ? fi_bone_array(c->obj, g_fc.bones, &src) : 0;
            if (n && !h->prev) {
                h->prev = VirtualAlloc(NULL, 3 * FI_BONES * sizeof(FiXf), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
                if (!h->prev) n = 0; else { h->cur = h->prev + FI_BONES; h->save = h->cur + FI_BONES; }
            }
            FiXf *t = h->prev; h->prev = h->cur; h->cur = t;
            if (n) memcpy(h->cur, src, (size_t)n * sizeof(FiXf));
            h->pc2w = h->cc2w; if (g_fc.c2w) memcpy(&h->cc2w, c->obj + g_fc.c2w, sizeof(FiXf));
            if (n != h->n) have = 0;
            h->n = n; h->have = have ? 2 : 1;
            if (h->have == 2 && ((n && fi_pose_cut(h->prev, h->cur, n)) || (g_fc.c2w && (fi_pose_cut(&h->pc2w, &h->cc2w, 1) || fi_turned(&h->pc2w, &h->cc2w, 0.92f))))) h->have = 1;
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { InterlockedExchange(&g_fi_fault, 1); fi_forget(); }
}

static void fi_send(FiComp *c, int slot) { if (slot > 0) ((FiSendFn)(*(void ***)c->obj)[slot])(c->obj); }

static void fi_put_back(void) {
    __try { if (g_fi_camout && fi_alive(&g_fm.cam)) memcpy(g_fm.cam.obj + g_fc.cam, &g_fi_scam, sizeof(FiCam)); } __except (EXCEPTION_EXECUTE_HANDLER) {}
    g_fi_camout = 0;
    for (int i = 0; i < g_fm.n; i++) {
        FiHist *h = &g_fi_h[i];
        __try {
            FiXf *d; if (!(h->bones_out || h->c2w_out) || !fi_alive(&g_fm.c[i])) { h->bones_out = h->c2w_out = 0; continue; }
            if (h->bones_out && fi_bone_array(h->obj, g_fc.bones, &d) == h->n) memcpy(d, h->save, (size_t)h->n * sizeof(FiXf));
            if (h->c2w_out) memcpy(h->obj + g_fc.c2w, &h->sc2w, sizeof(FiXf));
        } __except (EXCEPTION_EXECUTE_HANDLER) {}
        h->bones_out = h->c2w_out = 0;
    }
}
/* Sets every pose to `alpha` and hands it to the renderer. 1 = something is out and fi_put_back must follow. */
static int fi_set(float alpha) {
    int out = 0;
    __try {
        if (g_fi_camhave == 2 && fi_alive(&g_fm.cam)) {
            memcpy(&g_fi_scam, g_fm.cam.obj + g_fc.cam, sizeof(FiCam));
            FiCam v; fi_cam(&v, &g_fi_pcam, &g_fi_ccam, g_fc.ahead ? 1 + alpha : alpha);
            g_fi_camout = 1; out = 1; memcpy(g_fm.cam.obj + g_fc.cam, &v, sizeof(FiCam));
        }
        for (int i = 0; i < g_fm.n; i++) {
            FiComp *c = &g_fm.c[i]; FiHist *h = &g_fi_h[i];
            if (!h->have || !fi_alive(c)) continue;
            if (h->have == 2 && h->n) {
                FiXf *d;
                if (fi_bone_array(c->obj, g_fc.bones, &d) == h->n) {
                    memcpy(h->save, d, (size_t)h->n * sizeof(FiXf)); h->bones_out = 1; out = 1;
                    for (int b = 0; b < h->n; b++) fi_xf(&d[b], &h->prev[b], &h->cur[b], g_fc.ahead ? fi_ahead(&h->prev[b], &h->cur[b], alpha) : alpha);
                }
            }
            if (h->have == 2 && g_fc.c2w && memcmp(&h->pc2w, &h->cc2w, sizeof(FiXf))) {
                memcpy(&h->sc2w, c->obj + g_fc.c2w, sizeof(FiXf)); h->c2w_out = 1; out = 1;
                fi_xf((FiXf *)(c->obj + g_fc.c2w), &h->pc2w, &h->cc2w, g_fc.ahead ? fi_ahead(&h->pc2w, &h->cc2w, alpha) : alpha);
            }
        }
        for (int i = 0; i < g_fm.n; i++) {     /* after all are set: parts that follow another component's pose read it here */
            FiComp *c = &g_fm.c[i]; FiHist *h = &g_fi_h[i];
            if (!h->have || !fi_alive(c)) continue;
            /* once more after the last move: at 144 the last picture before a stop is not quite at the end */
            if (h->c2w_out || h->stale) { fi_send(c, g_fc.xf); h->stale = h->c2w_out && (alpha < 1 || g_fc.ahead); }
            if (c->skinned) fi_send(c, g_fc.dyn);
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { InterlockedExchange(&g_fi_fault, 1); }
    return out;
}
static void fi_settle(void) {                  /* leaving: hand the true poses to the renderer once */
    __try {
        for (int i = 0; i < g_fm.n; i++) {
            FiComp *c = &g_fm.c[i];
            if (!g_fi_h[i].have || !fi_alive(c)) continue;
            if (g_fc.c2w && g_fi_h[i].stale) fi_send(c, g_fc.xf);
            g_fi_h[i].stale = 0;
            if (c->skinned) fi_send(c, g_fc.dyn);
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { InterlockedExchange(&g_fi_fault, 1); }
    fi_forget();
}

/* ------------------------------------------------------------------ probe work on the game thread */
static uint8_t *g_fi_ct;                       /* counting thunks: lock inc [counter] ; jmp [original] */
static volatile LONG64 *g_fi_cnt; static void **g_fi_cvt, **g_fi_corig; static int g_fi_cn;
static LONG64 g_fi_a[FI_VT], g_fi_b[FI_VT], g_fi_snap[FI_VT]; static volatile LONG g_fi_phase, g_fi_pticks;
typedef struct { int comp, off, num, changed, moved, ticks, now; uint64_t h; float t0[3 * 8]; } FiArr;
#define FI_IDX 200                             /* places looked at for the "which bone array" number, from 0x100 before the pair */
static int g_fi_pair = -1, g_fi_flips, g_fi_idx[FI_IDX];
static FiArr g_fi_arr[256]; static volatile LONG g_fi_narr, g_fi_scan, g_fi_scanned;
static int g_fi_camoff[16], g_fi_ncam, g_fi_c2woff[16], g_fi_nc2w, g_fi_rootmoved; static float g_fi_c2w0[3];

static void fi_split(int into_draw) {          /* calls so far belong to: the engine tick (a) or the picture (b) */
    if (!g_fi_phase || !g_fi_cnt) return;
    for (int i = 0; i < g_fi_cn; i++) { LONG64 v = g_fi_cnt[i]; (into_draw ? g_fi_a : g_fi_b)[i] += v - g_fi_snap[i]; g_fi_snap[i] = v; }
    if (into_draw) g_fi_pticks++;
}
static uint64_t fi_hash(const void *p, size_t n) { const uint8_t *b = p; uint64_t h = 1469598103934665603ull; for (size_t i = 0; i < n; i++) h = (h ^ b[i]) * 1099511628211ull; return h; }

static void fi_scan_tick(void) {               /* once per engine tick while g_fi_scan */
    typedef void (*Pe)(void *, void *, void *);
#ifdef FI_TEST_PE
    Pe pe = (Pe)FI_TEST_PE;
#else
    Pe pe = (Pe)((uint8_t *)GetModuleHandleW(NULL) + FI_RVA_PROCESS_EVENT);
#endif
    __declspec(align(16)) float out[32];
    __try {
        if (g_fi_scan == 1) {                  /* first tick: find the candidates */
            g_fi_narr = 0; g_fi_ncam = g_fi_nc2w = 0; g_fi_rootmoved = 0; g_fi_pair = -1; g_fi_flips = 0; memset(g_fi_idx, 0, sizeof(g_fi_idx));
            if (g_fm.cam.obj && fi_alive(&g_fm.cam) && g_fm.fn_camloc && g_fm.fn_camrot) {
                float loc[3], rot[3];
                memset(out, 0, sizeof(out)); pe(g_fm.cam.obj, g_fm.fn_camloc, out); memcpy(loc, out, 12);
                memset(out, 0, sizeof(out)); pe(g_fm.cam.obj, g_fm.fn_camrot, out); memcpy(rot, out, 12);
                for (int o = 0x200; o < 0x2000 && g_fi_ncam < 16; o += 4)
                    if (!memcmp(g_fm.cam.obj + o, loc, 12) && !memcmp(g_fm.cam.obj + o + 12, rot, 12)) g_fi_camoff[g_fi_ncam++] = o;
            }
            for (int i = 0; i < g_fm.n; i++) {
                FiComp *c = &g_fm.c[i];
                if (!fi_alive(c) || !c->skinned) continue;
                if (!g_fi_nc2w && g_fm.fn_c2w) {
                    memset(out, 0, sizeof(out)); pe(c->obj, g_fm.fn_c2w, out);
                    for (int o = 0x100; o < 0x700 && g_fi_nc2w < 16; o += 16)
                        if (!memcmp(c->obj + o, out, 16) && !memcmp(c->obj + o + 16, out + 4, 12) && !memcmp(c->obj + o + 32, out + 8, 12)) g_fi_c2woff[g_fi_nc2w++] = o;
                    memcpy(g_fi_c2w0, out + 4, 12);
                }
                for (int o = 0x300; o < 0x1200 && g_fi_narr < 256; o += 8) {
                    __try {
                        FiXf *d; int n = fi_bone_array(c->obj, o, &d);
                        if (n < 8 || !fi_xf_ok(&d[0]) || !fi_xf_ok(&d[n / 2]) || !fi_xf_ok(&d[n - 1])) continue;
                        int bad = 0; for (int b = 0; b < n; b++) if (!fi_xf_ok(&d[b])) bad++;
                        if (bad) continue;
                        FiArr *a = &g_fi_arr[g_fi_narr]; memset(a, 0, sizeof(*a));
                        a->comp = i; a->off = o; a->num = n; a->h = fi_hash(d, (size_t)n * sizeof(FiXf));
                        for (int k = 0; k < 8; k++) memcpy(&a->t0[k * 3], d[(n - 1) * k / 7].t, 12);
                        g_fi_narr++;
                    } __except (EXCEPTION_EXECUTE_HANDLER) {}
                }
            }
            g_fi_scan = 2; return;
        }
        for (int i = 0; i < g_fi_narr; i++) {
            FiArr *a = &g_fi_arr[i]; FiXf *d;
            if (!fi_alive(&g_fm.c[a->comp]) || fi_bone_array(g_fm.c[a->comp].obj, a->off, &d) != a->num) continue;
            uint64_t h = fi_hash(d, (size_t)a->num * sizeof(FiXf)); a->ticks++; a->now = h != a->h;
            if (h != a->h) { a->changed++; a->h = h; }
            for (int k = 0; k < 8; k++) { if (fi_dist2(&a->t0[k * 3], d[(a->num - 1) * k / 7].t) > 1e-4f) a->moved++; memcpy(&a->t0[k * 3], d[(a->num - 1) * k / 7].t, 12); }
        }
        for (int i = 0; i + 1 < g_fi_narr && g_fi_pair < 0; i++)            /* two neighbouring arrays of the same size */
            if (g_fi_arr[i].comp == g_fi_arr[i + 1].comp && g_fi_arr[i + 1].off == g_fi_arr[i].off + 16 && g_fi_arr[i].num == g_fi_arr[i + 1].num) g_fi_pair = i;
        if (g_fi_pair >= 0 && g_fi_arr[g_fi_pair].now != g_fi_arr[g_fi_pair + 1].now) {     /* one of the pair was written: which number says so? */
            FiArr *a = &g_fi_arr[g_fi_pair]; int w = a[1].now; uint8_t *q = g_fm.c[a->comp].obj + a->off - 0x100; g_fi_flips++;
            for (int k = 0; k < FI_IDX; k++) if (*(int32_t *)(q + k * 4) == w) g_fi_idx[k]++;
        }
        if (g_fi_nc2w) for (int i = 0; i < g_fm.n; i++) if (g_fm.c[i].skinned && fi_alive(&g_fm.c[i])) {
            if (fi_dist2(g_fi_c2w0, (float *)(g_fm.c[i].obj + g_fi_c2woff[0] + 16)) > 0.01f) g_fi_rootmoved = 1;
            break;
        }
        if (++g_fi_scanned >= 60) g_fi_scan = 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) { g_fi_scan = 0; g_fi_scanned = -1; }
}

/* ------------------------------------------------------------------ the three engine hooks (game thread) */
static double g_fi_tickat;                    /* when the last engine tick began */
static double g_fi_waited_net, g_fi_lasttick, g_fi_lastdraw;             /* of the last tick: waiting for the other player, all of it; the last picture */
static void fi_refresh(void) {
    if (g_fver == g_fi_ver) return;
    int was = g_fi_on;
    if (was) { fi_settle(); g_fi_on = 0; }
    EnterCriticalSection(&g_fi_cs);
    g_fc = g_fi_cfg; g_fm = g_fi_map; g_fver = g_fi_ver;
    LeaveCriticalSection(&g_fi_cs);
    fi_forget();
}
static int fi_eligible(void) {
    return (g_fc.mode == FI_GATE || g_fc.mode == FI_BLEND) && g_fc.hz > 61 && g_fi_live && !g_fi_fault && fi_may_draw() && g_fm.engine;
}
static void fi_wait(double until) {
    for (;;) {
        double left = until - fi_now();
        if (left <= 0) return;
        if (left > 0.0022) Sleep(1); else if (left > 0.0002) SwitchToThread(); else YieldProcessor();
    }
}
/* The game runs with a fixed rate of 60, and then the engine ignores what GetMaxTickRate answers. The switch is off only
 * from our answer to the start of the tick it leads to: nothing else ever sees it changed. */
static uint8_t *g_fi_fixed;                    /* the engine whose switch we turned off */
static void fi_fixed_off(void *e) {
    __try {
        uint8_t *b = (uint8_t *)e + FI_FIXED_BITS; float r = *(float *)((uint8_t *)e + FI_FIXED_RATE);
        if (e == g_fm.engine && (*b & 0x40) && r >= 10 && r <= 1000) { *b &= (uint8_t)~0x40; g_fi_fixed = (uint8_t *)e; }
    } __except (EXCEPTION_EXECUTE_HANDLER) {}
}
static void fi_fixed_back(void) {
    if (!g_fi_fixed) return;
    __try { g_fi_fixed[FI_FIXED_BITS] |= 0x40; } __except (EXCEPTION_EXECUTE_HANDLER) {}
    g_fi_fixed = NULL;
}
/* from the GGPO session, inside the tick's input fetch: time to lose, or time just spent waiting for the other player.
 * 0 = the feature is not running: the session sleeps as it always did */
static int fi_lose(double seconds) { if (!g_fi_on || !g_fi_in_tick) return 0; fi_sched_lose(&g_fi_s, seconds); return 1; }
static void fi_stalled(double seconds) { g_fi_waited_net += seconds; if (g_fi_on && g_fi_in_tick) fi_sched_stalled(&g_fi_s, seconds); }
static float fi_rate(void *e, float dt, uint8_t smooth) {
    float r = g_fi_orate(e, dt, smooth);
    if (r < g_fs.rate_min) g_fs.rate_min = r;
    if (r > g_fs.rate_max) g_fs.rate_max = r;
    if (g_fi_in_tick) return r;
    fi_fixed_back(); fi_refresh();
    if (g_fi_force_hz && fi_offline() && g_fi_live) { fi_fixed_off(e); return (float)g_fi_force_hz; }
    if (!fi_eligible()) return r;
    if (!g_fi_on) {
        fi_sched_go_on(&g_fi_s, g_fc.hz, g_fi_tickat, fi_now()); g_fi_on = 1; fi_forget(); }
    /* the engine asks this right before it reads the controllers: wait here, so the buttons are as fresh as they can be */
    if (g_fc.sync && g_fi_vb_ok) fi_sched_sync(&g_fi_s, g_fi_vb, g_fc.phase / 1000);
    if (!g_fi_waited) { fi_wait(fi_sched_target(&g_fi_s)); g_fi_waited = 1; }
    fi_fixed_off(e);
    return 0;                                  /* no limit of the engine's own */
}
static void fi_draw(void *e, uint8_t present) {
    fi_split(1);
    if (g_fi_scan && g_fi_in_tick) fi_scan_tick();
    double t0 = fi_now(); int out = 0;
    /* a picture drawn inside an engine tick that did not run the listed fight (a level loading draws one too): what was
     * listed may be gone */
    if (g_fi_in_tick && !g_fi_battle) { fi_forget(); g_fi_live = 0; }
    else if (g_fi_on && g_fc.mode == FI_BLEND) {
        if (g_fi_ticked) { fi_capture(); g_fi_ticked = 0; }
        out = fi_set(g_fi_alpha);
        if (g_fi_fault) { fi_put_back(); out = 0; hlog("interp: a fault while setting poses - blending is off until the game restarts"); }
    }
    g_fi_odraw(e, present);
    if (out) { fi_put_back(); g_fs.blended++; if (g_mode == MODE_RBLAB && g_rb_state == RB_RUN2) g_fs.lab++; }
    double t1 = fi_now(), us = (t1 - t0) * 1e6; g_fi_lastdraw = t1 - t0;
    g_fs.draws++; g_fs.us_draw += (LONG64)us; if (us > (double)g_fs.us_max_draw) g_fs.us_max_draw = (LONG64)us;
    fi_split(0);
}
static void fi_pass(void *e, float dt, uint8_t idle) {
    double t0 = fi_now(), us;
    if (g_fi_t[0] && g_fi_t[1] > g_fi_t[0] && g_fi_t[1] - g_fi_t[0] < 0.1) { g_fs.pad_fetch += g_fi_t[1] - g_fi_t[0]; g_fs.npf++; }
    g_fi_battle = 0; g_fi_in_tick = 1; g_fi_tickat = t0; g_fi_waited_net = 0;
    g_fi_otick(e, dt, idle);
    g_fi_in_tick = 0; g_fi_live = g_fi_battle;
    us = (fi_now() - t0) * 1e6; g_fi_lasttick = us / 1e6;
    g_fs.eticks++; g_fs.us_tick += (LONG64)us; if (us > (double)g_fs.us_max_tick) g_fs.us_max_tick = (LONG64)us;
}
/* A late picture: what took the time? A few lines per fight are enough to find it later. */
static int g_fi_slows;
static void fi_slow(double gap) {
    if (!g_fi_on || gap < 2.2 * g_fi_s.period || gap < 0.012 || g_fi_slows >= 60) return;
    g_fi_slows++;
    hlog("interp: LATE picture, %.1f ms after the last: engine tick %.1f ms (waiting for the other player %.1f, battle step %.1f), picture %.1f ms",
         gap * 1000, g_fi_lasttick * 1000, g_fi_waited_net * 1000, g_fi_step_us / 1000, g_fi_lastdraw * 1000);
}
static void fi_tick(void *e, float dt, uint8_t idle) {
    double now = fi_now(); fi_fixed_back();
    if (!idle) pf_engine_frame(now);          /* the performance panel counts every picture (perf.inc.c) */
    if (g_fs.last > 0) fi_slow(now - g_fs.last);
    if (g_fs.last > 0 && g_fs.niv < 8192) { g_fs.iv[g_fs.niv] = now - g_fs.last; g_fs.niv++; }
    g_fs.last = now;
    if (!g_fi_waited) fi_refresh();           /* after the wait the slot is settled: new settings count from the next one */
    if (g_fi_on && !fi_eligible()) { fi_settle(); g_fi_on = 0; }
    if (!g_fi_on) { g_fi_waited = 0; if (dt < g_fs.dt_min) g_fs.dt_min = dt; if (dt > g_fs.dt_max) g_fs.dt_max = dt; fi_pass(e, dt, idle); return; }
    if (!g_fi_waited) fi_wait(fi_sched_target(&g_fi_s));
    g_fi_waited = 0;
    if (!idle && fi_sched_due(&g_fi_s) && gg_hold()) { fi_sched_hold(&g_fi_s); g_fs.extra++; fi_draw(e, 1); return; }      /* online: that frame would block for the other player's input */
    double a; int due = fi_sched_begin(&g_fi_s, fi_now(), &a);
    g_fi_alpha = (float)a;
    if (due) {
        g_fi_ticked = 1;                       /* the engine draws at the end of its tick, through fi_draw */
        fi_pass(e, (float)FI_STEP, idle);
        if (!g_fi_live) { fi_forget(); g_fi_on = 0; }     /* no fight in that tick (left, loading, paused): the components may be gone */
    } else if (!idle) { g_fs.extra++; fi_draw(e, 1); }
}

/* ------------------------------------------------------------------ install, probe run, files (the interp thread) */
static int fi_code_ptr(void *p) {              /* does p point into the exe's code? What follows a vtable does not */
#ifdef FI_TEST_PE
    return p != NULL;
#else
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    IMAGE_NT_HEADERS64 *nt = (IMAGE_NT_HEADERS64 *)(exe + ((IMAGE_DOS_HEADER *)exe)->e_lfanew);
    IMAGE_SECTION_HEADER *sec = IMAGE_FIRST_SECTION(nt);
    for (int i = 0; i < nt->FileHeader.NumberOfSections; i++)
        if ((sec[i].Characteristics & IMAGE_SCN_MEM_EXECUTE) && (uint8_t *)p >= exe + sec[i].VirtualAddress && (uint8_t *)p < exe + sec[i].VirtualAddress + sec[i].Misc.VirtualSize) return 1;
    return 0;
#endif
}
static int fi_vt_len(void **vt) {
    int n = 0;
    __try { while (n < FI_VT && (fi_code_ptr(vt[n]) || vt[n] == (void *)fi_tick || vt[n] == (void *)fi_rate || vt[n] == (void *)fi_draw)) n++; } __except (EXCEPTION_EXECUTE_HANDLER) {}
    return n;
}
/* Where the three functions are: a fixed distance from UObject::ProcessEvent (slot 63 in stock 4.17), whose address the
 * mod knows. Slots given in the file win. 0 = ProcessEvent is not in this table: not the engine, or a game update. */
static int fi_slots(void **vt, FiCfg *c) {
#ifdef FI_TEST_PE
    void *pe = (void *)FI_TEST_PE;
#else
    void *pe = (uint8_t *)GetModuleHandleW(NULL) + FI_RVA_PROCESS_EVENT;
#endif
    int n = fi_vt_len(vt), k = 0;
    while (k < n && vt[k] != pe) k++;
    if (k >= n) return 0;
    if (!c->s_tick) c->s_tick = k + 14;
    if (!c->s_rate) c->s_rate = k + 15;
    if (!c->s_draw) c->s_draw = k + 67;
    return c->s_tick < n && c->s_rate < n && c->s_draw < n ? k : 0;
}
static void **fi_engine_vt(const FiMap *m) { void **v = NULL; __try { v = *(void ***)m->engine; } __except (EXCEPTION_EXECUTE_HANDLER) {} return v; }
static int fi_vt_write(void **at, void *v) {
    DWORD old;
    if (!VirtualProtect(at, 8, PAGE_READWRITE, &old)) return 0;
    InterlockedExchangePointer(at, v);
    VirtualProtect(at, 8, old, &old);
    return 1;
}
static void fi_unhook(void) {
    if (!g_fi_vt) return;
    void *mine[3] = { (void *)fi_tick, (void *)fi_rate, (void *)fi_draw }, *was[3] = { (void *)g_fi_otick, (void *)g_fi_orate, (void *)g_fi_odraw };
    for (int i = 0; i < 3; i++) if (g_fi_vt[g_fi_slots[i]] == mine[i]) fi_vt_write(&g_fi_vt[g_fi_slots[i]], was[i]);
    g_fi_vt = NULL;
    hlog("interp: engine hooks removed");
}
static int fi_hook(void **vt, const FiCfg *c) {
    if (g_fi_vt == vt) return 1;
    if (g_fi_vt) return 0;
    g_fi_slots[0] = c->s_tick; g_fi_slots[1] = c->s_rate; g_fi_slots[2] = c->s_draw;
    g_fi_otick = (FiTickFn)vt[c->s_tick]; g_fi_orate = (FiRateFn)vt[c->s_rate]; g_fi_odraw = (FiDrawFn)vt[c->s_draw];
    int ok = fi_vt_write(&vt[c->s_draw], (void *)fi_draw) && fi_vt_write(&vt[c->s_rate], (void *)fi_rate) && fi_vt_write(&vt[c->s_tick], (void *)fi_tick);
    g_fi_vt = vt;
    if (!ok) { fi_unhook(); return 0; }
    hlog("interp: engine hooks in (vtable %p, slots %d %d %d)", (void *)vt, c->s_tick, c->s_rate, c->s_draw);
    return 1;
}
static int fi_count_on(void **vt) {            /* every call through this vtable is counted; nothing else changes */
    int n = vt ? fi_vt_len(vt) : 0;
    if (g_fi_ct || n < 64) return 0;
    g_fi_ct = VirtualAlloc(NULL, FI_VT * 16 + FI_VT * 16, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!g_fi_ct) return 0;
    g_fi_cnt = (volatile LONG64 *)(g_fi_ct + FI_VT * 16); g_fi_corig = (void **)(g_fi_ct + FI_VT * 16 + FI_VT * 8);
    for (int i = 0; i < n; i++) {
        uint8_t *p = g_fi_ct + i * 16; g_fi_corig[i] = vt[i];
        p[0] = 0xF0; p[1] = 0x48; p[2] = 0xFF; p[3] = 0x05; *(int32_t *)(p + 4) = (int32_t)((uint8_t *)&g_fi_cnt[i] - (p + 8));    /* lock inc qword [rip+d] */
        p[8] = 0xFF; p[9] = 0x25; *(int32_t *)(p + 10) = (int32_t)((uint8_t *)&g_fi_corig[i] - (p + 14)); p[14] = p[15] = 0x90;     /* jmp [rip+d] */
    }
    FlushInstructionCache(GetCurrentProcess(), g_fi_ct, FI_VT * 16);
    memset(g_fi_a, 0, sizeof(g_fi_a)); memset(g_fi_b, 0, sizeof(g_fi_b)); memset(g_fi_snap, 0, sizeof(g_fi_snap));
    g_fi_cn = n; g_fi_cvt = vt;
    for (int i = 0; i < n; i++) if (!fi_vt_write(&vt[i], g_fi_ct + i * 16)) break;
    return n;
}
static void fi_count_off(void) {               /* the thunks stay allocated: a call may still be on its way through one */
    if (!g_fi_ct) return;
    for (int i = 0; i < g_fi_cn; i++) if (g_fi_cvt[i] == g_fi_ct + i * 16) fi_vt_write(&g_fi_cvt[i], g_fi_corig[i]);
    g_fi_ct = NULL;
}

static FILE *g_fi_rf;
static void fi_out(const char *fmt, ...) {
    char s[700]; va_list ap; va_start(ap, fmt); vsnprintf(s, sizeof(s), fmt, ap); va_end(ap); s[sizeof(s) - 1] = 0;
    if (g_fi_rf) { fprintf(g_fi_rf, "%s\n", s); fflush(g_fi_rf); }
    hlog("interp: %s", s);
}
static void fi_stat_reset(void) { memset(&g_fs, 0, sizeof(g_fs)); g_fs.rate_min = g_fs.dt_min = 1e9f; g_fs.rate_max = g_fs.dt_max = -1; }
static int fi_dcmp(const void *a, const void *b) { double x = *(const double *)a, y = *(const double *)b; return x < y ? -1 : x > y; }
static void fi_stat_out(const char *tag, double secs) {
    static double v[8192]; int n = (int)g_fs.niv; double sum = 0, sq = 0;
    memcpy(v, g_fs.iv, sizeof(double) * (size_t)n);
    for (int i = 0; i < n; i++) sum += v[i];
    double m = n ? sum / n : 0; for (int i = 0; i < n; i++) sq += (v[i] - m) * (v[i] - m);
    qsort(v, (size_t)n, sizeof(double), fi_dcmp);
    LONG64 et = g_fs.eticks ? g_fs.eticks : 1, dr = g_fs.draws ? g_fs.draws : 1;
    fi_out("%s: per second: engine_ticks=%.1f battle_ticks=%.1f fight_steps=%.1f pictures=%.1f in_between=%.1f", tag, g_fs.eticks / secs, g_fs.bticks / secs,
           g_fs.bsteps / secs, g_fs.draws / secs, g_fs.extra / secs);
    fi_out("%s: frame start gap ms: mean=%.3f stdev=%.3f p1=%.3f p99=%.3f max=%.3f (n=%d) missed_slots=%lld fight_held_back=%.0f", tag, m * 1000, n ? sqrt(sq / n) * 1000 : 0,
           n ? v[n / 100] * 1000 : 0, n ? v[n - 1 - n / 100] * 1000 : 0, n ? v[n - 1] * 1000 : 0, n, (long long)g_fi_s.missed, g_fi_s.held);
    fi_out("%s: game thread ms: whole_tick avg=%.2f max=%.2f | picture avg=%.2f max=%.2f", tag, g_fs.us_tick / 1000.0 / et, g_fs.us_max_tick / 1000.0, g_fs.us_draw / 1000.0 / dr, g_fs.us_max_draw / 1000.0);
    if (!strcmp(tag, "blend")) fi_out("%s: pictures blended: %lld of %lld", tag, (long long)g_fs.blended, (long long)g_fs.draws);
    if (g_fs.odd) fi_out("%s: battle ticks that ran other than one step: %lld", tag, (long long)g_fs.odd);
    if (g_fs.lab) fi_out("%s: blended pictures in the lab's second run: %lld", tag, (long long)g_fs.lab);
    fi_out("%s: pad read to input fetch %.2f ms, fetch to battle tick %.2f ms", tag, g_fs.npf ? g_fs.pad_fetch * 1000 / g_fs.npf : -1.0, g_fs.nft ? g_fs.fetch_tick * 1000 / g_fs.nft : -1.0);
    fi_out("%s: engine rate limit asked: %.2f..%.2f, tick delta: %.5f..%.5f", tag, g_fs.rate_min, g_fs.rate_max, g_fs.dt_min, g_fs.dt_max);
    for (int p = 0; p < 2; p++) {
        FiLag *l = &g_fs.lag[p];
        char lagn[8] = "?"; if (fi_lag_best(l) >= 0) snprintf(lagn, sizeof(lagn), "%d", fi_lag_best(l));
        fi_out("%s: input used by player %d's step: GameTime-%s (changes seen %d; matches at -0..-4: %d %d %d %d %d)%s", tag, p + 1, lagn, l->n, l->hit[0], l->hit[1], l->hit[2], l->hit[3], l->hit[4],
               fi_lag_best(l) < 0 ? " = not enough button presses to tell" : "");
    }
}

static double fi_screen_hz(void) {
    HWND h = ov_find_game();
    MONITORINFOEXW mi; memset(&mi, 0, sizeof(mi)); mi.cbSize = sizeof(mi);
    DEVMODEW dm; memset(&dm, 0, sizeof(dm)); dm.dmSize = sizeof(dm);
    if (!h || !GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), (MONITORINFO *)&mi) || !EnumDisplaySettingsW(mi.szDevice, ENUM_CURRENT_SETTINGS, &dm)) return 0;
    double hz = dm.dmDisplayFrequency;
    /* Windows rounds (143.98 reads 144): 59.94 family rates are given as n - 1 or n; the desktop compositor knows the real one */
    typedef struct { UINT32 num, den; } Ratio;
#pragma pack(push, 1)
    struct { UINT32 cb; Ratio refresh; UINT64 period; Ratio compose; UINT64 vblank; uint8_t rest[400]; } ti;
#pragma pack(pop)
    HMODULE d = GetModuleHandleW(L"dwmapi.dll");
    typedef HRESULT (WINAPI *TimingFn)(HWND, void *);
    TimingFn f = d ? (TimingFn)(void *)GetProcAddress(d, "DwmGetCompositionTimingInfo") : NULL;
    memset(&ti, 0, sizeof(ti));
    for (UINT32 cb = 280; f && cb <= 312; cb += 4) {                 /* DWM_TIMING_INFO is byte-packed; take the size this Windows accepts */
        ti.cb = cb;
        if (f(NULL, &ti) == 0 && ti.refresh.den) { double x = (double)ti.refresh.num / ti.refresh.den; if (fabs(x - hz) < 1.01) { hz = x; LARGE_INTEGER q; QueryPerformanceFrequency(&q); g_fi_vb = (double)ti.vblank / (double)q.QuadPart; InterlockedExchange(&g_fi_vb_ok, 1); } break; }
    }
    return hz > 1 ? hz : 0;
}

static int fi_key(const char *s, const char *k, char *v, size_t cap) {
    size_t n = strlen(k);
    for (const char *p = s; (p = strstr(p, k)); p += n) if ((p == s || isspace((unsigned char)p[-1])) && p[n] == '=') {
        size_t i = 0; p += n + 1; while (*p && !isspace((unsigned char)*p) && i + 1 < cap) v[i++] = *p++;
        v[i] = 0; return 1;
    }
    return 0;
}
static int fi_int(const char *s, const char *k, int def, int base) { char v[32]; return fi_key(s, k, v, sizeof(v)) ? (int)strtol(v, NULL, base) : def; }
static void fi_parse(const char *s, FiCfg *c) {
    char v[32]; memset(c, 0, sizeof(*c));
    if (fi_key(s, "mode", v, sizeof(v))) c->mode = !strcmp(v, "probe") ? FI_PROBE : !strcmp(v, "gate") ? FI_GATE : !strcmp(v, "blend") ? FI_BLEND : FI_OFF;
    c->ahead = fi_key(s, "style", v, sizeof(v)) && !strcmp(v, "ahead");
    c->hz = fi_key(s, "hz", v, sizeof(v)) ? atof(v) : 0; if (!(c->hz >= 0 && c->hz <= 1000)) c->hz = 0;
    c->auto_hz = c->hz == 0; c->phase = fi_key(s, "phase", v, sizeof(v)) ? atof(v) : 0; c->sync = fi_int(s, "sync", 0, 10) == 1;
    c->lead = fi_int(s, "lead", 0, 10); if (c->lead < 0 || c->lead > 2) c->lead = 0; c->uncap = fi_int(s, "uncap", 0, 10) == 1; c->alt = fi_int(s, "alt", 0, 10) == 1; c->seq = fi_int(s, "seq", 0, 10);
    c->s_tick = fi_int(s, "tick", 0, 10); c->s_rate = fi_int(s, "rate", 0, 10); c->s_draw = fi_int(s, "draw", 0, 10);
    c->dyn = fi_int(s, "dyn", 0, 10); c->xf = fi_int(s, "xf", 0, 10);
    c->cam = fi_int(s, "cam", 0, 16); c->bones = fi_int(s, "bones", 0, 16); c->bidx = fi_int(s, "bidx", 0, 16); c->c2w = fi_int(s, "c2w", 0, 16);
    if (c->s_tick < 0 || c->s_tick >= FI_VT || c->s_rate < 0 || c->s_rate >= FI_VT || c->s_draw < 0 || c->s_draw >= FI_VT || c->dyn < 0 || c->dyn >= FI_VT || c->xf < 0 || c->xf >= FI_VT) c->mode = FI_OFF;
    if (c->bidx < 0 || c->bidx > 0x4000 || (c->bidx & 3) || c->cam < 0 || c->cam > 0x4000 || c->bones < 0 || c->bones > 0x4000 || c->c2w < 0 || c->c2w > 0x4000 || (c->c2w & 15)) c->mode = FI_OFF;
    if (!c->dyn) c->bones = 0;                 /* a pose nobody hands to the renderer would only cost time */
    if (!c->bones) c->dyn = 0;                 /* camera only: call nothing of the fighters */
    if (!c->xf) c->c2w = 0;
}
/* sc6probe_interp_map.txt: "engine A" "manager A" "log A" (only written for the game's offline log class) "cam A class offset" "fn camloc|camrot|c2w A" "skin|part A class owner" ... "end" */
static int fi_read_map(const char *s, FiMap *m) {
    memset(m, 0, sizeof(*m));
    if (!strstr(s, "\nend")) return 0;         /* still being written */
    for (const char *p = s; p && *p; p = strchr(p, '\n'), p = p ? p + 1 : p) {
        char k[16] = "", a[64] = "", b[64] = "", c[64] = ""; if (sscanf(p, "%15s %63s %63s %63s", k, a, b, c) < 2) continue;
        uint8_t *x = (uint8_t *)(uintptr_t)strtoull(a, NULL, 16);
        if (!strcmp(k, "engine")) m->engine = x;
        else if (!strcmp(k, "manager")) m->mgr = x;
        else if (!strcmp(k, "log")) m->log = x;
        else if (!strcmp(k, "cam") && x) { m->cam.obj = x; m->camoff = atoi(c); __try { m->cam.vt = *(void **)x; } __except (EXCEPTION_EXECUTE_HANDLER) { m->cam.obj = NULL; } }
        else if (!strcmp(k, "fn")) { void *f = (void *)(uintptr_t)strtoull(b, NULL, 16); if (!strcmp(a, "camloc")) m->fn_camloc = f; else if (!strcmp(a, "camrot")) m->fn_camrot = f; else if (!strcmp(a, "c2w")) m->fn_c2w = f; }
        else if ((!strcmp(k, "skin") || !strcmp(k, "part")) && m->n < FI_COMPS && x) {
            FiComp *q = &m->c[m->n]; q->obj = x; q->skinned = k[0] == 's'; strcpy(q->cls, b); strcpy(q->owner, c);
            __try { q->vt = *(void **)x; m->n++; } __except (EXCEPTION_EXECUTE_HANDLER) {}
        }
    }
    return m->engine != NULL && m->mgr != NULL && m->log != NULL;
}

/* Counts the calls of all engine slots for a moment: the three must be called with every frame of a running fight, Tick
 * and RedrawViewports equally often. Once per game run; the answer is kept. 1 yes, 0 no, -1 could not tell: try again later. */
static int g_fi_confirmed;
static char g_fi_lastc[512];
static char *fi_file(const wchar_t *name);
/* waits; 0 = stop: the fight is over, the PC went online, the settings changed or the mod is leaving. lab: anywhere pictures may be added */
static int fi_hold(int ms, int live, int lab) {
    for (; ms > 0; ms -= 50) {
        Sleep(50);
        char *f = fi_file(L"sc6hook_interp.txt");
        if (!g_installed || strncmp(f ? f : "", g_fi_lastc, sizeof(g_fi_lastc) - 1) || !(lab ? fi_pictures() : fi_offline()) || (live && g_fi_vt && !g_fi_live)) { InterlockedExchange(&g_fi_aborted, 1); return 0; }
    }
    return 1;
}
static int fi_confirm(void **vt, const FiCfg *c, int say) {
    static LONG64 cnt[FI_VT]; uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL);
    static const char *NM[3] = { "Tick", "GetMaxTickRate", "RedrawViewports" }; int want[3] = { c->s_tick, c->s_rate, c->s_draw };
    int key = c->s_tick * 1000003 + c->s_rate * 1009 + c->s_draw, ok = 1; if (g_fi_confirmed == key && !say) return 1;
    int n = fi_count_on(vt); if (!n) return 0;
    LONG64 b0 = g_fs.bticks; int whole = fi_hold(2000, 0, 1);
    for (int i = 0; i < n; i++) cnt[i] = g_fi_cnt[i];
    b0 = g_fs.bticks - b0;
    if (say) { fi_out("engine vtable: %d slots; battle ticks in the same 2 s: %lld", n, (long long)b0);
        for (int i = 0; i < n; i++) if (cnt[i]) fi_out("engine slot %d called %.1f/s at +0x%llX", i, cnt[i] / 2.0, (unsigned long long)((uint8_t *)g_fi_corig[i] - exe)); }
    fi_count_off();
    if (!whole || b0 < 60) { if (say) fi_out("the fight did not run all the time while counting"); return -1; }
    for (int i = 0; i < 3; i++) {
        double r = cnt[want[i]] / 2.0; int good = r > 25 && r < 400 && b0 > 0; if (!good) ok = 0;
        if (say || !good) fi_out("engine slot %d (%s): %s", want[i], NM[i], good ? "OK, called every frame" : "NOT as expected");
    }
    if (ok && llabs(cnt[c->s_tick] - cnt[c->s_draw]) > 3) { fi_out("Tick and RedrawViewports are not called equally often"); ok = 0; }
    if (ok) g_fi_confirmed = key;
    return ok;
}
static void fi_probe(FiCfg *c, const FiMap *m) {
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_interp_report.txt", g_dir);
    uint8_t *exe = (uint8_t *)GetModuleHandleW(NULL); int n;
    g_fi_rf = _wfopen(p, L"wb");
    fi_out("report seq=%d screen_hz=%.3f components=%d", c->seq, fi_screen_hz(), m->n);
    for (int i = 0; i < m->n; i++) fi_out("component %d: %s %s owner %s vtable +0x%llX", i, m->c[i].skinned ? "skin" : "part", m->c[i].cls, m->c[i].owner, (unsigned long long)((uint8_t *)m->c[i].vt - exe));

    /* 1. are the three engine slots right? Count calls first, without touching their arguments */
    fi_unhook(); Sleep(50);
    InterlockedExchange(&g_fi_aborted, 0);
    void **vt = fi_engine_vt(m); int k = vt ? fi_slots(vt, c) : 0;
    if (!k) { fi_out("STOP: ProcessEvent is not in the engine's vtable, or the vtable is too short: a stale list or a game update"); goto done; }
    fi_out("engine vtable: ProcessEvent in slot %d (63 in stock 4.17), so Tick %d, GetMaxTickRate %d, RedrawViewports %d", k, c->s_tick, c->s_rate, c->s_draw);
    int ok = fi_confirm(vt, c, 1);
    if (ok < 0) { fi_out("STOP: keep the fight running (no pause, no menu) and repeat the probe"); goto done; }
    if (!ok) { fi_out("STOP: engine slots not confirmed. Look the functions up at the addresses above and set tick= rate= draw="); goto done; }
    if (!fi_hook(vt, c)) { fi_out("STOP: could not hook the engine"); goto done; }
    for (int i = 0; i < 20 && !g_fi_live; i++) Sleep(50);

    /* 2. the game as it is */
    fi_hold(300, 1, 0); fi_stat_reset(); if (!fi_hold(5000, 1, 0)) goto done;
    fi_stat_out("baseline", 5);

    /* 3. where the camera, the bones and the component transforms are */
    g_fi_scanned = 0; g_fi_scan = 1;
    for (int i = 0; i < 40 && g_fi_scan; i++) if (!fi_hold(100, 1, 0)) { g_fi_scan = 0; Sleep(50); goto done; }
    if (g_fi_scan || g_fi_scanned < 0) { g_fi_scan = 0; fi_out("scan did not finish"); }
    for (int i = 0; i < g_fi_ncam; i++) fi_out("camera view (location then rotation) at cam+0x%X", g_fi_camoff[i]);
    for (int i = 0; i < g_fi_nc2w; i++) fi_out("component transform at +0x%X", g_fi_c2woff[i]);
    fi_out("first fighter's component %s", g_fi_rootmoved ? "moves with the fighter" : "stood still (move both fighters during the probe to be sure)");
    int bones = 0, bidx = 0;
    for (int i = 0; i < g_fi_narr; i++) {
        FiArr *a = &g_fi_arr[i]; int t = a->ticks ? a->ticks : 1, mv = a->changed ? a->moved * 100 / (a->changed * 8) : 0;
        fi_out("transforms: component %d +0x%X num=%d changed in %d of %d ticks, then %d%% of the sampled bones changed place", a->comp, a->off, a->num, a->changed, a->ticks, mv);
        /* component space: most bones change place; bone space: only the root does */
        if (!bones && (g_fi_pair < 0 || (i != g_fi_pair && i != g_fi_pair + 1)) && a->changed * 10 > t * 8 && mv > 50) bones = a->off;
        if (!bones && i == g_fi_pair && a[0].changed + a[1].changed > t * 7 / 10 && mv > 50) {
            if (a[1].changed * 10 < t) bones = a->off;                      /* only the first of the pair is in use */
            else for (int q = 0; q < FI_IDX && !bidx; q++) if (g_fi_flips > 20 && g_fi_idx[q] * 20 >= g_fi_flips * 19) { bidx = a->off - 0x100 + q * 4; bones = a->off; }
            fi_out("transforms: +0x%X and +0x%X are a pair, written in turn %d times; the number of the one in use is at +0x%X%s", a->off, a->off + 16, g_fi_flips, bidx, bidx || bones ? "" : " (NOT FOUND)");
        }
    }
    if (!fi_offline()) goto done;

    /* 4. the two calls that hand a pose to the renderer: neighbours in the vtable, between two that are never called */
    int dyn = 0, ncand = 0, first = -1, many = 0;
    for (int i = 0; i < m->n && first < 0; i++) if (m->c[i].skinned) first = i;
    if (first >= 0) for (int i = 0; i < m->n; i++) if (m->c[i].vt == m->c[first].vt) many++;
    if (first >= 0 && (n = fi_count_on((void **)m->c[first].vt)) > 0) {
        g_fi_pticks = 0; g_fi_phase = 1; int whole = fi_hold(2000, 1, 0); g_fi_phase = 0; Sleep(50);
        if (!whole) { fi_count_off(); goto done; }
        int t = g_fi_pticks ? (int)g_fi_pticks : 1;
        fi_out("component vtable of %s: %d slots, %d listed components share it, %d ticks", m->c[first].cls, n, many, t);
        for (int i = 0; i < n; i++) if (g_fi_a[i] || g_fi_b[i]) fi_out("slot %d per tick: %.2f in the engine tick, %.2f in the picture, at +0x%llX", i, (double)g_fi_a[i] / t, (double)g_fi_b[i] / t, (unsigned long long)((uint8_t *)g_fi_corig[i] - exe));
        for (int i = 63; i + 3 < n; i++) {
#define FI_PT(k) ((double)(g_fi_a[k] + g_fi_b[k]) / t)
            if (FI_PT(i) == 0 && FI_PT(i + 3) == 0 && FI_PT(i + 2) >= 0.5 && FI_PT(i + 2) <= many + 2 && FI_PT(i + 1) <= many + 2) {
                fi_out("candidate: xf=%d dyn=%d (CreateRenderState %d, DestroyRenderState %d) at +0x%llX and +0x%llX", i + 1, i + 2, i, i + 3,
                       (unsigned long long)((uint8_t *)g_fi_corig[i + 1] - exe), (unsigned long long)((uint8_t *)g_fi_corig[i + 2] - exe));
                dyn = i + 2; ncand++;
            }
        }
        fi_count_off();
        fi_out("%d candidate%s: check the code before use (hand-over, test 3)", ncand, ncand == 1 ? "" : "s");
    }

    /* 5. does the fight follow the engine's frame rate or the clock? */
    if (c->uncap) {
        InterlockedExchange(&g_fi_force_hz, 120); int fine = fi_hold(300, 1, 0); fi_stat_reset(); fine = fine && fi_hold(3000, 1, 0);
        InterlockedExchange(&g_fi_force_hz, 0); if (!fine) goto done;
        fi_stat_out("engine at 120", 3); Sleep(300);
    }
    int cam = 0;                                /* the first copy of the view is the camera cache, the one a picture is drawn from */
    for (int i = 0; i < g_fi_ncam && !cam; i++) if (!m->camoff || (g_fi_camoff[i] >= m->camoff && g_fi_camoff[i] <= m->camoff + 0x20)) cam = g_fi_camoff[i];
    fi_out("suggest cam=%X bones=%X bidx=%X c2w=%X", cam, bones, bidx, g_fi_nc2w ? g_fi_c2woff[0] : 0);
    if (ncand == 1) fi_out("unchecked dyn=%d xf=%d", dyn, dyn - 1);
done:
    if (g_fi_aborted) fi_out("STOPPED: the fight ended, the PC went online or the settings changed during the probe");
    fi_out("DONE");
    if (g_fi_rf) { fclose(g_fi_rf); g_fi_rf = NULL; }
}

static int fi_old(const wchar_t *name) {       /* written before this game started: another run's addresses */
#ifdef FI_TEST_PE
    (void)name; return 0;
#else
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, name);
    FILETIME st, e1, e2, e3; WIN32_FILE_ATTRIBUTE_DATA fa;
    return !GetProcessTimes(GetCurrentProcess(), &st, &e1, &e2, &e3) || !GetFileAttributesExW(p, GetFileExInfoStandard, &fa) || CompareFileTime(&fa.ftLastWriteTime, &st) < 0;
#endif
}
static char *fi_file(const wchar_t *name) {
    static char buf[16384]; wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, name);
    FILE *f = _wfopen(p, L"rb"); if (!f) return NULL;
    size_t n = fread(buf, 1, sizeof(buf) - 1, f); fclose(f); buf[n] = 0;
    return buf;
}
static DWORD WINAPI fi_thread(LPVOID arg) {
    (void)arg;
    static char lastm[16384]; FiCfg c; static FiMap m; int have = 0, probed = 0, refused = 0; double rep = 0, hzat = 0; LONG64 seen = 0;
    memset(&c, 0, sizeof(c)); fi_stat_reset(); timeBeginPeriod(1);
    while (g_installed) {
        char *s = fi_file(L"sc6hook_interp.txt"); int dirty = 0;
        if (strncmp(s ? s : "", g_fi_lastc, sizeof(g_fi_lastc) - 1)) {
            strncpy(g_fi_lastc, s ? s : "", sizeof(g_fi_lastc) - 1); fi_parse(g_fi_lastc, &c); dirty = 1; refused = 0;
            hzat = 0;
            hlog("interp: mode %d hz %.3f style %s lead %d cam %X bones %X c2w %X dyn %d xf %d", c.mode, c.hz, c.ahead ? "ahead" : "hold", c.lead, c.cam, c.bones, c.c2w, c.dyn, c.xf);
        }
        if (c.mode >= FI_GATE && (c.auto_hz || c.sync) && fi_now() - hzat > (c.hz > 0 ? (c.sync ? 0.2 : 5) : 0.2)) {      /* the window may not be there yet, or move to another screen */
            double h = fi_screen_hz(); hzat = fi_now();
            if (c.auto_hz && h > 0 && fabs(h - c.hz) > 0.01) { c.hz = h; dirty = 1; hlog("interp: screen rate %.3f", h); }
        }
        s = g_inst || g_two_inst || fi_old(L"sc6probe_interp_map.txt") ? NULL : fi_file(L"sc6probe_interp_map.txt");      /* two games share one folder: not then */
        if (strcmp(s ? s : "", lastm)) { strcpy(lastm, s ? s : ""); have = s && fi_read_map(lastm, &m); if (!have) memset(&m, 0, sizeof(m)); dirty = 1; refused = 0; hlog("interp: %d components listed", m.n); }
        if (dirty) {
            EnterCriticalSection(&g_fi_cs); g_fi_cfg = c; g_fi_map = m; InterlockedIncrement(&g_fi_ver); LeaveCriticalSection(&g_fi_cs);
            fi_stat_reset(); rep = fi_now(); g_fi_s.missed = 0; g_fi_s.held = 0;
        }
        if (have && c.mode == FI_PROBE && probed != c.seq + 1 && fi_offline()) { FiCfg pc = c; probed = c.seq + 1; fi_probe(&pc, &m); }
        else if (have && c.mode >= FI_GATE && !g_fi_vt && !refused && g_fs.bticks > seen && fi_pictures()) {
            void **vt = fi_engine_vt(&m); FiCfg pc = c;
            int ok = vt && fi_slots(vt, &pc) ? fi_confirm(vt, &pc, 0) : 0;
            if (ok > 0 && !fi_pictures()) ok = -1;
            if (ok >= 0 && (!ok || !fi_hook(vt, &pc))) { refused = 1; hlog("interp: REFUSED - the engine's functions are not where they should be; run the probe"); }
            fi_stat_reset(); rep = fi_now();
        } else if (c.mode == FI_OFF && g_fi_vt && g_fver == g_fi_ver) { Sleep(100); fi_unhook(); }   /* after the game thread has put the true poses back */
        if (c.mode >= FI_GATE && g_fi_vt && fi_now() - rep >= 5) { double d = fi_now() - rep; if (g_fs.bticks > 0) fi_stat_out(c.mode == FI_GATE ? "gate" : "blend", d); fi_stat_reset(); rep = fi_now(); }
        seen = g_fs.bticks; Sleep(250);            /* counting starts only while the fight runs */
    }
    /* mode=unhook: this feature goes too */
    EnterCriticalSection(&g_fi_cs); memset(&g_fi_cfg, 0, sizeof(g_fi_cfg)); InterlockedIncrement(&g_fi_ver); LeaveCriticalSection(&g_fi_cs);
    for (int i = 0; i < 40 && g_fver != g_fi_ver; i++) Sleep(50);
    Sleep(100); fi_unhook(); timeEndPeriod(1);
    return 0;
}
/* from the worker loop: the whole feature sleeps until its file is there */
static void fi_poll(void) {
    if (g_fi_started) return;
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_interp.txt", g_dir);
    if (GetFileAttributesW(p) == INVALID_FILE_ATTRIBUTES) return;
    InitializeCriticalSection(&g_fi_cs);
    InterlockedExchange(&g_fi_started, 1);
    HANDLE t = CreateThread(NULL, 0, fi_thread, NULL, 0, NULL);
    if (t) CloseHandle(t);
}
