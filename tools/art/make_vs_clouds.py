# SPDX-License-Identifier: MIT
"""The VS screen's cloud banks and its wet floor (ui/vs-clouds.js, style.css): the same billowing clouds as the launcher's sky
(ui/living-sky.js), as pictures with a clear edge, painted over broad to fine. Light comes from the clear side, where the VS is.

    python tools/art/make_vs_clouds.py      writes ui/vs-cloud-1.webp, ui/vs-cloud-2.webp, ui/wet-floor.webp
"""
import pathlib
import numpy as np
from PIL import Image

UI = pathlib.Path(__file__).resolve().parents[2] / 'ui'
W, H = 1400, 1080


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(x, y, seed, n=256):
    g = np.random.default_rng(seed).random((n, n)).astype(np.float32)
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    u, v = x - i, y - j
    u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    a = lambda p, q: g[q % n, p % n]
    return (a(i, j) * (1 - u) + a(i + 1, j) * u) * (1 - v) + (a(i, j + 1) * (1 - u) + a(i + 1, j + 1) * u) * v


def fbm(x, y, seed):
    s, a = 0, .5
    for k in range(5):
        s, x, y, a = s + a * noise(x, y, seed + k), x * 2.03 + 17.1, y * 2.03 + 9.2, a / 2
    return s


def domes(x, y, seed, n=64):
    """Round heads: domes on wandering points, the tallest wins."""
    o = np.random.default_rng(seed).random((n, n, 2)).astype(np.float32)
    i, j, m = np.floor(x).astype(int), np.floor(y).astype(int), np.zeros_like(x)
    for b in (-1, 0, 1):
        for a in (-1, 0, 1):
            c = o[(j + b) % n, (i + a) % n]
            dx, dy = i + a + .16 + .68 * c[..., 0] - x, j + b + .16 + .68 * c[..., 1] - y
            R = .62 + .28 * c[..., 0]
            m = np.maximum(m, np.sqrt(np.clip(1 - (dx * dx + dy * dy) / (R * R), 0, 1)) * (.75 + .25 * c[..., 1]))
    return m


def bank(seed):
    """Colour and cover of one bank: solid at the left, breaking up into round heads towards the right."""
    y, x = np.mgrid[0:H, 0:W].astype(np.float32) / H
    cu, cv = fbm(x * 1.7, y * 1.7, seed) - .47, fbm(x * 1.7 + 7.3, y * 1.7, seed + 20) - .47
    X, Y = x + .15 * cu, y + .15 * cv
    b = domes(X * 3.1, Y * 4., seed + 1) * .64 + domes(X * 7 + 3.7, Y * 9, seed + 2) * .27 + domes(X * 15 + 8.1, Y * 19, seed + 3) * .08
    edge = .98 + .24 * (fbm(y * 2.2 + 3, y * 0 + 1.5, seed + 40) - .5)                 # where it breaks up, in heights from the left
    z = b * .8 + (fbm(X * 1.2, Y * 2.3, seed + 5) - .5) * 1.1 - .34 + 1.0 * smooth(edge + .12, edge - .5, x) - .9 * smooth(edge - .05, edge + .34, x)
    gy, gx = np.gradient(z, 1 / H)
    g = np.dstack([-gx * .115, -gy * .115, np.ones_like(z)])
    g /= np.linalg.norm(g, axis=2, keepdims=True)
    lx, ly = 1.45 - x, .38 - y
    ln = np.hypot(lx, ly) + 1e-4
    lx, ly = lx / ln, ly / ln
    dif = (g[..., 0] * lx * .9 + g[..., 1] * ly * .9 + g[..., 2] * .3) / .95
    near = .3 + .95 * np.exp(-ln * 1.25)
    low = smooth(.55, 1.0, y)
    lit = smooth(.1, .95, dif)
    lit = lit * (1 - .45 * smooth(.2, 1.4, z))
    rim = (1 - smooth(0, .28, z)) * smooth(0, .7, (g[..., 0] * lx + g[..., 1] * ly) * 1.6)
    m = lambda a, b, t: np.array(a) * (1 - t[..., None]) + np.array(b) * t[..., None]
    deep, body, hi = m([.020, .032, .085], [.075, .020, .052], low), m([.070, .125, .262], [.150, .050, .095], low), m([.80, .88, .97], [.80, .58, .62], low)
    mix = lambda a, b, t: a + (b - a) * t[..., None]
    c = mix(deep, body, smooth(-.25, .45, dif) * .8 + .15)
    c = mix(c, np.clip(body * 2.1, 0, 1), smooth(.05, .5, lit) * .8 * np.clip(near, 0, 1))
    c = mix(c, hi, np.clip((lit * lit * 1.15 + rim * .7) * near, 0, 1))
    c += np.array([.42, .10, .05]) * (smooth(.15, .9, g[..., 1] * .9 + g[..., 2] * .3) * smooth(.6, 1.05, y) * .5)[..., None]
    a = smooth(0, .16, z)
    return np.dstack([np.clip(c, 0, 1) ** .92 * a[..., None], a]).astype(np.float32), np.arctan2(gx, -gy)


def paint(src, th, seed, layers=((30, 1500, .4), (15, 6500, .55), (7.5, 17000, .8), (4, 16000, 1.))):
    """Over the soft picture, strokes that follow the shapes: broad everywhere, fine where there is something to see."""
    rng, out = np.random.default_rng(seed), src.copy()
    ridge = np.zeros((H, W), np.float32)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    lum = src[..., :3].mean(2)
    busy = np.hypot(*np.gradient(lum))
    for r, n, sharp in layers:
        for _ in range(n):
            cx, cy = int(rng.integers(W)), int(rng.integers(H))
            if r < 10 and busy[cy, cx] < rng.random() * .012:
                continue
            ln, t = r * rng.uniform(2.2, 3.8), th[cy, cx] + rng.normal(0, .22)
            R = int(ln + r) + 2
            s = np.s_[max(0, cy - R):min(H, cy + R), max(0, cx - R):min(W, cx + R)]
            dx, dy = xx[s] - cx, yy[s] - cy
            u = (dx * np.cos(t) + dy * np.sin(t)) / ln
            v = (-dx * np.sin(t) + dy * np.cos(t)) / r + rng.uniform(-.4, .4) * (u * u - .3)
            k = max(5, int(r * .6))
            br = np.interp(v, np.linspace(-1, 1, k), rng.random(k)).astype(np.float32)
            m = np.clip((1 - np.abs(v)) * r / 2.2, 0, 1) * np.clip((.84 + .16 * br - .38 * v * v - np.abs(u)) * ln / 4, 0, 1)
            m = (m * (.95 - .4 * np.clip(u, 0, 1) * br))[..., None]
            col = src[cy, cx].copy()
            col[:3] *= 1 + (rng.random() - .5) * .16
            out[s] += (col * np.dstack([1 + (br - .5) * .16] * 3 + [np.ones_like(br)]) - out[s]) * m
            ridge[s] += ((br - .5) * .8 + .5 * np.abs(v) ** 3 - ridge[s]) * m[..., 0]
    gy, gx = np.gradient(ridge)
    a = np.clip(out[..., 3], 0, 1)
    rgb = out[..., :3] / np.maximum(a, 1e-3)[..., None] * (1 + np.clip((-gx - gy) * .22, -.16, .2))[..., None]
    return np.dstack([np.clip(rgb, 0, 1), a])


def floor(w=700, h=640, seed=9):
    """How well the wet floor mirrors: full at the panel's foot, in broken level strokes below, gone at the end."""
    rng, a = np.random.default_rng(seed), np.zeros((h, w), np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    for _ in range(2600):
        cy = h * .62 * rng.random() ** 1.3
        q = cy / (h * .62)
        cx, ln, r = rng.uniform(-40, w + 40), rng.uniform(40, 150), rng.uniform(1.5, 3 + 4 * q)
        s = np.s_[max(0, int(cy - r - 2)):min(h, int(cy + r + 3)), max(0, int(cx - ln)):min(w, int(cx + ln))]
        if not a[s].size:
            continue
        u, v = (xx[s] - cx) / ln, (yy[s] - cy) / r
        m = np.clip(1 - v * v, 0, 1) * np.clip((1 - np.abs(u)) * 5, 0, 1)
        a[s] += ((1 - q) ** 1.25 * rng.uniform(.25, .95) - a[s]) * m * .8
    a = np.maximum(a, .6 * smooth(26, 0, yy)) * smooth(h * .62, h * .4, yy)
    return np.dstack([np.zeros((h, w, 3)), np.clip(a * .78, 0, 1)])[::-1]           # the browser turns the mask over with the picture


if __name__ == '__main__':
    save = lambda im, name, q: Image.fromarray((im * 255 + .5).astype(np.uint8), 'RGBA').save(UI / name, quality=q, alpha_quality=80, method=6)
    for i, seed in ((1, 71), (2, 172)):
        save(paint(*bank(seed), seed), f'vs-cloud-{i}.webp', 82)
    save(floor(), 'wet-floor.webp', 60)
