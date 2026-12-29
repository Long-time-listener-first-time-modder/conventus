# SPDX-License-Identifier: MIT
import json, math, os, sys, zipfile, io
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from common import *
import fills as F
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from painterly import painterly   # the stage pictures' brushwork (tools/art/painterly.py)

OUT = sys.argv[1]
FONT = sys.argv[2]
W, H = 2400, 320          # master banner (8x the 300x40 plate)
RIM, CH = 34, 62

def octagon(x0, y0, x1, y1, c):
    return [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]

def pm(pts, w=W, h=H): m, d = lmask(h, w); d.polygon(pts, fill=255); return mask_arr(m)

OUTER = octagon(0, 0, W - 1, H - 1, CH)
INNER = octagon(RIM, RIM, W - 1 - RIM, H - 1 - RIM, CH - RIM * 0.42)
M_OUT, M_IN = pm(OUTER), pm(INNER)

def frame(content, metal, seed):
    L = np.array([-0.35, -1.0]); L /= np.linalg.norm(L)
    rim = np.zeros((H, W, 3), np.float32)
    tex = (0.88 + 0.22 * fbm(H, W, 40, seed + 77))[..., None]
    for i in range(8):
        a, b = np.array(OUTER[i], float), np.array(OUTER[(i + 1) % 8], float)
        dvec = b - a; n = np.array([dvec[1], -dvec[0]]); n /= np.linalg.norm(n)
        shade = 0.7 + 0.38 * float(n @ L)
        fm = pm([OUTER[i], OUTER[(i + 1) % 8], INNER[(i + 1) % 8], INNER[i]])
        rim += fm[..., None] * C(metal) * shade
    rim = np.clip(rim * tex, 0, 1)
    inv = Image.fromarray(((1 - M_IN) * 255).astype(np.uint8))
    sh = mask_arr(inv.transform(inv.size, Image.AFFINE, (1, 0, 0, 0, 1, -10)).filter(ImageFilter.GaussianBlur(14)))
    content = content * (1 - 0.6 * sh)[..., None]
    img = content * M_IN[..., None] + rim * (1 - M_IN)[..., None]
    im = to_img(img); d = ImageDraw.Draw(im)
    d.polygon(INNER, outline=rgb255(C(metal) * 0.18), width=6)
    d.line([OUTER[7], OUTER[0], OUTER[1], OUTER[2]], fill=rgb255(np.minimum(C(metal) * 1.45, 1)), width=4)
    d.polygon(OUTER, outline=rgb255(C(metal) * 0.12), width=4)
    rgba = im.convert('RGBA'); rgba.putalpha(Image.fromarray((M_OUT * 255).astype(np.uint8)))
    return rgba

def medallion(im, color, metal):
    cx, cy, R = int(0.12 * W), H // 2, int(H * 0.5) - 2
    S = 2 * R + 4
    x, y = grid(S, S); dx, dy = x - S / 2, y - S / 2; r = np.hypot(dx, dy) / R
    ring = (r <= 1) & (r > 0.78); disc = r <= 0.78
    light = np.clip(0.75 - 0.45 * (dx + dy * 1.6) / (R * 1.9), 0.25, 1.25)
    a = np.zeros((S, S, 3), np.float32)
    a[ring] = (C(metal) * light[..., None])[ring]
    inner = C(color) * 0.72 * (1.1 - 0.5 * r)[..., None] * (0.9 + 0.2 * fbm(S, S, 60, 5))[..., None]
    a[disc] = inner[disc]
    pic = to_img(a); d = ImageDraw.Draw(pic); c = S / 2; bl = R * 0.62; bw = R * 0.09
    pale = rgb255((0.93, 0.9, 0.8)); dark = rgb255((0.1, 0.08, 0.06))
    for sgn in (1, -1):
        ang = math.radians(45 * sgn)
        ux, uy = math.sin(ang), -math.cos(ang); px, py = -uy, ux
        tip = (c + ux * bl, c + uy * bl); base = (c - ux * bl * .75, c - uy * bl * .75)
        blade = [(base[0] + px * bw, base[1] + py * bw), (tip[0] + px * bw * .2, tip[1] + py * bw * .2), tip, (tip[0] - px * bw * .2, tip[1] - py * bw * .2), (base[0] - px * bw, base[1] - py * bw)]
        d.polygon(blade, fill=pale, outline=dark)
        g = (c - ux * bl * .45, c - uy * bl * .45)
        d.line([(g[0] + px * bw * 3, g[1] + py * bw * 3), (g[0] - px * bw * 3, g[1] - py * bw * 3)], fill=pale, width=int(bw * 1.3))
    rr = R * 0.3
    d.ellipse([c - rr, c - rr, c + rr, c + rr], outline=rgb255(C(metal) * 1.1), width=int(R * 0.07))
    d.ellipse([0, 0, S - 1, S - 1], outline=rgb255(C(metal) * 0.2), width=4)
    d.ellipse([R * 0.22 * 1, R * 0.22, S - R * 0.22, S - R * 0.22], outline=rgb255(C(metal) * 0.25), width=4)
    alpha = Image.fromarray(((r <= 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1))
    shadow = Image.new('RGBA', im.size, (0, 0, 0, 0))
    sm = Image.new('L', im.size, 0); sm.paste(alpha, (cx - S // 2 + 8, cy - S // 2 + 8))
    shadow.putalpha(sm.filter(ImageFilter.GaussianBlur(10)).point(lambda v: v * 0.6))
    im.alpha_composite(shadow)
    pr = pic.convert('RGBA'); pr.putalpha(alpha)
    im.alpha_composite(pr, (cx - S // 2, cy - S // 2))

SILVER = (0.72, 0.72, 0.66)
THEMES = [
 dict(id='verdant-filigree', name='Verdant Filigree', fill=F.damask((0.02, 0.22, 0.1), (0.1, 0.55, 0.26)), metal=(0.68, 0.72, 0.6),
      page=(0.02, 0.07, 0.04), accent=(0.55, 0.86, 0.6), name_c=(0.93, 0.98, 0.9)),
 dict(id='ash-filigree', name='Ash Filigree', fill=F.damask((0.08, 0.08, 0.08), (0.3, 0.3, 0.31)), metal=(0.6, 0.6, 0.6),
      page=(0.04, 0.04, 0.045), accent=(0.78, 0.78, 0.8), name_c=(0.95, 0.95, 0.95)),
 dict(id='ember-wall', name='Ember Wall', fill=F.flames, metal=(0.7, 0.58, 0.4),
      page=(0.08, 0.02, 0.01), accent=(1.0, 0.62, 0.2), name_c=(1.0, 0.96, 0.85)),
 dict(id='crest-crimson', name='Crest: Crimson', fill=F.crest((0.78, 0.05, 0.06)), metal=SILVER, crest=(0.78, 0.05, 0.06),
      page=(0.07, 0.01, 0.015), accent=(0.95, 0.35, 0.35), name_c=(1, 0.97, 0.94)),
 dict(id='crest-azure', name='Crest: Azure', fill=F.crest((0.1, 0.32, 0.72)), metal=SILVER, crest=(0.1, 0.32, 0.72),
      page=(0.01, 0.03, 0.08), accent=(0.45, 0.68, 1.0), name_c=(0.95, 0.97, 1)),
 dict(id='crest-jade', name='Crest: Jade', fill=F.crest((0.08, 0.5, 0.22)), metal=SILVER, crest=(0.08, 0.5, 0.22),
      page=(0.01, 0.06, 0.03), accent=(0.45, 0.9, 0.55), name_c=(0.95, 1, 0.95)),
 dict(id='crest-amber', name='Crest: Amber', fill=F.crest((0.86, 0.45, 0.04)), metal=SILVER, crest=(0.86, 0.45, 0.04),
      page=(0.08, 0.04, 0.01), accent=(1.0, 0.7, 0.3), name_c=(1, 0.98, 0.92), paint=True),
 dict(id='crest-amethyst', name='Crest: Amethyst', fill=F.crest((0.42, 0.22, 0.5)), metal=SILVER, crest=(0.42, 0.22, 0.5),
      page=(0.05, 0.02, 0.06), accent=(0.78, 0.6, 0.95), name_c=(0.98, 0.95, 1)),
 dict(id='plain-steel', name='Plain Steel', fill=F.steel, metal=(0.55, 0.56, 0.6),
      page=(0.06, 0.065, 0.07), accent=(0.8, 0.82, 0.86), name_c=(0.1, 0.1, 0.12), name_o=(0.92, 0.93, 0.95)),
 dict(id='holo-glass', name='Holo Glass', fill=F.holo, metal=(0.55, 0.72, 0.78),
      page=(0.0, 0.05, 0.08), accent=(0.45, 0.92, 1.0), name_c=(0.92, 1, 1)),
 dict(id='candy-ribbon', name='Candy Ribbon', fill=F.candy_ribbon, metal=(0.8, 0.7, 0.75),
      page=(0.1, 0.02, 0.07), accent=(1.0, 0.5, 0.78), name_c=(1, 1, 1)),
 dict(id='sprinkle', name='Sprinkle', fill=F.sprinkle, metal=(0.82, 0.74, 0.7),
      page=(0.1, 0.04, 0.07), accent=(1.0, 0.68, 0.82), name_c=(1, 1, 1)),
 dict(id='bubble-garden', name='Bubble Garden', fill=F.bubbles, metal=(0.66, 0.7, 0.6),
      page=(0.02, 0.06, 0.07), accent=(0.5, 0.85, 1.0), name_c=(1, 1, 1)),
 dict(id='serpent-knot', name='Serpent Knot', fill=F.serpents, metal=(0.55, 0.57, 0.45),
      page=(0.03, 0.04, 0.02), accent=(0.7, 0.78, 0.45), name_c=(0.95, 0.96, 0.85)),
 dict(id='street-paint', name='Street Paint', fill=F.street, metal=(0.62, 0.62, 0.58),
      page=(0.05, 0.05, 0.06), accent=(0.3, 0.85, 0.9), name_c=(1, 1, 1)),
 dict(id='hunters-leather', name="Hunter's Leather", fill=F.leather, metal=(0.6, 0.6, 0.48),
      page=(0.04, 0.045, 0.02), accent=(0.85, 0.75, 0.45), name_c=(0.96, 0.93, 0.82)),
]

def rgba_str(c, a=1.0): return 'rgba(%d,%d,%d,%s)' % (*rgb255(c), ('%.2f' % a).rstrip('0').rstrip('.') if a != 1 else '1')

def page_bg(t, seed):
    PW, PH = 1920, 1080
    base = C(t['page']) * (0.75 + 0.5 * fbm(PH, PW, 500, seed))[..., None]
    strip = t['fill'](PW, 360, seed + 11)
    strip = blur(strip, 3) * 0.42
    x, y = grid(PH, PW)
    fade = (np.clip(1 - (y - 140) / 220, 0, 1) ** 1.5)[..., None]
    full = np.zeros((PH, PW, 3), np.float32); full[:360] = strip
    img = full * fade + base * (1 - fade)
    vig = 1 - 0.45 * (((x - PW / 2) / (PW / 2)) ** 2 + ((y - PH * 0.45) / (PH * 0.6)) ** 2)
    img = np.clip(img * np.clip(vig, 0.3, 1)[..., None], 0, 1)
    if t.get('paint'):           # the stage pictures' brushwork; nearly half the original kept so the crest stays clear
        img = painterly(img.astype(np.float32), 1.2, 2, seed + 61, streaks=0.14, drift=0.03, keep=0.45)
    return to_img(img)

def draw_name(im, t, text, area, size):
    d = ImageDraw.Draw(im); f = ImageFont.truetype(FONT, size)
    x0 = int(area[0] * im.width); y = im.height // 2
    d.text((x0, y), text, font=f, anchor='lm', fill=rgb255(t['name_c']), stroke_width=max(2, size // 14), stroke_fill=rgb255(t.get('name_o', (0.05, 0.04, 0.04))))

def mock(t, bg, banner):
    pg = bg.convert('RGBA'); d = ImageDraw.Draw(pg)
    f = ImageFont.truetype(FONT, 34); fs = ImageFont.truetype(FONT, 26)
    bx, by = 260, 110
    b = banner.resize((1400, 187), Image.LANCZOS)
    pg.alpha_composite(b, (bx, by))
    area = t['nameArea']
    draw_name_on = Image.new('RGBA', b.size, (0, 0, 0, 0)); draw_name(draw_name_on, t, 'Late Shift', area, 80)
    pg.alpha_composite(draw_name_on, (bx, by))
    av = 170; ax, ay = bx - av - 30, by + 8
    d.rectangle([ax, ay, ax + av, ay + av], fill=rgb255(C(t['page']) * 2 + 0.05), outline=rgb255(t['accent']), width=4)
    d.text((ax + av / 2, ay + av / 2), 'L', font=ImageFont.truetype(FONT, 100), anchor='mm', fill=rgb255(t['accent']))
    panel = Image.new('RGBA', pg.size, (0, 0, 0, 0)); pd = ImageDraw.Draw(panel)
    px, py, pw, ph = 260, 350, 1400, 620
    pd.rectangle([px, py, px + pw, py + ph], fill=(*rgb255(C(t['page']) * 0.6), 200), outline=(*rgb255(t['accent']), 150), width=2)
    pg.alpha_composite(panel); d = ImageDraw.Draw(pg)
    rows = [('Title', 'Gilded Challenger'), ('Record', '128 - 64'), ('Purist ladder', 'Gold II  1712'), ('No Holds Barred', 'Silver I  1544'), ('Reliability', '98%'), ('Favourite fighter', 'Nightmare')]
    for i, (k, v) in enumerate(rows):
        yy = py + 50 + i * 92
        d.text((px + 50, yy), k, font=f, fill=rgb255(t['accent']))
        d.text((px + pw - 50, yy), v, font=fs, anchor='ra', fill=(240, 236, 226))
        d.line([(px + 50, yy + 62), (px + pw - 50, yy + 62)], fill=(*rgb255(t['accent']), ), width=1)
    return pg.convert('RGB')

os.makedirs(OUT, exist_ok=True)
tiles, plates = [], []
for i, t in enumerate(THEMES):
    seed = 1000 + i * 17
    t['nameArea'] = [0.25, 0.7] if 'crest' in t else [0.06, 0.88]
    content = t['fill'](W, H, seed)
    im = frame(content, t['metal'], seed)
    if 'crest' in t: medallion(im, t['crest'], t['metal'])
    d = os.path.join(OUT, t['id']); os.makedirs(d, exist_ok=True)
    banner = im.resize((1200, 160), Image.LANCZOS); banner.save(os.path.join(d, 'banner.png'), optimize=True)
    plate = im.resize((300, 40), Image.LANCZOS); plate.save(os.path.join(d, 'plate.png'), optimize=True)
    bg = page_bg(t, seed); bg.save(os.path.join(d, 'background.jpg'), quality=88)
    pv = mock(t, bg, im); pv.resize((960, 540), Image.LANCZOS).save(os.path.join(d, 'preview.png'), optimize=True)
    tiles.append((t, pv.resize((480, 270), Image.LANCZOS)))
    p2 = im.resize((600, 80), Image.LANCZOS); draw_name(p2, t, 'Late Shift', t['nameArea'], 34); plates.append((t, p2))
    meta = {
        'format': 1, 'kind': 'profile-theme', 'id': t['id'], 'name': t['name'], 'author': 'Conventus',
        'banner': 'banner.png', 'plate': 'plate.png', 'background': 'background.jpg', 'preview': 'preview.png',
        'nameArea': {'x': t['nameArea'][0], 'w': t['nameArea'][1]},
        'colors': {
            'name': rgba_str(t['name_c']), 'nameOutline': rgba_str(t.get('name_o', (0.05, 0.04, 0.04)), 0.9),
            'accent': rgba_str(t['accent']), 'text': 'rgba(240,236,226,1)', 'muted': 'rgba(240,236,226,0.68)',
            'panel': rgba_str(C(t['page']) * 0.6, 0.78), 'border': rgba_str(t['accent'], 0.55),
        },
    }
    with open(os.path.join(d, 'profile.json'), 'w') as fh: json.dump(meta, fh, indent=2)
    with zipfile.ZipFile(os.path.join(OUT, t['id'] + '.sc6profile'), 'w', zipfile.ZIP_DEFLATED) as z:
        for n in ['profile.json', 'banner.png', 'plate.png', 'background.jpg', 'preview.png']:
            z.write(os.path.join(d, n), n)
    print('done', t['id'], flush=True)

# contact sheets
font_l = ImageFont.truetype(FONT, 22)
cols = 4; tw, th = 480, 270; pad = 16; lab = 36
sheet = Image.new('RGB', (cols * (tw + pad) + pad, 4 * (th + lab + pad) + pad), (18, 18, 20)); sd = ImageDraw.Draw(sheet)
for k, (t, tile) in enumerate(tiles):
    x = pad + (k % cols) * (tw + pad); y = pad + (k // cols) * (th + lab + pad)
    sheet.paste(tile, (x, y)); sd.text((x, y + th + 6), t['name'], font=font_l, fill=(230, 225, 210))
sheet.save(os.path.join(OUT, 'contact-sheet-pages.png'), optimize=True)
ps = Image.new('RGB', (2 * 600 + 3 * pad, 8 * (80 + lab) + pad), (18, 18, 20)); pd = ImageDraw.Draw(ps)
for k, (t, p2) in enumerate(plates):
    x = pad + (k % 2) * (600 + pad); y = pad + (k // 2) * (80 + lab)
    ps.paste(p2, (x, y), p2); pd.text((x + 4, y + 82), t['name'], font=ImageFont.truetype(FONT, 18), fill=(200, 195, 180))
ps.save(os.path.join(OUT, 'contact-sheet-plates.png'), optimize=True)
print('sheets done')
