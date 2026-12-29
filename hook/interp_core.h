/* SPDX-License-Identifier: MIT */
/* interp_core.h - the sums behind frame interpolation (interp.inc.c): when to run a fight frame, how far between two
 * fight frames the picture is, how to blend two poses, and when not to blend at all. Plain C, no Windows, no game:
 * hook/test_interp.c runs it anywhere.
 *
 * Words used here: a "step" is one fight frame (1/60 s). A "slot" is one screen refresh. "Position" is counted in steps.
 */
#ifndef INTERP_CORE_H
#define INTERP_CORE_H
#include <math.h>
#include <stdint.h>
#include <string.h>

#define FI_STEP (1.0 / 60.0)
#define FI_EPS 1e-6

/* ---------- schedule: slots at the screen's rate, steps at 60 a second ---------- */
typedef struct {
    double period, t0;      /* seconds per slot; time of slot 0 */
    double ratio;           /* steps per slot */
    int64_t slot, step;     /* slots started, steps run */
    double shift;           /* steps given up because the PC was too slow (the fight slows down, as it does today) */
    int64_t missed;         /* slots that were skipped because the frame came late */
    double held;            /* steps given up in total (report only) */
    double lose; int left;  /* steps still to be lost for the other player's PC; pictures left of the part being lost now */
} FiSched;

static void fi_sched_start(FiSched *s, double hz, double now) {
    memset(s, 0, sizeof(*s));
    s->period = 1.0 / (hz > 60.0 ? hz : 60.0);
    s->ratio = s->period / FI_STEP;
    /* Real screens run at 119.88 or 143.98. Taken literally, the hold-back would drift between 8 and 17 ms every few
     * seconds, so a rate within 0.25 % of a usual one gets that one's clean pattern: the fight then runs at 59.94 on a 119.88
     * screen, at most 0.25 % off 60. */
    static const double USUAL[] = { 60, 75, 90, 100, 120, 144, 160, 165, 175, 180, 200, 240, 280, 300, 360, 480 };
    for (int i = 0; i < (int)(sizeof(USUAL) / sizeof(USUAL[0])); i++) if (fabs(hz - USUAL[i]) < USUAL[i] * 0.0025) s->ratio = 60.0 / USUAL[i];
    s->t0 = now;
}
/* The last fight frame ran at `tick`, moments ago: go on from there. Its slot was number 0; the next picture takes the first
 * slot that is still to come. */
static void fi_sched_go_on(FiSched *s, double hz, double tick, double now) {
    if (now < tick || now - tick > 0.02) { fi_sched_start(s, hz, now); return; }
    fi_sched_start(s, hz, tick); s->step = 1; s->slot = (int64_t)ceil((now - tick) / s->period - FI_EPS); if (s->slot < 1) s->slot = 1;
}
/* when the next slot begins: the caller waits until then, then reads the controllers */
static double fi_sched_target(const FiSched *s) { return s->t0 + (double)s->slot * s->period; }

/* sync=1: slide the slots, a little each time, until they start `phase` seconds after the screen's refresh */
static void fi_sched_sync(FiSched *s, double vblank, double phase) {
    double e = fmod(vblank + phase - s->t0, s->period);
    if (e > s->period / 2) e -= s->period; else if (e < -s->period / 2) e += s->period;
    e *= 0.05; s->t0 += e > 5e-5 ? 5e-5 : e < -5e-5 ? -5e-5 : e;
}

/* Online, GGPO asks the PC that is ahead to lose time (as a Sleep that would be a late picture, and the schedule would make
 * it up again). Here the slots stay where they are and the fight runs 5 % slower for a moment, a whole slot's worth at a
 * time, so that steps and slots meet in the same clean pattern afterwards. */
#define FI_LOSE_OVER 20
static void fi_sched_lose(FiSched *s, double seconds) { s->lose += seconds / FI_STEP; if (s->lose > 15) s->lose = 15; }
/* The tick waited this long for the other player's input: that time is not made up for, as without the feature. */
static void fi_sched_stalled(FiSched *s, double seconds) {
    double n = floor(seconds / s->period + FI_EPS) * s->ratio;
    if (n > 0) { s->shift += n; s->held += n; }
}

/* Would the next slot run a fight frame? And if that frame cannot run yet: a slot that shows the last picture's pose again. */
static int fi_sched_due(const FiSched *s) { return ceil((double)(s->slot + 1) * s->ratio - s->shift - FI_EPS) > (double)s->step; }
static void fi_sched_hold(FiSched *s) { s->slot++; s->shift += s->ratio; s->held += s->ratio; }

/* Starts the next slot. Returns 1 when a fight frame must run before the picture is drawn, and never asks for two.
 * *alpha (0..1]: where the picture stands between the last two steps, 1 = the newest. A step runs in the first slot
 * whose position lies beyond the newest one, so positions advance by exactly period*60 per slot, whatever the ratio. */
static int fi_sched_begin(FiSched *s, double now, double *alpha) {
    double late = now - fi_sched_target(s);
    if (late > s->period) {                               /* a slow frame: skip the slots that are already over */
        int64_t n = (int64_t)(late / s->period);
        s->slot += n; s->missed += n;
    }
    if (!s->left && s->lose > s->ratio - FI_EPS) { s->lose -= s->ratio; s->left = FI_LOSE_OVER; }
    if (s->left) { s->left--; s->shift += s->ratio / FI_LOSE_OVER; s->held += s->ratio / FI_LOSE_OVER; }
    double pos = (double)(s->slot + 1) * s->ratio - s->shift;
    int64_t need = (int64_t)ceil(pos - FI_EPS);
    int64_t due = need - s->step;
    /* one step behind (a picture of 14 to 16 ms at 144 Hz spans up to 1.25 steps): the next picture catches up, or the fight
     * would run slow. More than that was a real hitch: given up, no burst afterwards */
    if (due > 2) { s->shift += (double)(due - 1); s->held += (double)(due - 1); pos -= (double)(due - 1); due = 1; }
    if (due > 0) s->step++;
    s->slot++;
    double a = pos - (double)(s->step - 1);
    *alpha = a > 1.0 ? 1.0 : a < 0.0 ? 0.0 : a;
    return due > 0;
}

/* ---------- transforms ---------- */
typedef struct { float q[4], t[4], s[4]; } FiXf;          /* FTransform of UE 4.17: 48 bytes, w of t and s unused */
typedef struct { float loc[3], rot[3], fov; } FiCam;       /* start of FMinimalViewInfo: Pitch, Yaw, Roll in degrees */

static int fi_finite(const float *v, int n) { for (int i = 0; i < n; i++) if (!(v[i] > -1e12f && v[i] < 1e12f)) return 0; return 1; }

/* t 0 = a, 1 = b; above 1 goes on past b (style=ahead) */
static void fi_quat(float *o, const float *a, const float *b, float t) {
    float d = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3], sg = d < 0 ? -1.0f : 1.0f, ka, kb;
    d *= sg;
    if (d > 0.9995f) { ka = 1.0f - t; kb = t; }
    else {
        double th = acos(d > 1.0f ? 1.0 : (double)d), sn = sin(th);
        ka = (float)(sin((1.0 - (double)t) * th) / sn); kb = (float)(sin((double)t * th) / sn);
    }
    float r[4], n = 0;
    for (int i = 0; i < 4; i++) { r[i] = ka * a[i] + kb * sg * b[i]; n += r[i] * r[i]; }
    n = n > 1e-12f ? 1.0f / (float)sqrt(n) : 0;
    if (n == 0) { memcpy(o, b, 16); return; }
    for (int i = 0; i < 4; i++) o[i] = r[i] * n;
}
static void fi_xf(FiXf *o, const FiXf *a, const FiXf *b, float t) {
    FiXf r = *b;
    fi_quat(r.q, a->q, b->q, t);
    for (int i = 0; i < 3; i++) { r.t[i] = a->t[i] + (b->t[i] - a->t[i]) * t; r.s[i] = a->s[i] + (b->s[i] - a->s[i]) * (t > 1 ? 1 : t); }
    *o = r;
}
static float fi_deg(float d) { d = (float)fmod(d, 360.0); return d > 180 ? d - 360 : d < -180 ? d + 360 : d; }
static void fi_cam(FiCam *o, const FiCam *a, const FiCam *b, float t) {
    FiCam r;
    for (int i = 0; i < 3; i++) { r.loc[i] = a->loc[i] + (b->loc[i] - a->loc[i]) * t; r.rot[i] = a->rot[i] + fi_deg(b->rot[i] - a->rot[i]) * t; }
    r.fov = a->fov + (b->fov - a->fov) * (t > 1 ? 1 : t);
    *o = r;
}

/* ---------- when not to blend ---------- */
static float fi_dist2(const float *a, const float *b) { float x = a[0]-b[0], y = a[1]-b[1], z = a[2]-b[2]; return x*x + y*y + z*z; }
static int fi_turned(const FiXf *a, const FiXf *b, float dot) { return fabs(a->q[0]*b->q[0] + a->q[1]*b->q[1] + a->q[2]*b->q[2] + a->q[3]*b->q[3]) < dot; }   /* 0.92 = 46 degrees, 0.7 = 91 */
/* a camera cut: over 60 cm, 12 degrees or 8 degrees of zoom in one fight frame. First guesses: tune in the game. */
static int fi_cam_cut(const FiCam *a, const FiCam *b) {
    if (!fi_finite((const float *)a, 7) || !fi_finite((const float *)b, 7)) return 1;
    if (fi_dist2(a->loc, b->loc) > 60.0f * 60.0f || fabs(b->fov - a->fov) > 8.0) return 1;
    return fabs(fi_deg(b->rot[0] - a->rot[0])) > 12.0 || fabs(fi_deg(b->rot[1] - a->rot[1])) > 12.0;
}
/* A fighter put somewhere else (round reset, a throw's start position): most of the body jumps at once. One fast hand,
 * blade or Ivy's whip is not a jump, so it takes more than half of the bones moving over 60 cm in one fight frame. */
static int fi_pose_cut(const FiXf *a, const FiXf *b, int n) {
    int far_ = 0;
    for (int i = 0; i < n; i++) {
        if (!fi_finite(b[i].q, 4) || !fi_finite(b[i].t, 3) || !fi_finite(a[i].q, 4) || !fi_finite(a[i].t, 3)) return 1;
        if (fi_dist2(a[i].t, b[i].t) > 60.0f * 60.0f || fi_turned(&a[i], &b[i], 0.7f)) far_++;
    }
    return far_ * 2 > n;
}
/* going on past the newest pose (style=ahead) is only safe for calm bones: a big move is where a guess is most wrong */
static float fi_ahead(const FiXf *a, const FiXf *b, float alpha) {
    float d = fi_dist2(a->t, b->t);
    return d > 25.0f * 25.0f ? 1.0f : 1.0f + alpha;
}
static int fi_xf_ok(const FiXf *x) {                       /* does this memory look like an FTransform? (probe) */
    if (!fi_finite(x->q, 4) || !fi_finite(x->t, 3) || !fi_finite(x->s, 3)) return 0;
    float n = x->q[0]*x->q[0] + x->q[1]*x->q[1] + x->q[2]*x->q[2] + x->q[3]*x->q[3];
    if (n < 0.98f || n > 1.02f) return 0;
    for (int i = 0; i < 3; i++) if (fabs(x->t[i]) > 1e6 || fabs(x->s[i]) < 1e-3 || fabs(x->s[i]) > 1e3) return 0;
    return 1;
}

/* ---------- which log record a fight frame used (the game's own input wait) ----------
 * After each battle tick: the word the tick used and the log's words for GameTime, GameTime-1, ... Only frames where
 * neighbouring words differ tell anything. */
#define FI_LAGS 5
typedef struct { int hit[FI_LAGS], n; } FiLag;
static void fi_lag_add(FiLag *l, uint32_t used, const uint32_t *rec, const int *ok) {
    int differ = 0;
    for (int i = 0; i + 1 < FI_LAGS; i++) if (ok[i] && ok[i + 1] && rec[i] != rec[i + 1]) differ = 1;
    if (!differ) return;
    l->n++;
    for (int i = 0; i < FI_LAGS; i++) if (ok[i] && rec[i] == used) l->hit[i]++;
}
static int fi_lag_best(const FiLag *l) {                   /* -1: not enough button presses, or no clear answer */
    int b = 0, tie = 0;
    if (l->n < 10) return -1;
    for (int i = 1; i < FI_LAGS; i++) if (l->hit[i] > l->hit[b]) b = i;
    for (int i = 0; i < FI_LAGS; i++) if (i != b && l->hit[i] == l->hit[b]) tie = 1;
    return tie || l->hit[b] * 10 < l->n * 9 ? -1 : b;
}
#endif
