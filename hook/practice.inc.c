/* SPDX-License-Identifier: MIT */
/* practice.inc.c - the launcher's Practice menu: which buttons and keys open it, and what the game may still see.
 * #included by sc6hook.c (before autopad.inc.c) and by test_practice.c. Pure functions plus the flags the bridge keeps
 * alive with packet 19 ('S' '6' 1 19 <flags>, every 250 ms; dropped after 3 s, so the game's own menu works again when
 * the launcher is gone). */
enum { PM_ON = 1,      /* Practice is open: Start / Tab / Esc / Back+X are ours, the game's pause menu never opens */
       PM_REC = 2,     /* Command Record mode: Back+X changes the recording slot in the game, so it stays the game's */
       PM_LIST = 4,    /* one of the game's own lists is open: its keys and buttons are the game's, the menu stays shut */
       PM_SEARCH = 8 };  /* a ranked search runs: the overlay draws the turning compass; buttons and keys as without it */
enum { PM_CODE_MENU = 9, PM_CODE_RESET = 10, PM_CODE_LB = 11, PM_CODE_RB = 12 };   /* PAD codes to the bridge (packet 3) */
static volatile LONG g_pm_flags;
static volatile LONG g_pm_hidden;                              /* the game window is hidden: the pad drives the launcher */

/* Character Creation's list of fighters: Y (Share Over Network) and Start (Player Licenses) lead to the game maker's servers, so the
 * game never sees them there. The mod's script keeps this alive (sc6hook_creator_lock) while that page is open. */
static volatile LONG64 g_key_at; static volatile LONG g_key_vk;      /* the last key the game got, and when */
/* the stickers page is stepped over with what the player used to get there: the key when one was just pressed (0: a pad's shoulder button) */
static int cre_step_key(int vk, ULONGLONG at, ULONGLONG now) { return vk && now - at < 700 ? vk : 0; }
static volatile LONG64 g_cre_lock;                             /* until this tick */
static WORD cre_mask(WORD b) { return b & (WORD)~(0x8000 | 0x0010); }
/* the same for keys: only these reach the game (moving, select = H or Enter, back = J, tabs = K and L; Tab is its Start) */
static int cre_key_ok(int vk) {
    return vk == VK_UP || vk == VK_DOWN || vk == VK_LEFT || vk == VK_RIGHT || vk == VK_RETURN || vk == VK_ESCAPE || vk == VK_BACK || vk == 'H' || vk == 'J' || vk == 'K' || vk == 'L' || vk == 'W' || vk == 'A' || vk == 'S' || vk == 'D';
}
/* the buttons the game may see */
static WORD pm_mask(WORD b, int flags) {
    if (!(flags & PM_ON)) return b;
    b &= (WORD)~0x0010;
    if ((b & 0x0020) && !(flags & PM_LIST)) b &= (WORD)~(0x1000 | (flags & PM_REC ? 0 : 0x4000));   /* Back + A / X */
    return b;
}
/* a new press that is the menu's: its PAD code, or 0 */
static int pm_code(WORD b, WORD prev, int flags) {
    WORD d = b & (WORD)~prev;
    if (!(flags & PM_ON) || (flags & PM_LIST)) return 0;
    if (d & 0x0010) return PM_CODE_MENU;
    if ((b & 0x0020) && (d & 0x1000)) return PM_CODE_RESET;
    if ((b & 0x0020) && (d & 0x4000) && !(flags & PM_REC)) return PM_CODE_MENU;
    return 0;
}
/* a key in one of our menus over the game: its PAD code, or 0. The launcher's keys (ui/input-mode.js): WASD moves, Q / E the pages,
 * Space (or Enter) selects, Tab (or Esc) goes back; the arrows do nothing. rep: held down - moves repeat, the rest do not */
static int pm_menu_key(int vk, int rep) {
    switch (vk) { case 'W': return 1; case 'S': return 2; case 'A': return 3; case 'D': return 4; }
    if (rep) return 0;
    switch (vk) {
        case 'Q': case VK_PRIOR: return PM_CODE_LB;
        case 'E': case VK_NEXT: return PM_CODE_RB;
        case VK_RETURN: case VK_SPACE: return 5;
        case VK_TAB: case VK_ESCAPE: return 6;
    }
    return 0;
}
/* a key: 0 = the game's, -1 = nobody's (Tab would open the game's pause menu over a list), else its PAD code */
static int pm_key(int vk, int flags) {
    if (!(flags & PM_ON)) return 0;
    if (vk == VK_TAB) return flags & PM_LIST ? -1 : PM_CODE_MENU;
    if (vk == VK_ESCAPE && !(flags & PM_LIST)) return PM_CODE_MENU;
    return 0;
}
/* buttons held while the overlay had the pad stay away from the game until they are let go (the A that closed the menu
 * must not hit). PM_HAD marks "captured at the last read": a press can open and shut the menu between two reads. */
#define PM_HAD 0x0800                                          /* a bit no pad button uses */
static WORD pm_release(WORD b, int captured, WORD *stuck) {
    if (captured) { *stuck = (WORD)(b | PM_HAD); return 0; }
    *stuck = *stuck & PM_HAD ? b : (WORD)(*stuck & b);
    return b & (WORD)~*stuck;
}
