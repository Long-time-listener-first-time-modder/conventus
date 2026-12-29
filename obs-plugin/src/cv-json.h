/* SPDX-License-Identifier: MIT */
/* A small JSON reader for the Conventus OBS link's control messages (WELCOME, ROSTER, CHALLENGE, DENY). */
#pragma once
#include <stddef.h>

typedef enum { CJ_NULL, CJ_BOOL, CJ_NUM, CJ_STR, CJ_ARR, CJ_OBJ } cj_type;

typedef struct cj {
	cj_type t;
	int b;
	double num;
	char *str;          /* CJ_STR: UTF-8, NUL-terminated */
	struct cj *kids;    /* CJ_ARR / CJ_OBJ: n children */
	char **keys;        /* CJ_OBJ: n keys */
	size_t n;
} cj;

/* NULL on bad JSON, nesting past 16 levels or more than 4096 values. Free with cj_free. */
cj *cj_parse(const char *s, size_t len);
void cj_free(cj *v);
const cj *cj_get(const cj *obj, const char *key);
const char *cj_str(const cj *obj, const char *key);     /* NULL when missing or not a string */
int cj_bool(const cj *obj, const char *key);            /* 0 when missing */
double cj_num(const cj *obj, const char *key, double def);
/* Writes s as a JSON string (quotes included) into out; returns the length, or -1 when it does not fit. */
int cj_escape(const char *s, char *out, size_t cap);
