"""Real keystrokes to the game window (focused first): python tools/keys.py DOWN RETURN ESCAPE UP
Used by tools/two_launchers.js --overlay to check that the keyboard drives the overlay and not the game."""
import sys, time, ctypes, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A

VK = {'UP': 0x26, 'DOWN': 0x28, 'LEFT': 0x25, 'RIGHT': 0x27, 'RETURN': 0x0D, 'ESCAPE': 0x1B, 'SPACE': 0x20}
EXTENDED = {'UP', 'DOWN', 'LEFT', 'RIGHT'}
u = ctypes.windll.user32
h = A.game_hwnd()
if not h:
    print('no game window'); sys.exit(1)
A.focus(h)
time.sleep(0.4)
for name in sys.argv[1:]:
    vk = VK[name]; sc = u.MapVirtualKeyW(vk, 0); ext = 1 if name in EXTENDED else 0
    u.keybd_event(vk, sc, ext, 0); time.sleep(0.08)
    u.keybd_event(vk, sc, ext | 2, 0); time.sleep(0.35)
print('sent', ' '.join(sys.argv[1:]), 'foreground is game:', u.GetForegroundWindow() == h)
