/* SPDX-License-Identifier: MIT */
/* test_sound.c - tests for sound.inc.c (Options > Sound): the settings line, the ear profile maths, distance echoes, groups, levels, delay steps. */
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <math.h>
#include <stdarg.h>
#include <wchar.h>
static wchar_t g_dir[MAX_PATH]; static int logs; static void hlog(const char *f, ...) { (void)f; logs++; }
static void abs_jmp(uint8_t *at, const void *to) { at[0] = 0xFF; at[1] = 0x25; *(uint32_t *)(at + 2) = 0; *(uint64_t *)(at + 6) = (uint64_t)to; }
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
/* a stand-in for the game: its image, its mix routine (adds input x matrix x level x next gain to a stereo bus) */
static uint8_t *img; static float bus[2][SOUND_BLOCK]; static int mixes; static float heard[2];
static void game_mix(uint8_t *r, void *mx, uint32_t ch, uint32_t n, float **p) { (void)mx; const float *m = (const float *)(r + 0x150); float g = *(float *)(r + 0x254) * *(float *)(r + 0x28); mixes++;
    for (uint32_t c = 0; c < ch; c++) for (int o = 0; o < 2; o++) { heard[o] = m[c * 8 + o]; for (uint32_t i = 0; i < n; i++) bus[o][i] += p[c][i] * m[c * 8 + o] * g; }
    if (*(r + 0x258)) { memcpy(r + 0x50, r + 0x150, 0x100); *(float *)(r + 0x250) = *(float *)(r + 0x254); *(float *)(r + 8) = *(float *)(r + 0x28); r[0x258] = 0; } }
static void router(uint8_t *r, int b, float l, float ri) { memset(r, 0, 0x260); memset(r, 0xFF, 8); r[0] = (uint8_t)b; for (int k = 0; k < 2; k++) { float *m = (float *)(r + (k ? 0x150 : 0x50)); m[0] = l; m[1] = ri; } *(float *)(r + 8) = *(float *)(r + 0x28) = *(float *)(r + 0x250) = *(float *)(r + 0x254) = 1; }
static void put(const wchar_t *n, const void *d, size_t l) { wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, n); FILE *f = _wfopen(p, L"wb"); fwrite(d, 1, l, f); fclose(f); }
static void line(const char *t) { put(L"sc6hook_sound.txt", t, strlen(t)); }
static int state_is(const char *want) { char b[80] = { 0 }; wchar_t p[MAX_PATH]; swprintf(p, MAX_PATH, L"%ls\\sc6hook_soundstate.txt", g_dir); FILE *f = _wfopen(p, L"rb"); if (!f) return !*want; fread(b, 1, 79, f); fclose(f); if (strcmp(b, want)) printf("  state: %s", b); return !strcmp(b, want); }
static void block(uint8_t *r, float v) { float a[SOUND_BLOCK], *p[8] = { a }; for (int i = 0; i < SOUND_BLOCK; i++) a[i] = v * sinf(i * 0.05f); memset(bus, 0, sizeof(bus)); mixes = 0; sound_route(r, NULL, 1, SOUND_BLOCK, p); }
static double energy(int o) { double e = 0; for (int i = 0; i < SOUND_BLOCK; i++) e += bus[o][i] * bus[o][i]; return e; }
static void game_tests(void) {
    GetTempPathW(MAX_PATH, g_dir); wcscat(g_dir, L"conventus-sound-test"); CreateDirectoryW(g_dir, NULL); { wchar_t p[MAX_PATH]; static const wchar_t *const F[3] = { L"sc6hook_sound.txt", L"sc6hook_ears.mhr", L"sc6hook_soundstate.txt" }; for (int i = 0; i < 3; i++) { swprintf(p, MAX_PATH, L"%ls\\%ls", g_dir, F[i]); DeleteFileW(p); } }
    size_t sz = 0x4450000; img = VirtualAlloc(NULL, sz, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE); static uint8_t mixer[0x500], *rack[1] = { mixer }, **racks[1] = { rack }; *(int *)(mixer + 0x488) = 48000;
    for (int i = 0; i < 4; i++) memcpy(img + SOUND_CODE[i].at, SOUND_CODE[i].b, SOUND_CODE[i].n);
    *(void **)(img + 0x4443230) = racks; *(uint16_t *)(img + 0x4438272) = 2; uint8_t r[0x260];
    sound_poll_at(img); ok(state_is(""), "no file: nothing at all"); line("delay=0 hrtf=0 spread=100 distance=30 music=100 effects=100 voices=100 announcer=100 profile=0\n");
    sound_poll_at(img); ok(state_is("state=off delay=67 slower=0\n") && !memcmp(img + SOUND_CODE[0].at, SOUND_CODE[0].b, 5) && !*(int64_t *)(img + 0x4438268) && !*(int *)(img + 0x4438264), "defaults change nothing in the game");

    img[SOUND_CODE[2].at + 1] ^= 1; line("delay=33 music=50\n"); sound_poll_at(img); ok(state_is("state=unsupported delay=67 slower=0\n") && !memcmp(img + SOUND_CODE[0].at, SOUND_CODE[0].b, 5) && !*(int64_t *)(img + 0x4438268), "another game version: hands off");
    img[SOUND_CODE[2].at + 1] ^= 1; sound_forget_check();
    *(void **)(img + 0x4443230) = NULL; line("delay=33 music=55\n"); sound_poll_at(img); ok(!memcmp(img + SOUND_CODE[0].at, SOUND_CODE[0].b, 5), "the game's sound has not started: wait"); *(void **)(img + 0x4443230) = racks;
    sound_poll_at(img); ok(state_is("state=ok delay=33 slower=0\n") && img[SOUND_CODE[0].at] == 0xE8 && memcmp(img + SOUND_CODE[0].at, SOUND_CODE[0].b, 5), "then it goes in");
    { uint8_t *t = img + SOUND_CODE[0].at + 5 + *(int32_t *)(img + SOUND_CODE[0].at + 1); ok(t[0] == 0xFF && t[1] == 0x25 && *(void **)(t + 6) == (void *)sound_route, "the call leads to us"); ok(snd_route0 == (SoundRoute)(img + 0xA6ABC), "and on to the game"); }
    ok(*(int64_t *)(img + 0x4438268) == 333333 && *(int *)(img + 0x4438264) == 1, "33 ms, and the game is told to reopen"); *(int *)(img + 0x4438264) = 0; sound_poll_at(img); ok(!*(int *)(img + 0x4438264), "once");
    snd_route0 = game_mix;

    router(r, 0, .5f, .5f); block(r, 1); ok(mixes == 1 && fabs(energy(0) - 32) < 1.5, "menu sounds pass untouched");
    double full = energy(0); router(r, 1, .5f, .5f); for (int i = 0; i < 3; i++) block(r, 1); ok(fabs(energy(0) / full - .55 * .55) < .01, "music at 55 %"); ok(*(float *)(r + 0x254) == 1 && *(float *)(r + 0x250) == 1, "the game's own volumes stay");
    router(r, 3, .5f, .5f); block(r, 1); ok(fabs(energy(0) / full - 1) < .001, "effects stay at 100 %");
    r[0x258] = 1; *(float *)(r + 0x254) = .25f; line("delay=33 effects=50\n"); sound_poll_at(img); block(r, 1); ok(!r[0x258] && *(float *)(r + 0x250) == .25f, "the game's own volume change is carried through"); ok(fabs(energy(0) / full - .125 * .125) < .002, "with ours on top");

    put(L"sc6hook_ears.mhr", file, len); line("delay=33 hrtf=1 distance=0 profile=1015\n"); sound_poll_at(img); ok(state_is("state=ok delay=33 slower=0\n"), "3D on");
    router(r, 8, .3f, .6f); for (int i = 0; i < 40; i++) block(r, 1); ok(energy(1) > 1.5 * energy(0), "a voice on the right is louder in the right ear"); router(r, 8, .6f, .3f); for (int i = 0; i < 40; i++) block(r, 1); ok(energy(0) > 1.5 * energy(1), "and on the left, in the left");
    router(r, 12, .3f, .6f); block(r, 1); ok(fabs(energy(1) / energy(0) - 4) < .01, "the announcer is not placed"); router(r, 1, .3f, .6f); block(r, 1); ok(fabs(energy(1) / energy(0) - 4) < .01, "nor is music");
    { float a[SOUND_BLOCK] = { 0 }, *p[8] = { a, a }; a[5] = 1; router(r, 3, 1, 0); ((float *)(r + 0x150))[9] = 1; memset(bus, 0, sizeof(bus)); mixes = 0; sound_route(r, NULL, 2, SOUND_BLOCK, p); ok(mixes == 1 && bus[0][5] == 1 && bus[1][5] == 1, "stereo sounds are not placed"); }

    *(uint16_t *)(img + 0x4438272) = 8; sound_poll_at(img); ok(state_is("state=surround delay=33 slower=0\n"), "surround output is reported"); router(r, 8, .3f, .6f); for (int i = 0; i < 3; i++) block(r, 1); ok(fabs(energy(1) / energy(0) - 4) < .01, "and 3D is off"); *(uint16_t *)(img + 0x4438272) = 2; sound_poll_at(img); ok(state_is("state=ok delay=33 slower=0\n"), "stereo again: 3D again");
    put(L"sc6hook_ears.mhr", "rubbish", 7); line("delay=33 hrtf=1 distance=0 profile=1002\n"); sound_poll_at(img); ok(state_is("state=noprofile delay=33 slower=0\n"), "a damaged profile is reported"); router(r, 8, .3f, .6f); for (int i = 0; i < 3; i++) block(r, 1); ok(fabs(energy(1) / energy(0) - 4) < .01, "and 3D is off");

    line("delay=25 music=50\n"); sound_poll_at(img); ok(*(int64_t *)(img + 0x4438268) == 250000, "25 ms"); InterlockedExchange(&snd_empty, 1); sound_poll_at(img); ok(state_is("state=ok delay=33 slower=1\n") && *(int64_t *)(img + 0x4438268) == 333333, "crackling: one step slower"); sound_poll_at(img); ok(*(int64_t *)(img + 0x4438268) == 333333, "and it stays there");
    InterlockedExchange(&snd_empty, 1); sound_poll_at(img); ok(state_is("state=ok delay=67 slower=1\n") && *(int64_t *)(img + 0x4438268) == 0, "again: the game's own"); line("delay=25 music=55\n"); sound_poll_at(img); ok(state_is("state=ok delay=67 slower=1\n"), "another setting does not bring the crackling back");
    line("delay=33 music=55\n"); sound_poll_at(img); ok(state_is("state=ok delay=33 slower=0\n"), "a new choice of delay does start over");
    line("delay=0 hrtf=0 spread=100 distance=30 music=100 effects=100 voices=100 announcer=100 profile=0\n"); *(int *)(img + 0x4438264) = 0; sound_poll_at(img); ok(state_is("state=off delay=67 slower=0\n") && !*(int64_t *)(img + 0x4438268) && *(int *)(img + 0x4438264) == 1, "back to the defaults"); router(r, 8, .3f, .6f); block(r, 1); block(r, 1); block(r, 1); ok(mixes == 1 && fabs(energy(1) / energy(0) - 4) < .001, "and every sound passes as it is");
}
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
    game_tests();
    printf(bad ? "test_sound: %d FAILED\n" : "test_sound: all OK\n", bad); return bad != 0;
}
