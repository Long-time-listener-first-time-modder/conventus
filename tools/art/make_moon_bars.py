# SPDX-License-Identifier: MIT
"""The health bar pack "Conventus Moonlit": the shipped Conventus Gilt pack's layout in the launcher's Moonlit look. The painted moon
stands behind the timer with the sky's clouds round it, the health is a silver-blue brush stroke, won rounds are small moons, the gold is
brushed and the dark parts are midnight blue.

    python tools/art/make_moon_bars.py      writes bridge/src/healthbars-packs/conventus-moonlit.sc6bars
"""
import io
import json
import pathlib
import zipfile
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parents[2]
PACKS, UI = ROOT / 'bridge/src/healthbars-packs', ROOT / 'ui'
NIGHT = ((4, 7, 20), (14, 24, 58), (40, 58, 108), (120, 146, 200))
GOLD = ((52, 36, 12), (176, 134, 58), (228, 190, 110), (255, 246, 220))
rng = np.random.default_rng(27)


def ramp(v, stops):
    v = np.clip(v, 0, 1)
    return np.dstack([np.interp(v, np.linspace(0, 1, len(stops)), [s[i] for s in stops]) for i in range(3)])


def streaks(h, w, across=2.2, along=70):
    """Bristle lines along x, about 0 +- 1."""
    n = np.zeros((h, w))
    for k, a in ((1, .6), (2.3, .4)):
        gh, gw = int(h / across * k) + 3, int(w / along * k) + 3
        g = Image.fromarray(rng.random((gh, gw)).astype(np.float32)).resize((w, h), Image.BICUBIC)
        n += (np.asarray(g) - .5) * 2 * a
    return n


def arr(im):
    return np.asarray(im.convert('RGBA')).astype(np.float64)


def pic(a):
    return Image.fromarray(np.clip(a + .5, 0, 255).astype(np.uint8), 'RGBA')


def lum(a):
    return (a[..., 0] * .3 + a[..., 1] * .59 + a[..., 2] * .11) / 255


def moonlit(im, tone=1.):
    """Gold stays gold, brushed; everything dark or grey turns night blue. The shapes (alpha) stay."""
    a, l = arr(im), None
    l = lum(a)
    w = np.clip((a[..., 0] - a[..., 2] - 14) / 46, 0, 1)[..., None]
    s = streaks(*l.shape)
    gold, blue = ramp(l * 1.02 + s * .11, GOLD), ramp(l * .9 * tone + .16 + s * .07, NIGHT)
    a[..., :3] = gold * w + blue * (1 - w)
    return pic(a)


def tinted(im, stops):
    a = arr(im)
    l = lum(a)
    top = max(.05, float(np.percentile(l[a[..., 3] > 40], 98))) if (a[..., 3] > 40).any() else 1
    a[..., :3] = ramp(l / top * .96 + streaks(*l.shape) * .05, stops)
    return pic(a)


def moon(size, light=1., ring=0.):
    """The launcher's painted moon, size px across; ring: a brushed gold ring that wide around it."""
    k, S = 4, size * 4
    m = Image.open(UI / 'moon-painted.webp').convert('RGBA')
    m = m.crop(m.getchannel('A').point(lambda v: 255 * (v > 128)).getbbox())
    r = int(ring * k)
    d = m.resize((S - 2 * r, S - 2 * r), Image.LANCZOS)
    a = arr(d)
    a[..., :3] *= np.array([.80, .90, 1.12]) * light
    out = Image.new('RGBA', (S, S))
    out.alpha_composite(pic(a), (r, r))
    if r:
        y, x = np.mgrid[0:S, 0:S] + .5 - S / 2
        q, th = np.hypot(x, y), np.arctan2(y, x)
        g = np.interp((th + np.pi) / (2 * np.pi) * 64 + 40 * 0, np.arange(65), np.r_[(t := rng.random(64)), t[:1]])
        line = np.sin(q / k * 3.1 + g * 3) * .5 + (g - .5)
        mid, half = S / 2 - r * .62, r * (.42 + .14 * g)
        c = np.dstack([ramp(.62 + line * .2 - y / S * .35, GOLD), 255 * np.clip((half - np.abs(q - mid)) / k + .5, 0, 1)])
        shade = np.dstack([np.full((S, S, 3), (4, 7, 20)), 200 * np.clip((r * .75 - np.abs(q - mid)) / (k * 1.5), 0, 1)])
        out.alpha_composite(pic(shade))
        out.alpha_composite(pic(c))
    return out.resize((size, size), Image.LANCZOS)


def health(im):
    """A silver-blue stroke, light along its upper half. The game's own division of the picture (its dimmer part) stays."""
    a = arr(im)
    h, w = a.shape[:2]
    l = lum(a)
    part = np.clip(l / np.maximum(l[:, 20:int(w * .6)].mean(1, keepdims=True), .02), .35, 1.15)
    v = (np.arange(h) + .5) / h
    body = np.interp(v, [0, .12, .45, 1], [.80, 1., .74, .30])[:, None] + streaks(h, w, 1.5, 90) * .14 + streaks(h, w, 3, 30) * .05
    a[..., :3] = ramp(body, ((24, 44, 104), (72, 110, 190), (150, 184, 236), (242, 248, 255))) * part[..., None]
    return pic(a)


def clouds(size):
    """The sky's clouds, close round the timer and thinning out along the bars."""
    W, H = size
    out = np.zeros((H, W, 4))
    for i, mirror in ((1, False), (2, True)):
        c = Image.open(UI / f'vs-cloud-{i}.webp').convert('RGBA').crop((400, 300, 1190, 840)).resize((460, 314), Image.LANCZOS)
        c = arr(c.transpose(Image.FLIP_LEFT_RIGHT) if not mirror else c)
        x0 = W // 2 - 390 if not mirror else W // 2 - 70
        y, x = np.mgrid[0:H, 0:W].astype(np.float64)
        t = np.zeros((H, W, 4))
        t[:H, x0:x0 + 460] = c[24:24 + H]
        side = (x - W / 2) * (1 if mirror else -1)
        far = np.hypot(side / 330, (y - 112) / 104)
        t[..., 3] *= np.clip((1.08 - far) * 2.6, 0, 1) * np.clip((side + 60) / 110, 0, 1) * .9
        t[..., :3] = np.clip(t[..., :3] * 1.18, 0, 255)
        a = t[..., 3:] / 255
        out[..., :3] = t[..., :3] * a + out[..., :3] * (1 - a)
        out[..., 3:] = 255 * (a + out[..., 3:] / 255 * (1 - a))
    al = out[..., 3:] / 255
    out[..., :3] = np.where(al > 0, out[..., :3] / np.maximum(al, .01), 0)
    return pic(out)


TIMER = 1.55                                                                          # how much bigger the game shows the timer (bars.json timerScale)
CELL_K = 1 / 3
CELL = (96, 126)                                                                       # one digit: three times the game's 32 x 42


def digit(ch):
    """One number of the timer, filling its cell, as a mask at 4 times the cell's size. The launcher's display letters; their 0-2 are small
    ones and their 1 is an I, so every number is brought to the full height and the 1 gets its flag."""
    f, k = ImageFont.truetype(str(UI / 'fonts/CinzelDecorative.ttf'), 1200), 4
    x0, y0, x1, y1 = f.getbbox(ch)
    g = Image.new('L', (x1 - x0, y1 - y0))
    ImageDraw.Draw(g).text((-x0, -y0), ch, font=f, fill=255)
    if ch == '1':
        w, h = g.size
        t = Image.new('L', (round(w * 1.02), h))
        stem = g.crop((round(w * .3), 0, round(w * .7), h)).crop((0, h // 3, round(w * .4), h // 3 + 1)).getbbox()
        l, r = round(w * .3) + stem[0], round(w * .3) + stem[2]
        t.paste(g.crop((0, h // 2, w, h)), (0, h // 2))                                # the foot
        d = ImageDraw.Draw(t)
        d.rectangle((l, 0, r - 1, h // 2), 255)
        d.polygon([(r - 1, 0), (l, 0), (round(l - w * .27), round(h * .16)), (round(l - w * .22), round(h * .23)), (l, round(h * .17))], 255)
        g = t.crop(t.getbbox())
    H = 114 * k
    W = min(round(g.width * H / g.height * (.9 if ch in '012' else 1)), 88 * k)
    out = Image.new('L', (CELL[0] * k, CELL[1] * k))
    out.paste(g.resize((W, H), Image.LANCZOS), ((out.width - W) // 2, (out.height - H) // 2))
    return out


def lettering(big, size):
    """A mask at 4 times the size -> bold pale gold with a hair of dark blue round it, sharp on a 4K screen too."""
    edge = np.asarray(big.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.GaussianBlur(2)).resize(size, Image.LANCZOS)) / 255.
    core = np.asarray(big.resize(size, Image.LANCZOS)) / 255.
    v = np.linspace(0, 1, size[1])[:, None] * np.ones_like(core)
    k = core[..., None]
    rgb = ramp(1.0 - v * .45 + streaks(size[1], size[0]) * .05, GOLD) * k + np.array([8, 13, 34]) * (1 - k)
    return pic(np.dstack([rgb, 255 * np.clip(np.maximum(core, edge * .9), 0, 1)]))


def digits():
    """The timer's numbers."""
    strip = Image.new('L', (CELL[0] * 40, CELL[1] * 4))
    for i in range(10):
        strip.paste(digit(str(i)), (i * CELL[0] * 4, 0))
    return lettering(strip, (CELL[0] * 10, CELL[1]))


def infinity():
    """Practice's endless timer, 150 x 90 (the game's is 50 x 30): a pen drawn round the loop, thick on the slopes."""
    big = Image.new('L', (600, 360))
    d = ImageDraw.Draw(big)
    for t in np.linspace(0, 2 * np.pi, 3000):
        q = 1 + np.sin(t) ** 2
        x, y = 300 + 252 * np.cos(t) / q, 180 + 330 * np.sin(t) * np.cos(t) / q
        r = 24 + 8 * np.sin(2 * t)
        d.ellipse((x - r, y - r, x + r, y + r), 255)
    return lettering(big.filter(ImageFilter.GaussianBlur(2)), (150, 90))


LEVEL = {'SGTame01': ((8, 16, 48), (52, 88, 170), (128, 168, 232), (232, 242, 255)), 'SGTame02': ((20, 26, 48), (110, 124, 160), (196, 206, 228), (255, 255, 255)),
         'SGTame03': GOLD, 'SGTame04': ((40, 6, 10), (170, 40, 36), (228, 88, 66), (255, 224, 206))}


def main():
    src = zipfile.ZipFile(PACKS / 'conventus-gilt.sc6bars')
    files = {i.filename: src.read(i) for i in src.infolist()}
    j = json.loads(files['bars.json'])
    out = {}
    for name in files:
        if not name.endswith('.png') or name == 'preview.png':
            continue
        n, im = name[:-4], Image.open(io.BytesIO(files[name])).convert('RGBA')
        if n == 'VitalGauge':
            im = health(im)
        elif n == 'TimeBase':
            t = Image.new('RGBA', im.size)
            box = im.getbbox()
            d = 126                                                                    # inside the soul gauges' arcs
            t.alpha_composite(moon(d, .8, 7), ((box[0] + box[2] - d) // 2, (box[1] + box[3] - d) // 2))
            im = t
        elif n == 'TimeCount':
            im = digits()
        elif n == 'TimeCountI':
            im = infinity()
        elif n in LEVEL:
            im = tinted(im, LEVEL[n])
        elif n.startswith('SGMax'):
            im = tinted(im, LEVEL['SGTame04'])
        elif n.startswith('GuardGauge') or n == 'VitalGaugeScale':
            im = tinted(im, ((60, 80, 130), (130, 156, 210), (200, 214, 240), (255, 255, 255)))
        elif n in ('WinMarkerBase', 'WinMarkerLight'):
            t, box = Image.new('RGBA', im.size), im.getbbox()
            cx, cy, d = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2, 20 if n == 'WinMarkerBase' else 16
            if n == 'WinMarkerLight':
                t.alpha_composite(moon(d, 1.12), (round(cx - d / 2), round(cy - d / 2)))
            else:
                big = Image.new('RGBA', (d * 8, d * 8))
                ImageDraw.Draw(big).ellipse((8, 8, d * 8 - 9, d * 8 - 9), (9, 16, 40, 210), (226, 190, 112, 255), 13)
                t.alpha_composite(big.resize((d, d), Image.LANCZOS), (round(cx - d / 2), round(cy - d / 2)))
            im = t
        elif n == 'CockpitBase':
            t = clouds(im.size)
            t.alpha_composite(moonlit(im))
            im = t
        elif n == 'SoulCount' or n.startswith('UI_BA'):
            pass                                                                       # gold lettering already
        else:
            im = moonlit(im)
        out[name] = im
    j.update(name='Conventus Moonlit', author='Conventus', iconFrame='#e2be70', barColors={'full': '#ffffff', 'high': '#ffffff', 'low': '#ffd890', 'danger': '#ff6a50'})
    hexes = lambda s: ['#%02x%02x%02x' % c for c in s]
    for r in j['recolor']:
        for key, stops in LEVEL.items():
            if key in r['pictures']:
                r['ramp'] = ['#000000'] + hexes(stops)[1:]
    j['recolor'][-1]['ramp'] = ['#000000', '#5b76b4', '#e2be70', '#fff6dc']
    out['preview.png'] = preview(out, files['name.ttf'])
    with zipfile.ZipFile(PACKS / 'conventus-moonlit.sc6bars', 'w', zipfile.ZIP_DEFLATED) as z:
        stamp = lambda n: zipfile.ZipInfo(n, (2026, 12, 27, 0, 0, 0))
        j['timerScale'] = TIMER
        z.writestr(stamp('bars.json'), json.dumps(j, indent=2, ensure_ascii=False), zipfile.ZIP_DEFLATED)
        for n, d in files.items():
            if n in out:
                b = io.BytesIO()
                out[n].save(b, 'PNG', optimize=True)
                d = b.getvalue()
            if n != 'bars.json':
                z.writestr(stamp(n), d, zipfile.ZIP_DEFLATED)


def preview(p, font):
    """The pieces put together about as the game does, over the launcher's sky colours, with the lettering below."""
    W, H = 1400, 520
    y = np.linspace(0, 1, H)[:, None] * np.ones((H, W))
    bg = Image.fromarray(ramp(y, ((8, 12, 34), (22, 38, 84), (46, 30, 62), (70, 18, 30))).astype(np.uint8)).convert('RGBA')
    s = W / 1770
    put = lambda im, x, yy, k=1.: bg.alpha_composite(im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS), (round(x), round(yy)))
    cock = p['CockpitBase.png']
    put(cock, 0, 30, s)
    g = p['VitalGauge.png']
    bar = lambda im: put(im, *at, s)
    full = g.crop((0, 0, 470, 21)).resize((690, 21), Image.LANCZOS)
    m = Image.new('L', (690 * 4, 84))
    ImageDraw.Draw(m).polygon([(0, 0), (690 * 4 - 60, 0), (690 * 4, 84), (60, 84)], 255)
    left = full.copy()
    left.putalpha(m.resize((690, 21), Image.LANCZOS))
    at = (46 * s, 30 + 136 * s)
    bar(left)
    hurt = left.transpose(Image.FLIP_LEFT_RIGHT).crop((0, 0, 430, 21))
    at = (1032 * s, 30 + 136 * s)
    bar(hurt)
    t = p['TimeBase.png']
    put(t, (885 - t.width / 2) * s, 30 + 6 * s, s)
    d = p['TimeCount.png']
    for i, n in enumerate((4, 5)):
        k = TIMER * CELL_K
        put(d.crop((n * CELL[0], 0, (n + 1) * CELL[0], CELL[1])), (885 - 31.3 * TIMER + i * 30.6 * TIMER) * s, (30 + (109 - 21 * TIMER) * s), s * k)
    for side in (0, 1):
        for i in range(3):
            b, l = p['WinMarkerBase.png'], p['WinMarkerLight.png']
            x = (700 - i * 40) * s if not side else (1034 + i * 40) * s
            put(b, x, 30 + 180 * s, s * 1.1)
            if i < 2 - side:
                put(l, x + 9 * s * 1.1, 30 + 184 * s, s * 1.1)
    x = 40
    for n in ('SGTame01', 'SGTame02', 'SGTame03', 'SGTame04'):
        im = p[n + '.png']
        put(im.crop(im.getbbox()), x, 400)
        x += 90
    x = 420
    for n in ('UI_BA_logo_Fight', 'UI_BA_logo_KO'):
        im = p[n + '.png']
        im = im.crop(im.getbbox())
        k = 100 / im.height
        put(im, x, 390, k)
        x += im.width * k + 50
    f = ImageFont.truetype(io.BytesIO(font), 40)
    dr = ImageDraw.Draw(bg)
    dr.polygon([(1050, 400), (1350, 400), (1335, 470), (1035, 470)], (9, 16, 40, 255), (226, 190, 112, 255), 2)
    dr.text((1192, 434), 'Ember_Vale', (240, 214, 150), f, 'mm', stroke_width=1, stroke_fill=(30, 22, 8))
    return bg.convert('RGB').convert('RGBA')


if __name__ == '__main__':
    main()
