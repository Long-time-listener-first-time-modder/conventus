/* SPDX-License-Identifier: MIT */
/* test_ggpo_bind.exe - a GGPO session whose UDP port is taken must fail to start (not run deaf for 30-150 s),
 * and must not share a port another program holds (SO_REUSEADDR let it). Its socket listens on loopback only:
 * the bridge on this PC is its only peer. Prints PASS or FAIL; exit code 0 = pass. */
#define _CRT_SECURE_NO_WARNINGS
#define _WINSOCK_DEPRECATED_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include "ggpo/ggponet.h"
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "winmm.lib")

void sc6_ggpo_assert(const char *msg) { (void)msg; }

static bool __cdecl h_begin(const char *g) { (void)g; return true; }
static bool __cdecl h_save(unsigned char **buf, int *len, int *cs, int frame) { (void)frame; *buf = malloc(4); *len = 4; *cs = 0; return true; }
static bool __cdecl h_load(unsigned char *buf, int len) { (void)buf; (void)len; return true; }
static bool __cdecl h_log(char *f, unsigned char *b, int l) { (void)f; (void)b; (void)l; return true; }
static void __cdecl h_free(void *b) { free(b); }
static bool __cdecl h_adv(int flags) { (void)flags; return true; }
static bool __cdecl h_event(GGPOEvent *e) { (void)e; return true; }

int main(void) {
    WSADATA wd; WSAStartup(MAKEWORD(2, 2), &wd);
    GGPOSessionCallbacks cb = { h_begin, h_save, h_load, h_log, h_free, h_adv, h_event };
    /* a stale session (or another program) holds the port on loopback, no special options */
    SOCKET hold = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in a; memset(&a, 0, sizeof(a)); a.sin_family = AF_INET; a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(hold, (struct sockaddr *)&a, sizeof(a)) != 0) { printf("FAIL: setup\n"); return 1; }
    int alen = sizeof(a); getsockname(hold, (struct sockaddr *)&a, &alen);
    unsigned short taken = ntohs(a.sin_port);
    GGPOSession *s = NULL;
    GGPOErrorCode e = ggpo_start_session(&s, &cb, "sc6", 2, 2, taken);
    if (GGPO_SUCCEEDED(e)) { printf("FAIL: the session started on port %u, which another socket holds\n", taken); return 1; }
    /* a free port still works, and only on loopback */
    closesocket(hold);
    e = ggpo_start_session(&s, &cb, "sc6", 2, 2, taken);
    if (!GGPO_SUCCEEDED(e) || !s) { printf("FAIL: no session on a free port (%d)\n", (int)e); return 1; }
    SOCKET probe = socket(AF_INET, SOCK_DGRAM, 0);
    struct sockaddr_in lan; memset(&lan, 0, sizeof(lan)); lan.sin_family = AF_INET; lan.sin_port = htons(taken);
    lan.sin_addr.s_addr = inet_addr("127.0.0.2");                    /* another address on this PC */
    int other = bind(probe, (struct sockaddr *)&lan, sizeof(lan)) == 0;   /* free there = GGPO is on 127.0.0.1 only */
    closesocket(probe);
    ggpo_close_session(s);
    if (!other) { printf("FAIL: GGPO listens on every interface (port %u)\n", taken); return 1; }
    printf("PASS\n");
    return 0;
}
