"""During a launcher boot: every 0.1 s, which process owns the window on top at the centre of the primary screen?
Reports every time SoulcaliburVI.exe is the one on top (= the game was visible). Usage: python -I tools/cover_probe.py 60"""
import ctypes, ctypes.wintypes as wt, sys, time
u = ctypes.windll.user32; k = ctypes.windll.kernel32
u.SetProcessDPIAware()
W, H = u.GetSystemMetrics(0), u.GetSystemMetrics(1)
def owner(x, y):
    h = u.WindowFromPoint(wt.POINT(x, y))
    if not h: return '-'
    root = u.GetAncestor(h, 2)
    pid = wt.DWORD(); u.GetWindowThreadProcessId(root, ctypes.byref(pid))
    hp = k.OpenProcess(0x1000, False, pid.value); buf = ctypes.create_unicode_buffer(260); n = wt.DWORD(260)
    if hp: k.QueryFullProcessImageNameW(hp, 0, buf, ctypes.byref(n)); k.CloseHandle(hp)
    return buf.value.rsplit('\\', 1)[-1] or '?'
t0 = time.time(); seen = {}; game_hits = 0; last = None
while time.time() - t0 < float(sys.argv[1] if len(sys.argv) > 1 else 60):
    o = owner(W // 2, H // 2)
    seen[o] = seen.get(o, 0) + 1
    if o.lower() == 'soulcaliburvi.exe':
        game_hits += 1
        if game_hits <= 5: print(f'+{time.time() - t0:5.1f} s  GAME ON TOP')
    if o != last: print(f'+{time.time() - t0:5.1f} s  top: {o}'); last = o
    time.sleep(0.1)
print('samples:', seen, '| game on top:', game_hits)
