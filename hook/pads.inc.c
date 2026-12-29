/* SPDX-License-Identifier: MIT */
/* pads.inc.c - controllers that are not Xbox-type (XInput), #included by sc6hook.c and test_pads.c.
 *
 * The game reads these through its own DirectInput plug-in with a fixed button table, so the launcher's bindings, the
 * overlay and the menus never saw them, or saw the wrong buttons. The DLL reads them itself from Windows (HID, shared:
 * nothing is taken away from other programs) and shows each one to the game as an Xbox pad in a free XInput slot
 * (autopad.inc.c xget_read). What each button is comes from the launcher (sc6hook_pads.txt, ui/pads.js padsFile):
 *   icons=auto                       (whose button icons the overlay shows)
 *   seen=ps                          (the launcher's last controller: what an Xbox pad here really is, when Steam emulates it)
 *   054c:09cc icons=ps a=b1 b=b2 ... lt=a3~ up=h9u lx=a0
 * Numbers as Chromium counts them: button = HID usage - 1, axis = HID usage - 0x30, value -1..1, a hat at rest above 1.
 * A controller without a line stays with the game's own DirectInput, as before.
 *
 * This part is pure (no Windows calls); padsdev.inc.c finds and reads the devices. */

enum { PC_A, PC_B, PC_X, PC_Y, PC_LB, PC_RB, PC_LT, PC_RT, PC_BACK, PC_START, PC_LS, PC_RS, PC_UP, PC_DOWN, PC_LEFT, PC_RIGHT, PC_BUTTONS,
       PC_LX = PC_BUTTONS, PC_LY, PC_RX, PC_RY, PC_COUNT };
static const char *const PADS_KEY[PC_COUNT] = { "a", "b", "x", "y", "lb", "rb", "lt", "rt", "back", "start", "ls", "rs", "up", "down", "left", "right", "lx", "ly", "rx", "ry" };
static const uint16_t PADS_XBIT[PC_BUTTONS] = { 0x1000, 0x2000, 0x4000, 0x8000, 0x100, 0x200, 0, 0, 0x20, 0x10, 0x40, 0x80, 0x1, 0x2, 0x4, 0x8 };
#define PADS_AXES 16
typedef struct { char kind; uint8_t n; char part; } PadSrc;      /* kind 0 none, 'b', 'a', 'h'; part ~ + - or u r d l; sticks: '-' = reversed */
/* whose button icons: the order of the sets in padicons.inc.c; PIF_AUTO = those of the controller pressed last */
enum { PIF_XBOX, PIF_PS, PIF_NS, PIF_ANY, PIF_AUTO, PIF_COUNT };
static const char *const PADS_FAMILY[PIF_COUNT] = { "xbox", "ps", "ns", "any", "auto" };
typedef struct { uint16_t vid, pid; uint8_t family; PadSrc src[PC_COUNT]; } PadMap;
typedef struct { uint32_t buttons; float axis[PADS_AXES]; } PadRaw;
typedef struct { uint16_t buttons; uint8_t lt, rt; int16_t lx, ly, rx, ry; } PadX;

static int pads_src(const char *s, size_t n, int stick, PadSrc *o) {
    PadSrc r = { 0, 0, 0 }; size_t i = 0; int v = 0, d = 0;
    if (stick && n && s[0] == '-') { r.part = '-'; i++; }
    if (i >= n || (s[i] != 'a' && (stick || (s[i] != 'b' && s[i] != 'h')))) return 0;
    r.kind = s[i++];
    while (i < n && s[i] >= '0' && s[i] <= '9' && d < 2) { v = v * 10 + (s[i++] - '0'); d++; }
    if (!d || v >= (r.kind == 'b' ? 32 : PADS_AXES)) return 0;
    r.n = (uint8_t)v;
    if (!stick && r.kind != 'b') {
        if (i >= n || !strchr(r.kind == 'a' ? "~+-" : "urdl", s[i])) return 0;
        r.part = s[i++];
    }
    if (i != n) return 0;
    *o = r; return 1;
}
/* the family after key ("icons=" or "seen=") at the start of s, or -1 */
static int pads_family(const char *s, const char *key) {
    size_t kn = strlen(key);
    if (strncmp(s, key, kn)) return -1;
    for (int i = 0; i < PIF_COUNT; i++) { size_t n = strlen(PADS_FAMILY[i]); if (!strncmp(s + kn, PADS_FAMILY[i], n) && strchr(" \r\n", s[kn + n])) return i; }
    return -1;
}
/* one line of the file; 1 = a controller with at least one control */
static int pads_line(const char *s, PadMap *out) {
    PadMap m; unsigned long v, p; int used = 0, any = 0;
    memset(&m, 0, sizeof(m)); m.family = PIF_ANY;
    for (used = 0; used < 9; used++) if (used == 4 ? s[4] != ':' : !strchr("0123456789abcdef", s[used]) || !s[used]) return 0;
    v = strtoul(s, NULL, 16); p = strtoul(s + 5, NULL, 16);
    m.vid = (uint16_t)v; m.pid = (uint16_t)p; s += used;
    for (;;) {
        while (*s == ' ') s++;
        size_t n = strcspn(s, " \r\n"); if (!n) break;
        const char *eq = (const char *)memchr(s, '=', n);
        { int f = pads_family(s, "icons="); if (f >= 0 && f < PIF_AUTO) m.family = (uint8_t)f; }
        if (eq) for (int k = 0; k < PC_COUNT; k++)
            if (strlen(PADS_KEY[k]) == (size_t)(eq - s) && !memcmp(PADS_KEY[k], s, (size_t)(eq - s)) && pads_src(eq + 1, n - (size_t)(eq - s) - 1, k >= PC_BUTTONS, &m.src[k])) any = 1;
        s += n;
    }
    if (!any) return 0;
    *out = m; return 1;
}
/* hat: bit 0 up, 1 right, 2 down, 3 left; 0 = let go */
static int pads_hat(float v) {
    static const uint8_t d[8] = { 1, 3, 2, 6, 4, 12, 8, 9 };
    if (!(v >= -1.01f && v <= 1.01f)) return 0;
    int i = (int)((v + 1.0f) * 3.5f + 0.5f);
    return d[i < 0 ? 0 : i > 7 ? 7 : i];
}
static float pads_val(const PadRaw *r, PadSrc s) {
    if (s.kind == 'b') return (r->buttons >> s.n) & 1 ? 1.0f : 0.0f;
    if (!s.kind) return 0.0f;
    float v = r->axis[s.n];
    if (s.kind == 'h') return pads_hat(v) & (s.part == 'u' ? 1 : s.part == 'r' ? 2 : s.part == 'd' ? 4 : 8) ? 1.0f : 0.0f;
    v = s.part == '~' ? (v + 1.0f) / 2.0f : s.part == '-' ? -v : v;
    return v < 0 ? 0 : v > 1 ? 1 : v;
}
static int16_t pads_stick(const PadRaw *r, PadSrc s, int flip) {
    if (s.kind != 'a') return 0;
    float v = r->axis[s.n]; if (s.part == '-') v = -v;
    if (flip) v = -v;                                    /* XInput: up is positive */
    return v <= -1 ? -32767 : v >= 1 ? 32767 : (int16_t)(v * 32767.0f);
}
static void pads_xinput(const PadMap *m, const PadRaw *r, PadX *x) {
    memset(x, 0, sizeof(*x));
    for (int k = 0; k < PC_BUTTONS; k++) if (PADS_XBIT[k] && pads_val(r, m->src[k]) > 0.5f) x->buttons |= PADS_XBIT[k];
    x->lt = (uint8_t)(pads_val(r, m->src[PC_LT]) * 255.0f); x->rt = (uint8_t)(pads_val(r, m->src[PC_RT]) * 255.0f);
    x->lx = pads_stick(r, m->src[PC_LX], 0); x->ly = pads_stick(r, m->src[PC_LY], 1);
    x->rx = pads_stick(r, m->src[PC_RX], 0); x->ry = pads_stick(r, m->src[PC_RY], 1);
}
static float pads_norm(long v, long lo, long hi) { return hi > lo ? 2.0f * (float)(v - lo) / (float)(hi - lo) - 1.0f : 0.0f; }
static void pads_rest(PadRaw *r) { memset(r, 0, sizeof(*r)); r->axis[3] = r->axis[4] = -1.0f; r->axis[9] = 2.0f; }

/* Reports Windows cannot take apart, because their description only says "vendor data": a PlayStation controller over
 * Bluetooth once another program switched it to full reports, and a Switch controller's full reports (the launcher's
 * browser switches those on). 1 = understood; the numbers are those of the same controller's simple report. */
static int pads_special(uint16_t vid, const uint8_t *b, int n, PadRaw *r) {
    if (vid == 0x054c && n >= 12) {
        const uint8_t *s, *k, *t;                       /* sticks, buttons, triggers */
        if (b[0] == 0x11) { s = b + 3; k = s + 4; t = s + 7; }                   /* DualShock 4 */
        else if (b[0] == 0x31) { s = b + 2; k = s + 7; t = s + 4; }              /* DualSense */
        else return 0;
        if (t + 1 >= b + n || k + 2 >= b + n) return 0;
        pads_rest(r);
        r->axis[0] = pads_norm(s[0], 0, 255); r->axis[1] = pads_norm(s[1], 0, 255); r->axis[2] = pads_norm(s[2], 0, 255); r->axis[5] = pads_norm(s[3], 0, 255);
        r->axis[3] = pads_norm(t[0], 0, 255); r->axis[4] = pads_norm(t[1], 0, 255);
        r->axis[9] = pads_norm(k[0] & 15, 0, 7);
        r->buttons = (uint32_t)(k[0] >> 4) | (uint32_t)k[1] << 4 | (uint32_t)(k[2] & 3) << 12;
        return 1;
    }
    if (vid == 0x057e && b[0] == 0x30 && n >= 12) {
        /* report bits (right, middle, left byte) in the order of ui/pads.js SWITCH: bottom right left top, L R ZL ZR, - +, sticks, d-pad */
        static const uint8_t at[16] = { 2, 3, 0, 1, 22, 6, 23, 7, 8, 9, 11, 10, 17, 16, 19, 18 };
        uint32_t w = (uint32_t)b[3] | (uint32_t)b[4] << 8 | (uint32_t)b[5] << 16;
        pads_rest(r);
        for (int i = 0; i < 16; i++) if (w >> at[i] & 1) r->buttons |= 1u << i;
        for (int i = 0; i < 2; i++) {
            const uint8_t *s = b + 6 + 3 * i; long x = s[0] | (s[1] & 15) << 8, y = s[1] >> 4 | s[2] << 4;
            r->axis[2 * i] = pads_norm(x, 548, 3548); r->axis[2 * i + 1] = -pads_norm(y, 548, 3548);
        }
        return 1;
    }
    return 0;
}
