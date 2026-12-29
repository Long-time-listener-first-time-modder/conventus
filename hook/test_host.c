/* SPDX-License-Identifier: MIT */
/* Stand-in for the game: a function with SOULCALIBUR VI's exact FetchPlayerInput prologue, hooked by sc6hook.dll. */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>

typedef uint8_t (*FetchFn)(void *src, int idx, uint32_t *out);

static const uint8_t FN[] = {
    0x48, 0x89, 0x5C, 0x24, 0x08,             /* mov [rsp+8], rbx            (prologue, as in the game) */
    0x48, 0x89, 0x74, 0x24, 0x10,             /* mov [rsp+10h], rsi */
    0x57,                                     /* push rdi */
    0x48, 0x83, 0xEC, 0x20,                   /* sub rsp, 20h */
    0x41, 0xC7, 0x00, 0x34, 0x12, 0x00, 0x00, /* mov dword [r8], 1234h       (body: "controller says 0x1234") */
    0xB0, 0x01,                               /* mov al, 1 */
    0x48, 0x83, 0xC4, 0x20,                   /* add rsp, 20h */
    0x5F,                                     /* pop rdi */
    0x48, 0x8B, 0x5C, 0x24, 0x08,             /* mov rbx, [rsp+8] */
    0x48, 0x8B, 0x74, 0x24, 0x10,             /* mov rsi, [rsp+10h] */
    0xC3                                      /* ret */
};

static void write_file(const char *path, const char *text) {
    FILE *f = fopen(path, "w"); if (f) { fputs(text, f); fclose(f); }
}

int main(int argc, char **argv) {
    const char *dir = argc > 1 ? argv[1] : ".";
    char path[MAX_PATH];
    uint8_t *fn = VirtualAlloc(NULL, 4096, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
    memcpy(fn, FN, sizeof(FN));
    FetchFn call = (FetchFn)fn;

    sprintf(path, "%s/sc6hook_cfg.txt", dir);
    char cfg[64]; sprintf(cfg, "target=%llx\n", (unsigned long long)(uintptr_t)fn); write_file(path, cfg);
    sprintf(path, "%s/sc6hook_ctl.txt", dir); write_file(path, "mode=off\n");
    char ctl[MAX_PATH]; strcpy(ctl, path);

    sprintf(path, "%s/sc6hook.dll", dir);
    if (!LoadLibraryA(path)) { printf("LoadLibrary failed %lu\n", GetLastError()); return 1; }

    uint32_t counts[2][4] = {{0}}; /* [player][0=0x1234, 1=0x8, 2=0x400, 3=other] */
    ULONGLONG t0 = GetTickCount64();
    int phase = 0; long long n = 0;
    while (GetTickCount64() - t0 < 9000) {
        ULONGLONG t = GetTickCount64() - t0;
        if (phase == 0 && t > 1500) { write_file(ctl, "mode=test player=1 pattern=8:1,400:1\n"); phase = 1; }
        if (phase == 1 && t > 6000) { write_file(ctl, "mode=unhook\n"); phase = 2; }
        for (int idx = 0; idx < 2; idx++) {
            uint32_t out = 0;
            uint8_t r = call(NULL, idx, &out);
            int k = out == 0x1234 ? 0 : out == 0x8 ? 1 : out == 0x400 ? 2 : 3;
            if (r) counts[idx][k]++;
            n++;
        }
    }
    printf("calls %lld  bytes now: %02x %02x %02x (original prologue starts 48 89 5c)\n", n, fn[0], fn[1], fn[2]);
    for (int idx = 0; idx < 2; idx++)
        printf("player %d: 0x1234=%u 0x8=%u 0x400=%u other=%u\n", idx, counts[idx][0], counts[idx][1], counts[idx][2], counts[idx][3]);
    return 0;
}
