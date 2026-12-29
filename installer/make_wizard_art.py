# SPDX-License-Identifier: MIT
# Makes the installer's own artwork from pictures of the launcher's painted sky (installer/art, taken from ui/living-sky.js;
# no game-derived art) and writes installer/steam-art/{cover,hero,wide}.jpg + logo.png, installer/wizard*.bmp (side picture, 4 DPI sizes) and installer/wizard-small*.bmp
# (top-right badge, 4 sizes). Lettering: white with a gold outline, Windows' Georgia Bold.
# Usage: python -I installer/make_wizard_art.py      (needs Pillow)
import os, random
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LACQUER = (10, 17, 41)                                   # the installer's background (sc6netplay.iss)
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


def sky(name, w, h, embers=24, cx=0.5):
    """The launcher's painted sky (installer/art/sky-<name>.jpg, a picture of ui/living-sky.js) with a few embers."""
    img = Image.open(os.path.join(HERE, 'art', f'sky-{name}.jpg')).convert('RGB')
    cw, ch = min(img.width, img.height * w / h), min(img.height, img.width * h / w)      # the part with this shape, centred on cx
    x0 = max(0, min(img.width - cw, img.width * cx - cw / 2))
    img = img.resize((w, h), Image.LANCZOS, box=(x0, 0, x0 + cw, ch))
    rnd, light = random.Random(777), Image.new('RGB', (w, h))
    for _ in range(embers):
        x, y, r = rnd.random() * w, h * (0.42 + 0.56 * rnd.random()), h * (0.0010 + 0.0016 * rnd.random() ** 2)
        k = 0.5 + 0.5 * rnd.random()
        for size, col in ((5, (30, 10, 2)), (2.4, (80, 34, 8)), (1, (255, 190, 110))):
            ImageDraw.Draw(light).ellipse([x - r * size, y - r * size, x + r * size, y + r * size], fill=tuple(int(c * k) for c in col))
    return ImageChops.screen(img, light.filter(ImageFilter.GaussianBlur(h * 0.0008)))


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
    img = sky('main', W, H, cx=0.66)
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

# Steam library pictures: the same sky, the title's lettering
def title(w, gold=((243, 225, 164), (201, 165, 92)), red=((224, 84, 76), (170, 20, 28))):
    """SOUL CALIBUR / VI / CONVENTUS, w wide, in Georgia: gold, red and white with a soft dark shadow."""
    W, S2 = w * 2, w / 300
    out = Image.new('RGBA', (W, int(W * 0.40)))
    big = font(100)
    big = font(int(100 * W * 0.96 / big.getlength('SOUL CALIBUR')))
    vi, small_ = font(int(big.size * 1.12)), ImageFont.truetype(r'C:\Windows\Fonts\georgia.ttf', int(big.size * 0.36))
    y = 0
    for text, f, cols, gap in (('SOUL CALIBUR', big, gold, 0), ('VI', vi, red, 0), ('CONVENTUS', small_, ((255, 255, 255), (235, 232, 225)), small_.size * 0.34)):
        length = f.getlength(text) + gap * (len(text) - 1)
        mask, x = Image.new('L', out.size), (W - length) / 2
        for c in (text if gap else [text]):
            ImageDraw.Draw(mask).text((x, y), c, font=f, fill=255)
            x += f.getlength(c) + gap
        x0, y0, x1, y1 = mask.getbbox()
        dark = mask.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(2.5 * S2)).point(lambda v: min(255, int(v * 1.3)))
        out = Image.alpha_composite(out, Image.merge('RGBA', (*(Image.new('L', out.size),) * 3, dark)))
        ramp = Image.new('RGB', out.size)
        for yy in range(y0, y1):
            ImageDraw.Draw(ramp).line([(0, yy), (W, yy)], fill=lerp(*cols, (yy - y0) / (y1 - y0)))
        out.paste(ramp, (0, 0), mask)
        y += int(f.size * (0.92 if f is big else 1.18))
    return out.resize((w, out.height // 2), Image.LANCZOS)


for name, w, h, part, cy in (('cover', 600, 900, 0.90, 0.67), ('hero', 3840, 1240, 0, 0), ('wide', 920, 430, 0.67, 0.53)):
    img = sky('hero' if name == 'hero' else 'main', w, h, 30, 0.62 if name == 'cover' else 0.5)
    if part:
        lw = int(w * part)
        lt = title(lw)
        img.paste(lt, ((w - lw) // 2, int(h * cy - lt.height / 2)), lt)
    img.save(os.path.join(HERE, 'steam-art', f'{name}.jpg'), quality=90)
logo = Image.new('RGBA', (1280, 720), (0, 0, 0, 0))       # Steam lays it over the hero picture
name = title(1180)
logo.paste(name, (50, (720 - name.height) // 2))
logo.save(os.path.join(HERE, 'steam-art', 'logo.png'))
print('wrote', len(SIDE) + len(SMALL) + 4, 'images to', HERE)
