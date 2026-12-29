# SPDX-License-Identifier: MIT
# Makes the Conventus icon (the launcher's gold compass star over its painted moon and sky, in a gold ring) from
# installer/art/sky-main.jpg and ui/moon-painted.webp: installer/conventus.ico (16-256 px; setup, shortcuts, Steam) and
# ui/icon.png (window / favicon). Conventus.exe keeps its first icon, starter.ico: the starter never changes (starter.sha256).
# Usage: python -I installer/make_icon.py
import math, os
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
S = 1024
c = S / 2
GOLD, GOLD_HI, BRONZE, DARK = (232, 192, 100), (255, 240, 190), (150, 104, 40), (30, 16, 6)


def circle(r, x=c, y=c):
    m = Image.new('L', (S, S), 0)
    ImageDraw.Draw(m).ellipse([x - r, y - r, x + r, y + r], fill=255)
    return m


def star(long, diag, waist):
    pts = []
    for i in range(16):
        r = (long if i % 4 == 0 else diag) if i % 2 == 0 else waist
        a = -math.pi / 2 + i * math.pi / 8
        pts.append((c + r * math.cos(a), c + r * math.sin(a)))
    return pts


def icon(small):
    """small: for 16-48 px, with a thicker ring and a fatter star so they stay readable."""
    # the painted sky round the moon, its red floor pulled up into the disc
    sky = Image.open(os.path.join(HERE, 'art', 'sky-main.jpg')).convert('RGB')
    img = sky.resize((S, S), Image.LANCZOS, box=(975, 0, 1655, 680))
    red = sky.resize((S, S), Image.LANCZOS, box=(975, 400, 1655, 1080))
    ramp = Image.new('L', (S, S))
    for y in range(S):
        ImageDraw.Draw(ramp).line([(0, y), (S, y)], fill=int(max(0, min(1, (y - S * .60) / (S * .22))) * 255))
    img = ImageEnhance.Color(ImageEnhance.Brightness(Image.composite(red, img, ramp)).enhance(0.72)).enhance(1.3)
    # the moon, bright, upper right of the middle, with its blue glow
    mx, my, mr = c + 95, c - 95, 292
    glow = circle(mr + 70, mx, my).filter(ImageFilter.GaussianBlur(55)).point(lambda v: int(v * .45))
    img = Image.composite(Image.new('RGB', (S, S), (70, 125, 220)), img, glow)
    moon = Image.open(os.path.join(ROOT, 'ui', 'moon-painted.webp')).convert('RGBA')
    moon = moon.crop(moon.getchannel('A').getbbox()).resize((mr * 2, mr * 2), Image.LANCZOS)
    face = ImageEnhance.Contrast(ImageEnhance.Brightness(moon.convert('RGB')).enhance(1.3)).enhance(1.12)
    img.paste(face, (int(mx - mr), int(my - mr)), moon.getchannel('A'))
    # ring: dark, gold with light from the upper left, dark
    outer, width = 500, 74 if small else 50
    light = Image.new('RGB', (S, S))
    for k in range(S * 2):
        t = k / (S * 2)
        ImageDraw.Draw(light).line([(k, 0), (0, k)], fill=tuple(int(a + (b - a) * t) for a, b in zip(GOLD_HI, BRONZE)))
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    out.paste(Image.new('RGB', (S, S), DARK), (0, 0), circle(outer + 10))
    out.paste(light, (0, 0), circle(outer))
    out.paste(Image.new('RGB', (S, S), DARK), (0, 0), circle(outer - width))
    out.paste(img, (0, 0), circle(outer - width - 12))
    # compass star with a shadow; every ray half light, half dark like a cut stone
    long, diag, waist = (450, 270, 112) if small else (440, 262, 84)
    edge = Image.new('L', (S, S), 0)
    ImageDraw.Draw(edge).line(star(long, diag, waist) + star(long, diag, waist)[:2], fill=255, width=44 if small else 26, joint='curve')
    ImageDraw.Draw(edge).polygon(star(long, diag, waist), fill=255)
    shadow = ImageChops.offset(edge.filter(ImageFilter.GaussianBlur(16)), 8, 12).point(lambda v: int(v * .8))
    inside = circle(outer - 6)
    out.paste(Image.new('RGB', (S, S), (0, 0, 0)), (0, 0), ImageChops.multiply(shadow, inside))
    out.paste(Image.new('RGB', (S, S), DARK), (0, 0), ImageChops.multiply(edge, inside))
    d, pts = ImageDraw.Draw(out), star(long, diag, waist)
    for i in range(16):
        d.polygon([(c, c), pts[i], pts[(i + 1) % 16]], fill=((255, 232, 166) if i % 2 else (196, 142, 58)) + (255,))
    for r, col in ((64, DARK), (46, GOLD), (26, GOLD_HI)):
        d.ellipse([c - r, c - r, c + r, c + r], fill=col + (255,))
    return out


big, tiny = icon(False), icon(True)
os.makedirs(os.path.join(HERE, 'out'), exist_ok=True)
big.save(os.path.join(HERE, 'out', 'icon_preview.png'))
big.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, 'ui', 'icon.png'))
sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
frames = [(tiny if n <= 48 else big).resize((n, n), Image.LANCZOS) for n in sizes]
frames[-1].save(os.path.join(HERE, 'conventus.ico'), sizes=[(n, n) for n in sizes], append_images=frames[:-1])
print('icon written')
