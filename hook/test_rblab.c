/* SPDX-License-Identifier: MIT */
/* Stand-in for the rollback lab: a toy battle with the game's shapes (input log round/GameTime, FetchPlayerInput with
 * the game's prologue, a one-frame input pipeline: the step in frame g uses the input fetched in frame g-1) plus fake
 * BattleSerialize / BattleDeserialize (memcpy of the toy state into the stream's buffer at +0x18, wpos at +0x08).
 *
 * Usage: test_rblab.exe <dir> <frames> <det|nondet> <rbdet K> <reps>
 *   nondet: the toy sim mixes in a value that does not come from the saved state (like an unsaved global), so the
 *   lab must report DIVERGED.
 */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef uint8_t (*FetchFn)(void *src, int idx, uint32_t *out);
static volatile uint32_t g_pad;

typedef struct { int32_t x[2], hp[2], vel[2]; uint32_t rng, steps; uint32_t hist[64]; } Toy;
static Toy g_toy;
static int g_nondet;
static uint32_t g_outside;      /* state NOT included in the serializer (nondet mode only) */

typedef struct { void *vt; uint64_t wpos; uint64_t rpos; uint8_t buf[0x28000]; } Stream;
static void fake_ser(Stream *s) { memcpy(s->buf, &g_toy, sizeof(g_toy)); s->wpos = sizeof(g_toy); }
static void fake_deser(Stream *s) { memcpy(&g_toy, s->buf, sizeof(g_toy)); s->rpos = sizeof(g_toy); }

static void step(uint32_t in0, uint32_t in1) {
    uint32_t in[2] = { in0, in1 };
    for (int p = 0; p < 2; p++) {
        if (in[p] & 0x400) g_toy.vel[p] += 1;
        if (in[p] & 0x800) g_toy.vel[p] -= 1;
        if (in[p] & 0x7) { g_toy.rng = g_toy.rng * 1103515245u + 12345u; g_toy.hp[1 - p] -= (int32_t)(g_toy.rng >> 28); }
        g_toy.x[p] += g_toy.vel[p];
        g_toy.vel[p] = g_toy.vel[p] * 7 / 8;
    }
    if (g_nondet) { g_outside = g_outside * 69069u + 1u; g_toy.x[0] += (int32_t)(g_outside >> 31); }
    g_toy.hist[g_toy.steps % 64] = in0 ^ (in1 << 16);
    g_toy.steps++;
}

static void write_file(const char *path, const char *text) {
    FILE *f = fopen(path, "w"); if (f) { fputs(text, f); fclose(f); }
}

int main(int argc, char **argv) {
    if (argc < 6) { printf("usage: test_rblab dir frames det|nondet K reps\n"); return 2; }
    const char *dir = argv[1];
    int frames = atoi(argv[2]); g_nondet = !strcmp(argv[3], "nondet");
    int k = atoi(argv[4]), reps = atoi(argv[5]);
    char path[MAX_PATH], text[512];

    uint8_t *fn = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    uint8_t code[] = {
        0x48, 0x89, 0x5C, 0x24, 0x08, 0x48, 0x89, 0x74, 0x24, 0x10, 0x57, 0x48, 0x83, 0xEC, 0x20,
        0x48, 0xB8, 0, 0, 0, 0, 0, 0, 0, 0, 0x8B, 0x00, 0x41, 0x89, 0x00, 0xB0, 0x00,
        0x48, 0x83, 0xC4, 0x20, 0x5F, 0x48, 0x8B, 0x5C, 0x24, 0x08, 0x48, 0x8B, 0x74, 0x24, 0x10, 0xC3
    };
    uint64_t padaddr = (uint64_t)(uintptr_t)&g_pad;
    memcpy(code + 17, &padaddr, 8);
    memcpy(fn, code, sizeof(code));
    FetchFn call = (FetchFn)fn;

    uint8_t *il = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    volatile int32_t *round = (volatile int32_t *)(il + 0x3A0), *gt = (volatile int32_t *)(il + 0x3A4);

    sprintf(path, "%s/sc6hook_cfg.txt", dir);
    sprintf(text, "target=%llx\nrb_ser=%llx\nrb_deser=%llx\n", (unsigned long long)(uintptr_t)fn,
            (unsigned long long)(uintptr_t)fake_ser, (unsigned long long)(uintptr_t)fake_deser);
    write_file(path, text);
    sprintf(path, "%s/sc6hook_battle.txt", dir); sprintf(text, "inputlog=%llx\n", (unsigned long long)(uintptr_t)il); write_file(path, text);
    sprintf(path, "%s/sc6hook_ctl.txt", dir); sprintf(text, "mode=rblab rbdet=%d rbreps=%d\n", k, reps); write_file(path, text);
    sprintf(path, "%s/sc6hook.dll", dir);
    if (!LoadLibraryA(path)) { printf("LoadLibrary failed %lu\n", GetLastError()); return 1; }
    Sleep(1200);

    g_toy.hp[0] = g_toy.hp[1] = 100000; g_toy.rng = 1;
    uint32_t prev0 = 0, prev1 = 0;
    *round = 9;
    for (int i = 0; i < 60; i++) { *gt = i; uint32_t a = 0, b = 0; call(NULL, 0, &a); call(NULL, 1, &b); }
    *round = 0;
    for (int t = 0; t < frames; t++) {
        *gt = t;
        g_pad = 0x1234;                     /* a human pressing things: the lab must override it */
        uint32_t o0 = 0, o1 = 0;
        call(NULL, 0, &o0);
        call(NULL, 1, &o1);
        step(prev0, prev1);                 /* one-frame pipeline, as in the game */
        prev0 = o0 & 0xFFFF; prev1 = o1 & 0xFFFF;
        if ((t & 63) == 0) Sleep(1);
    }
    Sleep(800);
    printf("done: %d frames, toy steps %u\n", frames, g_toy.steps);
    return 0;
}
