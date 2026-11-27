# Draws the Conventus icon (gold eight-point star over a pale moon in a gold ring, night-to-crimson disc) and writes
# installer/conventus.ico (16-256 px), ui/icon.png (window / favicon) and installer/out/icon_preview.png.
# Usage: python -I installer/make_icon.py
import math, os
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
c = S / 2

# disc: night sky to crimson
disc = Image.new('RGBA', (S, S), (0, 0, 0, 0))
dd = ImageDraw.Draw(disc)
for y in range(S):
    t = y / S
    col = (int(10 + 120 * t ** 1.6), int(8 + 6 * t), int(22 + 4 * (1 - t)), 255)
    dd.line([(0, y), (S, y)], fill=col)
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).ellipse([40, 40, S - 40, S - 40], fill=255)
img.paste(disc, (0, 0), mask)

# moon glow + moon (upper right of centre)
glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
gx, gy, gr = c + 120, c - 110, 250
ImageDraw.Draw(glow).ellipse([gx - gr - 90, gy - gr - 90, gx + gr + 90, gy + gr + 90], fill=(255, 235, 215, 90))
glow = glow.filter(ImageFilter.GaussianBlur(60))
img = Image.alpha_composite(img, Image.composite(glow, Image.new('RGBA', (S, S)), mask))
d = ImageDraw.Draw(img)
d.ellipse([gx - gr, gy - gr, gx + gr, gy + gr], fill=(244, 232, 214, 255))
for (ox, oy, rr, a) in [(-70, -40, 60, 40), (60, 50, 45, 35), (-20, 90, 35, 30), (90, -80, 30, 28)]:
    d.ellipse([gx + ox - rr, gy + oy - rr, gx + ox + rr, gy + oy + rr], fill=(200, 180, 160, 255))

# gold ring
GOLD, GOLD_HI, DARK = (230, 195, 111, 255), (255, 236, 180, 255), (60, 40, 12, 255)
d.ellipse([40, 40, S - 40, S - 40], outline=DARK, width=46)
d.ellipse([52, 52, S - 52, S - 52], outline=GOLD, width=26)

# eight-point star (the launcher's emblem), dark edge then gold
def star(r_long, r_short, r_diag, r_dshort):
    pts = []
    for i in range(16):
        ang = -math.pi / 2 + i * math.pi / 8
        if i % 4 == 0: r = r_long
        elif i % 2 == 0: r = r_diag
        else: r = r_short if (i // 2) % 2 == 0 else r_dshort
        pts.append((c + r * math.cos(ang), c + r * math.sin(ang)))
    return pts
d.polygon(star(440, 100, 260, 85), fill=DARK)
d.polygon(star(405, 82, 238, 70), fill=GOLD)
# bevel: lighter top-left halves
hi = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(hi).polygon(star(405, 82, 238, 70), fill=GOLD_HI)
cut = Image.new('L', (S, S), 0)
ImageDraw.Draw(cut).polygon([(0, 0), (S, 0), (0, S)], fill=150)
img = Image.alpha_composite(img, Image.composite(hi, Image.new('RGBA', (S, S)), cut))
d = ImageDraw.Draw(img)
d.ellipse([c - 62, c - 62, c + 62, c + 62], fill=DARK)
d.ellipse([c - 44, c - 44, c + 44, c + 44], fill=GOLD_HI)

os.makedirs(os.path.join(HERE, 'out'), exist_ok=True)
img.save(os.path.join(HERE, 'out', 'icon_preview.png'))
img.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, 'ui', 'icon.png'))
img.save(os.path.join(HERE, 'conventus.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('icon written')
