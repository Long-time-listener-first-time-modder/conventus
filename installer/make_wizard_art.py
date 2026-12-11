# Draws the installer's own artwork in the launcher's crimson-moon look (ui/scene.js paintCrimsonSky / paintCrimsonClouds;
# no game-derived art) and writes installer/wizard*.bmp (side picture, 4 DPI sizes) and installer/wizard-small*.bmp
# (top-right badge, 4 sizes). Lettering: white with a gold outline, Windows' Georgia Bold.
# Usage: python -I installer/make_wizard_art.py      (needs Pillow)
import math, os, random
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LACQUER = (14, 18, 32)                                   # ui/style.css --lacquer
GILT, BRONZE, WHITE = (230, 195, 111), (184, 145, 74), (255, 255, 255)
SIDE = [(164, 314), (192, 386), (246, 459), (328, 604)]     # Inno Setup's sizes for 100 / 125 / 150 / 200 % scaling
SMALL = [(55, 55), (64, 68), (83, 80), (110, 106)]
SS = 3                                                   # supersampling: draw large, scale down


def font(px):
    for p in (r'C:\Windows\Fonts\georgiab.ttf', r'C:\Windows\Fonts\timesbd.ttf'):
        if os.path.exists(p):
            return ImageFont.truetype(p, px)
    return ImageFont.load_default()


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def sky(w, h):
    stops = [(0, (2, 2, 8)), (.45, (10, 8, 22)), (.75, (26, 7, 16)), (1, (42, 5, 8))]   # scene.js crimson sky
    img = Image.new('RGB', (w, h))
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / (h - 1)
        for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
            if t0 <= t <= t1:
                d.line([(0, y), (w, y)], fill=lerp(c0, c1, (t - t0) / (t1 - t0)))
                break
    return img


def add(img, layer):
    return ImageChops.add(img, layer)


def stars(img, rnd, mx, my, mr):
    w, h = img.size
    d = ImageDraw.Draw(img)
    for _ in range(int(w * h / 1100)):
        x, y = rnd.random() * w, (rnd.random() ** 1.3) * h * 0.8
        dist = math.hypot(x - mx, y - my)
        if dist < mr * 1.6:
            continue
        a = (0.2 + rnd.random() * 0.8) * min(1, dist / (mr * 3)) * (1 - y / h)
        r = (1.6 if rnd.random() < 0.05 else 0.8) * SS
        c = tuple(int(v * a) + img.getpixel((int(x), int(y)))[i] for i, v in enumerate((255, 240, 230)))
        d.ellipse([x - r, y - r, x + r, y + r], fill=c)


def glow(size, cx, cy, rad, col):
    g = Image.new('RGB', size, (0, 0, 0))
    ImageDraw.Draw(g).ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=col)
    return g.filter(ImageFilter.GaussianBlur(rad * 0.55))


def moon(img, rnd, mx, my, mr):
    img = add(img, glow(img.size, mx, my, mr * 2.6, (46, 40, 36)))
    disc = Image.new('RGB', img.size)
    dd = ImageDraw.Draw(disc)
    for i in range(int(mr), 0, -1):                       # radial shade, lit from the upper left
        t = i / mr
        c = lerp((255, 250, 242), (201, 180, 158), t ** 1.6)
        ox, oy = -mr * 0.3 * (1 - t), -mr * 0.3 * (1 - t)
        dd.ellipse([mx + ox - i, my + oy - i, mx + ox + i, my + oy + i], fill=c)
    face = Image.new('L', img.size, 0)
    fd = ImageDraw.Draw(face)
    for _ in range(6):                                    # seas: soft darker basins, upper left and middle
        a, dist, R = -2.4 + (rnd.random() - .5) * 2.6, (0.15 + rnd.random() * 0.5) * mr, mr * (0.13 + rnd.random() * 0.2)
        sx, sy = mx + math.cos(a) * dist, my + math.sin(a) * dist
        fd.ellipse([sx - R, sy - R, sx + R, sy + R], fill=int(18 + rnd.random() * 16))
    for _ in range(40):                                   # craters
        a, dist, cr = rnd.random() * 6.283, math.sqrt(rnd.random()) * mr * 0.95, mr * (0.02 + rnd.random() ** 4 * 0.1)
        cx, cy = mx + math.cos(a) * dist, my + math.sin(a) * dist
        fd.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], fill=int(14 + rnd.random() * 22))
    face = face.filter(ImageFilter.GaussianBlur(mr * 0.03))
    disc = ImageChops.subtract(disc, Image.merge('RGB', (face, face, face)))
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).ellipse([mx - mr, my - mr, mx + mr, my + mr], fill=255)
    img.paste(disc, (0, 0), mask.filter(ImageFilter.GaussianBlur(SS * 0.6)))
    return img


def clouds(img, rnd, y0, y1):
    # wispy smoke-like banks across the moon (scene.js paintCrimsonClouds): stretched fractal noise under a band mask,
    # pale and moonlit on top, plum and red-tinged low down; thin parts see-through
    w, h = img.size
    dens = Image.new('L', img.size, 0)
    for octave, (cw, ch, amp) in enumerate([(3, 16, 1.0), (7, 36, 0.55), (15, 72, 0.3)]):
        n = Image.new('L', (cw, ch))
        n.putdata([int(rnd.random() * 255 * amp) for _ in range(cw * ch)])
        dens = ImageChops.add(dens, n.resize(img.size, Image.BICUBIC))
    band = Image.new('L', img.size, 0)
    bd = ImageDraw.Draw(band)
    for _ in range(4):
        cy, rh = rnd.uniform(y0, y1), rnd.uniform(h * 0.02, h * 0.045)
        bd.ellipse([-w * 0.3, cy - rh, w * 1.3, cy + rh], fill=255)
    band = band.filter(ImageFilter.GaussianBlur(h * 0.03))
    alpha = ImageChops.multiply(band, dens.point(lambda v: max(0, min(255, (v - 175) * 2.6))))
    alpha = alpha.point(lambda v: int(v * 0.55))
    colour = Image.new('RGB', img.size)
    cd = ImageDraw.Draw(colour)
    for y in range(h):
        t = max(0, min(1, (y - y0) / (y1 - y0)))
        cd.line([(0, y), (w, y)], fill=lerp((186, 178, 200), (150, 52, 70), t))
    return Image.composite(colour, img, alpha)


def fire_glow(img):
    # the fire's red glow rising from below the frame (style.css .crimson-glow)
    w, h = img.size
    g = Image.new('RGB', img.size, (0, 0, 0))
    d = ImageDraw.Draw(g)
    for cx, col in [(0.2, (120, 50, 12)), (0.55, (80, 10, 40)), (0.85, (115, 35, 12))]:
        d.ellipse([w * cx - w * 0.45, h * 0.86, w * cx + w * 0.45, h * 1.2], fill=col)
    return add(img, g.filter(ImageFilter.GaussianBlur(h * 0.06)))


def frame(img, m):
    d = ImageDraw.Draw(img)
    w, h = img.size
    d.rectangle([m, m, w - m - 1, h - m - 1], outline=BRONZE, width=max(1, SS))
    i = m + 3 * SS
    d.rectangle([i, i, w - i - 1, h - i - 1], outline=GILT, width=max(1, SS // 2))


def lettering(img, text, cy, px, outline, spacing=0):
    d = ImageDraw.Draw(img)
    f = font(px)
    width = lambda: d.textlength(text, font=f) + spacing * (len(text) - 1)
    while width() > img.size[0] * 0.82 and px > 8:      # fit the width inside the frame
        px -= 1; f = font(px)
    x = (img.size[0] - width()) / 2
    shadow = Image.new('RGBA', img.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    for pass_ in ('shadow', 'text'):
        xx = x
        for ch in text:
            if pass_ == 'shadow':
                sd.text((xx, cy + outline), ch, font=f, fill=(0, 0, 0, 200), stroke_width=outline * 2, stroke_fill=(0, 0, 0, 200))
            else:
                d.text((xx, cy), ch, font=f, fill=WHITE, stroke_width=outline, stroke_fill=GILT)
            xx += d.textlength(ch, font=f) + spacing
        if pass_ == 'shadow':
            shadow = shadow.filter(ImageFilter.GaussianBlur(outline * 1.5))
            img.paste(shadow, (0, 0), shadow)
    return px


def rule(img, cy, half):
    d = ImageDraw.Draw(img)
    w = img.size[0]
    d.line([(w / 2 - half, cy), (w / 2 + half, cy)], fill=GILT, width=max(1, SS // 2))
    r = 2.2 * SS
    d.polygon([(w / 2, cy - r), (w / 2 + r, cy), (w / 2, cy + r), (w / 2 - r, cy)], fill=GILT)


def side(w, h):
    s = w / 164
    W, H = w * SS, h * SS
    S = s * SS
    rnd = random.Random(777)
    mx, my, mr = W * 0.62, H * 0.24, W * 0.30
    img = sky(W, H)
    stars(img, rnd, mx, my, mr)
    img = moon(img, rnd, mx, my, mr)
    img = clouds(img, rnd, H * 0.22, H * 0.52)
    img = fire_glow(img)
    frame(img, int(5 * S))
    lettering(img, 'SOULCALIBUR VI', int(H * 0.58), int(12 * S), max(1, int(round(0.9 * S))), spacing=1.2 * S)
    lettering(img, 'CONVENTUS', int(H * 0.625), int(24 * S), max(1, int(round(1.6 * S))), spacing=0.6 * S)
    rule(img, int(H * 0.735), W * 0.28)
    lettering(img, 'community netplay', int(H * 0.755), int(10 * S), max(1, int(round(0.6 * S))))
    return img.resize((w, h), Image.LANCZOS)


def small(w, h):
    icon = Image.open(os.path.join(ROOT, 'ui', 'icon.png')).convert('RGBA')
    img = Image.new('RGB', (w, h), LACQUER)
    s = min(w, h)
    icon = icon.resize((s, s), Image.LANCZOS)
    img.paste(icon, ((w - s) // 2, (h - s) // 2), icon)
    return img


for i, (w, h) in enumerate(SIDE):
    side(w, h).save(os.path.join(HERE, 'wizard.bmp' if i == 0 else f'wizard-{w}.bmp'))
for i, (w, h) in enumerate(SMALL):
    small(w, h).save(os.path.join(HERE, 'wizard-small.bmp' if i == 0 else f'wizard-small-{w}.bmp'))
print('wrote', len(SIDE) + len(SMALL), 'images to', HERE)
