/* SPDX-License-Identifier: MIT */
/* The Conventus OBS plugin's link to the Stream Tech's launcher (bridge/src/commentary.js, "The OBS link"):
 * TCP 127.0.0.1:7463, frames u32 length | u8 type | payload, pairing by a 6-digit code shown in the launcher, then
 * HMAC-SHA256 proofs both ways on every connection. Runs on its own thread; no libobs here (tested on its own). */
#pragma once
#include <stddef.h>
#include <stdint.h>

#define CV_SLOTS 8
#define CV_RATE 48000

enum cv_state {
	CV_UNPAIRED,     /* no pairing yet: type the code from the launcher */
	CV_CONNECTING,   /* paired, looking for the launcher (is it running?) */
	CV_CONNECTED,    /* paired and connected */
	CV_BAD_CODE,     /* the code was wrong, used or expired */
};

typedef struct {
	int slot;
	char id[65];
	char name[65];
	int live, muted;
} cv_voice;

typedef struct {
	/* one voice's 20 ms (link thread) */
	void (*on_pcm)(void *ud, int slot, uint32_t seq, const int16_t *samples, size_t n);
	/* the voices on air now (link thread) */
	void (*on_roster)(void *ud, const cv_voice *voices, size_t n);
	/* the link's state changed (link thread) */
	void (*on_state)(void *ud, enum cv_state state);
	/* a new pairing to keep (id: 16 hex, secret: 64 hex), or NULL, NULL when the launcher forgot this one */
	void (*on_pairing)(void *ud, const char *id, const char *secret);
	/* STATUS for the launcher, every 0.5 s: write {"sources":[...]} into buf; return its length (0: none) */
	size_t (*status_json)(void *ud, char *buf, size_t cap);
	void *ud;
} cv_callbacks;

typedef struct cv_link cv_link;

cv_link *cv_link_create(const char *host, int port, const char *name, const cv_callbacks *cb);
/* The saved pairing (both NULL: none). */
void cv_link_set_pairing(cv_link *l, const char *id, const char *secret);
/* Pair with a code from the launcher (the next connection uses it once). */
void cv_link_pair(cv_link *l, const char *code);
enum cv_state cv_link_state(cv_link *l);
void cv_link_destroy(cv_link *l);
