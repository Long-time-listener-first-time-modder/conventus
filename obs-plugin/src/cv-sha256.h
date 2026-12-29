/* SPDX-License-Identifier: MIT */
/* SHA-256 and HMAC-SHA256 for the Conventus OBS plugin's pairing proofs (FIPS 180-4, RFC 2104). */
#pragma once
#include <stddef.h>
#include <stdint.h>

void cv_sha256(const uint8_t *data, size_t len, uint8_t out[32]);
void cv_hmac_sha256(const uint8_t *key, size_t key_len, const uint8_t *msg, size_t msg_len, uint8_t out[32]);
/* HMAC-SHA256 with a hex key (the pairing secret) over a text, as 64 lower-case hex characters plus a NUL. */
int cv_hmac_hex(const char *hex_key, const char *text, char out[65]);
