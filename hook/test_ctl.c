/* SPDX-License-Identifier: MIT */
/* test_ctl.exe - ctl file keys: "delay=" must not be read out of "gdelay=" (the GGPO delay setting) or any other
 * key that ends the same way. exit 0 = pass. */
#define _CRT_SECURE_NO_WARNINGS
#include <stdio.h>
#include <stdlib.h>
#include "ctlkey.inc.c"

static int fails;
static void expect(const char *buf, const char *key, const char *want) {
    const char *v = ctl_key(buf, key);
    int ok = want ? v && strncmp(v, want, strlen(want)) == 0 : v == NULL;
    if (!ok) { printf("FAIL: key %s in [%s] gave %s, want %s\n", key, buf, v ? v : "NULL", want ? want : "NULL"); fails++; }
}

int main(void) {
    expect("mode=ggpo\ngdelay=5\n", "delay=", NULL);
    expect("mode=ggpo\ngdelay=5\ndelay=2\n", "delay=", "2");
    expect("delay=3\n", "delay=", "3");
    expect("mode=netplay\r\ndelay=4\r\n", "delay=", "4");
    expect("side=2\n", "side=", "2");
    if (fails) return 1;
    printf("PASS\n");
    return 0;
}
