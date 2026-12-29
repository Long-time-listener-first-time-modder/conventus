/* SPDX-License-Identifier: MIT */
/* A small JSON reader for the Conventus OBS link's control messages (WELCOME, ROSTER, CHALLENGE, DENY). */
#include "cv-json.h"
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

typedef struct { const char *p, *end; int depth; int count; } rd;

static void ws(rd *r) { while (r->p < r->end && (*r->p == ' ' || *r->p == '\t' || *r->p == '\n' || *r->p == '\r')) r->p++; }

static int put_utf8(char *o, unsigned cp)
{
	if (cp < 0x80) { o[0] = (char)cp; return 1; }
	if (cp < 0x800) { o[0] = (char)(0xc0 | cp >> 6); o[1] = (char)(0x80 | (cp & 63)); return 2; }
	if (cp < 0x10000) { o[0] = (char)(0xe0 | cp >> 12); o[1] = (char)(0x80 | (cp >> 6 & 63)); o[2] = (char)(0x80 | (cp & 63)); return 3; }
	o[0] = (char)(0xf0 | cp >> 18); o[1] = (char)(0x80 | (cp >> 12 & 63)); o[2] = (char)(0x80 | (cp >> 6 & 63)); o[3] = (char)(0x80 | (cp & 63));
	return 4;
}

static int hex4(const char *p, unsigned *v)
{
	*v = 0;
	for (int i = 0; i < 4; i++) {
		char c = p[i]; int d;
		if (c >= '0' && c <= '9') d = c - '0'; else if (c >= 'a' && c <= 'f') d = c - 'a' + 10; else if (c >= 'A' && c <= 'F') d = c - 'A' + 10; else return -1;
		*v = *v << 4 | (unsigned)d;
	}
	return 0;
}

static char *str(rd *r)
{
	if (r->p >= r->end || *r->p != '"') return NULL;
	r->p++;
	char *o = malloc((size_t)(r->end - r->p) + 1), *q = o;
	if (!o) return NULL;
	while (r->p < r->end && *r->p != '"') {
		char c = *r->p++;
		if ((unsigned char)c < 0x20) { free(o); return NULL; }
		if (c != '\\') { *q++ = c; continue; }
		if (r->p >= r->end) { free(o); return NULL; }
		c = *r->p++;
		switch (c) {
		case '"': case '\\': case '/': *q++ = c; break;
		case 'b': *q++ = '\b'; break; case 'f': *q++ = '\f'; break; case 'n': *q++ = '\n'; break;
		case 'r': *q++ = '\r'; break; case 't': *q++ = '\t'; break;
		case 'u': {
			unsigned cp;
			if (r->end - r->p < 4 || hex4(r->p, &cp)) { free(o); return NULL; }
			r->p += 4;
			if (cp >= 0xd800 && cp < 0xdc00 && r->end - r->p >= 6 && r->p[0] == '\\' && r->p[1] == 'u') {
				unsigned lo;
				if (!hex4(r->p + 2, &lo) && lo >= 0xdc00 && lo < 0xe000) { cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00); r->p += 6; }
			}
			q += put_utf8(q, cp);
			break;
		}
		default: free(o); return NULL;
		}
	}
	if (r->p >= r->end) { free(o); return NULL; }
	r->p++;
	*q = 0;
	return o;
}

static int value(rd *r, cj *v);
static void free_kids(cj *v);

static int push(cj *v, cj *kid, char *key)
{
	cj *k = realloc(v->kids, (v->n + 1) * sizeof(cj));
	if (!k) return -1;
	v->kids = k;
	if (v->t == CJ_OBJ) {
		char **ks = realloc(v->keys, (v->n + 1) * sizeof(char *));
		if (!ks) return -1;
		v->keys = ks;
		v->keys[v->n] = key;
	}
	v->kids[v->n++] = *kid;
	return 0;
}

static int value(rd *r, cj *v)
{
	memset(v, 0, sizeof *v);
	if (++r->count > 4096 || r->depth > 16) return -1;
	ws(r);
	if (r->p >= r->end) return -1;
	char c = *r->p;
	if (c == '"') { v->t = CJ_STR; v->str = str(r); return v->str ? 0 : -1; }
	if (c == '{' || c == '[') {
		v->t = c == '{' ? CJ_OBJ : CJ_ARR;
		r->p++; r->depth++;
		ws(r);
		if (r->p < r->end && *r->p == (c == '{' ? '}' : ']')) { r->p++; r->depth--; return 0; }
		for (;;) {
			char *key = NULL;
			cj kid;
			ws(r);
			if (v->t == CJ_OBJ) {
				key = str(r);
				if (!key) return -1;
				ws(r);
				if (r->p >= r->end || *r->p != ':') { free(key); return -1; }
				r->p++;
			}
			if (value(r, &kid) || push(v, &kid, key)) { free(key); free_kids(&kid); return -1; }
			ws(r);
			if (r->p < r->end && *r->p == ',') { r->p++; continue; }
			if (r->p < r->end && *r->p == (v->t == CJ_OBJ ? '}' : ']')) { r->p++; r->depth--; return 0; }
			return -1;
		}
	}
	if (r->end - r->p >= 4 && !strncmp(r->p, "true", 4)) { v->t = CJ_BOOL; v->b = 1; r->p += 4; return 0; }
	if (r->end - r->p >= 5 && !strncmp(r->p, "false", 5)) { v->t = CJ_BOOL; r->p += 5; return 0; }
	if (r->end - r->p >= 4 && !strncmp(r->p, "null", 4)) { v->t = CJ_NULL; r->p += 4; return 0; }
	if (c == '-' || (c >= '0' && c <= '9')) {
		char buf[64]; size_t k = 0;
		while (r->p < r->end && k < sizeof buf - 1 && strchr("+-0123456789.eE", *r->p)) buf[k++] = *r->p++;
		buf[k] = 0;
		char *e; v->t = CJ_NUM; v->num = strtod(buf, &e);
		return *e ? -1 : 0;
	}
	return -1;
}

static void free_kids(cj *v)
{
	if (!v) return;
	for (size_t i = 0; i < v->n; i++) { free_kids(&v->kids[i]); if (v->keys) free(v->keys[i]); }
	free(v->kids); free(v->keys); free(v->str);
}

void cj_free(cj *v) { if (!v) return; free_kids(v); free(v); }

cj *cj_parse(const char *s, size_t len)
{
	rd r = {s, s + len, 0, 0};
	cj *v = malloc(sizeof(cj));
	if (!v) return NULL;
	if (value(&r, v)) { free_kids(v); free(v); return NULL; }
	ws(&r);
	if (r.p != r.end) { free_kids(v); free(v); return NULL; }
	return v;
}

const cj *cj_get(const cj *o, const char *key)
{
	if (!o || o->t != CJ_OBJ) return NULL;
	for (size_t i = 0; i < o->n; i++) if (!strcmp(o->keys[i], key)) return &o->kids[i];
	return NULL;
}
const char *cj_str(const cj *o, const char *key) { const cj *v = cj_get(o, key); return v && v->t == CJ_STR ? v->str : NULL; }
int cj_bool(const cj *o, const char *key) { const cj *v = cj_get(o, key); return v && v->t == CJ_BOOL && v->b; }
double cj_num(const cj *o, const char *key, double def) { const cj *v = cj_get(o, key); return v && v->t == CJ_NUM ? v->num : def; }

int cj_escape(const char *s, char *out, size_t cap)
{
	size_t k = 0;
#define PUT(ch) do { if (k + 1 >= cap) return -1; out[k++] = (ch); } while (0)
	PUT('"');
	for (; *s; s++) {
		unsigned char c = (unsigned char)*s;
		if (c == '"' || c == '\\') { PUT('\\'); PUT((char)c); }
		else if (c < 0x20) { char u[8]; snprintf(u, sizeof u, "\\u%04x", c); for (int i = 0; u[i]; i++) PUT(u[i]); }
		else PUT((char)c);
	}
	PUT('"');
#undef PUT
	out[k] = 0;
	return (int)k;
}
