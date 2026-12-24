/* sound.inc.c - the launcher's game sound settings (Options > Sound), #included by sc6hook.c and by test_sound.c.
 *
 * The bridge (bridge/src/sound.js) writes sc6hook_sound.txt, one line:
 *   delay=33 hrtf=1 spread=100 distance=30 music=100 effects=100 voices=100 announcer=100 profile=1002
 * and puts the ear profile (OpenAL Soft's .mhr, MinPHR02, 48 kHz) in sc6hook_ears.mhr before it. All of it is local: nothing here touches the fight,
 * the inputs or the network. With the default line nothing in the game is changed.
 *
 * Headphone 3D sound: every mono fight sound becomes two ear signals from its own direction. The game pans narrowly (two fighters at normal
 * distance: about 0.04 of the way to one side), so the direction comes from a curve over that pan (sound_angle). Distance adds four soft early
 * echoes, which moves the sound out of the head. Part 1 has no Windows or game access, so test_sound.c covers it. */
#include <emmintrin.h>
#include <math.h>

/* ------------------------------------------------------------------ part 1: settings and sound maths */
enum { SOUND_MUSIC, SOUND_EFFECTS, SOUND_VOICES, SOUND_ANNOUNCER, SOUND_GROUPS };
typedef struct { int delay, hrtf, spread, distance, profile, level[SOUND_GROUPS]; } SoundCfg;

static int sound_num(const char *s, const char *key, int lo, int hi, int def) {
    size_t n = strlen(key);
    for (const char *p = s; (p = strstr(p, key)) != NULL; p += n) if ((p == s || p[-1] == ' ') && p[n] == '=') {
        const char *q = p + n + 1; int v = 0, d = 0; while (*q >= '0' && *q <= '9' && d < 6) { v = v * 10 + *q++ - '0'; d++; }
        return d && (*q == 0 || *q == ' ' || *q == '\r' || *q == '\n') && v >= lo && v <= hi ? v : def; }
    return def;
}
static SoundCfg sound_parse(const char *s) {
    SoundCfg c; static const char *const K[SOUND_GROUPS] = { "music", "effects", "voices", "announcer" };
    c.delay = sound_num(s, "delay", 0, 100, 0); if (c.delay != 25 && c.delay != 33) c.delay = 0;
    c.profile = sound_num(s, "profile", 0, 9999, 0); c.hrtf = c.profile && sound_num(s, "hrtf", 0, 1, 0);
    c.spread = sound_num(s, "spread", 0, 200, 100); c.distance = sound_num(s, "distance", 0, 100, 30);
    for (int i = 0; i < SOUND_GROUPS; i++) c.level[i] = sound_num(s, K[i], 0, 150, 100);
    return c;
}
static int sound_levels(const SoundCfg *c) { for (int i = 0; i < SOUND_GROUPS; i++) if (c->level[i] != 100) return 1; return 0; }
static int sound_active(const SoundCfg *c) { return c->delay || c->hrtf || sound_levels(c); }

#define EAR_TAPS 36                    /* 32 samples + 1 for the fraction of a delay, up to a multiple of 4 */
typedef struct { float h[2][EAR_TAPS]; int d[2]; } EarIr;
typedef struct { EarIr az[360]; float level; } Ears;           /* az: degrees clockwise from the front; already times level */

static int ears_load(Ears *E, const uint8_t *b, size_t n) {
    if (n < 19 || memcmp(b, "MinPHR02", 8) || *(const uint32_t *)(b + 8) != 48000 || b[12] > 1 || b[13] != 1 || b[15] != 1) return 0;
    int w = b[12] ? 3 : 2, len = b[14], rings = b[18]; size_t tot = 0, base = 0;
    if (!len || len > 32 || rings < 5 || !(rings & 1) || n < 19 + (size_t)rings) return 0;
    const uint8_t *cnt = b + 19, *co = cnt + rings; for (int e = 0; e < rings; e++) { if (e == rings / 2) base = tot; tot += cnt[e]; }
    int m = cnt[rings / 2]; const uint8_t *dl = co + tot * len * 2 * w; if (!m || 19 + rings + tot * len * 2 * w + tot * 2 > n) return 0;
    for (int a = 0; a < 360; a++) for (int e = 0; e < 2; e++) {
        float t = a / 360.0f * m, d = 0, h[32] = { 0 }; int i0 = (int)t % m; float fr = t - (int)t;
        for (int k = 0; k < 2; k++) { size_t i = base + (i0 + k) % m; float g = k ? fr : 1 - fr; d += g * dl[i * 2 + e];
            for (int s = 0; s < len; s++) { const uint8_t *q = co + ((i * len + s) * 2 + e) * w; h[s] += g * (w == 2 ? *(const int16_t *)q / 32768.0f : (int32_t)((uint32_t)q[0] << 8 | (uint32_t)q[1] << 16 | (uint32_t)q[2] << 24) / 2147483648.0f); } }
        EarIr *o = &E->az[a]; memset(o->h[e], 0, sizeof(o->h[e])); o->d[e] = (int)d; float f = d - (int)d; if (o->d[e] > 80) return 0;
        for (int s = 0; s < len; s++) { o->h[e][s] += h[s] * (1 - f); o->h[e][s + 1] += h[s] * f; } }
    double p = 0; int k = 0;            /* level: a sound in front is as loud as before between 100 and 1500 Hz, where voices and hits have their body */
    for (double z = 100; z < 1500; z += 25, k++) for (int e = 0; e < 2; e++) { double re = 0, im = 0;
        for (int s = 0; s < EAR_TAPS; s++) { double r = 6.283185307179586 * z * s / 48000; re += E->az[0].h[e][s] * cos(r); im += E->az[0].h[e][s] * sin(r); } p += (re * re + im * im) / 2; }
    if (!(p > 1e-9)) return 0;
    E->level = (float)(1 / sqrt(p / k)); for (int a = 0; a < 360; a++) for (int e = 0; e < 2; e++) for (int s = 0; s < EAR_TAPS; s++) E->az[a].h[e][s] *= E->level;
    return 1;
}

/* Degrees from the game's left and right volumes. p, measured in Practice: fighters close together 0.012, normal distance 0.03-0.045, weapon swings up to
 * 0.124, stage sounds up to 1: 4, 14, 34 and 90 degrees at 100 % spread. Never past 100: in front of the ears. */
static float sound_angle(float l, float r, int spread) {
    float p = l + r > 1e-9f ? (r - l) / (l + r) : 0, q = fabsf(p), a = (35 * (1 - expf(-14 * q)) + 55 * q) * q / (q + 0.008f) * spread / 100;
    if (a > 100) a = 100; return p < 0 ? -a : a;
}

#define SOUND_BLOCK 256
#define SOUND_PAST 1536                /* the longest echo (29 ms = 1392) + an ear delay + the taps */
typedef struct { float past[SOUND_PAST]; const Ears *ears; float az, wet, wet_was; int dist, fresh; } SoundVoice;
static void sound_voice_reset(SoundVoice *v) { memset(v, 0, sizeof(*v)); v->fresh = 1; }
static const EarIr *sound_ir(const Ears *E, float az) { int a = (int)floorf(az + 0.5f) % 360; return &E->az[a < 0 ? a + 360 : a]; }
/* out[i] += (x * h)[i - d], volume going from g0 to g1 over n; x has SOUND_PAST samples of the past before it */
static void sound_fir(const float *x, int n, const float *h, int d, float g0, float g1, float *out) {
    if (g0 == 0 && g1 == 0) return;
    float rev[EAR_TAPS], step = (g1 - g0) / n; for (int s = 0; s < EAR_TAPS; s++) rev[s] = h[EAR_TAPS - 1 - s];
    for (int i = 0; i < n; i++) { const float *q = x + i - d - (EAR_TAPS - 1); __m128 a = _mm_setzero_ps();
        for (int s = 0; s < EAR_TAPS; s += 4) a = _mm_add_ps(a, _mm_mul_ps(_mm_loadu_ps(q + s), _mm_loadu_ps(rev + s)));
        a = _mm_add_ps(a, _mm_movehl_ps(a, a)); a = _mm_add_ss(a, _mm_shuffle_ps(a, a, 1)); out[i] += _mm_cvtss_f32(a) * (g0 + step * (i + 1)); }
}
static const struct { int at, az; float g; } SOUND_ECHO[4] = { { 336, 40, 0.251f }, { 624, -55, 0.200f }, { 912, 110, 0.141f }, { 1392, -125, 0.100f } };   /* 7, 13, 19, 29 ms; -12 to -20 dB */
/* n <= SOUND_BLOCK samples of one sound, added to left and right. on = 0 fades the 3D sound out over the block; the caller adds the flat sound with 1 - wet
 * (wet_was -> wet). A change of angle, profile or distance is faded over the block too. */
static void sound_voice(SoundVoice *v, const SoundCfg *c, const Ears *E, float az, int on, const float *in, int n, float *left, float *right) {
    float x[SOUND_PAST + SOUND_BLOCK], *o[2] = { left, right }, wet = on ? 1.0f : 0.0f;
    if (v->fresh || !v->ears) { v->ears = E; v->az = az; v->wet = wet; v->dist = c->distance; v->fresh = 0; }
    memcpy(x, v->past, sizeof(v->past)); memcpy(x + SOUND_PAST, in, (size_t)n * 4); memcpy(v->past, x + n, sizeof(v->past));
    float w0 = v->wet, w1 = wet, e0 = w0 * v->dist / 100, e1 = w1 * c->distance / 100;
    const EarIr *a = sound_ir(v->ears, v->az), *b = sound_ir(E, az);
    for (int k = 0; k < 2; k++) {
        if (a == b) sound_fir(x + SOUND_PAST, n, a->h[k], a->d[k], w0, w1, o[k]);
        else { sound_fir(x + SOUND_PAST, n, a->h[k], a->d[k], w0, 0, o[k]); sound_fir(x + SOUND_PAST, n, b->h[k], b->d[k], 0, w1, o[k]); }
        for (int i = 0; i < 4 && (e0 > 0 || e1 > 0); i++) { const EarIr *p = sound_ir(v->ears, (float)SOUND_ECHO[i].az), *q = sound_ir(E, (float)SOUND_ECHO[i].az); const float *y = x + SOUND_PAST - SOUND_ECHO[i].at; float g = SOUND_ECHO[i].g;
            if (p == q) sound_fir(y, n, p->h[k], p->d[k], g * e0, g * e1, o[k]); else { sound_fir(y, n, p->h[k], p->d[k], g * e0, 0, o[k]); sound_fir(y, n, q->h[k], q->d[k], 0, g * e1, o[k]); } } }
    v->ears = E; v->az = az; v->wet_was = w0; v->wet = w1; v->dist = c->distance;
}

/* What kind of sound a voice is, from the mixer groups it goes to (SoulCalibur6.acf): the first one that is not the reverb decides; -1 = left alone */
static int sound_group(const uint8_t *router) {
    static const int8_t G[21] = { -1, SOUND_MUSIC, -1, 1, 1, 1, 1, 1, 2, 2, 1, 1, 3, 3, 3, 3, 2, 2, 2, 3, 2 };
    for (int i = 0; i < 8; i++) { int8_t b = (int8_t)router[i]; if (b < 0 || b == 2 || (*(const float *)(router + 8 + 4 * i) == 0 && *(const float *)(router + 0x28 + 4 * i) == 0)) continue; return b < 21 ? G[b] : -1; }
    return -1;
}

/* The queue ran empty if two mixer passes are further apart than the buffer is long. 1 = more than 5 times in 10 s. Pauses over 500 ms are loading. */
typedef struct { int64_t last, at[6]; int n; } SoundGaps;
static int sound_gap(SoundGaps *g, int64_t ms, int buffer) {
    int64_t d = g->last ? ms - g->last : 0; g->last = ms; if (d <= buffer || d > 500) return 0;
    if (g->n == 6) { memmove(g->at, g->at + 1, 5 * sizeof(g->at[0])); g->n = 5; }
    g->at[g->n++] = ms; if (g->n < 6 || ms - g->at[0] > 10000) return 0;
    g->n = 0; return 1;
}
static int sound_slower(int delay) { return delay == 25 ? 33 : 0; }
