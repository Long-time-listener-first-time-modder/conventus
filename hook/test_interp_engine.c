/* SPDX-License-Identifier: MIT */
/* test_interp_engine.exe - interp.inc.c against a stand-in engine: a main loop with UE 4.17's three vtable slots, a
 * fighter with a bone array, a camera, and a "renderer" that keeps what it was handed. No game needed.
 * It proves the plumbing (60 fight frames, even pictures, poses put back, cuts, leaving, online = untouched, the probe's
 * finders), not that SOULCALIBUR VI looks the same inside: that is what mode=probe is for. */
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <ctype.h>
#include <wchar.h>
#pragma comment(lib, "user32.lib")
static wchar_t g_dir[MAX_PATH];
enum { MODE_OFF = 0, MODE_TEST = 1, MODE_RBLAB = 3, MODE_GGPO = 4, MODE_REPLAY = 5 };
enum { RB_RUN1 = 2, RB_RUN2 = 3 };
static int g_rb_state;
static volatile LONG g_mode = MODE_OFF, g_installed = 1;
static int g_verbose;
static void hlog(const char *fmt, ...) { if (!g_verbose) return; va_list a; va_start(a, fmt); vprintf(fmt, a); va_end(a); printf("\n"); }
static HWND g_win; static HWND ov_find_game(void) { return g_win; }
static int g_inst; static volatile LONG g_two_inst;
static volatile LONG g_fi_started; static volatile double g_fi_t[2];
static double fi_qpc(void) { static LARGE_INTEGER f; LARGE_INTEGER t; if (!f.QuadPart) QueryPerformanceFrequency(&f); QueryPerformanceCounter(&t); return (double)t.QuadPart / (double)f.QuadPart; }
static void fi_mark(int i) { if (g_fi_started) g_fi_t[i] = fi_qpc(); }
static volatile int g_hold; static int gg_hold(void) { if (!g_hold) return 0; g_hold--; return 1; }     /* the other player's input is not here yet */
static void fake_pe(void *o, void *fn, void *out);
#define FI_TEST_PE fake_pe
#include "perf.inc.c"
#include "interp.inc.c"
static int g_fail;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); g_fail = 1; } } while (0)

enum { NB = 40, VT_LEN = 200, SLOT_CREATE = 90, OFF_BONES = 0x7A0, OFF_C2W = 0x1C0, OFF_CAM = 0x3F0,
       PE = 63, TICK = 77, RATE = 78, DRAW = 130,                        /* as in UE 4.17: 70 slots of UObject, ProcessEvent the 64th */
       OFF_IDX = 0x820 };
static void *g_evt[VT_LEN + 1], *g_cvt_[VT_LEN + 1]; static struct { void *vt; uint8_t b[0x700]; } g_engine;
#define ENG_BITS (*(uint32_t *)((uint8_t *)&g_engine + 0x648))          /* bit 0x40: bUseFixedFrameRate, on in SOULCALIBUR VI */
#define ENG_FIXED (*(float *)((uint8_t *)&g_engine + 0x64C))
__declspec(align(16)) static uint8_t g_comp[0x1400];
__declspec(align(16)) static uint8_t g_camobj[0x2100];
__declspec(align(16)) static FiXf g_bone2[2][NB];
__declspec(align(16)) static FiXf g_local[NB];
static uint8_t g_log[0x4400], g_mgr[0x1600]; static uint64_t g_held[2];
static int g_two = 0, g_still = 0, g_x = 0;                             /* two bone arrays in turn; the fighter stands still */
#define g_bones (g_bone2[*(int32_t *)(g_comp + OFF_IDX) & g_two])
static int g_gt, g_fight = 1, g_jump, g_dirty; static volatile int g_lose;
static float g_r_bone, g_r_cam, g_r_c2w;                         /* what the renderer holds */
static float g_pic[200000], g_picc[200000], g_picw[200000]; static double g_pict[200000]; static volatile LONG g_npic;
static volatile int g_stop, g_engine_cap = 60;

static void noop(void *o) { (void)o; }
static void send_dyn(void *o) { (void)o; g_r_bone = g_bones[NB - 1].t[0]; }
static void send_xf(void *o) { g_r_c2w = ((FiXf *)((uint8_t *)o + OFF_C2W))->t[1]; }
static void fake_pe(void *o, void *fn, void *out) {
    uint8_t *p = (uint8_t *)o; int w = (int)(intptr_t)fn;
    if (w == 1) memcpy(out, p + OFF_CAM, 12); else if (w == 2) memcpy(out, p + OFF_CAM + 12, 12); else if (w == 3) memcpy(out, p + OFF_C2W, 48);
}
static uint32_t word_at(int g) { return (uint32_t)((g / 5) * 2654435761u >> 28); }
static float eng_rate(void *e, float dt, uint8_t s) { (void)e; (void)dt; (void)s; return (float)g_engine_cap; }
static void eng_draw(void *e, uint8_t p) {
    (void)e; (void)p;
    if (g_dirty) { void **cv = *(void ***)g_comp; if (cv == g_cvt_) { ((FiSendFn)cv[SLOT_CREATE + 1])(g_comp); ((FiSendFn)cv[SLOT_CREATE + 2])(g_comp); } g_dirty = 0; }   /* the engine's own end-of-frame updates */
    g_r_cam = *(float *)(g_camobj + OFF_CAM);
    LONG i = g_npic; if (i < 200000) { g_pic[i] = g_r_bone; g_picc[i] = g_r_cam; g_picw[i] = g_r_c2w; g_pict[i] = fi_now(); g_npic = i + 1; }
}
static void pose(void) {
    if (!g_still) g_x++;
    if (g_two) *(int32_t *)(g_comp + OFF_IDX) ^= 1;                      /* the engine writes the other array, then shows it */
    float x = (float)g_x * 3.0f + (g_jump ? 5000.0f : 0);
    for (int b = 0; b < NB; b++) { FiXf t = { { 0, 0, 0, 1 }, { x + (float)b, 0, 2.0f * (float)b, 0 }, { 1, 1, 1, 0 } }; g_bones[b] = t; if (b) { t.t[0] = 1; } g_local[b] = t; g_local[b].q[2] = (float)sin(g_gt * .01); g_local[b].q[3] = (float)cos(g_gt * .01); }
    float cam[7] = { x, 7, 100, 1, 2, 3, 40 }; for (int i = 0; i < 4; i++) memcpy(g_camobj + OFF_CAM + i * 0x500, cam, sizeof(cam));   /* the camera manager keeps the view four times */
    ((FiXf *)(g_comp + OFF_C2W))->t[1] = (float)g_x * 2.0f + (g_jump ? 900.0f : 0);
    g_dirty = 1;
}
static void battle_tick(void) {
    fi_mark(0); fi_mark(1);
    if (g_lose && fi_lose(g_lose * FI_STEP)) g_lose = 0;                 /* GGPO's time sync, in the input fetch */
    fi_before_battle_tick(g_mgr);
    int wait = 1 + *(int32_t *)(g_log + 0x390);
    for (int p = 0; p < 2; p++) {                                       /* the fetch wrote GameTime's record before the tick */
        for (int g = g_gt; g <= g_gt; g++) { uint8_t *r = g_log + 0x3C0 + p * 0x2000 + (g & 511) * 16; *(int32_t *)r = 0; *(uint16_t *)(r + 4) = (uint16_t)g; *(uint32_t *)(r + 8) = word_at(g + p); }
        g_held[p] = word_at(g_gt - wait + p);
    }
    *(int32_t *)(g_log + 0x3A4) = g_gt;
    pose(); g_gt++;
    fi_after_battle_tick(g_mgr, 1);
}
static void eng_tick(void *e, float dt, uint8_t idle) { (void)dt; (void)idle; if (g_fight) battle_tick(); (*(FiDrawFn **)e)[DRAW](e, 1); }
static DWORD WINAPI engine_loop(LPVOID a) {
    (void)a; double last = fi_now();
    while (!g_stop) {
        void *e = &g_engine; float r = (*(FiRateFn **)e)[RATE](e, 0.016f, 1);
        if (ENG_BITS & 0x40) r = ENG_FIXED;                              /* the engine's limiter: a fixed rate replaces the answer */
        double now = fi_now();
        if (r > 0) { while (now - last < 1.0 / r) { if (1.0 / r - (now - last) > 0.002) Sleep(1); now = fi_now(); } }
        float dt = (float)(now - last); last = now;
        (*(FiTickFn **)e)[TICK](e, dt, 0);
    }
    return 0;
}
static void put(const wchar_t *n, const char *s) { wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, n); FILE *f = _wfopen(p, L"wb"); if (f) { fputs(s, f); fclose(f); } }
static void cfg(const char *s) { put(L"sc6hook_interp.txt", s); Sleep(700); }
static void vt_fill(void **vt) { for (int i = 0; i < VT_LEN; i++) vt[i] = (void *)noop; vt[VT_LEN] = NULL; }

static char *fi_file2(const wchar_t *n) { static char b[16384]; wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, n); FILE *f = _wfopen(p, L"rb"); if (!f) return NULL; size_t k = fread(b, 1, sizeof(b) - 1, f); fclose(f); b[k] = 0; return b; }
typedef struct { double pics, ticks, dev, devc, devw, big; int n; } Meas;
static Meas watch(int ms) {                                             /* how evenly did the picture move? */
    Meas m; memset(&m, 0, sizeof(m)); LONG a = g_npic; int g0 = g_gt; double t0 = fi_now(); Sleep(ms); LONG b = g_npic; double s = fi_now() - t0;
    m.pics = (b - a) / s; m.ticks = (g_gt - g0) / s; double st = 3.0 * 60 / m.pics;
    for (LONG i = a + 1; i < b; i++) { double d = g_pic[i] - g_pic[i - 1]; if (fabs(d - st) > m.dev) m.dev = fabs(d - st); double c = g_picc[i] - g_picc[i - 1]; if (fabs(c - st) > m.devc) m.devc = fabs(c - st);
        double w = g_picw[i] - g_picw[i - 1]; if (fabs(w - st * 2 / 3) > m.devw) m.devw = fabs(w - st * 2 / 3); if (fabs(d) > m.big) m.big = fabs(d); m.n++; }
    return m;
}

int main(int argc, char **argv) {
    (void)argv; g_verbose = argc > 1;
    wchar_t t[MAX_PATH]; GetTempPathW(MAX_PATH, t); swprintf(g_dir, MAX_PATH, L"%lsfi", t); 
#ifndef _WIN32
    wcscpy(g_dir, L"/tmp/b/run/fi");
#endif
    CreateDirectoryW(g_dir, NULL);
    wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_interp.txt", g_dir);
#ifdef _WIN32
    DeleteFileW(p);
#else
    remove("/tmp/b/run/fi/sc6hook_interp.txt");
#endif
    vt_fill(g_evt); vt_fill(g_cvt_);
    g_evt[TICK] = (void *)eng_tick; g_evt[RATE] = (void *)eng_rate; g_evt[DRAW] = (void *)eng_draw; g_evt[PE] = (void *)fake_pe;
    g_cvt_[SLOT_CREATE + 1] = (void *)send_xf; g_cvt_[SLOT_CREATE + 2] = (void *)send_dyn;
    void *evt0[VT_LEN]; memcpy(evt0, g_evt, sizeof(evt0));
    g_engine.vt = g_evt; *(void **)g_comp = g_cvt_;
    *(FiXf **)(g_comp + OFF_BONES) = g_bone2[0]; *(void **)g_camobj = g_cvt_; *(int32_t *)(g_comp + OFF_BONES + 8) = NB; *(int32_t *)(g_comp + OFF_BONES + 12) = NB;
    *(FiXf **)(g_comp + OFF_BONES - 0x40) = g_local; *(int32_t *)(g_comp + OFF_BONES - 0x40 + 8) = NB; *(int32_t *)(g_comp + OFF_BONES - 0x40 + 12) = NB;
    { FiXf w = { { 0, 0, 0, 1 }, { 1, 0, 3, 0 }, { 1, 1, 1, 0 } }; memcpy(g_comp + OFF_C2W, &w, 48); }
    *(uint8_t **)(g_mgr + 0x478) = g_log; *(int32_t *)(g_log + 0x390) = 1; *(uint64_t **)(g_mgr + 0x14A8) = g_held; *(int32_t *)(g_mgr + 0x14B0) = 2;
    char map[800]; snprintf(map, sizeof(map), "engine %llX\nmanager %llX\nlog %llX\ncam %llX CameraManager 992\nfn camloc 1\nfn camrot 2\nfn c2w 3\nskin %llX FighterMesh P1\nend\n",
                            (unsigned long long)(uintptr_t)&g_engine, (unsigned long long)(uintptr_t)g_mgr, (unsigned long long)(uintptr_t)g_log, (unsigned long long)(uintptr_t)g_camobj, (unsigned long long)(uintptr_t)g_comp);
    ENG_BITS = 0xA5 | 0x40; ENG_FIXED = 60;
    g_gt = 10;
    CreateThread(NULL, 0, engine_loop, NULL, 0, NULL);

    fi_poll(); Sleep(300);                                               /* no file: nothing at all */
    CHECK(!g_fi_started && !memcmp(evt0, g_evt, sizeof(evt0)) && ENG_BITS == (0xA5 | 0x40));
    put(L"sc6hook_interp.txt", "mode=off\n"); fi_poll(); put(L"sc6probe_interp_map.txt", map); Sleep(700);
    CHECK(g_fi_started && !memcmp(evt0, g_evt, sizeof(evt0)));
    Meas m = watch(1000); CHECK(fabs(m.pics - 60) < 3 && fabs(m.ticks - 60) < 3);

    /* armed while spectating or in the lockstep mode: the probe waits, nothing is hooked, the fight stays at 60 */
    g_mode = MODE_REPLAY; cfg("mode=probe uncap=1 seq=1\n"); CHECK(!memcmp(evt0, g_evt, sizeof(evt0))); m = watch(700); CHECK(fabs(m.ticks - 60) < 3);
    cfg("mode=gate hz=120\n"); Sleep(2300); CHECK(!memcmp(evt0, g_evt, sizeof(evt0))); g_mode = MODE_OFF; cfg("mode=off\n");
    /* a list for another battle, or another log: hooked, but never active */
    { char other[800]; strcpy(other, map); char *q = strstr(other, "\nlog "); q[5] = q[5] == '1' ? '2' : '1'; put(L"sc6probe_interp_map.txt", other); cfg("mode=gate lead=1 hz=120\n"); Sleep(2500);
      m = watch(500); CHECK(g_fi_vt && fabs(m.pics - 60) < 4 && *(int32_t *)(g_log + 0x390) == 1); cfg("mode=off\n"); Sleep(300); CHECK(!memcmp(evt0, g_evt, sizeof(evt0))); put(L"sc6probe_interp_map.txt", map); Sleep(600); }

    /* the probe finds the slots, the offsets, the input wait and what the fight does at 120 */
    cfg("mode=probe uncap=1 seq=1\n"); { wchar_t rp[] = L"sc6hook_interp_report.txt"; char *r = NULL; for (int i = 0; i < 90 && !(r && strstr(r, "DONE")); i++) { Sleep(250); r = fi_file2(rp); } }
    {
        char *r = fi_file2(L"sc6hook_interp_report.txt"); char want[120]; if (r && g_verbose) printf("%s", r);
        snprintf(want, sizeof(want), "suggest cam=%X bones=%X bidx=0 c2w=%X\nunchecked dyn=%d xf=%d", OFF_CAM, OFF_BONES, OFF_C2W, SLOT_CREATE + 2, SLOT_CREATE + 1);
        CHECK(r && strstr(r, want) && strstr(r, "DONE") && strstr(r, "ProcessEvent in slot 63"));
        CHECK(r && strstr(r, "baseline: input used by player 1's step: GameTime-2 "));
        CHECK(r && (strstr(r, "engine at 120: per second: engine_ticks=1") || strstr(r, "engine at 120: per second: engine_ticks=9")));
    }
    /* a second probe, now with two bone arrays used in turn */
    *(FiXf **)(g_comp + OFF_BONES + 16) = g_bone2[1]; *(int32_t *)(g_comp + OFF_BONES + 24) = NB; *(int32_t *)(g_comp + OFF_BONES + 28) = NB; g_two = 1; Sleep(100);
    cfg("mode=probe seq=2\n"); { char *r = NULL, want[80]; for (int i = 0; i < 60 && !(r && strstr(r, "DONE")); i++) { Sleep(250); r = fi_file2(L"sc6hook_interp_report.txt"); }
      if (r && g_verbose) printf("%s", r); snprintf(want, sizeof(want), "suggest cam=%X bones=%X bidx=%X", OFF_CAM, OFF_BONES, OFF_IDX); CHECK(r && strstr(r, want)); }
    CHECK(g_cvt_[SLOT_CREATE + 2] == (void *)send_dyn && g_cvt_[5] == (void *)noop && g_evt[5] == (void *)noop);      /* counters gone */

    char on[200]; snprintf(on, sizeof(on), "cam=%X bones=%X bidx=%X c2w=%X dyn=%d xf=%d", OFF_CAM, OFF_BONES, OFF_IDX, OFF_C2W, SLOT_CREATE + 2, SLOT_CREATE + 1);
    char line[300];
    static const double HZ[] = { 120, 144, 240 };
    for (int i = 0; i < 3; i++) {
        snprintf(line, sizeof(line), "mode=gate hz=%g\n", HZ[i]); cfg(line);
        m = watch(1500); printf("gate  %3g Hz: %.1f pictures, %.1f fight frames a second, biggest uneven step %.3f\n", HZ[i], m.pics, m.ticks, m.dev);
        if (!g_fi_s.missed) CHECK(fabs(m.pics - HZ[i]) < HZ[i] * .04 && fabs(m.ticks - 60) < 2.5 && m.big > 2.9);          /* same pose shown again: still jumps by a whole step */
        snprintf(line, sizeof(line), "mode=blend hz=%g %s\n", HZ[i], on); cfg(line);
        m = watch(1500); printf("blend %3g Hz: %.1f pictures, %.1f fight frames a second, biggest uneven step: bones %.3f camera %.3f root %.3f of %.3f\n", HZ[i], m.pics, m.ticks, m.dev, m.devc, m.devw, 180.0 / HZ[i]);
        if (g_fi_s.missed == 0) CHECK(fabs(m.pics - HZ[i]) < HZ[i] * .04 && fabs(m.ticks - 60) < 2.5);
        if (g_fi_s.missed == 0) CHECK(m.dev < 0.15 && m.devc < 0.15 && m.devw < 0.15);
        else printf("  (this PC missed %d refreshes: evenness not judged)\n", (int)g_fi_s.missed);
    }
    CHECK(!g_fi_fault);
    fi_stat_reset(); Sleep(1000); CHECK(g_fs.blended > 200 && g_fs.blended * 10 > g_fs.draws * 9);       /* the judge's proof that something was blended */

    /* stopping at 144: the last picture before the stop is not at the end yet, the renderer must still get the true place */
    snprintf(line, sizeof(line), "mode=blend hz=144 %s\n", on); cfg(line);
    for (int i = 0; i < 6; i++) { g_still = 1; Sleep(130); CHECK(fabs(g_r_c2w - 2.0f * (float)g_x) < 1e-3 && fabs(g_r_bone - (3.0f * (float)g_x + NB - 1)) < 1e-3); g_still = 0; Sleep(103 + i * 7); }

    /* the game's own memory holds the true pose whenever the picture is not being drawn */
    { int bad = 0; for (int i = 0; i < 200; i++) { int g = g_gt; float b = g_bones[NB - 1].t[0] - (NB - 1); if (g_gt == g && fabs(b / 3 - floor(b / 3 + .5)) > 1e-3) bad++; Sleep(1); } CHECK(bad < 60); }

    { LONG a = g_npic; g_jump = 1; Sleep(300); g_jump = 0; Sleep(300); LONG b = g_npic; int mid = 0;      /* a teleport: never a picture in between */
      for (LONG i = a + 1; i < b; i++) { float v = g_pic[i], w = 3.0f * (float)g_x; if (v > w + 400 && v < 4900) mid++; } CHECK(mid == 0); }

    snprintf(line, sizeof(line), "mode=blend hz=144 style=ahead %s\n", on); cfg(line);
    m = watch(1000); CHECK(fabs(m.ticks - 60) < 2.5); if (!g_fi_s.missed) CHECK(m.dev < 0.15);

    snprintf(line, sizeof(line), "mode=blend hz=120 lead=1 %s\n", on); cfg(line);
    CHECK(*(int32_t *)(g_log + 0x390) == 0);
    fi_stat_reset(); Sleep(1500); CHECK(fi_lag_best(&g_fs.lag[0]) == 1);          /* one frame sooner */
    /* an online match: still blended, but the game's own input wait is back at once: no advantage from `lead` */
    g_mode = MODE_GGPO; Sleep(300); m = watch(1000);
    CHECK(*(int32_t *)(g_log + 0x390) == 1 && fabs(m.pics - 120) < 5 && fabs(m.ticks - 60) < 2.5); if (!g_fi_s.missed) CHECK(m.dev < 0.15);
    fi_stat_reset(); Sleep(1000); CHECK(fi_lag_best(&g_fs.lag[0]) == 2);
    { g_lose = 6; int g0 = g_gt; Sleep(3000); int ran = g_gt - g0; CHECK(ran > 170 && ran < 178); CHECK(!g_lose); }           /* 6 frames ahead: loses them */
    /* the other player's input is 6 pictures late at a round change: the pictures keep coming, the fight waits */
    { LONG a = g_npic; g_hold = 6; Sleep(500); LONG b = g_npic; double worst = 0; int same = 0; CHECK(!g_hold);
      for (LONG i = a; i < b; i++) { double d = g_pict[i] - g_pict[i - 1]; if (d > worst) worst = d; if (fabs(g_pic[i] - g_pic[i - 1]) < 1e-3) same++; }
      if (!g_fi_s.missed) CHECK(worst < 0.012); CHECK(same == 6); }
    put(L"sc6hook_interp_report.txt", "none\n"); cfg("mode=probe seq=50\n"); { char *r = fi_file2(L"sc6hook_interp_report.txt"); CHECK(r && !strcmp(r, "none\n")); } snprintf(line, sizeof(line), "mode=blend hz=120 lead=1 %s\n", on); cfg(line);      /* never measured online */
    g_mode = MODE_REPLAY; Sleep(300);                                             /* spectating: everything as without the feature */
    m = watch(1000); CHECK(*(int32_t *)(g_log + 0x390) == 1 && fabs(m.pics - 60) < 3 && fabs(m.ticks - 60) < 3 && m.dev < 0.6 + 3);
    g_mode = MODE_OFF; Sleep(300); CHECK(watch(500).pics > 100);

    snprintf(line, sizeof(line), "mode=blend alt=1 hz=120 lead=1 %s\n", on); g_mode = MODE_RBLAB; g_rb_state = RB_RUN1; cfg(line);      /* the lab's proof run */
    CHECK(fabs(watch(500).pics - 60) < 4 && !g_fs.lab && *(int32_t *)(g_log + 0x390) == 1);
    g_rb_state = RB_RUN2; Sleep(100); CHECK(watch(500).pics > 110 && *(int32_t *)(g_log + 0x390) == 1);
    CHECK(g_fs.lab > 20); g_mode = MODE_OFF; Sleep(300); CHECK(fabs(watch(500).pics - 60) < 4);       /* alt never blends outside the lab's second run */
    snprintf(line, sizeof(line), "mode=blend hz=0 %s\n", on); cfg(line); CHECK(fabs(watch(400).pics - 60) < 4);           /* no window yet */
#ifndef _WIN32
    g_win = &g_win; Sleep(900); CHECK(fabs(watch(500).pics - 144) < 8); g_win = NULL;                  /* the shim's screen: 144 */
#endif
    snprintf(line, sizeof(line), "mode=blend hz=120 %s\n", on); cfg(line);

    g_fight = 0; Sleep(300); m = watch(700); CHECK(fabs(m.pics - 60) < 4);        /* menus and loading: the game's own pace */
    memset(g_comp, 0xDD, 16); memset(g_camobj, 0xDD, 16); Sleep(50); g_fight = 1; Sleep(400); CHECK(!g_fi_fault && !g_fi_camout && !g_fi_camhave);     /* component and camera are gone: left alone */
    *(void **)g_comp = g_cvt_; *(void **)g_camobj = g_cvt_; memset(g_comp + 8, 0, 8); memset(g_camobj + 8, 0, 8);

    cfg("mode=off\n"); Sleep(500);
    CHECK(!memcmp(evt0, g_evt, sizeof(evt0)) && *(int32_t *)(g_log + 0x390) == 1);
    m = watch(700); CHECK(fabs(m.pics - 60) < 3 && fabs(m.ticks - 60) < 3);
    snprintf(line, sizeof(line), "mode=blend lead=1 hz=120 %s\n", on); cfg(line); CHECK(watch(400).pics > 100 && *(int32_t *)(g_log + 0x390) == 0);
    /* a probe that has to stop leaves no engine hooks: `lead` must go back all the same */
    g_fight = 0; Sleep(300); cfg("mode=probe seq=77\n"); Sleep(3000); g_fight = 1; cfg("mode=off\n"); Sleep(300);
    CHECK(*(int32_t *)(g_log + 0x390) == 1 && !memcmp(evt0, g_evt, sizeof(evt0)));
    /* paused or spectating while the calls are counted: not refused, only later; and never hooked while spectating */
    g_fi_confirmed = 0; g_fight = 0; cfg("mode=gate hz=120\n"); Sleep(2500); g_fight = 1; Sleep(4000); CHECK(watch(500).pics > 100);
    cfg("mode=off\n"); Sleep(500); g_fi_confirmed = 0; cfg("mode=gate hz=120\n"); g_mode = MODE_REPLAY; Sleep(3000); CHECK(!memcmp(evt0, g_evt, sizeof(evt0)));
    g_mode = MODE_GGPO; Sleep(4000); CHECK(watch(500).pics > 100);         /* a match against another player: switched on during the fight */
    g_mode = MODE_OFF; Sleep(300); CHECK(watch(500).pics > 100);
    snprintf(line, sizeof(line), "mode=blend lead=1 hz=120 %s\n", on); cfg(line); CHECK(*(int32_t *)(g_log + 0x390) == 0);
    g_installed = 0; Sleep(900); CHECK(!memcmp(evt0, g_evt, sizeof(evt0)) && *(int32_t *)(g_log + 0x390) == 1);        /* mode=unhook */
    CHECK(ENG_BITS == (0xA5 | 0x40) && ENG_FIXED == 60);                   /* the game's fixed rate is back */
    g_stop = 1; Sleep(100);
    /* the fight was left while the wait was out; a new log (an online match's, say) lies at the same address with its own 0: hands off */
    { int32_t *d = (int32_t *)(g_log + 0x390), *rd = (int32_t *)(g_log + 0x3A0), *gt = (int32_t *)(g_log + 0x3A4);
      memset(g_log, 0, sizeof(g_log)); *d = 1; *gt = 500; g_fi_fault = 0; g_fc.lead = 1; g_fc.mode = FI_GATE; g_fc.alt = 0; g_fm.mgr = g_mgr; g_fm.log = g_log; g_fver = g_fi_ver; g_fi_vt = g_evt;
      fi_before_battle_tick(g_mgr); CHECK(*d == 0);
      g_fm.log = NULL; Sleep(2300); *gt = 0; *rd = 0; fi_before_battle_tick(g_mgr); CHECK(*d == 0);
      g_fm.log = g_log; *d = 1; *gt = 700; fi_before_battle_tick(g_mgr); CHECK(*d == 0);                  /* a long pause of the same fight: the wait still goes back */
      g_fm.log = NULL; Sleep(2300); *gt = 701; fi_before_battle_tick(g_mgr); CHECK(*d == 1);
      g_fi_vt = NULL; }
    printf(g_fail ? "interp engine: FAILED\n" : "interp engine: all checks passed\n");
    return g_fail;
}
