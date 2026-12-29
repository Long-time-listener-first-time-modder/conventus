/* SPDX-License-Identifier: MIT */
/* SHA-256 and HMAC-SHA256 for the Conventus OBS plugin's pairing proofs (FIPS 180-4, RFC 2104). */
#include "cv-sha256.h"
#include <string.h>

typedef struct {
	uint32_t h[8];
	uint8_t buf[64];
	uint64_t bits;
	size_t n;
} sha_ctx;

static const uint32_t K[64] = {
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

#define ROR(x, n) (((x) >> (n)) | ((x) << (32 - (n))))

static void block(sha_ctx *c, const uint8_t *p)
{
	uint32_t w[64], a, b, cc, d, e, f, g, h;
	for (int i = 0; i < 16; i++)
		w[i] = (uint32_t)p[i * 4] << 24 | (uint32_t)p[i * 4 + 1] << 16 | (uint32_t)p[i * 4 + 2] << 8 | p[i * 4 + 3];
	for (int i = 16; i < 64; i++) {
		uint32_t s0 = ROR(w[i - 15], 7) ^ ROR(w[i - 15], 18) ^ (w[i - 15] >> 3);
		uint32_t s1 = ROR(w[i - 2], 17) ^ ROR(w[i - 2], 19) ^ (w[i - 2] >> 10);
		w[i] = w[i - 16] + s0 + w[i - 7] + s1;
	}
	a = c->h[0]; b = c->h[1]; cc = c->h[2]; d = c->h[3]; e = c->h[4]; f = c->h[5]; g = c->h[6]; h = c->h[7];
	for (int i = 0; i < 64; i++) {
		uint32_t t1 = h + (ROR(e, 6) ^ ROR(e, 11) ^ ROR(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
		uint32_t t2 = (ROR(a, 2) ^ ROR(a, 13) ^ ROR(a, 22)) + ((a & b) ^ (a & cc) ^ (b & cc));
		h = g; g = f; f = e; e = d + t1; d = cc; cc = b; b = a; a = t1 + t2;
	}
	c->h[0] += a; c->h[1] += b; c->h[2] += cc; c->h[3] += d; c->h[4] += e; c->h[5] += f; c->h[6] += g; c->h[7] += h;
}

static void sha_init(sha_ctx *c)
{
	static const uint32_t h0[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
	memcpy(c->h, h0, sizeof h0);
	c->bits = 0;
	c->n = 0;
}

static void sha_add(sha_ctx *c, const uint8_t *p, size_t len)
{
	c->bits += (uint64_t)len * 8;
	while (len) {
		size_t k = 64 - c->n < len ? 64 - c->n : len;
		memcpy(c->buf + c->n, p, k);
		c->n += k; p += k; len -= k;
		if (c->n == 64) { block(c, c->buf); c->n = 0; }
	}
}

static void sha_done(sha_ctx *c, uint8_t out[32])
{
	uint64_t bits = c->bits;
	uint8_t pad = 0x80, zero = 0, len[8];
	sha_add(c, &pad, 1);
	while (c->n != 56) sha_add(c, &zero, 1);
	for (int i = 0; i < 8; i++) len[i] = (uint8_t)(bits >> (56 - 8 * i));
	sha_add(c, len, 8);
	for (int i = 0; i < 8; i++) {
		out[i * 4] = (uint8_t)(c->h[i] >> 24); out[i * 4 + 1] = (uint8_t)(c->h[i] >> 16);
		out[i * 4 + 2] = (uint8_t)(c->h[i] >> 8); out[i * 4 + 3] = (uint8_t)c->h[i];
	}
}

void cv_sha256(const uint8_t *data, size_t len, uint8_t out[32])
{
	sha_ctx c;
	sha_init(&c);
	sha_add(&c, data, len);
	sha_done(&c, out);
}

void cv_hmac_sha256(const uint8_t *key, size_t key_len, const uint8_t *msg, size_t msg_len, uint8_t out[32])
{
	uint8_t k[64] = {0}, ipad[64], opad[64], inner[32];
	if (key_len > 64) cv_sha256(key, key_len, k);
	else memcpy(k, key, key_len);
	for (int i = 0; i < 64; i++) { ipad[i] = k[i] ^ 0x36; opad[i] = k[i] ^ 0x5c; }
	sha_ctx c;
	sha_init(&c); sha_add(&c, ipad, 64); sha_add(&c, msg, msg_len); sha_done(&c, inner);
	sha_init(&c); sha_add(&c, opad, 64); sha_add(&c, inner, 32); sha_done(&c, out);
}

static int hexval(char ch)
{
	if (ch >= '0' && ch <= '9') return ch - '0';
	if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
	if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
	return -1;
}

int cv_hmac_hex(const char *hex_key, const char *text, char out[65])
{
	uint8_t key[64], mac[32];
	size_t n = strlen(hex_key);
	if (n % 2 || n / 2 > sizeof key) return -1;
	for (size_t i = 0; i < n / 2; i++) {
		int hi = hexval(hex_key[2 * i]), lo = hexval(hex_key[2 * i + 1]);
		if (hi < 0 || lo < 0) return -1;
		key[i] = (uint8_t)(hi << 4 | lo);
	}
	cv_hmac_sha256(key, n / 2, (const uint8_t *)text, strlen(text), mac);
	for (int i = 0; i < 32; i++) {
		static const char *H = "0123456789abcdef";
		out[2 * i] = H[mac[i] >> 4];
		out[2 * i + 1] = H[mac[i] & 15];
	}
	out[64] = 0;
	return 0;
}
