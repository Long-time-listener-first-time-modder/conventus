"""Keyboard -> overlay check in the real game: the game parked on its main menu, this script plays the bridge on UDP
7471 (shows an overlay view, counts PAD packets), real keystrokes go to the game window (tools/keys.py).
Expected: Down, Return, Escape, Up arrive as PAD 2, 5, 6, 1 and the game's own menu does not move (screen grabs).
Exit 0 when all four arrived."""
import os, sys, time, json, socket, subprocess, threading
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A

VIEW = json.dumps({"title": "KEY TEST", "timer": 30, "timerHot": False, "list": False,
                   "items": [{"label": x, "sel": i == 0} for i, x in enumerate(["Rematch", "Stage Select", "Character Select", "Return to Search", "OK"])],
                   "lines": ["Keyboard check"]}).encode()
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", 7471)); s.settimeout(0.1)
ov = None; pads = []; stop = False
def loop():
    global ov
    last = 0
    while not stop:
        try:
            b, addr = s.recvfrom(64)
            if b[:2] == b"S6" and b[3] == 1: ov = addr
            if b[:2] == b"S6" and b[3] == 3: pads.append(b[4])
        except socket.timeout: pass
        if ov and time.time() - last > 0.25: s.sendto(b"S6\x01\x04" + VIEW, ov); last = time.time()
threading.Thread(target=loop, daemon=True).start()
rc = 1
try:
    open(os.path.join(A.MOD, "sc6probe_park.txt"), "w").write("park\n")
    A.launch()
    A.wait_for(lambda: "SCENE now MainMenuScene" in A.read(A.UE4SS_LOG), 150, 2, "main menu")
    A.wait_for(lambda: ov is not None, 10, 0.5, "overlay HELLO")
    time.sleep(1.5)
    A.shot("keys_before")
    print(subprocess.run(["python", "-I", os.path.join(A.ROOT, "tools", "keys.py"), "DOWN", "RETURN", "ESCAPE", "UP"], capture_output=True, text=True).stdout.strip())
    time.sleep(1)
    A.shot("keys_after")
    print("PAD packets:", pads)
    rc = 0 if pads == [2, 5, 6, 1] else 1
finally:
    stop = True
    A.close()
sys.exit(rc)
