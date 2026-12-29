# SPDX-License-Identifier: MIT
"""Ruins of the Creators (STG013): the game has no stage picture and no arena shape for it, so both are made here.

    python tools/art/make_ruins.py picture <screenshot 1920x1080>     -> ui/stages/STG013.png
    python tools/art/make_ruins.py shape                              -> ui/stages/STG013-shape.png

picture: our own screenshot (no fighters, no HUD), painted (painterly.py), round with a soft edge like the game's pictures.
shape: the launcher's mask (white, see-through = shape; the theme colours it) in the style of the game's shape pictures. The
outline is the arena's own, from its collision file: an octagon, a double line where there is a wall (the four corner
columns, the stairs and the rock side), nothing on the left and right, which the mod opens for ring outs."""
import os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui', 'stages')


def picture(src):
    from painterly import painterly
    N = 582
    im = Image.open(src).convert('RGB')
    x0, s = 745, 1040                                                   # a corner column with the sea behind it
    im = im.crop((x0, 0, x0 + s, s)).resize((N, N), Image.LANCZOS)
    a = np.clip((np.asarray(im, np.float32) / 255) ** 0.78 * 1.1, 0, 1)
    g = a.mean(-1, keepdims=True); a = np.clip(g + (a - g) * 1.25, 0, 1)
    a = np.clip(painterly(a, 1.0, 2, 13, streaks=0.04, keep=0.4), 0, 1)
    y, x = np.mgrid[0:N, 0:N].astype(np.float32); c = (N - 1) / 2
    r = np.hypot(x - c, y - c) / c
    a = a * (1 - 0.5 * np.clip((r - 0.5) / 0.5, 0, 1) ** 1.4)[..., None]   # darker towards the edge, as the game's
    al = np.clip((1 - r) / 0.05, 0, 1); al = al * al * (3 - 2 * al)
    Image.fromarray((np.dstack([a, al]) * 255 + .5).astype(np.uint8), 'RGBA').save(os.path.join(OUT, 'STG013.png'))


# the arena in the game's units (x to the right, z down), and its walls
ARENA = [(-4.4, -9.8), (4.4, -9.8), (6.2, -8.2), (8.3, -6.2), (9.8, -4.6), (9.8, 4.6), (8.3, 6.2), (6.2, 8.2), (5.7, 9.0), (-5.7, 9.0), (-6.2, 8.2), (-8.3, 6.2), (-9.8, 4.6), (-9.8, -4.6)]
WALLS = [[(-8.3, -6.2), (-6.2, -8.2), (-4.4, -9.8), (4.4, -9.8), (6.2, -8.2), (8.3, -6.2)], [(8.3, 6.2), (6.2, 8.2), (5.4, 9.0), (-5.4, 9.0), (-6.2, 8.2), (-8.3, 6.2)]]


def shape():
    K = 8; N = 136 * K; c = N / 2; U = 2.75 * K
    A = Image.new('L', (N, N), 0)
    g = ImageDraw.Draw(A)
    for r in range(53 * K, 0, -K): g.ellipse([c - r, c - r, c + r, c + r], fill=int(13 * (1 - r / (53 * K)) ** 0.6 + 1))
    for r, w, a in ((63.5, 2, 114), (55, 3, 158)): g.ellipse([c - (r + w / 2) * K, c - (r + w / 2) * K, c + (r + w / 2) * K, c + (r + w / 2) * K], outline=a, width=int(w * K))
    P = lambda p, k=1.0: (c + p[0] * U * k, c + p[1] * U * k)
    m = Image.new('L', (N, N), 0); ImageDraw.Draw(m).polygon([P(p) for p in ARENA], fill=255)
    f = np.full((N, N), 160, np.float32)                                # the floor: grid lines, brighter and grainy to the edge
    edge = 1 - np.clip(np.asarray(m.filter(ImageFilter.GaussianBlur(4 * K)), np.float32) / 255 * 2 - 1, 0, 1)
    rng = np.random.default_rng(13)
    grain = np.asarray(Image.fromarray(rng.random((136, 136)).astype(np.float32), 'F').resize((N, N), Image.NEAREST))
    f += 95 * np.clip(edge * 1.25 - 0.45 * grain, 0, 1)
    step = 8.5 * K
    for k in range(-4, 5):
        q = int(c + k * step); f[q - K // 2:q + K // 2, :] *= 0.72; f[:, q - K // 2:q + K // 2] *= 0.72
    A.paste(Image.fromarray(np.clip(f, 0, 255).astype(np.uint8)), (0, 0), m)
    d = ImageDraw.Draw(A)
    for w in WALLS:                                                     # a wall: two lines, a little outside the floor
        q = [P(p, 1.2) for p in w]
        for width, a in ((5.2, 235), (2.4, 70)):
            e = [q[0], q[-1]] if a == 235 else [tuple(q[0][i] + (q[1][i] - q[0][i]) * 0.09 for i in (0, 1)), tuple(q[-1][i] + (q[-2][i] - q[-1][i]) * 0.09 for i in (0, 1))]
            d.line([e[0], *q[1:-1], e[1]], fill=a, width=int(width * K), joint='curve')
    A = A.resize((136, 136), Image.LANCZOS)
    out = Image.new('RGBA', (136, 136), (255, 255, 255, 0)); out.putalpha(A); out.save(os.path.join(OUT, 'STG013-shape.png'))


picture(sys.argv[2]) if sys.argv[1] == 'picture' else shape()
