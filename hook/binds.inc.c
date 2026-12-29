/* SPDX-License-Identifier: MIT */
/* binds.inc.c - the launcher's button bindings (Options > Controls), #included by sc6hook.c and by test_binds.c.
 *
 * The bridge writes sc6hook_binds.txt (bridge/src/binds.js, from ui/binds.js):
 *   on=1 stick=1 x=1 y=2 a=8 b=4 lt=9 lb=3 rt=7 rb=10
 * Each value is the mask of game buttons that controller button presses: A 0x1, B 0x2, K 0x4, G 0x8 (the low bits of the
 * game's input word, MODLOG 2026-11-23). on=0 or no file: the game's own button settings, untouched.
 *
 * In a launcher fight (lockstep netplay and GGPO) and in Practice (the game's own Training mode, mode=off) the local player's word gets its button bits
 * from these bindings instead of from the game: word = (game word & ~0xF) | bindings. Directions stay the game's. That
 * word is what goes to the peer, so both PCs simulate the same inputs whatever each player has bound.
 * Keyboard presses never pass through XInput: they are kept as the game read them (binds_local_word).
 * stick=0: the left stick does not move the fighter (only the d-pad), by zeroing it in the XInput reads during a battle.
 *
 * Pure functions (no Windows calls) so test_binds.c runs anywhere. */

enum { BIND_LT = 1 << 16, BIND_RT = 1 << 17 };   /* trigger bits beside the XInput button word */
#define BIND_TRIGGER 30                           /* XINPUT_GAMEPAD_TRIGGER_THRESHOLD */
#define BIND_KEYS 8
/* the controller buttons in the file's order (same as PHYS in ui/binds.js): key, XInput bit or trigger bit */
static const struct { const char *key; uint32_t bit; } BIND_PHYS[BIND_KEYS] = {
    {"x", 0x4000}, {"y", 0x8000}, {"a", 0x1000}, {"b", 0x2000},
    {"lt", BIND_LT}, {"lb", 0x0100}, {"rt", BIND_RT}, {"rb", 0x0200} };

typedef struct { int on, stick; uint32_t acts; } Binds;   /* acts: 4 bits per BIND_PHYS entry, entry 0 in the low bits */

/* the game's layout (ui/binds.js DEFAULT_BINDS): X 1, Y 2, A 8, B 4, LT 9, LB 3, RT 7, RB 10 */
static Binds binds_default(void) {
    static const uint8_t def[BIND_KEYS] = { 1, 2, 8, 4, 9, 3, 7, 10 };
    Binds b = { 0, 1, 0 };
    for (int i = 0; i < BIND_KEYS; i++) b.acts |= (uint32_t)def[i] << (4 * i);
    return b;
}

/* " key=" in s (at the start or after a space): the number after it, or -1 */
static int binds_num(const char *s, const char *key) {
    size_t n = strlen(key);
    for (const char *p = s; (p = strstr(p, key)) != NULL; p += n) {
        if ((p == s || p[-1] == ' ' || p[-1] == '\t') && p[n] == '=') {
            const char *v = p + n + 1; int x = 0, any = 0;
            while (*v >= '0' && *v <= '9' && x < 100) { x = x * 10 + (*v++ - '0'); any = 1; }
            return any ? x : -1;
        }
    }
    return -1;
}

/* parses the file's line; 1 = understood (missing or bad keys keep the game's layout), 0 = not a bindings line */
static int binds_parse(const char *s, Binds *out) {
    Binds b = binds_default();
    int on = binds_num(s, "on");
    if (on < 0) { *out = b; return 0; }
    b.on = on == 1;
    b.stick = binds_num(s, "stick") != 0;                    /* missing: the stick moves, as in the game */
    for (int i = 0; i < BIND_KEYS; i++) {
        int v = binds_num(s, BIND_PHYS[i].key);
        if (v < 0 || v > 15) continue;
        b.acts = (b.acts & ~(0xFu << (4 * i))) | ((uint32_t)v << (4 * i));
    }
    *out = b;
    return 1;
}

/* one controller read as the bindings see it: the XInput buttons plus BIND_LT / BIND_RT for a pressed trigger */
static uint32_t binds_pad(uint16_t buttons, uint8_t lt, uint8_t rt) {
    return buttons | (lt > BIND_TRIGGER ? BIND_LT : 0) | (rt > BIND_TRIGGER ? BIND_RT : 0);
}

/* the game buttons (A/B/K/G bits) that the held controller buttons press */
static uint32_t binds_buttons(const Binds *b, uint32_t pad) {
    uint32_t m = 0;
    for (int i = 0; i < BIND_KEYS; i++) if (pad & BIND_PHYS[i].bit) m |= (b->acts >> (4 * i)) & 0xF;
    return m;
}

/* the local player's input word for this frame: the game's directions and other bits, the buttons from the bindings */
static uint32_t binds_word(const Binds *b, uint32_t word, uint32_t pad) {
    if (!b->on) return word;
    return (word & ~0xFu) | binds_buttons(b, pad);
}

/* The same for the PC's player, who may fight on the keyboard: its presses are in the game's word only. So the game's
 * buttons stay while no bound controller button is held and none was for BIND_PAD_IDLE_MS. The wait keeps a button that
 * was let go a frame ago (bound to Nothing, say) from coming through with the game's own meaning. */
#define BIND_PAD_IDLE_MS 250
static int binds_held(uint32_t pad) {
    for (int i = 0; i < BIND_KEYS; i++) if (pad & BIND_PHYS[i].bit) return 1;
    return 0;
}
static uint32_t binds_local_word(const Binds *b, uint32_t word, uint32_t pad, uint32_t idle_ms) {
    if (!binds_held(pad) && idle_ms >= BIND_PAD_IDLE_MS) return word;
    return binds_word(b, word, pad);
}

/* Practice (the game's own Training mode, no netplay): a second controller may be moving the dummy ("Controller"). A press
 * the game did not give to this word is then not this player's, so it must not reach the fighter through the bindings. */
static int binds_not_ours(uint32_t word, uint32_t pad, int pads) {
    return pads > 1 && binds_held(pad) && !(word & 0xF);
}

/* the left stick stays away from the fighter: bindings on, stick off and a battle running */
static int binds_stick_off(const Binds *b, int in_battle) { return b->on && !b->stick && in_battle; }
