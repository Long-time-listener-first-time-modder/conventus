/* SPDX-License-Identifier: MIT */
/* test_netoff.exe - while the character creator is open the game reaches this PC only (netoff.inc.c); no game needed, nothing leaves the PC. */
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#pragma comment(lib, "ws2_32.lib")
static void hlog(const char *fmt, ...) { (void)fmt; }
#include "netoff.inc.c"
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)
int main(void) {
    WSADATA w; WSAStartup(0x202, &w);
    CHECK(net_patch((uint8_t *)GetModuleHandleW(NULL)) >= 4);           /* this program's own imports stand in for the game's */
    struct sockaddr_in a = { 0 }, away = { 0 }; int n = sizeof a;
    a.sin_family = away.sin_family = AF_INET; a.sin_addr.s_addr = htonl(0x7f000001); away.sin_addr.s_addr = htonl(0xC0000201); away.sin_port = htons(9);   /* 192.0.2.1: reserved for documentation */
    SOCKET l = socket(AF_INET, SOCK_STREAM, 0), c = socket(AF_INET, SOCK_STREAM, 0), x = socket(AF_INET, SOCK_STREAM, 0);
    CHECK(!bind(l, (struct sockaddr *)&a, sizeof a) && !listen(l, 1) && !getsockname(l, (struct sockaddr *)&a, &n));
    struct addrinfo *r = NULL;
    g_net_off = (LONG64)(GetTickCount64() + 60000);                     /* the creator is open */
    CHECK(connect(x, (struct sockaddr *)&away, sizeof away) == SOCKET_ERROR && WSAGetLastError() == WSAENETUNREACH);
    CHECK(getaddrinfo("example.invalid", "443", NULL, &r) == WSAHOST_NOT_FOUND && !r && gethostbyname("example.invalid") == NULL);
    CHECK(g_net_refused == 3);
    CHECK(!connect(c, (struct sockaddr *)&a, sizeof a) && send(c, "x", 1, 0) == 1);   /* this PC stays reachable */
    CHECK(!getaddrinfo("127.0.0.1", "80", NULL, &r) && r); freeaddrinfo(r);
    CHECK(g_net_refused == 3);
    g_net_off = 0;                                                      /* closed: as if nothing had been patched */
    CHECK(!net_off() && send(c, "x", 1, 0) == 1 && !getaddrinfo("127.0.0.1", "80", NULL, &r) && r);
    printf("test_netoff OK\n");
    return 0;
}
