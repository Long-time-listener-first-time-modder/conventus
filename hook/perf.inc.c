/* perf.inc.c - the numbers for the overlay's performance panel (Options > Advanced > Troubleshooting), #included by
 * sc6hook.c before the overlay. Off until <mod>/sc6hook_perf.txt exists. It only looks: nothing of the game is written.
 *
 * A picture is counted where the game's main loop starts one: at the battle tick (ticktime.inc.c), or, while Smoother
 * motion runs, at the engine tick (interp.inc.c), which also passes for the pictures between two fight steps. No graphics
 * function is hooked. Numbers exist only while a fight's battle tick runs.
 *
 * Input delay = the fight steps a button waits before the fight uses it: the game's own wait (InputLog.InputDelay) plus,
 * in a match, the session's input delay. The controller, the graphics card and the screen come on top and are not in it. */
#define PF_N 2048                              /* a power of two: more than one second at 1000 pictures */
typedef struct { int on, wait; double fps, ms, max; } OvPerf;       /* on: there is something to show; wait: steps, -1 unknown */
static volatile LONG g_pf_on, g_pf_wait = -1;
static volatile LONG g_pf_n;                   /* pictures counted (game thread) */
static volatile double g_pf_t[PF_N], g_pf_battle;

static void pf_frame(double now) {
    if (!g_pf_on) return;
    LONG n = g_pf_n; g_pf_t[n & (PF_N - 1)] = now; InterlockedExchange(&g_pf_n, (n + 1) & 0x3FFFFFFF);
}
/* the engine tick, while its hook is in: other scenes run it too, so only right after a battle tick */
static void pf_engine_frame(double now) { if (g_pf_on && now - g_pf_battle < 0.5) pf_frame(now); }
/* the battle tick. in_engine: the engine tick around it has counted this picture. il: its input log, or NULL when the wait is not to be shown */
static void pf_battle_tick(double now, int in_engine, const uint8_t *il, int extra) {
    if (!g_pf_on) return;
    LONG w = -1;
    if (il) { __try { w = *(const volatile int32_t *)(il + 0x390); } __except (EXCEPTION_EXECUTE_HANDLER) { w = -1; } }
    InterlockedExchange(&g_pf_wait, w >= 0 && w <= 16 ? w + extra : -1);
    g_pf_battle = now;
    if (!in_engine) pf_frame(now);
}
/* the last second: mean and longest time between two pictures. A gap of a second or more is a loading screen, not a picture */
static void pf_read(double now, OvPerf *o) {
    memset(o, 0, sizeof(*o)); o->wait = g_pf_wait;
    LONG n = g_pf_n; double newest = 0, prev = 0; int k = 0;
    if (!g_pf_on || !n || now - g_pf_battle > 1) return;
    for (int i = 0; i < PF_N - 1 && i < n; i++) {
        double t = g_pf_t[(n - 1 - i) & (PF_N - 1)];
        if (!i) { newest = prev = t; continue; }
        double d = prev - t;
        if (d < 0 || d >= 1 || newest - t > 1.0001) break;
        if (d > o->max) o->max = d;
        prev = t; k++;
    }
    if (k < 5 || newest - prev < 0.1) return;
    o->ms = (newest - prev) * 1000 / k; o->fps = 1000 / o->ms; o->max *= 1000; o->on = 1;
}
static void pf_switch(int on) {                /* old times must not count when it comes back on */
    if ((g_pf_on != 0) == (on != 0)) return;
    if (on) { g_pf_battle = 0; InterlockedExchange(&g_pf_n, 0); InterlockedExchange(&g_pf_wait, -1); }
    InterlockedExchange(&g_pf_on, on != 0);
}
