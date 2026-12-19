"""Watch the game for a fatal error: one line the moment a crash box opens, the window stops responding or the process
disappears. `python tools/crashwatch.py` runs until stopped; `--once` prints the current state (exit 1 = crashed)."""
import ctypes, ctypes.wintypes as wt, sys, time
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
user32, k32 = ctypes.windll.user32, ctypes.windll.kernel32
EXE = "soulcaliburvi.exe"
PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
k32.OpenProcess.restype = wt.HANDLE
k32.QueryFullProcessImageNameW.argtypes = [wt.HANDLE, wt.DWORD, wt.LPWSTR, ctypes.POINTER(wt.DWORD)]
k32.CloseHandle.argtypes = [wt.HANDLE]
user32.IsHungAppWindow.argtypes = [wt.HWND]


def exe_of(pid):
    h = k32.OpenProcess(0x1000, False, pid)
    if not h:
        return ""
    b, n = ctypes.create_unicode_buffer(520), wt.DWORD(520)
    ok = k32.QueryFullProcessImageNameW(h, 0, b, ctypes.byref(n))
    k32.CloseHandle(h)
    return b.value.rsplit("\\", 1)[-1].lower() if ok else ""


def text(h):
    b = ctypes.create_unicode_buffer(512)
    user32.GetWindowTextW(h, b, 512)
    return b.value


def cls(h):
    b = ctypes.create_unicode_buffer(128)
    user32.GetClassNameW(h, b, 128)
    return b.value


def game_pids():
    n = 4096
    a, got = (wt.DWORD * n)(), wt.DWORD()
    ctypes.windll.psapi.EnumProcesses(a, ctypes.sizeof(a), ctypes.byref(got))
    return {p for p in a[:got.value // 4] if p and exe_of(p) == EXE}


def crash_box(pids):
    """(title, text) of a message box or crash window the game owns."""
    out = []

    def each(h, _):
        pid = wt.DWORD()
        user32.GetWindowThreadProcessId(h, ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(h):
            if cls(h) == "#32770":
                parts = []
                user32.EnumChildWindows(h, PROC(lambda c, __: parts.append(text(c)) or True), 0)
                out.append((text(h), " ".join(p for p in parts if p and p.strip("&") != "OK")[:300]))
            elif "Unreal" in cls(h) and user32.IsHungAppWindow(h):
                out.append(("not responding", text(h)))
        return True
    user32.EnumWindows(PROC(each), 0)
    return out[0] if out else None


def main():
    pids = game_pids()
    if "--once" in sys.argv:
        box = crash_box(pids)
        print(f"CRASH {box[0]}: {box[1]}" if box else "running" if pids else "not running")
        return 1 if box else 0
    last, told = pids, None
    while True:
        pids = game_pids() if not last or time.time() % 1 < 0.3 else last
        box = crash_box(pids)
        if box and box != told:
            print(f"{time.strftime('%H:%M:%S')} GAME CRASH {box[0]}: {box[1]}", flush=True)
        if last - pids:
            print(f"{time.strftime('%H:%M:%S')} game process ended", flush=True)
        told, last = box, pids
        time.sleep(0.25)


if __name__ == "__main__":
    sys.exit(main())
