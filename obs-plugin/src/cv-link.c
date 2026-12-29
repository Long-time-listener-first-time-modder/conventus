/* SPDX-License-Identifier: MIT */
/* The Conventus OBS plugin's link to the Stream Tech's launcher. See cv-link.h and bridge/src/commentary.js. */
#include "cv-link.h"
#include "cv-json.h"
#include "cv-sha256.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <bcrypt.h>
typedef SOCKET sock_t;
#define BAD_SOCK INVALID_SOCKET
#define sock_close closesocket
typedef CRITICAL_SECTION mutex_t;
#define mlock(m) EnterCriticalSection(m)
#define munlock(m) LeaveCriticalSection(m)
static void sleep_ms(int ms) { Sleep((DWORD)ms); }
#else
#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <pthread.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>
typedef int sock_t;
#define BAD_SOCK (-1)
#define sock_close close
typedef pthread_mutex_t mutex_t;
#define mlock(m) pthread_mutex_lock(m)
#define munlock(m) pthread_mutex_unlock(m)
static void sleep_ms(int ms) { struct timespec t = {ms / 1000, (long)(ms % 1000) * 1000000L}; nanosleep(&t, NULL); }
#endif

enum { T_HELLO = 1, T_CHALLENGE = 2, T_PROVE = 3, T_WELCOME = 4, T_DENY = 5, T_ROSTER = 6, T_PCM = 7, T_STATUS = 8 };
#define FRAME_MAX (64 * 1024)

struct cv_link {
	char host[64];
	int port;
	char name[33];
	cv_callbacks cb;
	mutex_t mu;
	char id[17], secret[65], code[16];   /* guarded by mu */
	volatile int stop;
	volatile enum cv_state state;
	sock_t sock;
#ifdef _WIN32
	HANDLE thread;
#else
	pthread_t thread;
#endif
};

static uint64_t now_ms(void)
{
#ifdef _WIN32
	return GetTickCount64();
#else
	struct timespec t;
	clock_gettime(CLOCK_MONOTONIC, &t);
	return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000;
#endif
}

static int random_hex(char *out, size_t bytes)
{
	uint8_t b[32];
	if (bytes > sizeof b) return -1;
#ifdef _WIN32
	if (BCryptGenRandom(NULL, b, (ULONG)bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return -1;
#else
	FILE *f = fopen("/dev/urandom", "rb");
	if (!f) return -1;
	size_t got = fread(b, 1, bytes, f);
	fclose(f);
	if (got != bytes) return -1;
#endif
	for (size_t i = 0; i < bytes; i++) sprintf(out + 2 * i, "%02x", b[i]);
	return 0;
}

static void set_state(cv_link *l, enum cv_state s)
{
	if (l->state == s) return;
	l->state = s;
	if (l->cb.on_state) l->cb.on_state(l->cb.ud, s);
}

/* ---------- socket I/O ---------- */
static int send_all(sock_t s, const uint8_t *p, size_t n)
{
	while (n) {
		int k = (int)send(s, (const char *)p, (int)(n > 65536 ? 65536 : n), 0);
		if (k <= 0) return -1;
		p += k; n -= (size_t)k;
	}
	return 0;
}

static int send_frame(sock_t s, int type, const void *body, size_t len)
{
	uint8_t head[5];
	uint32_t n = (uint32_t)len + 1;
	head[0] = (uint8_t)n; head[1] = (uint8_t)(n >> 8); head[2] = (uint8_t)(n >> 16); head[3] = (uint8_t)(n >> 24);
	head[4] = (uint8_t)type;
	if (send_all(s, head, 5)) return -1;
	return len ? send_all(s, body, len) : 0;
}

/* Waits up to ms for data; 1 = readable, 0 = timeout, -1 = error. */
static int wait_read(sock_t s, int ms)
{
	fd_set rf;
	struct timeval tv = {ms / 1000, (ms % 1000) * 1000};
	FD_ZERO(&rf);
	FD_SET(s, &rf);
	int r = select((int)s + 1, &rf, NULL, NULL, &tv);
	return r < 0 ? -1 : r > 0;
}

static int recv_all(sock_t s, uint8_t *p, size_t n, volatile int *stop)
{
	while (n) {
		if (*stop) return -1;
		int w = wait_read(s, 200);
		if (w < 0) return -1;
		if (!w) continue;
		int k = (int)recv(s, (char *)p, (int)n, 0);
		if (k <= 0) return -1;
		p += k; n -= (size_t)k;
	}
	return 0;
}

/* One frame: type and a malloc'd body (NUL added); 0 ok, -1 closed. */
static int read_frame(cv_link *l, int *type, uint8_t **body, size_t *len)
{
	uint8_t head[5];
	if (recv_all(l->sock, head, 5, &l->stop)) return -1;
	uint32_t n = (uint32_t)head[0] | (uint32_t)head[1] << 8 | (uint32_t)head[2] << 16 | (uint32_t)head[3] << 24;
	if (n < 1 || n > FRAME_MAX) return -1;
	*type = head[4];
	*len = n - 1;
	*body = malloc(*len + 1);
	if (!*body) return -1;
	if (*len && recv_all(l->sock, *body, *len, &l->stop)) { free(*body); return -1; }
	(*body)[*len] = 0;
	return 0;
}

static sock_t connect_to(const char *host, int port)
{
	struct sockaddr_in a;
	memset(&a, 0, sizeof a);
	a.sin_family = AF_INET;
	a.sin_port = htons((unsigned short)port);
	if (inet_pton(AF_INET, host, &a.sin_addr) != 1) return BAD_SOCK;
	sock_t s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
	if (s == BAD_SOCK) return BAD_SOCK;
	if (connect(s, (struct sockaddr *)&a, sizeof a) != 0) { sock_close(s); return BAD_SOCK; }
	int one = 1;
	setsockopt(s, IPPROTO_TCP, TCP_NODELAY, (const char *)&one, sizeof one);
	return s;
}

/* ---------- messages ---------- */
static void roster(cv_link *l, const cj *j)
{
	const cj *vs = cj_get(j, "voices");
	cv_voice out[CV_SLOTS];
	size_t n = 0;
	if (vs && vs->t == CJ_ARR) {
		for (size_t i = 0; i < vs->n && n < CV_SLOTS; i++) {
			const cj *v = &vs->kids[i];
			double slot = cj_num(v, "slot", -1);
			if (slot < 0 || slot >= CV_SLOTS) continue;
			cv_voice *o = &out[n++];
			memset(o, 0, sizeof *o);
			o->slot = (int)slot;
			snprintf(o->id, sizeof o->id, "%s", cj_str(v, "id") ? cj_str(v, "id") : "");
			snprintf(o->name, sizeof o->name, "%s", cj_str(v, "name") ? cj_str(v, "name") : "");
			o->live = cj_bool(v, "live");
			o->muted = cj_bool(v, "muted");
		}
	}
	if (l->cb.on_roster) l->cb.on_roster(l->cb.ud, out, n);
}

static int hex_ok(const char *s, size_t n)
{
	if (!s || strlen(s) != n) return 0;
	for (size_t i = 0; i < n; i++) if (!strchr("0123456789abcdef", s[i])) return 0;
	return 1;
}

/* The handshake: pairing with a code, or the proofs both ways with a saved pairing. 0 = welcomed. */
static int handshake(cv_link *l)
{
	char id[17], secret[65], code[16], nonce[33], esc[80], msg[512];
	mlock(&l->mu);
	memcpy(id, l->id, sizeof id); memcpy(secret, l->secret, sizeof secret); memcpy(code, l->code, sizeof code);
	l->code[0] = 0;                           /* a code is tried once */
	munlock(&l->mu);
	if (random_hex(nonce, 16)) return -1;
	cj_escape(l->name, esc, sizeof esc);
	if (code[0]) snprintf(msg, sizeof msg, "{\"v\":1,\"name\":%s,\"nonce\":\"%s\",\"code\":\"%s\"}", esc, nonce, code);
	else if (id[0]) snprintf(msg, sizeof msg, "{\"v\":1,\"name\":%s,\"nonce\":\"%s\",\"id\":\"%s\"}", esc, nonce, id);
	else return -1;
	if (send_frame(l->sock, T_HELLO, msg, strlen(msg))) return -1;
	for (;;) {
		int type; uint8_t *body; size_t len;
		if (read_frame(l, &type, &body, &len)) return -1;
		cj *j = type == T_PCM ? NULL : cj_parse((const char *)body, len);
		free(body);
		if (!j) return -1;
		int rc = 1;
		if (type == T_DENY) {
			const char *e = cj_str(j, "error");
			if (e && !strcmp(e, "bad_code")) set_state(l, CV_BAD_CODE);
			if (e && !strcmp(e, "unpaired") && !code[0]) {      /* the launcher forgot this pairing */
				mlock(&l->mu); l->id[0] = 0; l->secret[0] = 0; munlock(&l->mu);
				if (l->cb.on_pairing) l->cb.on_pairing(l->cb.ud, NULL, NULL);
				set_state(l, CV_UNPAIRED);
			}
			rc = -1;
		} else if (type == T_CHALLENGE && !code[0]) {
			const char *bn = cj_str(j, "nonce"), *proof = cj_str(j, "proof");
			char want[65], text[64], mine[65];
			snprintf(text, sizeof text, "bridge:%s", nonce);
			if (!hex_ok(bn, 32) || !proof || cv_hmac_hex(secret, text, want) || strcmp(want, proof)) rc = -1;   /* not our launcher */
			else {
				snprintf(text, sizeof text, "plugin:%s", bn);
				cv_hmac_hex(secret, text, mine);
				snprintf(msg, sizeof msg, "{\"proof\":\"%s\"}", mine);
				if (send_frame(l->sock, T_PROVE, msg, strlen(msg))) rc = -1;
			}
		} else if (type == T_WELCOME && cj_bool(j, "ok")) {
			if (code[0]) {
				const char *nid = cj_str(j, "id"), *ns = cj_str(j, "secret");
				if (!hex_ok(nid, 16) || !hex_ok(ns, 64)) rc = -1;
				else {
					mlock(&l->mu); snprintf(l->id, sizeof l->id, "%s", nid); snprintf(l->secret, sizeof l->secret, "%s", ns); munlock(&l->mu);
					if (l->cb.on_pairing) l->cb.on_pairing(l->cb.ud, nid, ns);
				}
			}
			if (rc == 1) { roster(l, j); rc = 0; }
		} else rc = -1;
		cj_free(j);
		if (rc != 1) return rc;
	}
}

static void session(cv_link *l)
{
	uint64_t last_status = 0;
	set_state(l, CV_CONNECTED);
	while (!l->stop) {
		uint64_t t = now_ms();
		if (t - last_status >= 500 && l->cb.status_json) {
			char buf[2048];
			size_t n = l->cb.status_json(l->cb.ud, buf, sizeof buf);
			if (n && n < sizeof buf && send_frame(l->sock, T_STATUS, buf, n)) return;
			last_status = t;
		}
		int w = wait_read(l->sock, 100);
		if (w < 0) return;
		if (!w) continue;
		int type; uint8_t *body; size_t len;
		if (read_frame(l, &type, &body, &len)) return;
		if (type == T_PCM && len >= 5 && (len - 5) % 2 == 0) {
			int slot = body[0];
			uint32_t seq = (uint32_t)body[1] | (uint32_t)body[2] << 8 | (uint32_t)body[3] << 16 | (uint32_t)body[4] << 24;
			size_t n = (len - 5) / 2;
			int16_t samples[2880];
			if (slot < CV_SLOTS && n <= 2880) {
				for (size_t i = 0; i < n; i++) samples[i] = (int16_t)((uint16_t)body[5 + 2 * i] | (uint16_t)body[6 + 2 * i] << 8);
				if (l->cb.on_pcm) l->cb.on_pcm(l->cb.ud, slot, seq, samples, n);
			}
		} else if (type == T_ROSTER) {
			cj *j = cj_parse((const char *)body, len);
			if (j) { roster(l, j); cj_free(j); }
		}
		free(body);
	}
}

#ifdef _WIN32
static DWORD WINAPI run(LPVOID p)
#else
static void *run(void *p)
#endif
{
	cv_link *l = p;
	while (!l->stop) {
		mlock(&l->mu);
		int can = l->id[0] || l->code[0];
		int pairing = !!l->code[0];
		munlock(&l->mu);
		if (!can) { if (l->state != CV_BAD_CODE) set_state(l, CV_UNPAIRED); sleep_ms(250); continue; }
		if (!pairing) set_state(l, CV_CONNECTING);
		l->sock = connect_to(l->host, l->port);
		if (l->sock == BAD_SOCK) {
			if (pairing) { mlock(&l->mu); l->code[0] = 0; munlock(&l->mu); set_state(l, CV_BAD_CODE); }
			for (int i = 0; i < 8 && !l->stop; i++) sleep_ms(250);    /* the launcher is not running: try again in 2 s */
			continue;
		}
		if (!handshake(l)) session(l);
		sock_close(l->sock);
		l->sock = BAD_SOCK;
		if (l->cb.on_roster) l->cb.on_roster(l->cb.ud, NULL, 0);   /* nobody on air while not connected */
		if (l->state == CV_CONNECTED) set_state(l, CV_CONNECTING);
		for (int i = 0; i < 8 && !l->stop; i++) sleep_ms(250);
	}
#ifdef _WIN32
	return 0;
#else
	return NULL;
#endif
}

cv_link *cv_link_create(const char *host, int port, const char *name, const cv_callbacks *cb)
{
	cv_link *l = calloc(1, sizeof *l);
	if (!l) return NULL;
	snprintf(l->host, sizeof l->host, "%s", host);
	snprintf(l->name, sizeof l->name, "%s", name ? name : "OBS");
	l->port = port;
	l->cb = *cb;
	l->sock = BAD_SOCK;
	l->state = CV_UNPAIRED;
#ifdef _WIN32
	WSADATA wsa;
	WSAStartup(MAKEWORD(2, 2), &wsa);
	InitializeCriticalSection(&l->mu);
	l->thread = CreateThread(NULL, 0, run, l, 0, NULL);
#else
	pthread_mutex_init(&l->mu, NULL);
	pthread_create(&l->thread, NULL, run, l);
#endif
	return l;
}

void cv_link_set_pairing(cv_link *l, const char *id, const char *secret)
{
	mlock(&l->mu);
	if (hex_ok(id, 16) && hex_ok(secret, 64)) { snprintf(l->id, sizeof l->id, "%s", id); snprintf(l->secret, sizeof l->secret, "%s", secret); }
	else { l->id[0] = 0; l->secret[0] = 0; }
	munlock(&l->mu);
}

void cv_link_pair(cv_link *l, const char *code)
{
	char digits[16];
	size_t k = 0;
	for (const char *p = code; p && *p && k < 6; p++) if (*p >= '0' && *p <= '9') digits[k++] = *p;
	digits[k] = 0;
	if (k != 6) { set_state(l, CV_BAD_CODE); return; }
	mlock(&l->mu);
	snprintf(l->code, sizeof l->code, "%s", digits);
	munlock(&l->mu);
	if (l->sock != BAD_SOCK) {                /* connected: drop it, the thread pairs on the next connection */
#ifdef _WIN32
		shutdown(l->sock, SD_BOTH);
#else
		shutdown(l->sock, SHUT_RDWR);
#endif
	}
}

enum cv_state cv_link_state(cv_link *l) { return l->state; }

void cv_link_destroy(cv_link *l)
{
	if (!l) return;
	l->stop = 1;
#ifdef _WIN32
	WaitForSingleObject(l->thread, INFINITE);
	CloseHandle(l->thread);
	DeleteCriticalSection(&l->mu);
	WSACleanup();
#else
	pthread_join(l->thread, NULL);
	pthread_mutex_destroy(&l->mu);
#endif
	free(l);
}
