/* SPDX-License-Identifier: MIT */
/* test_ggpo_hostile.exe - the opponent controls every GGPO datagram the bridge relays to our session. Hostile Input
 * packets (huge start frame, bit count past the datagram, button numbers past the input, oversized input size) must be
 * dropped: no hang, no crash, and the session keeps answering. Prints PASS or FAIL; exit code 0 = pass. */
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdbool.h>
#include "ggpo/ggponet.h"
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "winmm.lib")

void sc6_ggpo_assert(const char *msg) { (void)msg; }

static GGPOSession *g_s;
static bool __cdecl h_begin(const char *g) { (void)g; return true; }
static bool __cdecl h_save(unsigned char **buf, int *len, int *cs, int frame) { *buf = malloc(4); memcpy(*buf, &frame, 4); *len = 4; *cs = 0; return true; }
static bool __cdecl h_load(unsigned char *buf, int len) { (void)buf; (void)len; return true; }
static bool __cdecl h_log(char *f, unsigned char *b, int l) { (void)f; (void)b; (void)l; return true; }
static void __cdecl h_free(void *b) { free(b); }
static bool __cdecl h_adv(int flags) { (void)flags; return true; }
static bool __cdecl h_event(GGPOEvent *e) { (void)e; return true; }

#pragma pack(push, 1)
typedef struct {
    uint16_t magic, seq; uint8_t type;
    uint32_t status[4]; uint32_t start_frame; uint32_t ack; uint16_t num_bits; uint8_t input_size; uint8_t bits[64];
} InputPkt;
#pragma pack(pop)

static SOCKET g_raw;
static struct sockaddr_in g_to;
static uint16_t g_seq;
static void send_input(uint32_t start, uint16_t num_bits, uint8_t input_size, const uint8_t *bits, int nbytes, int len_cut) {
    InputPkt p; memset(&p, 0, sizeof(p));
    p.seq = ++g_seq; p.type = 3; p.start_frame = start; p.num_bits = num_bits; p.input_size = input_size;
    memcpy(p.bits, bits, nbytes);
    int len = (int)((char *)p.bits - (char *)&p) + nbytes - len_cut;
    sendto(g_raw, (const char *)&p, len, 0, (struct sockaddr *)&g_to, sizeof(g_to));
}

static volatile LONG g_done;
static DWORD WINAPI attack(void *arg) {
    (void)arg;
    /* 1: a first packet claiming frame 0x7FFFFFF0 (the queue would pad two billion frames) */
    uint8_t zero[8] = { 0 };
    send_input(0x7FFFFFF0u, 8, 2, zero, 1, 0);
    /* 2: 65535 bits announced, 1 byte sent */
    send_input(0, 65535, 2, zero, 1, 0);
    /* 3: button 255 set (GameInput holds 18 bytes = 144 buttons; a 2-byte input has 16) */
    uint8_t b3[4] = { 0xFF, 0x03, 0x00, 0x00 };   /* bit0=1 more, bit1=1 on, bits 2..9 = 255, bit 10 = 0: end of frame */
    send_input(0, 32, 2, b3, 4, 0);
    /* 4: input size 255 */
    send_input(0, 8, 255, zero, 1, 0);
    /* 5: shorter than its own header */
    send_input(0, 8, 2, zero, 1, 6);
    for (int i = 0; i < 40; i++) { ggpo_idle(g_s, 0); Sleep(10); }
    InterlockedExchange(&g_done, 1);
    return 0;
}

int main(void) {
    WSADATA w; WSAStartup(MAKEWORD(2, 2), &w);
    g_raw = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    struct sockaddr_in me; memset(&me, 0, sizeof(me)); me.sin_family = AF_INET; me.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    bind(g_raw, (struct sockaddr *)&me, sizeof(me));
    int ml = sizeof(me); getsockname(g_raw, (struct sockaddr *)&me, &ml);
    unsigned short gport = 47600 + (unsigned short)(GetTickCount() % 300);
    GGPOSessionCallbacks cb = { h_begin, h_save, h_load, h_log, h_free, h_adv, h_event };
    if (!GGPO_SUCCEEDED(ggpo_start_session(&g_s, &cb, "sc6", 2, (int)sizeof(uint16_t), gport))) { printf("FAIL: no session\n"); return 1; }
    GGPOPlayer a; memset(&a, 0, sizeof(a)); a.size = sizeof(a); a.type = GGPO_PLAYERTYPE_LOCAL; a.player_num = 1;
    GGPOPlayer b; memset(&b, 0, sizeof(b)); b.size = sizeof(b); b.type = GGPO_PLAYERTYPE_REMOTE; b.player_num = 2;
    strcpy(b.u.remote.ip_address, "127.0.0.1"); b.u.remote.port = ntohs(me.sin_port);
    GGPOPlayerHandle hl, hr;
    ggpo_add_player(g_s, &a, &hl); ggpo_add_player(g_s, &b, &hr);
    memset(&g_to, 0, sizeof(g_to)); g_to.sin_family = AF_INET; g_to.sin_addr.s_addr = htonl(INADDR_LOOPBACK); g_to.sin_port = htons(gport);
    HANDLE t = CreateThread(NULL, 0, attack, NULL, 0, NULL);
    if (WaitForSingleObject(t, 5000) != WAIT_OBJECT_0 || !g_done) { printf("FAIL: the session hung on hostile input packets\n"); fflush(stdout); ExitProcess(1); }
    /* still alive: it keeps sending its sync requests to the remote */
    char buf[2048]; DWORD tmo = 2000; setsockopt(g_raw, SOL_SOCKET, SO_RCVTIMEO, (const char *)&tmo, sizeof(tmo));
    int got = 0;
    for (int i = 0; i < 50 && got <= 0; i++) { ggpo_idle(g_s, 0); got = recv(g_raw, buf, sizeof(buf), 0); }
    if (got <= 0) { printf("FAIL: the session stopped talking after hostile packets\n"); return 1; }
    printf("PASS\n");
    return 0;
}
