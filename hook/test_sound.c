/* test_sound.c - tests for sound.inc.c (Options > Sound): the settings line, the ear profile maths, distance echoes, groups, levels, delay steps. */
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <math.h>
#define SOUND_PURE
#include "sound.inc.c"
static int bad; static void ok(int c, const char *w) { if (!c) { bad++; printf("FAIL %s\n", w); } }
static unsigned z = 7; static float rnd(void) { z = z * 1664525 + 1013904223; return (int)z / 2147483648.0f; }
static Ears E1, E2; static uint8_t file[1 << 17]; static size_t len;
static size_t rd(const char *p) { FILE *f = fopen(p, "rb"); if (!f) return 0; len = fread(file, 1, sizeof(file), f); fclose(f); return len; }
#define N 24000
static float in[N], L[N], R[N], L2[N], R2[N];
static void run(SoundCfg c, float az, int block, float *l, float *r) { SoundVoice v; sound_voice_reset(&v); memset(l, 0, N * 4); memset(r, 0, N * 4);
    for (int i = 0; i < N;) { int n = block ? block : 1 + (int)(fabsf(rnd()) * 255); if (n > N - i) n = N - i; sound_voice(&v, &c, &E1, az, 1, in + i, n, l + i, r + i); i += n; } }
static double pw(const float *a, const float *b) { double s = 0; for (int i = 0; i < N; i++) { double d = a[i] - (b ? b[i] : 0); s += d * d; } return s / N; }
int main(void) {
    SoundCfg d = sound_parse(""), c;
    ok(!d.hrtf && d.delay == 0 && d.spread == 100 && d.level[0] == 100 && d.level[3] == 100 && !sound_active(&d), "defaults change nothing");
    c = sound_parse("delay=33 hrtf=1 spread=80 distance=30 music=50 effects=120 voices=110 announcer=80 profile=1002");
    ok(c.delay == 33 && c.hrtf && c.spread == 80 && c.distance == 30 && c.level[0] == 50 && c.level[1] == 120 && c.level[2] == 110 && c.level[3] == 80 && c.profile == 1002 && sound_active(&c), "the line");
    c = sound_parse("delay=12 hrtf=1 spread=9999 music=900 effects=-5 voices=x profile=0"); ok(c.delay == 0 && !c.hrtf && c.spread == 100 && c.level[0] == 100 && c.level[1] == 100 && c.level[2] == 100, "bad values are the defaults");
    c = sound_parse("delay=0 music=95"); ok(sound_active(&c), "one level is enough");

    ok(rd("../ui/ears/irc_1002.mhr") && ears_load(&E1, file, len), "a profile loads"); ok(fabsf(E1.level - 1.711f) < 0.002f, "its level is the launcher's");
    size_t n = len; ok(!ears_load(&E2, file, n - 1) && !ears_load(&E2, file, 5000) && !ears_load(&E2, file, 10) && !ears_load(&E2, file, 0), "cut-off files are refused");
    file[8]++; ok(!ears_load(&E2, file, n), "another rate is refused"); file[8]--; file[0] = 'X'; ok(!ears_load(&E2, file, n), "another kind is refused");
    ok(rd("../ui/ears/irc_1015.mhr") && ears_load(&E2, file, len), "a second profile loads");

    ok(fabsf(sound_angle(1 - .012f, 1 + .012f, 100) - 4) < 1 && fabsf(sound_angle(1 - .04f, 1.04f, 100) - 14) < 1 && fabsf(sound_angle(1.124f, 1 - .124f, 100) + 34) < 1 && fabsf(sound_angle(0, 1, 100) - 89) < 2, "angles");
    ok(sound_angle(1, 1, 100) == 0 && sound_angle(0, 0, 100) == 0 && sound_angle(.5f, 1, 0) == 0 && sound_angle(0, 1, 200) <= 100, "middle, silence, no spread, never behind");

    for (int i = 0; i < N; i++) in[i] = rnd() * 0.3f;
    SoundCfg h = sound_parse("hrtf=1 distance=0 profile=1002"), f = sound_parse("hrtf=1 distance=100 profile=1002");
    static const int A[4] = { 0, 14, -42, 90 };
    for (int k = 0; k < 4; k++) { run(h, (float)A[k], 256, L, R); const EarIr *q = &E1.az[(A[k] + 360) % 360]; double e = 0, s = 0;      /* slow and plain, for comparison */
        for (int i = 200; i < N; i++) for (int o = 0; o < 2; o++) { double y = 0; for (int t = 0; t < 33; t++) y += (double)in[i - q->d[o] - t] * q->h[o][t]; double w = (o ? R : L)[i]; e += (w - y) * (w - y); s += y * y; }
        ok(e / s < 1e-8, "same as the plain maths"); }
    run(f, 20, 256, L, R); run(f, 20, 0, L2, R2); ok(pw(L, L2) < 1e-12 && pw(R, R2) < 1e-12, "any block length gives the same sound");
    run(h, 20, 256, L2, R2); ok(pw(L, L2) > 1e-5 && pw(L, NULL) < 1.3 * pw(L2, NULL), "distance adds soft echoes"); 
    { SoundVoice v; sound_voice_reset(&v); static float zero[256], a[256], b[256]; memset(a, 0, sizeof(a)); memset(b, 0, sizeof(b)); sound_voice(&v, &f, &E1, 50, 1, zero, 256, a, b); float m = 0; for (int i = 0; i < 256; i++) m += fabsf(a[i]) + fabsf(b[i]); ok(m == 0, "silence stays silence"); }

    /* a tone, 3D switched off and on, another profile, a new angle: no step larger than the tone's own */
    { SoundVoice v; sound_voice_reset(&v); float worst = 0, base = 0, last[2] = { 0 }; for (int i = 0; i < N; i++) in[i] = 0.3f * sinf(i * 0.03f);
      for (int b = 0; b * 256 + 256 <= N; b++) { float l[256] = { 0 }, r[256] = { 0 }; int on = (b / 10) % 2 == 0; sound_voice(&v, &f, (b / 7) % 2 ? &E2 : &E1, (b / 5) % 2 ? 60.0f : -30.0f, on, in + b * 256, 256, l, r);
          float wet0 = v.wet_was, wet1 = v.wet; for (int i = 0; i < 256; i++) { float dry = in[b * 256 + i] * (1 - (wet0 + (wet1 - wet0) * (i + 1) / 256)); l[i] += dry; r[i] += dry; }
          for (int i = 0; i < 256; i++) { float s = max(fabsf(l[i] - last[0]), fabsf(r[i] - last[1])); if (b) worst = max(worst, s); last[0] = l[i]; last[1] = r[i]; } }
      base = 0.3f * 0.03f; printf("largest step %.4f, the tone's own %.4f\n", worst, base); ok(worst < base * 4.5f, "switching never clicks"); }

    { uint8_t r[0x260] = { 0 }; memset(r, 0xFF, 8); static const int8_t G[21] = { -1, 0, -1, 1, 1, 1, 1, 1, 2, 2, 1, 1, 3, 3, 3, 3, 2, 2, 2, 3, 2 };
      for (int b = 0; b < 21; b++) { r[0] = (uint8_t)b; *(float *)(r + 8) = 1; ok(sound_group(r) == G[b], "group of a bus"); }
      r[0] = 2; r[1] = 8; *(float *)(r + 12) = 1; ok(sound_group(r) == 2, "a reverb send does not decide"); r[0] = 0xFF; r[1] = 0xFF; ok(sound_group(r) == -1, "no bus"); r[0] = 90; ok(sound_group(r) == -1, "unknown bus"); }

    { SoundGaps g = { 0 }; int64_t t = 0; int s = sound_gap(&g, t += 40, 33); for (int i = 0; i < 5; i++) s |= sound_gap(&g, t += 40, 33); ok(!s, "five gaps are not enough"); ok(sound_gap(&g, t += 40, 33) == 1, "the sixth is"); ok(sound_gap(&g, t += 40, 33) == 0, "and counting starts again");
      memset(&g, 0, sizeof(g)); t = 1000; for (int i = 0; i < 40; i++) { sound_gap(&g, t += 16, 33); s |= sound_gap(&g, t += 3000, 33); } ok(!s, "loading pauses do not count"); memset(&g, 0, sizeof(g)); for (int i = 0; i < 20; i++) { t += 2500; sound_gap(&g, t, 33); s |= sound_gap(&g, t += 40, 33); } ok(!s, "nor do rare ones");
      ok(sound_slower(25) == 33 && sound_slower(33) == 0 && sound_slower(0) == 0, "one step slower"); }
    printf(bad ? "test_sound: %d FAILED\n" : "test_sound: all OK\n", bad); return bad != 0;
}
