"""Dev tool: map the game's character-select grid (tile -> fighter name). Opens the game's Training character select,
moves the P1 cursor over every tile with the virtual pad, and for each step records which tile has the P1 cursor and
the name banner. Writes _lab/grid_map/sheet.png (tile index + banner) to read the names from, plus a test of the
in-game screenshot command (sc6probe_shot.txt). Usage: python tools/grid_map.py"""
import os, sys, time, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import autorun as A
from PIL import Image, ImageDraw, ImageGrab

OUT = os.path.join(A.LAB, 'grid_map'); os.makedirs(OUT, exist_ok=True)
ROWS = [(92, [487, 565, 640, 715, 792]), (185, [410, 487, 562, 640, 715, 792, 867]), (280, [410, 487, 562, 640, 715, 792, 867]),
        (378, [410, 487, 562, 640, 715, 792, 867]), (470, [487, 565, 640, 715, 792])]
TILES = [(x, y) for y, xs in ROWS for x in xs]          # in a 1280x720 frame

def grab():
    h = A.game_hwnd(); A.focus(); time.sleep(0.25)
    import ctypes, ctypes.wintypes as wt
    r = wt.RECT(); ctypes.windll.user32.GetClientRect(h, ctypes.byref(r))
    p = wt.POINT(0, 0); ctypes.windll.user32.ClientToScreen(h, ctypes.byref(p))
    im = ImageGrab.grab((p.x, p.y, p.x + r.right, p.y + r.bottom), all_screens=True)
    return im.resize((1280, 720))

def cursor_tile(im):
    best, bi = -1, None
    px = im.load()
    for i, (x, y) in enumerate(TILES):
        n = 0
        for dx in range(-40, 41, 2):
            for dy in range(-40, 41, 2):
                if 30 * 30 <= dx * dx + dy * dy <= 42 * 42:
                    r, g, b = px[x + dx, y + dy][:3]
                    if b > 200 and g > 170 and r < 140: n += 1
        if n > best: best, bi = n, i
    return bi

M = A.MOD
open(os.path.join(M, 'sc6hook_ctl.txt'), 'w').write('mode=off\n')
for f in ('sc6hook_window.txt',):
    try: os.remove(os.path.join(M, f))
    except OSError: pass
open(os.path.join(M, 'sc6probe_park.txt'), 'w').write('park\n')
t0 = time.time()
if not A.launch(): sys.exit(2)
A.wait_for(lambda: os.path.getmtime(A.UE4SS_LOG) > t0 and 'direct: parked on the main menu' in A.read(A.UE4SS_LOG), 150, 2, 'parked')
open(os.path.join(M, 'sc6probe_training.txt'), 'w').write('training\n')
A.wait_for(lambda: 'direct: Training mode open' in A.read(A.UE4SS_LOG), 60, 1, 'training')
time.sleep(4)
# in-game screenshot command test
SHOT_DIRS = [os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(A.WIN64))), 'Saved'),
             os.path.join(os.environ['LOCALAPPDATA'], 'SoulcaliburVI', 'Saved')]
pngs = lambda: set(f for d in SHOT_DIRS for f in glob.glob(os.path.join(d, '**', 'Screenshots', '**', '*.png'), recursive=True))
before = pngs()
open(os.path.join(M, 'sc6probe_shot.txt'), 'w').write('shot\n')
time.sleep(4)
new = sorted(pngs() - before)
A.log(f'in-game screenshot: {new}')
if new: Image.open(new[-1]).save(os.path.join(OUT, 'ingame_shot.png'))
# walk the grid: top row first, then each row left->right
seen = {}
def step(btn):
    A.pad(f'0 {btn} 120'); time.sleep(0.5)
    im = grab(); i = cursor_tile(im)
    if i is not None and i not in seen: seen[i] = im.crop((60, 560, 640, 625))
for _ in range(3): step('UP')
for row in range(5):
    for _ in range(4): step('LEFT')
    for _ in range(8): step('RIGHT')
    step('DOWN')
A.padoff()
A.log(f'tiles seen: {sorted(seen)} ({len(seen)} of {len(TILES)})')
sheet = Image.new('RGB', (2 * 600, ((len(seen) + 1) // 2) * 80), (20, 20, 30)); d = ImageDraw.Draw(sheet)
for k, i in enumerate(sorted(seen)):
    sx, sy = (k % 2) * 600, (k // 2) * 80
    sheet.paste(seen[i], (sx + 10, sy + 10)); d.text((sx + 12, sy + 2), f'#{i}', fill=(255, 255, 0))
sheet.save(os.path.join(OUT, 'sheet.png'))
A.close()
