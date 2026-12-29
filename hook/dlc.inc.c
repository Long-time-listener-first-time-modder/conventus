/* SPDX-License-Identifier: MIT */
/* Owned DLC (Purist / No Holds Barred ranked, design 2026-12-03): ask the game's own Steam API which DLC this account
 * owns and write <mod>\sc6hook_dlc.txt, one line per DLC: "<appid>\t<1 owned|0>\t<name>" (UTF-8). The bridge maps the
 * names to fighters (bridge/src/dlc.js). The game ships Steamworks 1.39 (steam_api64.dll from Steamv139), whose flat
 * API has no SteamApps_v008 accessor, so ISteamApps comes from SteamClient()->GetISteamApps(user, pipe, version).
 * Tried every 2 s from the worker loop until Steam answers (or 60 tries); missing exports = one log line, no file. */
typedef void *(*dlc_client_fn)(void);
typedef int (*dlc_hsteam_fn)(void);
typedef void *(*dlc_getapps_fn)(void *client, int user, int pipe, const char *version);
typedef int (*dlc_count_fn)(void *apps);
typedef unsigned char (*dlc_data_fn)(void *apps, int i, unsigned int *appid, unsigned char *available, char *name, int len);
typedef unsigned char (*dlc_installed_fn)(void *apps, unsigned int appid);   /* also BIsSubscribedApp */

static int g_dlc_done, g_dlc_tries;
static ULONGLONG g_dlc_last;

static void dlc_poll(void) {
    if (g_dlc_done || g_inst != 0) return;
    ULONGLONG now = GetTickCount64();
    if (now - g_dlc_last < 2000) return;
    g_dlc_last = now;
    if (++g_dlc_tries > 60) { g_dlc_done = 1; hlog("dlc: Steam never answered; owned DLC unknown"); return; }
    HMODULE s = GetModuleHandleW(L"steam_api64.dll");
    if (!s) return;
    dlc_client_fn client = (dlc_client_fn)GetProcAddress(s, "SteamClient");
    dlc_hsteam_fn user = (dlc_hsteam_fn)GetProcAddress(s, "SteamAPI_GetHSteamUser");
    dlc_hsteam_fn pipe = (dlc_hsteam_fn)GetProcAddress(s, "SteamAPI_GetHSteamPipe");
    dlc_getapps_fn getapps = (dlc_getapps_fn)GetProcAddress(s, "SteamAPI_ISteamClient_GetISteamApps");
    dlc_count_fn count = (dlc_count_fn)GetProcAddress(s, "SteamAPI_ISteamApps_GetDLCCount");
    dlc_data_fn data = (dlc_data_fn)GetProcAddress(s, "SteamAPI_ISteamApps_BGetDLCDataByIndex");
    dlc_installed_fn installed = (dlc_installed_fn)GetProcAddress(s, "SteamAPI_ISteamApps_BIsDlcInstalled");
    dlc_installed_fn subscribed = (dlc_installed_fn)GetProcAddress(s, "SteamAPI_ISteamApps_BIsSubscribedApp");
    if (!client || !user || !pipe || !getapps || !count || !data || !installed || !subscribed) {
        g_dlc_done = 1; hlog("dlc: steam_api64.dll lacks the DLC exports; owned DLC unknown"); return;
    }
    void *c = client();
    int hu = user(), hp = pipe();
    if (!c || !hu || !hp) return;   /* Steam not initialised yet */
    void *apps = getapps(c, hu, hp, "STEAMAPPS_INTERFACE_VERSION008");
    if (!apps) return;
    int n = count(apps);
    if (n <= 0) return;   /* the DLC list arrives a little after start-up */
    wchar_t tmp[MAX_PATH], dst[MAX_PATH];
    swprintf(tmp, MAX_PATH, L"%ls\\sc6hook_dlc.txt.tmp", g_dir);
    swprintf(dst, MAX_PATH, L"%ls\\sc6hook_dlc.txt", g_dir);
    FILE *f = _wfopen(tmp, L"wb");
    if (!f) return;
    int owned = 0;
    for (int i = 0; i < n; i++) {
        unsigned int id = 0; unsigned char avail = 0; char name[256] = {0};
        if (!data(apps, i, &id, &avail, name, (int)sizeof(name))) continue;
        (void)avail;   /* "available" = on the Steam store, NOT owned */
        int own = subscribed(apps, id) || installed(apps, id);
        owned += own;
        for (char *p = name; *p; p++) if (*p == '\t' || *p == '\r' || *p == '\n') *p = ' ';
        fprintf(f, "%u\t%d\t%s\n", id, own, name);
    }
    fclose(f);
    MoveFileExW(tmp, dst, MOVEFILE_REPLACE_EXISTING);
    g_dlc_done = 1;
    hlog("dlc: %d DLC listed, %d owned", n, owned);
}
