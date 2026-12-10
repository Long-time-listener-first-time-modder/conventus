# Draws the installer's own artwork (crimson moon, gold-outlined white lettering; no game-derived art) and writes
# installer/wizard*.bmp (side picture, 4 DPI sizes) and installer/wizard-small*.bmp (top-right badge, 4 sizes).
# Usage: python -I installer/make_wizard_art.py      (needs Pillow; lettering uses Windows' Georgia Bold)
import math, os, random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
GOLD, GOLD_DK, WHITE = (230, 195, 111), (150, 108, 40), (255, 255, 255)
SIDE = [(164, 314), (192, 386), (246, 459), (328, 604)]     # Inno Setup's sizes for 100 / 125 / 150 / 200 % scaling
SMALL = [(55, 55), (64, 68), (83, 80), (110, 106)]


def font(px):
    for p in (r'C:\Windows\Fonts\georgiab.ttf', r'C:\Windows\Fonts\timesbd.ttf'):
        if os.path.exists(p):
            return ImageFont.truetype(p, px)
    return ImageFont.load_default()


def sky(w, h, rnd):
    img = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(12 + 140 * t ** 1.7), int(8 + 8 * t), int(26 + 6 * (1 - t))))
    for _ in range(int(w * h / 900)):                                   # stars, fewer toward the horizon
        x, y = rnd.randrange(w), rnd.randrange(int(h * 0.7))
        v = rnd.randrange(120, 255)
        d.point((x, y), fill=(v, v, int(v * 0.9)))
    return img


def moon(img, cx, cy, r):
    glow = Image.new('RGB', img.size, (0, 0, 0))
    ImageDraw.Draw(glow).ellipse([cx - r * 1.9, cy - r * 1.9, cx + r * 1.9, cy + r * 1.9], fill=(150, 70, 60))
    glow = glow.filter(ImageFilter.GaussianBlur(r * 0.9))
    img.paste(Image.eval(glow, lambda v: v), (0, 0), glow.convert('L'))
    d = ImageDraw.Draw(img)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(244, 232, 214))
    for ox, oy, rr, c in [(-.35, -.2, .3, 226), (.3, .25, .22, 222), (-.1, .45, .17, 228), (.45, -.4, .15, 224)]:
        d.ellipse([cx + ox * r - rr * r, cy + oy * r - rr * r, cx + ox * r + rr * r, cy + oy * r + rr * r], fill=(c, c - 14, c - 30))


def fog(img, rnd, y0, y1):
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    w = img.size[0]
    for _ in range(14):
        x, y = rnd.randrange(-w // 4, w), rnd.randrange(y0, y1)
        ew, eh = rnd.randrange(w // 3, w), rnd.randrange(6, 16) * img.size[1] // 314
        d.ellipse([x, y, x + ew, y + eh], fill=(70, 30, 40, rnd.randrange(60, 120)))
    layer = layer.filter(ImageFilter.GaussianBlur(img.size[1] / 60))
    img.paste(layer, (0, 0), layer)


def frame(img, m):
    d = ImageDraw.Draw(img)
    w, h = img.size
    d.rectangle([m, m, w - m - 1, h - m - 1], outline=GOLD_DK, width=max(1, m // 3))
    d.rectangle([m + m, m + m, w - m - m - 1, h - m - m - 1], outline=GOLD, width=1)


def lettering(img, text, cy, px, outline):
    d = ImageDraw.Draw(img)
    f = font(px)
    while d.textlength(text, font=f) > img.size[0] - px and px > 8:      # fit the width
        px -= 1; f = font(px)
    w = d.textlength(text, font=f)
    d.text(((img.size[0] - w) / 2, cy), text, font=f, fill=WHITE, stroke_width=outline, stroke_fill=GOLD)


def side(w, h):
    s = w / 164
    rnd = random.Random(6)
    img = sky(w, h, rnd)
    moon(img, int(w * 0.62), int(h * 0.27), int(w * 0.27))
    fog(img, rnd, int(h * 0.45), int(h * 0.9))
    frame(img, max(3, int(5 * s)))
    lettering(img, 'CONVENTUS', int(h * 0.60), int(22 * s), max(1, int(round(1.5 * s))))
    lettering(img, 'SOULCALIBUR VI', int(h * 0.68), int(12 * s), max(1, int(round(s))))
    lettering(img, 'community netplay', int(h * 0.74), int(10 * s), max(1, int(round(s * 0.7))))
    return img


def small(w, h):
    icon = Image.open(os.path.join(ROOT, 'ui', 'icon.png')).convert('RGBA')
    img = Image.new('RGB', (w, h), (14, 18, 32))
    s = min(w, h)
    icon = icon.resize((s, s), Image.LANCZOS)
    img.paste(icon, ((w - s) // 2, (h - s) // 2), icon)
    return img


for i, (w, h) in enumerate(SIDE):
    side(w, h).save(os.path.join(HERE, 'wizard.bmp' if i == 0 else f'wizard-{w}.bmp'))
for i, (w, h) in enumerate(SMALL):
    small(w, h).save(os.path.join(HERE, 'wizard-small.bmp' if i == 0 else f'wizard-small-{w}.bmp'))
print('wrote', len(SIDE) + len(SMALL), 'images to', HERE)
