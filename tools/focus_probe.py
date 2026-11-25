"""Diagnostics for launcher lag / lost input: samples, every 50 ms for N seconds, the foreground window (process +
class), the game window's visibility, and per-process CPU (SoulcaliburVI, msedge launcher windows, node).
Usage: python -I tools/focus_probe.py [seconds]   Output: transition log + summary."""
import ctypes, ctypes.wintypes as wt, sys, time, subprocess, collections

u = ctypes.windll.user32; k = ctypes.windll.kernel32
SECONDS = float(sys.argv[1]) if len(sys.argv) > 1 else 30

def proc_name(pid):
    h = k.OpenProcess(0x1000, False, pid)
    if not h: return '?'
    buf = ctypes.create_unicode_buffer(260); n = wt.DWORD(260)
    k.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)); k.CloseHandle(h)
    return buf.value.rsplit('\\', 1)[-1]

def win_info(h):
    if not h: return ('none', '', 0)
    pid = wt.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(pid))
    cls = ctypes.create_unicode_buffer(64); u.GetClassNameW(h, cls, 64)
    return (proc_name(pid.value), cls.value, pid.value)

def game_window():
    found = []
    PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
    def cb(h, _):
        name, cls, _pid = win_info(h)
        if name.lower() == 'soulcaliburvi.exe' and cls == 'UnrealWindow' and not u.GetWindow(h, 4): found.append(h)
        return True
    u.EnumWindows(PROC(cb), 0)
    return found[0] if found else None

def cpu_times():
    out = subprocess.run(['powershell', '-NoProfile', '-Command',
        "Get-Process SoulcaliburVI,msedge,node -ErrorAction SilentlyContinue | ForEach-Object { \"$($_.ProcessName) $($_.Id) $($_.CPU)\" }"],
        capture_output=True, text=True).stdout
    t = collections.defaultdict(float)
    for line in out.splitlines():
        p = line.split()
        if len(p) == 3:
            try: t[p[0]] += float(p[2])
            except ValueError: pass
    return t

gw = game_window()
print(f'game window: {gw}')
c0 = cpu_times(); t0 = time.time()
last_fg = None; last_vis = None; fg_changes = 0; vis_changes = 0; fg_count = collections.Counter()
while time.time() - t0 < SECONDS:
    fg = win_info(u.GetForegroundWindow())
    vis = bool(gw and u.IsWindowVisible(gw))
    fg_count[f'{fg[0]}/{fg[1]}'] += 1
    if fg[:2] != last_fg:
        if last_fg is not None: fg_changes += 1
        print(f'{time.time() - t0:6.2f}s foreground -> {fg[0]} [{fg[1]}]'); last_fg = fg[:2]
    if vis != last_vis:
        if last_vis is not None: vis_changes += 1
        print(f'{time.time() - t0:6.2f}s game window visible={vis}'); last_vis = vis
    time.sleep(0.05)
c1 = cpu_times(); dt = time.time() - t0
print(f'--- {dt:.0f} s: foreground changes {fg_changes}, game visibility changes {vis_changes}')
for k_, v in fg_count.most_common(5): print(f'  foreground {k_}: {100 * v / sum(fg_count.values()):.0f}%')
ncpu = __import__('os').cpu_count()
for name in sorted(set(c0) | set(c1)):
    print(f'  CPU {name}: {100 * (c1[name] - c0[name]) / dt:.0f}% of one core ({100 * (c1[name] - c0[name]) / dt / ncpu:.1f}% of {ncpu} cores)')
