# SPDX-License-Identifier: MIT
"""Paint the crimson-moon photo as an oil painting (ui/moon-painted.webp, drawn by ui/scene.js).

python3 tools/art/paint_moon.py ui/moon.webp ui/moon-painted.webp   (needs numpy, Pillow)

Real brush strokes instead of a filter over the photo: broad strokes lay in the whole disc, then two finer layers go only
where the picture still differs from the photo, so the dark seas and bright rays stay and craters and specks do not.
Strokes follow the shapes, and the moon's roundness where there are none. Each has bristles, whose ridges catch a little
light from the upper left. The canvas weave is left to ui/paint.js, which lays it over the whole sky. The edge and its
see-through sky are kept as they are.
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from oil import Brush

SRC, OUT = sys.argv[1], sys.argv[2]
# brush half width in pixels of the 1024 px moon, share of the photo's softening, difference that calls for a stroke
LAYERS = [(32, 0.55, 0), (19, 0.5, 0.028), (11, 0.6, 0.050)]
rng = np.random.default_rng(51)

a = np.asarray(Image.open(SRC).convert('RGBA')).astype(np.float32) / 255
alpha = a[..., 3]
H, W = alpha.shape
lum = a[..., :3] @ np.array([0.3, 0.59, 0.11], np.float32)
lum = lum * alpha + (1 - alpha) * lum[alpha > 0.5].mean()      # a filled square: no sky colour in the strokes at the edge


def soft(x, r):
    lo, hi = float(x.min()), float(x.max())
    im = Image.fromarray(((x - lo) / (hi - lo) * 255 + 0.5).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))
    return np.asarray(im).astype(np.float32) / 255 * (hi - lo) + lo


def smooth_noise(n):
    g = rng.random((n, n)).astype(np.float32)
    return np.asarray(Image.fromarray(g, 'F').resize((W, H), Image.BICUBIC)) - 0.5


# the brush's direction: along the shapes (structure tensor), and round the disc where the photo is even
g = soft(lum, 7)
gy, gx = np.gradient(g)
jxx, jyy, jxy = (soft(v, 16) for v in (gx * gx, gy * gy, gx * gy))
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
round_ = np.arctan2(yy - H / 2, xx - W / 2) + np.pi / 2 + smooth_noise(6) * 1.6
w = np.hypot(jxx - jyy, 2 * jxy)
w = w / (w + np.percentile(w, 60))
shape = 0.5 * np.arctan2(2 * jxy, jxx - jyy) + np.pi / 2
ang = 0.5 * np.arctan2(w * np.sin(2 * shape) + (1 - w) * np.sin(2 * round_), w * np.cos(2 * shape) + (1 - w) * np.cos(2 * round_))

brush = Brush(soft(lum, 40), rng)
canvas = brush.canvas
count = 0
for r, blur, need in LAYERS:
    ref = soft(lum, r * blur)
    step = r * 0.85
    pts = [(x, y) for y in np.arange(0, H + step, step) for x in np.arange(0, W + step, step)]
    rng.shuffle(pts)
    err = soft(np.abs(ref - canvas), r * 0.5) if need else None
    for x, y in pts:
        cx, cy = (int(np.clip(p + rng.uniform(-0.5, 0.5) * step, 0, W - 1)) for p in (x, y))
        if (cx - W / 2) ** 2 + (cy - H / 2) ** 2 > (W / 2 + r) ** 2 or (need and err[cy, cx] < need):
            continue
        brush.stroke(cx, cy, r, ang[cy, cx] + rng.normal(0, 0.16), ref[cy, cx] * (1 + rng.normal(0, 0.03)))
        count += 1

ry, rx = np.gradient(soft(brush.ridge, 0.8))
light = np.clip((rx * 0.6 + ry * 0.8) * 0.5, -0.05, 0.05)
tone = canvas * (1 + light)
# oil greys: cool in the darks, a little warm in the lights
warm = np.clip((canvas - canvas[alpha > 0.5].mean()) * 1.2 + smooth_noise(9) * 0.25, -0.3, 0.3)
rgb = tone[..., None] * (1 + np.stack([warm * 0.07, 0 * warm, -warm * 0.05], -1))
out = np.concatenate([np.clip(rgb, 0, 1), alpha[..., None]], -1)
Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA').save(OUT, 'WEBP', quality=90, method=6)
print('wrote', OUT, count, 'strokes')
