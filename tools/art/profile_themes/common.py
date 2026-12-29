# SPDX-License-Identifier: MIT
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

def fbm(h, w, scale, seed, octaves=4, persist=0.5):
    r = np.random.default_rng(seed)
    out = np.zeros((h, w), np.float32); amp = 1.0; tot = 0.0
    for o in range(octaves):
        f = 2 ** o
        gh = max(3, int(h / scale * f) + 3); gw = max(3, int(w / scale * f) + 3)
        g = r.random((gh, gw)).astype(np.float32)
        out += amp * np.asarray(Image.fromarray(g, 'F').resize((w, h), Image.BICUBIC))
        tot += amp; amp *= persist
    out /= tot
    lo, hi = np.percentile(out, 1), np.percentile(out, 99)
    return np.clip((out - lo) / (hi - lo + 1e-6), 0, 1)

def C(c): return np.array(c, np.float32)

def lerp(a, b, t):
    t = np.asarray(t, np.float32)[..., None] if np.ndim(t) else t
    return C(a) * (1 - t) + C(b) * t

def solid(h, w, c): return np.broadcast_to(C(c), (h, w, 3)).copy()

def grid(h, w):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    return x, y

def to_img(a): return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'RGB')
def to_arr(im): return np.asarray(im.convert('RGB')).astype(np.float32) / 255
def mask_arr(m): return np.asarray(m).astype(np.float32) / 255

def over(base, col, alpha):
    a = np.asarray(alpha, np.float32)
    if a.ndim == 2: a = a[..., None]
    return base * (1 - a) + C(col) * a if np.ndim(col) == 1 or isinstance(col, tuple) else base * (1 - a) + col * a

def blur(a, r):
    if a.ndim == 2:
        return np.asarray(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255
    return to_arr(to_img(a).filter(ImageFilter.GaussianBlur(r)))

def bez(p0, p1, p2, p3, n=60):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = map(np.array, (p0, p1, p2, p3))
    pts = (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3
    return [tuple(p) for p in pts]

def lmask(h, w): m = Image.new('L', (w, h), 0); return m, ImageDraw.Draw(m)

def rgb255(c): return tuple(int(max(0, min(1, v)) * 255) for v in c)
