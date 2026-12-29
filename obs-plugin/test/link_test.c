/* SPDX-License-Identifier: MIT */
/* Drives cv-link.c against a real launcher bridge (test/interop.mjs starts one): prints what the link sees.
 *   link_test pair PORT CODE          pair with a code from the launcher
 *   link_test resume PORT ID SECRET   come back with a saved pairing (proofs both ways)
 * Lines: "state N", "paired ID SECRET", "unpaired", "roster SLOT NAME", "pcm SLOT SEQ SAMPLES FIRST". Runs 3 s. */
#include "../src/cv-link.h"
#include "../src/cv-sha256.h"
#include "../src/cv-json.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int pcm_seen;
static void on_pcm(void *ud, int slot, uint32_t seq, const int16_t *s, size_t n)
{
	(void)ud;
	if (pcm_seen++ < 3) { printf("pcm %d %u %zu %d\n", slot, seq, n, n ? s[0] : 0); fflush(stdout); }
}
static void on_roster(void *ud, const cv_voice *v, size_t n)
{
	(void)ud;
	for (size_t i = 0; i < n; i++) printf("roster %d %s%s\n", v[i].slot, v[i].name, v[i].muted ? " (muted)" : "");
	fflush(stdout);
}
static void on_state(void *ud, enum cv_state s) { (void)ud; printf("state %d\n", (int)s); fflush(stdout); }
static void on_pairing(void *ud, const char *id, const char *secret)
{
	(void)ud;
	if (id) printf("paired %s %s\n", id, secret); else printf("unpaired\n");
	fflush(stdout);
}
static size_t status_json(void *ud, char *buf, size_t cap)
{
	(void)ud;
	int n = snprintf(buf, cap, "{\"sources\":[{\"slot\":0,\"active\":true,\"level\":-12.5}]}");
	return n > 0 && (size_t)n < cap ? (size_t)n : 0;
}

static int selftest(void)
{
	/* RFC 4231 test case 2 and a JSON round */
	uint8_t mac[32]; char hex[65];
	cv_hmac_sha256((const uint8_t *)"Jefe", 4, (const uint8_t *)"what do ya want for nothing?", 28, mac);
	for (int i = 0; i < 32; i++) sprintf(hex + 2 * i, "%02x", mac[i]);
	if (strcmp(hex, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843")) { printf("hmac FAIL %s\n", hex); return 1; }
	const char *js = "{\"voices\":[{\"slot\":1,\"name\":\"K\\u00e9 \\\"x\\\"\",\"live\":true}],\"ok\":true,\"n\":-2.5e1}";
	cj *j = cj_parse(js, strlen(js));
	if (!j || !cj_bool(j, "ok") || cj_num(j, "n", 0) != -25 || strcmp(cj_get(j, "voices")->kids[0].keys[1], "name")) { printf("json FAIL\n"); return 1; }
	if (strcmp(cj_str(&cj_get(j, "voices")->kids[0], "name"), "K\xc3\xa9 \"x\"")) { printf("json string FAIL\n"); return 1; }
	cj_free(j);
	const char *bad[] = {"{", "[1,]", "{\"a\" 1}", "\"\\x\"", "tru", "{\"a\":1}x", "[[[[[[[[[[[[[[[[[[[1]]]]]]]]]]]]]]]]]]"};
	for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) if ((j = cj_parse(bad[i], strlen(bad[i])))) { printf("json accepted %s\n", bad[i]); cj_free(j); return 1; }
	printf("selftest ok\n");
	return 0;
}

int main(int argc, char **argv)
{
	if (argc >= 2 && !strcmp(argv[1], "selftest")) return selftest();
	if (argc < 4) { fprintf(stderr, "usage: link_test pair PORT CODE | resume PORT ID SECRET | selftest\n"); return 2; }
	cv_callbacks cb = {on_pcm, on_roster, on_state, on_pairing, status_json, NULL};
	cv_link *l = cv_link_create("127.0.0.1", atoi(argv[2]), "Test OBS", &cb);
	if (!strcmp(argv[1], "pair")) cv_link_pair(l, argv[3]);
	else if (argc >= 5) cv_link_set_pairing(l, argv[3], argv[4]);
	struct timespec t = {3, 0};
	nanosleep(&t, NULL);
	cv_link_destroy(l);
	printf("done\n");
	return 0;
}
