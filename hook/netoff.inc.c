/* SPDX-License-Identifier: MIT */
/* Character Creation without the game maker's servers: while the creator is open the game's own code reaches no address outside this PC.
 * Its lists and its sharing page then behave as with the servers down, whichever way a player gets there. The mod's script keeps this
 * alive (sc6hook_net_off) for as long as a Creation scene is up. Only the game's own imports: the mod's connections, Steam's and the
 * launcher's are in other modules and stay as they are. */
#include <winsock2.h>
#include <ws2tcpip.h>
static volatile LONG64 g_net_off;                              /* until this tick */
static volatile LONG g_net_refused;
static int net_off(void) { return (ULONGLONG)g_net_off > GetTickCount64(); }
/* an address of this PC */
static int net_local(const struct sockaddr *a, int len) {
    if (!a || len < (int)sizeof(struct sockaddr_in)) return 0;
    if (a->sa_family == AF_INET) return (ntohl(((const struct sockaddr_in *)a)->sin_addr.s_addr) >> 24) == 127;
    if (a->sa_family == AF_INET6 && len >= (int)sizeof(struct sockaddr_in6)) return IN6_IS_ADDR_LOOPBACK(&((const struct sockaddr_in6 *)a)->sin6_addr) != 0;
    return 0;
}
static int net_local_name(const char *n) { return !n || !*n || !_stricmp(n, "localhost") || !strncmp(n, "127.", 4) || !strcmp(n, "::1"); }
static void net_told(const char *what, const char *name) { LONG n = InterlockedIncrement(&g_net_refused); if (n <= 20) hlog("creator offline: %s %s refused", what, name ? name : ""); }

static int (WSAAPI *net_connect_real)(SOCKET, const struct sockaddr *, int);
static int (WSAAPI *net_send_real)(SOCKET, const char *, int, int);
static int (WSAAPI *net_gai_real)(const char *, const char *, const struct addrinfo *, struct addrinfo **);
static struct hostent *(WSAAPI *net_ghbn_real)(const char *);
static BOOL (WINAPI *net_http_real)(void *, const wchar_t *, DWORD, void *, DWORD);
static int WSAAPI net_connect(SOCKET s, const struct sockaddr *a, int len) {
    if (net_off() && !net_local(a, len)) { net_told("connect", NULL); WSASetLastError(WSAENETUNREACH); return SOCKET_ERROR; }
    return net_connect_real(s, a, len);
}
static int WSAAPI net_send(SOCKET s, const char *b, int len, int fl) {     /* a connection from before the creator opened */
    if (net_off()) {
        struct sockaddr_storage p; int n = sizeof p;
        if (!getpeername(s, (struct sockaddr *)&p, &n) && !net_local((struct sockaddr *)&p, n)) { net_told("send", NULL); WSASetLastError(WSAECONNRESET); return SOCKET_ERROR; }
    }
    return net_send_real(s, b, len, fl);
}
static int WSAAPI net_gai(const char *n, const char *svc, const struct addrinfo *h, struct addrinfo **out) {
    if (net_off() && !net_local_name(n)) { net_told("name", n); if (out) *out = NULL; WSASetLastError(WSAHOST_NOT_FOUND); return WSAHOST_NOT_FOUND; }
    return net_gai_real(n, svc, h, out);
}
static struct hostent *WSAAPI net_ghbn(const char *n) {
    if (net_off() && !net_local_name(n)) { net_told("name", n); WSASetLastError(WSAHOST_NOT_FOUND); return NULL; }
    return net_ghbn_real(n);
}
static BOOL WINAPI net_http(void *r, const wchar_t *h, DWORD hl, void *o, DWORD ol) {
    if (net_off()) { net_told("request", NULL); SetLastError(12029); return FALSE; }   /* ERROR_INTERNET_CANNOT_CONNECT */
    return net_http_real(r, h, hl, o, ol);
}

/* in one module's import table: every slot that holds `was` gets `now` */
static int net_swap(uint8_t *base, const char *dll, void *was, void *now) {
    int n = 0;
    if (!was) return 0;
    __try {
        IMAGE_NT_HEADERS64 *nt = (IMAGE_NT_HEADERS64 *)(base + ((IMAGE_DOS_HEADER *)base)->e_lfanew);
        IMAGE_DATA_DIRECTORY dd = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
        for (IMAGE_IMPORT_DESCRIPTOR *d = (IMAGE_IMPORT_DESCRIPTOR *)(base + dd.VirtualAddress); d->Name; d++) {
            if (_stricmp((const char *)(base + d->Name), dll)) continue;
            for (void **f = (void **)(base + d->FirstThunk); *f; f++) {
                DWORD old;
                if (*f != was || !VirtualProtect(f, sizeof(void *), PAGE_READWRITE, &old)) continue;
                InterlockedExchangePointer(f, now); VirtualProtect(f, sizeof(void *), old, &old); n++;
            }
        }
    } __except (EXCEPTION_EXECUTE_HANDLER) { return n; }
    return n;
}
static int net_patch(uint8_t *base) {
    HMODULE ws = GetModuleHandleW(L"ws2_32.dll"), wi = GetModuleHandleW(L"wininet.dll"); int n = 0;
    if (ws) {
        *(void **)&net_connect_real = (void *)GetProcAddress(ws, "connect");
        *(void **)&net_send_real = (void *)GetProcAddress(ws, "send");
        *(void **)&net_gai_real = (void *)GetProcAddress(ws, "getaddrinfo");
        *(void **)&net_ghbn_real = (void *)GetProcAddress(ws, "gethostbyname");
        n += net_swap(base, "ws2_32.dll", (void *)net_connect_real, (void *)net_connect);
        n += net_swap(base, "ws2_32.dll", (void *)net_send_real, (void *)net_send);
        n += net_swap(base, "ws2_32.dll", (void *)net_gai_real, (void *)net_gai);
        n += net_swap(base, "ws2_32.dll", (void *)net_ghbn_real, (void *)net_ghbn);
    }
    if (wi) { *(void **)&net_http_real = (void *)GetProcAddress(wi, "HttpSendRequestW"); n += net_swap(base, "wininet.dll", (void *)net_http_real, (void *)net_http); }
    return n;
}
