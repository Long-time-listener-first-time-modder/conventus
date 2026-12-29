# SPDX-License-Identifier: MIT
"""Draws the button icons for PlayStation, Switch and unknown controllers, in the style of the Xbox set in ui/icons/pad:
the same discs and shoulder shapes (their outlines are taken from that set), the sign cut out. Every sign is drawn here
from lines and circles; no font or other artwork is used. Then run tools/art/gen_pad_icons.py for the game overlay.
  python tools/art/make_pad_sets.py
"""
import math, os, shutil
from PIL import Image, ImageDraw, ImageFilter
from gen_pad_icons import ROOT

DIR, N, K = os.path.join(ROOT, 'ui', 'icons', 'pad'), 100, 8                 # drawn 8 times larger, then reduced


def outline(name):                                                          # an icon of the Xbox set with its letters filled in
    a = Image.open(os.path.join(DIR, name + '.png')).convert('RGBA').getchannel('A').resize((N * K, N * K), Image.LANCZOS)
    solid = a.point(lambda v: 255 if v >= 128 else 0); ImageDraw.floodfill(solid, (0, 0), 128)
    inside = solid.point(lambda v: 0 if v == 128 else 255).resize((N, N), Image.BOX).filter(ImageFilter.MinFilter(5))   # all but its edge
    return Image.composite(Image.new('L', a.size, 255), a, inside.resize(a.size, Image.NEAREST).point(lambda v: 255 if v == 255 else 0))


class Sign:
    def __init__(self, shape):
        self.im = shape.copy(); self.d = ImageDraw.Draw(self.im)

    def line(self, pts, w=8):                                               # a stroke with round ends and corners
        p = [(x * K, y * K) for x, y in pts]; r = w * K / 2
        self.d.line(p, fill=0, width=int(w * K))
        for x, y in p: self.d.ellipse((x - r, y - r, x + r, y + r), fill=0)

    def dot(self, x, y, r): self.d.ellipse(((x - r) * K, (y - r) * K, (x + r) * K, (y + r) * K), fill=0)
    def arc(self, x, y, r, a0, a1, w=8): self.line([(x + r * math.cos(math.radians(a)), y + r * math.sin(math.radians(a))) for a in range(a0, a1 + 1, 4)], w)

    def text(self, s, cx, cy, h=26, w=5.5):                                 # L R Z 1 2, h high, around (cx, cy)
        wd, gap = {c: h * (.3 if c == '1' else .58) for c in s}, h * .3
        x, t, b = cx - (sum(wd.values()) + gap * (len(s) - 1)) / 2, cy - h / 2, cy + h / 2
        for c in s:
            e = x + wd[c]; q = h * .27
            if c == 'L': self.line([(x, t), (x, b), (e, b)], w)
            if c == 'Z': self.line([(x, t), (e, t), (x, b), (e, b)], w)
            if c == '1': self.line([(x, t + h * .2), (e, t), (e, b)], w)
            if c == 'R':
                self.line([(x, b), (x, t), (e - q, t)], w); self.arc(e - q, t + q, q, -90, 90, w); self.line([(e - q, t + 2 * q), (x, t + 2 * q)], w); self.line([(e - q, t + 2 * q), (e, b)], w)
            if c == '2':
                r = wd[c] / 2; self.arc(x + r, t + r, r, -170, 30, w); self.line([(x + r + r * math.cos(.52), t + r + r * .5), (x, b), (e, b)], w)
            x = e + gap
        return self

    def save(self, fam, name):
        os.makedirs(os.path.join(DIR, fam), exist_ok=True)
        im = Image.new('RGBA', (N, N), (0, 0, 0, 0)); im.putalpha(self.im.resize((N, N), Image.LANCZOS)); im.save(os.path.join(DIR, fam, name + '.png'), optimize=True)


disc, side = outline('a'), {k: outline(k) for k in ('lb', 'rb', 'lt', 'rt')}
at = {'lb': (52, 50), 'rb': (48, 50), 'lt': (48, 50), 'rt': (52, 50)}
s = Sign(disc); s.line([(33, 33), (67, 67)]); s.line([(67, 33), (33, 67)]); s.save('ps', 'a')                # Cross
s = Sign(disc); s.arc(50, 50, 21, 0, 360); s.save('ps', 'b')                                                # Circle
s = Sign(disc); s.line([(32, 32), (68, 32), (68, 68), (32, 68), (32, 32), (68, 32)]); s.save('ps', 'x')      # Square
s = Sign(disc); s.line([(50, 25), (73, 64), (27, 64), (50, 25), (73, 64)]); s.save('ps', 'y')               # Triangle
s = Sign(disc)                                                                                              # Create / Share: three rays
for a in (-135, -90, -45): s.line([(50 + r * math.cos(math.radians(a)), 66 + r * math.sin(math.radians(a))) for r in (16, 36)], 7)
s.save('ps', 'view')
for k, t in {'lb': 'L1', 'rb': 'R1', 'lt': 'L2', 'rt': 'R2'}.items(): Sign(side[k]).text(t, *at[k]).save('ps', k)
for k, t in {'lb': 'L', 'rb': 'R', 'lt': 'ZL', 'rt': 'ZR'}.items(): Sign(side[k]).text(t, *at[k]).save('ns', k)
s = Sign(disc); s.line([(30, 50), (70, 50)]); s.save('ns', 'view')                                          # -
s = Sign(disc); s.line([(30, 50), (70, 50)]); s.line([(50, 30), (50, 70)]); s.save('ns', 'menu')            # +
for name, on in {'a': 0, 'b': 1, 'x': 2, 'y': 3}.items():                                                   # by position: bottom, right, left, top
    s = Sign(disc)
    for i, (x, y) in enumerate(((50, 75), (75, 50), (25, 50), (50, 25))): s.dot(x, y, 13 if i == on else 5)
    s.save('any', name)
for name, xbox in {'a': 'b', 'b': 'a', 'x': 'y', 'y': 'x'}.items(): shutil.copyfile(os.path.join(DIR, xbox + '.png'), os.path.join(DIR, 'ns', name + '.png'))   # Nintendo's letters, by position
