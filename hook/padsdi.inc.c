/* SPDX-License-Identifier: MIT */
/* padsdi.inc.c - keeps the game's own DirectInput plug-in away from the controllers padsdev.inc.c reads, or every press
 * would count twice, once with the wrong button. All DirectInput devices of a process share one method table; its
 * GetDeviceState answers "input lost" for those controllers only. Keyboard, mouse and a controller without a line in the
 * launcher's file are untouched. #included by sc6hook.c. */
typedef HRESULT (WINAPI *DiCreateFn)(HINSTANCE, DWORD, const GUID *, void **, void *);
typedef HRESULT (WINAPI *DiStateFn)(void *, DWORD, void *);
typedef HRESULT (WINAPI *DiInfoFn)(void *, void *);
static DiStateFn g_di_real[2];
#define DI_LOST ((HRESULT)0x8007001EL)
/* the controller behind a DirectInput device: pid << 16 | vid (guidProduct.Data1), 0 = not a controller */
static uint32_t di_id(void *dev) {
    static struct { void *dev; uint32_t id; ULONGLONG at; } c[8]; static SRWLOCK lk = SRWLOCK_INIT;
    ULONGLONG now = GetTickCount64(); uint32_t id = 0;
    AcquireSRWLockExclusive(&lk);
    int old = 0;
    for (int i = 0; i < 8; i++) { if (c[i].dev == dev && now - c[i].at < 1000) { id = c[i].id; ReleaseSRWLockExclusive(&lk); return id; } if (c[i].at < c[old].at) old = i; }
    union { DWORD cb; uint8_t b[1100]; } info; memset(&info, 0, sizeof(info)); info.cb = 1100;   /* DIDEVICEINSTANCEW */
    if (SUCCEEDED(((DiInfoFn)(*(void ***)dev)[15])(dev, &info))) memcpy(&id, info.b + 20, 4);   /* dwSize, guidInstance, guidProduct */
    c[old].dev = dev; c[old].id = id; c[old].at = now;
    ReleaseSRWLockExclusive(&lk);
    return id;
}
static HRESULT di_state(int k, void *dev, DWORD cb, void *data) {
    if (cb != 256 && cb > 20 && pd_owns(di_id(dev))) {      /* 256: a keyboard, 16 / 20: a mouse */
        static LONG once; if (!InterlockedExchange(&once, 1)) hlog("pads: the game's own DirectInput reading of this controller is off");
        return DI_LOST;
    }
    return g_di_real[k](dev, cb, data);
}
static HRESULT WINAPI di_state_w(void *dev, DWORD cb, void *data) { return di_state(0, dev, cb, data); }
static HRESULT WINAPI di_state_a(void *dev, DWORD cb, void *data) { return di_state(1, dev, cb, data); }
static void di_patch(void) {
    static const GUID iid[2] = { { 0xBF798031, 0x483A, 0x4DA2, { 0xAA, 0x99, 0x5D, 0x64, 0xED, 0x36, 0x97, 0x00 } }, { 0xBF798030, 0x483A, 0x4DA2, { 0xAA, 0x99, 0x5D, 0x64, 0xED, 0x36, 0x97, 0x00 } } };
    static const GUID kb = { 0x6F1D2B61, 0xD5A0, 0x11CF, { 0xBF, 0xC7, 0x44, 0x45, 0x53, 0x54, 0x00, 0x00 } };
    typedef HRESULT (WINAPI *DevFn)(void *, const GUID *, void **, void *); typedef ULONG (WINAPI *RelFn)(void *);
    HMODULE m = LoadLibraryW(L"dinput8.dll"); DiCreateFn mk = m ? (DiCreateFn)(void *)GetProcAddress(m, "DirectInput8Create") : NULL;
    if (!mk) { hlog("pads: no DirectInput"); return; }
    for (int k = 0; k < 2; k++) {
        void *di = NULL, *dev = NULL; DWORD old;
        if (FAILED(mk(GetModuleHandleW(NULL), 0x0800, &iid[k], &di, NULL)) || !di) continue;
        if (SUCCEEDED(((DevFn)(*(void ***)di)[3])(di, &kb, &dev, NULL)) && dev) {
            void **slot = &(*(void ***)dev)[9], *mine = k ? (void *)di_state_a : (void *)di_state_w;
            if (*slot != (void *)di_state_w && *slot != (void *)di_state_a && VirtualProtect(slot, sizeof(void *), PAGE_READWRITE, &old)) {
                g_di_real[k] = (DiStateFn)*slot; InterlockedExchangePointer(slot, mine); VirtualProtect(slot, sizeof(void *), old, &old);
            }
            ((RelFn)(*(void ***)dev)[2])(dev);
        }
        ((RelFn)(*(void ***)di)[2])(di);
    }
    hlog("pads: DirectInput guard %s", g_di_real[0] ? "on" : "failed");
}
