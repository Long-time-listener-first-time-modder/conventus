/* SPDX-License-Identifier: MIT */
/* test_interp.exe - frame interpolation (interp_core.h): schedule, blending, cuts, the input-wait finder; no game needed.
 * "test_interp table" prints how many milliseconds each method adds at each refresh rate. Plain C: also builds with gcc. */
#include <stdio.h>
#include "interp_core.h"
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

typedef struct { double mean, worst; double motion_dev; int steps, frames; double min_gap, max_gap; } Run;
/* plays secs seconds; jitter: each frame starts up to that much late (seconds); every slow_every-th frame takes slow s */
static Run play(double hz, double secs, double jitter, int slow_every, double slow) {
    FiSched s; Run r; memset(&r, 0, sizeof(r));
    fi_sched_start(&s, hz, 100.0);
    double lag = 0, last_pos = 0, last_step = -1; int64_t first = 0; uint32_t rnd = 1; int nlag = 0;
    double now = 100.0; r.min_gap = 1e9;
    while (now < 100.0 + secs) {
        double tgt = fi_sched_target(&s);
        if (now < tgt) now = tgt;
        rnd = rnd * 1103515245u + 12345u;
        now += jitter * ((rnd >> 16) & 0x7FFF) / 32768.0;
        double a; int64_t m0 = s.missed; double h0 = s.held;
        int tick = fi_sched_begin(&s, now, &a);
        double t = s.t0 + (double)(s.slot - 1) * s.period, pos = (double)(s.step - 1) + a;
        if (tick) {
            r.steps++; first++;
            if (last_step >= 0) { double g = t - last_step; if (g < r.min_gap) r.min_gap = g; if (g > r.max_gap) r.max_gap = g; }
            last_step = t; lag += 1.0 - a; nlag++; if (1.0 - a > r.worst) r.worst = 1.0 - a;
        }
        if (r.frames && s.missed == m0 && s.held == h0) { double d = fabs(pos - last_pos - s.ratio); if (d > r.motion_dev) r.motion_dev = d; }
        last_pos = pos; r.frames++;
        if (slow_every && r.frames % slow_every == 0) now += slow;
    }
    r.mean = lag / nlag * FI_STEP * 1000; r.worst *= FI_STEP * 1000;
    return r;
}

/* From a button press to the picture, played through: presses at random moments; the pad is read once per fight frame.
 * wait: fight frames a read press waits before the fight uses it (1 = the game as it is). guess: pictures run one step ahead.
 * first: the first picture that shows any change. full: the first one with the whole first step of the move. */
static void press(double hz, int wait, int guess, int hold, double *first, double *full) {
    FiSched s; fi_sched_start(&s, hz, 0);
    static double t[40000], pos[40000], tick[20000]; int n = 0, k = 0;
    while (n < 40000 && k < 10000) { double a, at = fi_sched_target(&s); if (fi_sched_begin(&s, at, &a)) tick[k++] = at; t[n] = at; pos[n] = (double)(k - 1) - (hold ? 1 : 0) + (hold ? a : 0) + (guess ? 1 : 0); n++; }
    double sf = 0, su = 0; uint32_t rnd = 5; int m = 0;
    for (int i = 0; i < 20000; i++) {
        rnd = rnd * 1103515245u + 12345u; double p = 1.0 + (double)(rnd >> 8) / 16777216.0 * ((double)k / 60 - 3);
        int r = (int)(p * 60); while (r > 0 && tick[r] >= p) r--; while (tick[r] < p) r++;          /* read at the first fight frame after the press */
        int u = r + wait, q = (int)(p * hz); double f = -1;                                         /* state u is the first to know */
        while (q > 0 && t[q] >= p) q--;
        for (; q < n; q++) {
            if (t[q] < tick[u]) continue;                                                          /* nobody can draw it before it is computed */
            if (f < 0 && pos[q] > u - 1 + 1e-9) f = t[q];
            if (f >= 0 && pos[q] >= u - 1e-9) { sf += f - p; su += t[q] - p; m++; break; }
        }
    }
    *first = sf / m * 1000; *full = su / m * 1000;
}
static void table(void) {
    static const double HZ[] = { 60, 100, 119.88, 120, 144, 165, 180, 240 }; double t1, t2;
    press(60, 1, 0, 0, &t1, &t2);
    printf("From a button press to the picture, ms, mean, without the screen's own delay. The game today: %.1f.\n", t1);
    printf("Difference to today: first visible change / the whole first step of the move. Last column: where a moving body is drawn.\n");
    printf("%7s | %-15s | %-22s | %-15s | %-15s\n", "Hz", "blend", "blend, no input wait", "guess ahead", "blend: held back by (worst)");
    for (int i = 0; i < 8; i++) {
        double a, b, c, d, e, f; press(HZ[i], 1, 0, 1, &a, &b); press(HZ[i], 0, 0, 1, &c, &d); press(HZ[i], 1, 1, 1, &e, &f); Run r = play(HZ[i], 20, 0, 0, 0);
        printf("%7.2f | %+5.1f / %+5.1f   | %+5.1f / %+5.1f          | %+5.1f / %+5.1f   | %.1f (%.1f)\n", HZ[i], a - t1, b - t1, c - t1, d - t1, e - t1, f - t1, r.mean, r.worst);
    }
}

int main(int argc, char **argv) {
    if (argc > 1 && !strcmp(argv[1], "table")) { table(); return 0; }
    static const double HZ[] = { 60, 75, 90, 100, 119.88, 120, 143.98, 144, 165, 180, 240, 360 };
    for (int i = 0; i < 12; i++) {
        Run r = play(HZ[i], 60, 0, 0, 0);
        CHECK(r.steps >= 3595 && r.steps <= 3601);                       /* 60 fight frames a second at every rate (59.94 on a 119.88 screen) */
        CHECK(fabs(r.frames - HZ[i] * 60) <= 2);
        CHECK(r.motion_dev < 1e-6);                                      /* the picture moves the same distance every refresh */
        CHECK(r.worst < 1000.0 / 60);                                    /* never held back a whole fight frame */
        CHECK(r.max_gap - r.min_gap < 1.0 / HZ[i] + 1e-6);               /* fight frames land within one refresh of even */
    }
    CHECK(fabs(play(120, 10, 0, 0, 0).mean - 8.333) < 0.02);
    CHECK(fabs(play(119.88, 60, 0, 0, 0).worst - 8.333) < 0.02);          /* real screens don't make it drift */
    CHECK(play(143.98, 60, 0, 0, 0).worst < 15.4);
    {   /* sync: slots slide to the refresh and stay there, from any start */
        for (int i = 0; i < 10; i++) {
            FiSched s; double a; fi_sched_start(&s, 119.88, 5 + i * 0.00083); double P = 1 / 119.881, e = 0;      /* the clock and the screen disagree a little */
            for (int n = 0; n < 4000; n++) { double now = fi_sched_target(&s); double vb = floor(now / P) * P; fi_sched_sync(&s, vb, 0.002); fi_sched_begin(&s, fi_sched_target(&s), &a);
                e = fmod(fi_sched_target(&s) - 0.002, P); if (e > P / 2) e -= P; }
            CHECK(fabs(e) < 0.0002);
        }
    }
    CHECK(fabs(play(240, 10, 0, 0, 0).mean - 12.5) < 0.02);
    {   /* small lateness changes nothing: position comes from the slot, not from the clock at that moment */
        Run r = play(144, 60, 0.003, 0, 0);
        CHECK(r.motion_dev < 1e-6 && r.steps >= 3599 && r.steps <= 3601);
    }
    {   /* a hitch: no burst of catch-up fight frames, at most one per picture; the fight pauses as it does today */
        /* online: GGPO asks the PC that is ahead to lose time. The pictures stay at their slots, the fight loses exactly that
         * much and never gets it back, no picture stands still or goes back, and the clean pattern returns */
        static const double R[] = { 120, 144, 165, 240 };
        for (int i = 0; i < 4; i++) {
            FiSched s, q; double a, b, last = -1, lo = 9; fi_sched_start(&s, R[i], 0); fi_sched_start(&q, R[i], 0);
            for (int n = 0; n < 4000; n++) {
                if (n == 500) fi_sched_lose(&s, 2 * FI_STEP);
                fi_sched_begin(&s, fi_sched_target(&s), &a); fi_sched_begin(&q, fi_sched_target(&q), &b);
                double pos = (double)(s.step - 1) + a; if (n && pos - last < lo) lo = pos - last; last = pos;
            }
            double lost = (double)(q.step - 1) + b - last;
            CHECK(s.slot == q.slot && !s.missed && lost > 2 - s.ratio - 1e-6 && lost < 2 + 1e-6 && lo > s.ratio * 0.9);
            double u = lost / s.ratio; CHECK(fabs(u - floor(u + 0.5)) < 1e-6);
        }
        /* the feature starts (or its rate changes) between two fight frames: the next picture comes one slot after the last
         * one, not a whole fight frame, and the fight frames stay 1/60 s apart */
        for (int i = 0; i < 4; i++) for (int w = 1; w < 12; w++) {
            FiSched s; double a, tick = 100, now = tick + w * 0.001; fi_sched_go_on(&s, R[i], tick, now);
            double t = fi_sched_target(&s); CHECK(t >= now - 1e-9 && t < now + s.period + 1e-9 && !s.missed);
            while (!fi_sched_begin(&s, t, &a)) t = fi_sched_target(&s);
            CHECK(fabs(t - tick - FI_STEP) <= s.period);
        }
        /* the next fight frame cannot run yet (the other player's input is not here): pictures go on, the pose rests, and
         * nothing is made up for afterwards */
        for (int i = 0; i < 4; i++) {
            FiSched s; double a = 0, b; fi_sched_start(&s, R[i], 0); for (int n = 0; n < 101; n++) fi_sched_begin(&s, fi_sched_target(&s), &a);
            while (!fi_sched_due(&s)) fi_sched_begin(&s, fi_sched_target(&s), &a);
            int64_t st = s.step, sl = s.slot; for (int n = 0; n < 7; n++) { CHECK(fi_sched_due(&s)); fi_sched_hold(&s); }
            CHECK(s.step == st && s.slot == sl + 7 && !s.missed);
            CHECK(fi_sched_begin(&s, fi_sched_target(&s), &b) == 1 && fabs(((double)(s.step - 1) + b) - ((double)(st - 1) + a) - s.ratio) < 1e-6);
        }
        /* a wait for the opponent's input inside a tick: that time is not made up for either, not even a single step of it */
        for (int k = 1; k <= 6; k++) {
            FiSched s; double a, now = 0; fi_sched_start(&s, 120, 0);
            for (int n = 0; n < 100; n++) { now = fi_sched_target(&s); fi_sched_begin(&s, now, &a); }
            int64_t before = s.step; double T = k * s.period; now += T + 0.004; fi_sched_stalled(&s, T); int64_t s0 = s.slot;
            for (int n = 0; n < 100; n++) { fi_sched_begin(&s, now, &a); now = fi_sched_target(&s); }
            CHECK(llabs((s.step - before) - (int64_t)((double)(s.slot - s0 - k) / 2)) <= 1);
        }
        FiSched s; double a; fi_sched_start(&s, 120, 0); int n = 0;
        for (int i = 0; i < 10; i++) n += fi_sched_begin(&s, fi_sched_target(&s), &a);
        CHECK(n == 5);
        int64_t k = s.step;
        CHECK(fi_sched_begin(&s, fi_sched_target(&s) + 0.5, &a) == 1 && s.step == k + 1 && s.held > 28);
        CHECK(a > 0 && a <= 1);
        CHECK(fi_sched_begin(&s, fi_sched_target(&s), &a) == 0 || a <= 1);
    }
    {   /* the graphics card cannot keep up (every frame takes 12 ms on a 144 Hz screen): still about 60 steps a second */
        Run r = play(144, 30, 0, 1, 0.012);
        CHECK(r.steps > 1750 && r.steps <= 1801);
        r = play(144, 30, 0, 1, 0.025);                                  /* 40 fps: one step per picture, as today */
        CHECK(r.steps == r.frames);
        static const double HZ[] = { 120, 144, 165, 240, 360 }, MS[] = { 14, 15, 16, 16.6 };      /* a PC that just holds 60 today: no slow motion */
        for (int i = 0; i < 5; i++) for (int k = 0; k < 4; k++) { r = play(HZ[i], 30, 0, 1, MS[k] / 1000); CHECK(r.steps >= 1797 && r.steps <= 1802); }
    }

    FiXf A = { { 0, 0, 0, 1 }, { 0, 0, 0, 0 }, { 1, 1, 1, 0 } }, B = { { 0, 0, 0.70710678f, 0.70710678f }, { 10, -4, 2, 0 }, { 1, 1, 1, 0 } }, C;
    fi_xf(&C, &A, &B, 0.5f);
    CHECK(fabs(C.q[2] - sin(0.3926991)) < 1e-5 && fabs(C.t[0] - 5) < 1e-5 && fabs(C.t[1] + 2) < 1e-5);
    fi_xf(&C, &A, &B, 1.0f); CHECK(fi_dist2(C.t, B.t) < 1e-8 && fabs(C.q[2] - B.q[2]) < 1e-5);
    fi_xf(&C, &A, &B, 0.0f); CHECK(fi_dist2(C.t, A.t) < 1e-8 && fabs(C.q[3] - 1) < 1e-5);
    { FiXf N = B; for (int i = 0; i < 4; i++) N.q[i] = -N.q[i]; FiXf D; fi_xf(&C, &A, &B, 0.3f); fi_xf(&D, &A, &N, 0.3f); CHECK(fabs(C.q[2] - D.q[2]) < 1e-6); }   /* short way round */
    fi_xf(&C, &A, &B, 1.5f); CHECK(fabs(C.t[0] - 15) < 1e-4 && fabs(C.q[2] - sin(1.1780972)) < 1e-5);          /* past the newest */
    { FiXf Z = A; fi_xf(&C, &A, &Z, 0.37f); CHECK(!memcmp(C.t, A.t, 12) && fabs(C.q[3] - 1) < 1e-6); }              /* hit stop: a still pose stays still */

    FiCam ca = { { 0, 0, 100 }, { 0, 179, 0 }, 40 }, cb = { { 10, 0, 100 }, { 0, -179, 0 }, 42 }, cc;
    fi_cam(&cc, &ca, &cb, 0.5f); CHECK(fabs(cc.rot[1] - 180) < 1e-3 && fabs(cc.loc[0] - 5) < 1e-5 && fabs(cc.fov - 41) < 1e-5);
    CHECK(!fi_cam_cut(&ca, &cb));
    { FiCam far_ = cb; far_.loc[1] = 200; CHECK(fi_cam_cut(&ca, &far_)); far_ = cb; far_.rot[1] = 150; CHECK(fi_cam_cut(&ca, &far_)); far_ = cb; far_.fov = 70; CHECK(fi_cam_cut(&ca, &far_)); }

    FiXf p[10], q[10];
    for (int i = 0; i < 10; i++) { p[i] = A; p[i].t[2] = 10.0f * i; q[i] = p[i]; q[i].t[0] += 8; }
    CHECK(!fi_pose_cut(p, q, 10));
    q[9].t[0] += 300; q[8].t[0] += 200; CHECK(!fi_pose_cut(p, q, 10));   /* a blade or whip tip */
    for (int i = 0; i < 10; i++) q[i].t[1] += 400;
    CHECK(fi_pose_cut(p, q, 10));                                        /* the whole body: round reset */
    { FiXf u[10], v[10]; for (int i = 0; i < 10; i++) { FiXf z = { { 0, 0, 0, 1 }, { 10, 0, 5.0f * (float)i, 0 }, { 1, 1, 1, 0 } }; u[i] = v[i] = z; v[i].q[2] = 1; v[i].q[3] = 0; } CHECK(fi_pose_cut(u, v, 10) && fi_turned(u, v, 0.92f) && !fi_turned(u, u, 0.92f)); }   /* turned about on the spot */
    q[3].t[1] = (float)NAN; CHECK(fi_pose_cut(p, q, 10));
    CHECK(fi_xf_ok(&A) && fi_xf_ok(&B)); { FiXf bad = A; bad.q[3] = 3; CHECK(!fi_xf_ok(&bad)); memset(&bad, 0, sizeof(bad)); CHECK(!fi_xf_ok(&bad)); }

    for (int wait = 1; wait <= 3; wait++) {                              /* finds the wait from ordinary button presses */
        FiLag l; memset(&l, 0, sizeof(l)); uint32_t h[600]; uint32_t rnd = 7;
        for (int g = 0; g < 600; g++) { if (g % 9 == 0) rnd = rnd * 69069u + 1u; h[g] = (rnd >> 20) & 0xF; }
        for (int g = 10; g < 600; g++) {
            uint32_t rec[FI_LAGS]; int ok[FI_LAGS];
            for (int i = 0; i < FI_LAGS; i++) { rec[i] = h[g - i]; ok[i] = 1; }
            fi_lag_add(&l, h[g - wait], rec, ok);
        }
        CHECK(fi_lag_best(&l) == wait);
    }
    { FiLag l; memset(&l, 0, sizeof(l)); CHECK(fi_lag_best(&l) == -1); }
    printf("interp: all checks passed\n");
    return 0;
}
