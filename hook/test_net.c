/* SPDX-License-Identifier: MIT */
/* Lockstep stand-in for one PC: a fake battle (input log with round/GameTime) and a FetchPlayerInput with the game's
 * exact prologue whose "controller" value is set per frame by this host. Loads sc6hook.dll from this exe's folder in
 * netplay mode and records what the game would be fed for each player on each frame.
 *
 * Usage: test_net.exe <dir> <side 1|2> <bridge port> <delay> <frames> <round_change_at> [intro_frames] [first_intro_gt]
 *   The battle starts in round 9 (intros) at GameTime first_intro_gt (a PC that notices the battle late),
 *   then round 0 from GameTime 0, then round 1 at round_change_at (counted from round 0 start).
 * Output: <dir>/used.txt   lines "round gt out0 out1"  (out0 = player index 0, out1 = player index 1)
 */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

typedef uint8_t (*FetchFn)(void *src, int idx, uint32_t *out);
static volatile uint32_t g_pad;   /* this PC's controller value for the current frame */

static void write_file(const char *path, const char *text) {
    FILE *f = fopen(path, "w"); if (f) { fputs(text, f); fclose(f); }
}

int main(int argc, char **argv) {
    int intro = argc > 7 ? atoi(argv[7]) : 0, first_gt = argc > 8 ? atoi(argv[8]) : 0;
    if (argc < 7) { printf("usage: test_net dir side port delay frames round_change_at\n"); return 2; }
    const char *dir = argv[1];
    int side = atoi(argv[2]), port = atoi(argv[3]), delay = atoi(argv[4]), frames = atoi(argv[5]), change = atoi(argv[6]);
    char path[MAX_PATH], text[256];

    /* fetch function: same 15-byte prologue as the game, body returns *(&g_pad) */
    uint8_t *fn = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    uint8_t code[] = {
        0x48, 0x89, 0x5C, 0x24, 0x08, 0x48, 0x89, 0x74, 0x24, 0x10, 0x57, 0x48, 0x83, 0xEC, 0x20,   /* prologue */
        0x48, 0xB8, 0, 0, 0, 0, 0, 0, 0, 0,                                                         /* mov rax, &g_pad */
        0x8B, 0x00,                                                                                 /* mov eax, [rax] */
        0x41, 0x89, 0x00,                                                                           /* mov [r8], eax */
        0xB0, 0x00,                                                                                 /* mov al, 0: like the game, the caller must not depend on the return value */
        0x48, 0x83, 0xC4, 0x20, 0x5F, 0x48, 0x8B, 0x5C, 0x24, 0x08, 0x48, 0x8B, 0x74, 0x24, 0x10, 0xC3
    };
    uint64_t padaddr = (uint64_t)(uintptr_t)&g_pad;
    memcpy(code + 17, &padaddr, 8);
    memcpy(fn, code, sizeof(code));
    FetchFn call = (FetchFn)fn;

    /* fake input log: round @+0x3A0, GameTime @+0x3A4 */
    uint8_t *il = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    volatile int32_t *round = (volatile int32_t *)(il + 0x3A0), *gt = (volatile int32_t *)(il + 0x3A4);

    sprintf(path, "%s/sc6hook_cfg.txt", dir); sprintf(text, "target=%llx\n", (unsigned long long)(uintptr_t)fn); write_file(path, text);
    sprintf(path, "%s/sc6hook_battle.txt", dir); sprintf(text, "inputlog=%llx\n", (unsigned long long)(uintptr_t)il); write_file(path, text);
    sprintf(path, "%s/sc6hook_ctl.txt", dir);
    sprintf(text, "mode=netplay side=%d delay=%d bridge=%d timeout=3000 trace=1\n", side, delay, port); write_file(path, text);
    sprintf(path, "%s/sc6hook.dll", dir);
    if (!LoadLibraryA(path)) { printf("LoadLibrary failed %lu\n", GetLastError()); return 1; }
    Sleep(1500);   /* let the DLL install, read the control + battle files and say hello to the relay */
    sprintf(path, "%s/used.txt", dir);
    FILE *out = fopen(path, "w");

    /* pre-fight intros: round 9, starting at first_gt (this PC noticed the battle late) */
    *round = 9;
    for (int32_t ig = first_gt; ig < intro; ig++) {
        *gt = ig;
        g_pad = ((uint32_t)side << 12) | 0xFFF;          /* someone mashing buttons during the intro */
        uint32_t o0 = 0, o1 = 0;
        call(NULL, 0, &o0);
        call(NULL, 1, &o1);
        fprintf(out, "9 %d %04x %04x\n", ig, o0 & 0xFFFF, o1 & 0xFFFF);
        Sleep(4);
    }
    *round = 0;
    int32_t t = 0;
    for (int i = 0; i < frames; i++) {
        if (i == change) { *round = 1; t = 0; }        /* round change: GameTime restarts */
        *gt = t;
        g_pad = ((uint32_t)side << 12) | (uint32_t)(t & 0x3FF);   /* distinct per PC and per frame */
        uint32_t o0 = 0, o1 = 0;
        call(NULL, 0, &o0);
        call(NULL, 1, &o1);
        fprintf(out, "%d %d %04x %04x\n", *round, t, o0 & 0xFFFF, o1 & 0xFFFF);
        t++;
        Sleep(4);
    }
    fclose(out);
    Sleep(600);    /* let the DLL write its last stats */
    printf("side %d done: %d frames\n", side, frames);
    return 0;
}
