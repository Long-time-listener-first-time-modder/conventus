/* SPDX-License-Identifier: MIT */
/* ctlkey.inc.c - sc6hook_ctl.txt lookups: the value after "key=" (one setting per line). */
#include <string.h>

/* The text after `key` (e.g. "delay=") in the ctl file, or NULL. The key must start a line (or follow a space):
 * a plain strstr("delay=") also matched "gdelay=". */
static const char *ctl_key(const char *buf, const char *key) {
    size_t n = strlen(key);
    for (const char *v = strstr(buf, key); v; v = strstr(v + 1, key)) {
        if (v == buf || v[-1] == '\n' || v[-1] == '\r' || v[-1] == ' ') return v + n;
    }
    return NULL;
}
