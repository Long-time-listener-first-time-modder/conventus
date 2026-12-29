/* SPDX-License-Identifier: MIT */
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

/* ------------------------------------------------------------------ part 2: in the game (addresses: MODLOG 2026-12-24, Steam build of the pinned exe) */
/* The mixer adds each playing voice to its groups with route(router, mixer, channels, frames, ch[]), called at exe+0x9C52C. router: 8 group numbers (int8), levels
 * +8 (next +0x28), one 8x8 volume matrix +0x50 (next +0x150; row = input channel, column = output), gain +0x250 (next +0x254), "changed" +0x258, matrix
 * kind per group +0x48 (0 = the matrix). 0x25C bytes. While "changed" is set the routine goes from the current to the next values over the block. */
typedef void (*SoundRoute)(uint8_t *, void *, uint32_t, uint32_t, float **);
static SoundRoute snd_route0;
static const struct { uint32_t at; int n; uint8_t b[12]; } SOUND_CODE[4] = {
    { 0x9C52C, 5, { 0xE8, 0x8B, 0xA5, 0x00, 0x00 } },                                                      /* the call */
    { 0xA6ABC, 12, { 0x48, 0x8B, 0xC4, 0x48, 0x89, 0x58, 0x08, 0x48, 0x89, 0x68, 0x10, 0x48 } },              /* route */
    { 0x69FE3, 12, { 0x4C, 0x8B, 0x0D, 0x7E, 0xE2, 0x3C, 0x04, 0x4D, 0x85, 0xC9, 0x7F, 0x17 } },              /* reads the buffer length (100 ns), 0 = 4 frames */
    { 0x698FC, 12, { 0x85, 0xD2, 0x75, 0x15, 0x8B, 0x05, 0x5E, 0xE9, 0x3C, 0x04, 0x8D, 0x4A } } };            /* OnDefaultDeviceChanged: sets the flag below */
#define RVA_SND_RACKS 0x4443230
#define RVA_SND_CHANGED 0x4438264
#define RVA_SND_BUFFER 0x4438268
#define RVA_SND_CHANNELS 0x4438272
#define SOUND_VOICES_MAX 256
typedef struct { uint8_t *router; int64_t last; float scale; SoundVoice v; } SoundSlot;
static SoundSlot snd_slots[SOUND_VOICES_MAX];             /* the sound thread's own */
static SoundCfg snd_cfg[2]; static Ears snd_ears[2];       /* written by the worker into the spare one, then switched */
static volatile LONG snd_cfg_i, snd_ears_i, snd_pass = 1, snd_buffer, snd_empty;
static SoundGaps snd_gaps; static int64_t snd_hz;

static int64_t sound_now(void) { LARGE_INTEGER q; QueryPerformanceCounter(&q); return q.QuadPart; }
/* Instead of the game's call, on its sound thread: no waiting, no memory, no files. The voice's own router always goes through the game's routine, with
 * silence when we mix the sound ourselves, so its volume changes go on as if we were not here. */
static void sound_route(uint8_t *r, void *mx, uint32_t ch, uint32_t n, float **p) {
    if (snd_pass || !p || ch < 1 || ch > 8 || n < 1 || n > SOUND_BLOCK) { snd_route0(r, mx, ch, n, p); return; }
    int64_t t = sound_now(); if (snd_buffer && sound_gap(&snd_gaps, t * 1000 / snd_hz, (int)snd_buffer)) InterlockedExchange(&snd_empty, 1);
    const SoundCfg *c = &snd_cfg[snd_cfg_i & 1]; const Ears *E = &snd_ears[snd_ears_i & 1]; int g = sound_group(r);
    if (g < 0) { snd_route0(r, mx, ch, n, p); return; }
    SoundSlot *s = NULL, *old = &snd_slots[0]; for (int i = 0; i < SOUND_VOICES_MAX; i++) { if (snd_slots[i].router == r) { s = &snd_slots[i]; break; } if (snd_slots[i].last < old->last) old = &snd_slots[i]; }
    float want = c->level[g] / 100.0f; if (!s || t - s->last > snd_hz / 25) { if (!s) s = old; s->router = r; s->scale = want; sound_voice_reset(&s->v); }      /* a new sound: 40 ms of nothing before it */
    s->last = t; float was = s->scale; s->scale = want;
    const float *m1 = (const float *)(r + 0x150); float e[2][SOUND_BLOCK], w0 = 0, w1 = 0; int place = ch == 1 && (g == SOUND_EFFECTS || g == SOUND_VOICES);
    if (place) { memset(e, 0, sizeof(e)); sound_voice(&s->v, c, E, sound_angle(m1[0], m1[1], c->spread), c->hrtf, p[0], (int)n, e[0], e[1]); w0 = s->v.wet_was; w1 = s->v.wet; }
    if (was == 1 && want == 1 && w0 == 0 && w1 == 0) { snd_route0(r, mx, ch, n, p); return; }
    uint8_t a[0x260], b[0x260]; memcpy(a, r, 0x25C); a[0x259] = 0; *(float *)(a + 0x250) *= was; *(float *)(a + 0x254) *= want; if (was != want) a[0x258] = 1;
    float q[8][SOUND_BLOCK], *pq[8]; for (uint32_t i = 0; i < 8; i++) pq[i] = q[i]; for (uint32_t i = 0; i < ch; i++) memset(q[i], 0, n * 4);
    snd_route0(r, mx, ch, n, pq);
    if (w0 < 1 || w1 < 1) { for (uint32_t k = 0; k < ch; k++) for (uint32_t i = 0; i < n; i++) q[k][i] = p[k][i] * (1 - (w0 + (w1 - w0) * (i + 1) / n)); memcpy(b, a, 0x25C); snd_route0(b, mx, ch, n, pq); }
    if (w0 > 0 || w1 > 0) {                          /* straight left and right, as loud as the game's pan makes it */
        float *a0 = (float *)(a + 0x50), *a1 = (float *)(a + 0x150), *pe[8] = { e[0], e[1] };       /* from a: r has moved on */
        float g0 = sqrtf((a0[0] * a0[0] + a0[1] * a0[1]) / 2), g1 = sqrtf((a1[0] * a1[0] + a1[1] * a1[1]) / 2);
        memset(a + 0x48, 0, 8); memset(a + 0x50, 0, 0x200); a0[0] = a0[9] = g0; a1[0] = a1[9] = g1;
        snd_route0(a, mx, 2, n, pe); }
}

static int snd_checked, snd_in, snd_want_delay = -1, snd_have_delay, snd_slow, snd_profile = -1, snd_profile_ok; static char snd_said[64];
static void sound_forget_check(void) { snd_checked = 0; }
static int sound_known(const uint8_t *exe) {
    for (int i = 0; i < 4; i++) if (memcmp(exe + SOUND_CODE[i].at, SOUND_CODE[i].b, SOUND_CODE[i].n)) { hlog("sound: not the known game code at +0x%X: sound settings are off", SOUND_CODE[i].at); return 0; }
    return 1;
}
static int sound_running(const uint8_t *exe) {                /* the game's mixer is up, at 48 kHz */
    __try { uint8_t ***racks = *(uint8_t ****)(exe + RVA_SND_RACKS), *mixer = racks && racks[0] ? racks[0][0] : NULL; return mixer && *(int *)(mixer + 0x488) == 48000; }
    __except (EXCEPTION_EXECUTE_HANDLER) { return 0; }
}
static int sound_hook(uint8_t *exe) {
    uint8_t *site = exe + SOUND_CODE[0].at, *mem = NULL; DWORD o; LARGE_INTEGER hz; QueryPerformanceFrequency(&hz); snd_hz = hz.QuadPart;
    for (int64_t d = 0x10000; d < 0x70000000 && !mem; d += 0x10000) mem = VirtualAlloc((void *)(((uintptr_t)exe - d) & ~(uintptr_t)0xFFFF), 4096, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    if (!mem) return 0;
    abs_jmp(mem, (const void *)sound_route); FlushInstructionCache(GetCurrentProcess(), mem, 32); snd_route0 = (SoundRoute)(exe + SOUND_CODE[1].at); MemoryBarrier();
    if (!VirtualProtect(site, 5, PAGE_EXECUTE_READWRITE, &o)) return 0;
    InterlockedExchange((volatile LONG *)(site + 1), (LONG)(mem - (site + 5)));      /* the four bytes of the call's target, in one write (they lie in one cache line) */
    VirtualProtect(site, 5, o, &o); FlushInstructionCache(GetCurrentProcess(), site, 5); hlog("sound: in the mixer"); return 1;
}
static void sound_delay(uint8_t *exe, int ms) {               /* the game's own switch, then its own "the sound device changed" flag: it reopens its stream itself */
    if (ms == snd_have_delay) return;
    *(volatile int64_t *)(exe + RVA_SND_BUFFER) = ms == 33 ? 333333 : ms == 25 ? 250000 : 0; MemoryBarrier(); InterlockedExchange((volatile LONG *)(exe + RVA_SND_CHANGED), 1);
    snd_have_delay = ms; InterlockedExchange(&snd_buffer, ms); hlog("sound: buffer %d ms", ms ? ms : 67);
}
static size_t sound_file(const wchar_t *name, void *to, size_t cap) { wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, name); FILE *f = _wfopen(p, L"rb"); if (!f) return 0; size_t n = fread(to, 1, cap, f); fclose(f); return n; }
static void sound_say(const char *state) {
    char t[64]; snprintf(t, sizeof(t), "state=%s delay=%d slower=%d\n", state, snd_have_delay ? snd_have_delay : 67, snd_slow); if (!strcmp(t, snd_said)) return; memcpy(snd_said, t, sizeof(t));
    wchar_t p[MAX_PATH], q[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_soundstate.txt", g_dir); swprintf(q, MAX_PATH, L"%ls\\sc6hook_soundstate.tmp", g_dir);
    FILE *f = _wfopen(q, L"wb"); if (f) { fputs(t, f); fclose(f); MoveFileExW(q, p, MOVEFILE_REPLACE_EXISTING); } hlog("sound: %.*s", (int)strlen(t) - 1, t);
}
/* From the worker loop, a few times a second. exe = the game's image (test_sound.c passes a stand-in). */
static void sound_poll_at(uint8_t *exe) {
    char b[256] = { 0 }; if (!sound_file(L"sc6hook_sound.txt", b, sizeof(b) - 1) && !snd_in) return;
    SoundCfg c = sound_parse(b);
    if (!snd_in && !sound_active(&c)) { sound_say("off"); return; }
    if (!snd_in) {
        if (!snd_checked) snd_checked = sound_known(exe) ? 1 : -1;
        if (snd_checked < 0) { sound_say("unsupported"); return; }
        if (!sound_running(exe)) return;                      /* not yet: look again */
        if (!sound_hook(exe)) { snd_checked = -1; sound_say("unsupported"); return; }
        snd_in = 1;
    }
    if (c.delay != snd_want_delay) { snd_want_delay = c.delay; snd_slow = 0; InterlockedExchange(&snd_empty, 0); sound_delay(exe, c.delay); }
    else if (InterlockedExchange(&snd_empty, 0) && snd_have_delay) { snd_slow = 1; hlog("sound: the queue ran empty too often at %d ms", snd_have_delay); sound_delay(exe, sound_slower(snd_have_delay)); }
    if (c.hrtf && c.profile != snd_profile) {
        static uint8_t f[1 << 18]; int i = !(snd_ears_i & 1); snd_profile = c.profile; snd_profile_ok = ears_load(&snd_ears[i], f, sound_file(L"sc6hook_ears.mhr", f, sizeof(f))); MemoryBarrier(); if (snd_profile_ok) InterlockedExchange(&snd_ears_i, i); hlog("sound: ear profile %d %s", c.profile, snd_profile_ok ? "loaded" : "NOT readable"); }
    int wide = *(volatile uint16_t *)(exe + RVA_SND_CHANNELS) > 2, lost = c.hrtf && !snd_profile_ok; if (!c.hrtf) snd_profile = -1;
    if (wide || lost) c.hrtf = 0;
    if (memcmp(&c, &snd_cfg[snd_cfg_i & 1], sizeof(c))) { int i = !(snd_cfg_i & 1); snd_cfg[i] = c; MemoryBarrier(); InterlockedExchange(&snd_cfg_i, i); }
    static int idle; idle = c.hrtf || sound_levels(&c) || snd_buffer ? 0 : idle + 1; InterlockedExchange(&snd_pass, idle > 1);      /* nothing to do: out of the way, once the last change has faded */
    sound_say(!sound_active(&c) && !wide && !lost ? "off" : wide ? "surround" : lost ? "noprofile" : "ok");
}
static void sound_poll(void) { static ULONGLONG last; ULONGLONG now = GetTickCount64(); if (now - last < 250) return; last = now; sound_poll_at((uint8_t *)GetModuleHandleW(NULL)); }
