"""Unattended game runs: launch Soul Calibur VI, drive the menus with sc6hook's virtual pads, run the lab, close.

Subcommands (python tools/autorun.py <cmd> ...):
  launch                  start the game (if not running) and wait until the mod and the virtual pads are ready
  shot NAME               capture the game window to _lab/shots/NAME.png (works while the window is covered)
  pad "CMD; CMD; ..."     run a pad script (see hook/autopad.inc.c), e.g. pad "0 A 100; wait 800; 0 DOWN 100"
  padoff                  give the pads back to the real controllers
  tovs                    from launch to a Versus match (offline, both slots on the virtual pads); exits 0 when the
                          battle has started
  lab CTL [--timeout S]   arm sc6hook_ctl.txt with CTL (e.g. "mode=rblab rbdet=300 rbreps=3 rbfix=4 rbresim=150"),
                          wait for the lab to finish (or a crash/timeout), copy the outputs to _lab/auto-<time>/
  close                   close the game (WM_CLOSE, then kill after 20 s)
  full CTL                launch, tovs, lab CTL, close; retries the menu part once after a relaunch
  ggpo [--seconds S] [--latency MS] [--jitter MS] [--loss P] [--delay D]
                          GGPO rollback match against a scripted GGPO peer (hook/out/test_ggpo.exe peer, UDP 7581/7582/7591/7592) through
                          tools/netrelay.js: game = side 1, both sides scripted (gtest=1); launch, tovs, play S seconds
                          of battle with a capture every 10 s, close; outputs in _lab/ggpo-<time>/
Everything is logged to _lab/autorun.log. Never touches online modes: the menu path only uses OFFLINE > VERSUS.
"""
import ctypes
import ctypes.wintypes as wt
import datetime
import os
import re
import shutil
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WIN64 = r"E:\Game Libraries\SteamLibrary\steamapps\common\SoulcaliburVI\SoulcaliburVI\Binaries\Win64"
MOD = os.path.join(WIN64, "ue4ss", "Mods", "SC6NetplayProbe")
UE4SS_LOG = os.path.join(WIN64, "ue4ss", "UE4SS.log")
HOOK_LOG = os.path.join(MOD, "sc6hook.log")
CRASHES = os.path.join(os.environ.get("LOCALAPPDATA", ""), "SoulcaliburVI", "Saved", "Crashes")
EXE = "SoulcaliburVI.exe"
LAB = os.path.join(ROOT, "_lab")
LOG = os.path.join(LAB, "autorun.log")

user32 = ctypes.WinDLL("user32", use_last_error=True)
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)   # per-monitor aware: window and screen coordinates in real pixels
except Exception:
    user32.SetProcessDPIAware()


def log(msg):
    line = f"[{datetime.datetime.now():%H:%M:%S}] {msg}"
    print(line, flush=True)
    os.makedirs(LAB, exist_ok=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def game_pid():
    out = subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {EXE}", "/FO", "CSV", "/NH"], capture_output=True, text=True).stdout
    m = re.search(r'"%s","(\d+)"' % re.escape(EXE), out)
    return int(m.group(1)) if m else None


def read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return ""


def wait_for(pred, timeout, step=1.0, what="", need_game=True):
    end = time.time() + timeout
    while time.time() < end:
        v = pred()
        if v:
            return v
        if need_game and not game_pid():
            log(f"game exited while waiting for {what}")
            return None
        time.sleep(step)
    log(f"timeout ({timeout:.0f} s) waiting for {what}")
    return None


def crash_since(t0):
    if not os.path.isdir(CRASHES):
        return None
    for d in os.listdir(CRASHES):
        p = os.path.join(CRASHES, d)
        if os.path.getmtime(p) >= t0:
            return p
    return None


# ---------- window capture ----------
def game_hwnd():
    pid = game_pid()
    if not pid:
        return None
    found = []
    PROC = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def cb(h, _):
        p = wt.DWORD()
        user32.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value == pid and user32.IsWindowVisible(h):
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(h, cls, 64)
            r = wt.RECT()
            user32.GetClientRect(h, ctypes.byref(r))
            if cls.value == "UnrealWindow" and r.right > 400:
                found.append(h)
        return True
    user32.EnumWindows(PROC(cb), 0)
    return found[0] if found else None


def focus(h=None):
    """Bring the game window to the front (AttachThreadInput trick) and tell UE it is active: UE4 ignores controller
    input while the application is inactive."""
    h = h or game_hwnd()
    if not h:
        return False
    k32 = ctypes.WinDLL("kernel32")
    if user32.GetForegroundWindow() != h:
        # Windows only lets the process that got the last input change the foreground window, so click the game
        # window (bottom-right area, clear of the UE4SS debug/console windows) with a real input event.
        r = wt.RECT(); user32.GetWindowRect(h, ctypes.byref(r))
        x, y = r.left + (r.right - r.left) * 85 // 100, r.top + (r.bottom - r.top) * 80 // 100
        if user32.WindowFromPoint(wt.POINT(x, y)) == h:
            user32.SetCursorPos(x, y)
            user32.mouse_event(0x0002, 0, 0, 0, 0); time.sleep(0.05); user32.mouse_event(0x0004, 0, 0, 0, 0)
            time.sleep(0.4)
    if user32.GetForegroundWindow() != h:
        fg = user32.GetForegroundWindow()
        t_fg = user32.GetWindowThreadProcessId(fg, None)
        t_me = k32.GetCurrentThreadId()
        user32.AttachThreadInput(t_me, t_fg, True)
        user32.ShowWindow(h, 9)
        user32.BringWindowToTop(h)
        user32.SetForegroundWindow(h)
        user32.AttachThreadInput(t_me, t_fg, False)
        time.sleep(0.3)
    user32.PostMessageW(h, 0x001C, 1, 0)     # WM_ACTIVATEAPP(TRUE)
    user32.PostMessageW(h, 0x0006, 1, 0)     # WM_ACTIVATE(WA_ACTIVE)
    return user32.GetForegroundWindow() == h


def shot(name):
    """Screen grab of the game window's client area. DirectX output is not captured by PrintWindow, so the window
    is brought to the front first (the game runs borderless on the primary display)."""
    from PIL import ImageGrab
    h = game_hwnd()
    if not h:
        log("shot: no game window")
        return None
    focus(h)
    r = wt.RECT()
    user32.GetClientRect(h, ctypes.byref(r))
    pt = wt.POINT(0, 0)
    user32.ClientToScreen(h, ctypes.byref(pt))
    img = ImageGrab.grab(bbox=(pt.x, pt.y, pt.x + r.right, pt.y + r.bottom), all_screens=True)
    img.thumbnail((1280, 720))
    os.makedirs(os.path.join(LAB, "shots"), exist_ok=True)
    p = os.path.join(LAB, "shots", f"{name}.png")
    img.save(p)
    if name != "_now":
        log(f"shot {p} (foreground={'yes' if user32.GetForegroundWindow() == h else 'NO'})")
    return p


# ---------- pads ----------
_seq = [int(time.time())]


def pad(script, timeout=120):
    focus()
    _seq[0] += 1
    seq = _seq[0]
    cmds = [c.strip() for c in script.replace("\n", ";").split(";") if c.strip()]
    ack = os.path.join(MOD, "sc6hook_padack.txt")
    with open(os.path.join(MOD, "sc6hook_pad.txt"), "w") as f:
        f.write(f"seq={seq} on\n" + "\n".join(cmds) + "\n")
    ok = wait_for(lambda: f"seq={seq} " in read(ack), timeout, 0.2, f"pad script {seq}")
    if ok and "errors" in read(ack):
        log(f"pad script {seq}: some lines not understood: {cmds}")
    return bool(ok)


def padoff():
    _seq[0] += 1
    with open(os.path.join(MOD, "sc6hook_pad.txt"), "w") as f:
        f.write(f"seq={_seq[0]} off\n")


# ---------- launch / close ----------
def launch():
    t0 = time.time()
    if not game_pid():
        for p in (os.path.join(MOD, "sc6hook_pad.txt"), os.path.join(MOD, "sc6hook_padack.txt"), HOOK_LOG):
            if os.path.exists(p):
                os.remove(p)
        log("launching the game")
        os.startfile("steam://rungameid/544750")
        if not wait_for(game_pid, 90, 2, "game process", need_game=False):
            return False
    else:
        log(f"game already running (pid {game_pid()})")
    if not wait_for(lambda: "autopad: XInputGetState import patched" in read(HOOK_LOG), 120, 1, "sc6hook autopad"):
        return False
    fresh = lambda p: os.path.exists(p) and os.path.getmtime(p) >= t0 - 1
    if not wait_for(lambda: fresh(UE4SS_LOG) and "probe loaded" in read(UE4SS_LOG), 120, 1, "probe loaded"):
        return False
    if not wait_for(game_hwnd, 60, 1, "game window"):
        return False
    log(f"game ready after {time.time() - t0:.0f} s (pid {game_pid()})")
    return True


def close():
    pid = game_pid()
    if not pid:
        log("close: game not running")
        return True
    padoff()
    with open(os.path.join(MOD, "sc6hook_ctl.txt"), "w") as f:
        f.write("mode=off\n")
    subprocess.run(["taskkill", "/PID", str(pid)], capture_output=True)
    for _ in range(20):
        time.sleep(1)
        if not game_pid():
            log("game closed")
            return True
    subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True)
    time.sleep(3)
    log("game killed (did not close in 20 s)")
    return not game_pid()


# ---------- menus ----------
def in_battle():
    """True once the mod has published a live input log (it does so at the battle's stage intro)."""
    m = re.findall(r"battle: input log ([0-9A-Fa-f]+)", read(HOOK_LOG))
    return bool(m) and int(m[-1], 16) != 0


REFS = os.path.join(ROOT, "tools", "autorun_refs")


# Optional crop per reference (the Versus and Arcade boxes look alike as a whole; their option labels differ).
REF_BOX = {"vssettings": (360, 150, 540, 345),
           "p1prompt": (105, 265, 600, 455), "p2prompt": (680, 265, 1190, 460)}   # char select "Press START" popups


def screen_score(name, tries=3):
    """Mean grey-level difference (0-255) between the game window and a reference capture; < 15 = same screen.
    Best of a few grabs: a grab can catch a half-presented frame."""
    from PIL import Image, ImageChops, ImageStat
    box = REF_BOX.get(name)
    ref = Image.open(os.path.join(REFS, f"{name}.png")).convert("L")
    if box:
        ref = ref.crop(box)
    size = (90, 98) if box else (64, 36)
    ref = ref.resize(size)
    best = 255.0
    for _ in range(tries):
        p = shot("_now")
        if not p:
            return 255.0
        a = Image.open(p).convert("L")
        if box:
            a = a.crop(box)
        best = min(best, ImageStat.Stat(ImageChops.difference(a.resize(size), ref)).mean[0])
        if best < 15:
            break
        time.sleep(0.3)
    return best


def wait_screen(name, timeout, every=2.0):
    end = time.time() + timeout
    while time.time() < end:
        sc = screen_score(name)
        if sc < 15:
            log(f"screen '{name}' (score {sc:.1f})")
            return True
        time.sleep(every)
    log(f"screen '{name}' not reached in {timeout} s")
    shot(f"fail_{name}_{int(time.time())}")
    return False


# Menu path learned on screen 2026-11-23 (MODLOG "Unattended runs"). Fresh launch: main menu cursor on MISSION.
def tovs():
    if not wait_screen("title", 120):
        return False
    pad("wait 1500")                       # let UE see the virtual pads as connected before the first press
    for _ in range(5):                     # the first press after a pad connects can be lost
        pad("0 A 150")
        time.sleep(4)
        if screen_score("title") >= 15:
            break
    if not wait_screen("mainmenu", 90):    # "Checking downloadable content..." comes first
        return False
    pad("0 DOWN 100; 0 DOWN 100; 0 DOWN 100; wait 400; 0 A 120")   # BATTLE
    if not wait_screen("battle", 10, 1.0):
        return False
    for attempt in range(3):                                        # VERSUS -> settings box
        pad("wait 500; 0 DOWN 100; wait 500; 0 A 120")
        time.sleep(1.5)
        if wait_screen("vssettings", 5, 1.0):
            break
        # A lost DOWN opens ARCADE (whose box offers ranked standby): never confirm anything there, back out.
        log(f"tovs: wrong box after VERSUS attempt {attempt + 1}; backing out")
        pad("0 B 120")
        time.sleep(1.5)
        if not wait_screen("battle", 6, 1.0):
            return False
    else:
        return False
    pad("1 START 150; wait 800")                                    # register a 2P controller
    # Player: RIGHT stops at the last option, Player vs Player. Battle Time: RIGHT stops at infinity.
    pad("0 DOWN 100; wait 300; " + "0 RIGHT 100; " * 4 + "0 DOWN 100; 0 DOWN 100; wait 300; " + "0 RIGHT 100; " * 8)
    shot("tovs_settings")
    pad("0 UP 100; 0 UP 100; 0 UP 100; wait 300; 0 A 120")         # Start VS Battle
    if not wait_screen("charselect", 30, 1.0):
        return False
    # Each player's "Press START on the controller you wish to use" popup: wait for it, press, check it went away.
    for prompt, p in (("p1prompt", 0), ("p2prompt", 1)):
        if not wait_screen(prompt, 10, 0.5):
            return False
        for attempt in range(4):
            pad(f"wait 300; {p} START 150")
            time.sleep(1.2)
            if screen_score(prompt) >= 15:
                break
            log(f"tovs: {prompt} still up after START (attempt {attempt + 1})")
        else:
            return False
    pad("wait 500; 0 A 120; wait 400; 1 A 120; wait 1200; 0 A 120; wait 400; 1 A 120")   # character, then colour
    time.sleep(4)
    shot("tovs_stage")
    pad("0 A 120")                         # stage: whatever the cursor is on
    ok = wait_for(in_battle, 60, 1, "battle start")
    log("tovs: in battle" if ok else "tovs: did not reach a battle")
    return bool(ok)


class PeakMeter:
    """Windows output peak level (IAudioMeterInformation on the default render endpoint), sampled every ~10 ms on a
    thread. Written to <out>/audio_peak.csv as 'HH:MM:SS.mmm,peak'. Plain COM through ctypes, no extra packages."""

    def __init__(self):
        import threading
        self.rows, self.stop, self.t = [], False, threading.Thread(target=self.run, daemon=True)

    def run(self):
        ole = ctypes.WinDLL("ole32")
        ole.CoInitializeEx(None, 0)
        class GUID(ctypes.Structure):
            _fields_ = [("a", ctypes.c_uint32), ("b", ctypes.c_uint16), ("c", ctypes.c_uint16), ("d", ctypes.c_ubyte * 8)]
        def guid(s):
            g = GUID(); ole.CLSIDFromString(ctypes.c_wchar_p("{" + s + "}"), ctypes.byref(g)); return g
        def call(obj, idx, restype, *args):
            vt = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
            f = ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *[type(a) if isinstance(a, ctypes._SimpleCData) else ctypes.c_void_p for a in args])(vt[idx])
            return f(obj, *args)
        enum = ctypes.c_void_p()
        if ole.CoCreateInstance(ctypes.byref(guid("BCDE0395-E52F-467C-8E3D-C4579291692E")), None, 1,
                                ctypes.byref(guid("A95664D2-9614-4F35-A746-DE8DB63617E6")), ctypes.byref(enum)):
            log("audio meter: no device enumerator"); return
        dev = ctypes.c_void_p()
        if call(enum.value, 4, ctypes.c_long, ctypes.c_int(0), ctypes.c_int(0), ctypes.byref(dev)):
            log("audio meter: no default output device"); return
        meter = ctypes.c_void_p()
        if call(dev.value, 3, ctypes.c_long, ctypes.byref(guid("C02216F6-8C67-4B5B-9D00-D008E73E0064")), ctypes.c_uint32(1),
                ctypes.c_void_p(None), ctypes.byref(meter)):
            log("audio meter: Activate failed"); return
        v = ctypes.c_float()
        while not self.stop:
            call(meter.value, 3, ctypes.c_long, ctypes.byref(v))
            self.rows.append((datetime.datetime.now().strftime("%H:%M:%S.%f")[:-3], v.value))
            time.sleep(0.01)

    def start(self):
        self.t.start(); return self

    def save(self, path):
        self.stop = True; self.t.join(2)
        with open(path, "w") as f:
            f.writelines(f"{t},{p:.4f}\n" for t, p in self.rows)
        log(f"audio meter: {len(self.rows)} samples -> {path}")


AUDIO_FILE = os.path.join(MOD, "sc6probe_audio.txt")


def lab(ctl, timeout=600, audio=None):
    """audio: e.g. "BGM=0" -> CriWare category volumes for the lab's duration (runtime only, reset afterwards)."""
    t0 = time.time()
    if audio:
        with open(AUDIO_FILE, "w") as f:
            f.write(audio.replace(",", "\n") + "\n")
        log(f"audio categories: {audio}")
    rb = os.path.join(MOD, "sc6hook_rb.txt")
    for p in os.listdir(MOD):
        if p.startswith(("sc6hook_rb", "sc6hook_obj", "sc6hook_events")):
            os.remove(os.path.join(MOD, p))
    with open(os.path.join(MOD, "sc6hook_ctl.txt"), "w") as f:
        f.write(ctl + "\n")
    log(f"lab armed: {ctl}")
    m = re.search(r"rbreps=(\d+)", ctl)
    reps = int(m.group(1)) if m else 3
    meter = PeakMeter().start()
    marker = "rbko: done" if "rbko=1" in ctl else "all %d reps done" % reps
    if "rbko=1" in ctl:
        timeout = max(timeout, 420)
    last_shot = [time.time()]
    def check():
        if time.time() - last_shot[0] > (2 if "rbhudtest=1" in ctl else 60):
            last_shot[0] = time.time(); shot(f"lab_{datetime.datetime.now():%H%M%S}")
        return marker in read(rb) or crash_since(t0)
    done = wait_for(check, timeout, 2, "lab results")
    out = os.path.join(LAB, f"auto-{datetime.datetime.now():%m%d-%H%M%S}")
    os.makedirs(out, exist_ok=True)
    meter.save(os.path.join(out, "audio_peak.csv"))
    for p in os.listdir(MOD):
        if p.startswith(("sc6hook_rb", "sc6hook_obj", "sc6hook_events")) or p == "sc6hook.log":
            shutil.copy(os.path.join(MOD, p), out)
    c = crash_since(t0)
    if c:
        shutil.copytree(c, os.path.join(out, "crash"), dirs_exist_ok=True)
        log(f"CRASH during lab: {c}")
    for line in read(rb).splitlines():
        if "RESULT" in line or "COST" in line or "CHECKSUM" in line or "ABORT" in line or "FAULT" in line:
            log("  " + line)
    log(f"lab outputs in {out}")
    if audio:
        with open(AUDIO_FILE, "w") as f:
            f.write("\n".join(f"{kv.split('=')[0]}=1" for kv in audio.split(",")) + "\n")
    with open(os.path.join(MOD, "sc6hook_ctl.txt"), "w") as f:
        f.write("mode=off\n")
    return bool(done) and not c, out


def full(ctl, audio=None):
    for attempt in (1, 2):
        if not launch():
            close(); continue
        with open(os.path.join(MOD, "sc6hook_ctl.txt"), "w") as f:
            f.write(ctl + "\n")
        if tovs():
            ok, out = lab(ctl, audio=audio)
            padoff()
            close()
            return 0 if ok else 1
        log(f"attempt {attempt}: menus failed; relaunching")
        close()
    return 2


def ggpo(seconds=150, latency=40, jitter=10, loss=0.02, delay=1):
    """Game (side 1) vs a GGPO peer without a game (side 2), both on the scripted inputs of hook/ggpo_script.h."""
    out = os.path.join(LAB, f"ggpo-{datetime.datetime.now():%m%d-%H%M%S}")
    os.makedirs(out, exist_ok=True)
    total = seconds + 400                                   # launch + menus + battle; both helpers are killed at the end
    relay_log = open(os.path.join(out, "netrelay.txt"), "w")
    peer_log = open(os.path.join(out, "peer.txt"), "w")
    relay = subprocess.Popen(["node", os.path.join(ROOT, "tools", "netrelay.js"), "--a", "7581", "--b", "7582",
                              "--latency", str(latency), "--jitter", str(jitter), "--loss", str(loss),
                              "--seconds", str(total), "--raw", "1"], stdout=relay_log, stderr=subprocess.STDOUT)
    peer_exe = os.path.join(out, "test_ggpo.exe")          # own copy: hook/out stays rebuildable during the run
    shutil.copy(os.path.join(ROOT, "hook", "out", "test_ggpo.exe"), peer_exe)
    peer = subprocess.Popen([peer_exe, "peer", "2", "7592", "7582", str(total),
                             str(delay)], stdout=peer_log, stderr=subprocess.STDOUT)
    ctl = f"mode=ggpo side=1 gport=7591 gremote=7581 gdelay={delay} gpdelay={delay} gtest=1 timeout=8000"
    log(f"ggpo: relay {latency}+-{jitter} ms loss {loss}, peer side 2, ctl: {ctl}")
    rc = 2
    try:
        for attempt in (1, 2):
            if not launch():
                close(); continue
            with open(os.path.join(MOD, "sc6hook_ctl.txt"), "w") as f:
                f.write(ctl + "\n")
            t0 = time.time()
            if not tovs():
                log(f"attempt {attempt}: menus failed; relaunching"); close(); continue
            # keep the virtual pads connected (idle): unplugging them pauses the match ("Press START on the controller
            # you wish to use"); the DLL replaces both players' input anyway
            end = time.time() + seconds
            while time.time() < end and game_pid() and not crash_since(t0):
                shot(f"ggpo_{datetime.datetime.now():%H%M%S}")
                time.sleep(10)
            c = crash_since(t0)
            if c:
                shutil.copytree(c, os.path.join(out, "crash"), dirs_exist_ok=True); log(f"CRASH during ggpo: {c}")
            shutil.copy(HOOK_LOG, out)
            stats = [l for l in read(HOOK_LOG).splitlines() if "ggpo: frame=" in l]
            log("  " + (stats[-1] if stats else "(no ggpo stats line)"))
            rc = 1 if c or not game_pid() else 0
            break
    finally:
        with open(os.path.join(MOD, "sc6hook_ctl.txt"), "w") as f:
            f.write("mode=off\n")
        close()
        for p in (peer, relay):
            p.kill()
        relay_log.close(); peer_log.close()
        log(f"ggpo outputs in {out}")
    return rc


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__); return 2
    c = a[0]
    if c == "launch": return 0 if launch() else 1
    if c == "shot": return 0 if shot(a[1]) else 1
    if c == "pad": return 0 if pad(a[1]) else 1
    if c == "padoff": padoff(); return 0
    if c == "tovs": return 0 if tovs() else 1
    if c == "lab":
        t = int(a[a.index("--timeout") + 1]) if "--timeout" in a else 600
        return 0 if lab(a[1], t)[0] else 1
    if c == "close": return 0 if close() else 1
    if c == "full": return full(a[1], a[a.index("--audio") + 1] if "--audio" in a else None)
    if c == "ggpo":
        opt = lambda k, d: type(d)(a[a.index(k) + 1]) if k in a else d
        return ggpo(opt("--seconds", 150), opt("--latency", 40), opt("--jitter", 10), opt("--loss", 0.02), opt("--delay", 1))
    print(__doc__); return 2


if __name__ == "__main__":
    sys.exit(main())
