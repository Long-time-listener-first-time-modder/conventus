# SPDX-License-Identifier: MIT
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from common import *

# Every fill: (w, h, seed) -> float RGB (h, w, 3). Feature sizes follow h (the banner's inner height).

def spiral(d, cx, cy, r0, rot, flip, width, fill, turns=2.2):
    th = np.linspace(0, turns * 2 * math.pi, 90)
    r = r0 * th / th[-1]
    pts = [(cx + flip * rr * math.cos(t + rot), cy + rr * math.sin(t + rot)) for t, rr in zip(th, r)]
    d.line(pts, fill=fill, width=max(1, int(width)), joint='curve')

def filigree_layer(w, h, seed, spans):
    r = np.random.default_rng(seed)
    m, d = lmask(h, w)
    for (a, b) in spans:
        for _ in range(int((b - a) * w / h * 9)):
            cx = r.uniform(a * w, b * w); cy = r.uniform(0.12 * h, 0.88 * h)
            rr = r.uniform(0.07, 0.17) * h
            spiral(d, cx, cy, rr, r.uniform(0, 6.28), r.choice([-1, 1]), h * 0.024, 255)
            d.ellipse([cx - h * .015, cy - h * .015, cx + h * .015, cy + h * .015], fill=255)
    return mask_arr(m.filter(ImageFilter.GaussianBlur(h * 0.004)))

def damask(dark, light):
    def f(w, h, seed):
        x, y = grid(h, w); yn = y / h; xn = x / h
        mott = fbm(h, w, h * 0.6, seed)
        col = lerp(dark, light, np.clip(0.2 + 0.65 * mott * (1.15 - 0.45 * yn), 0, 1))
        sheen = np.zeros_like(xn)
        for k in np.arange(-2, w / h + 3, 3.2):
            sheen += np.exp(-((xn - yn * 1.6 - k) / 0.45) ** 2) + np.exp(-((xn + yn * 1.6 - k - 1.6) / 0.45) ** 2)
        col = col * (1 + 0.16 * np.clip(sheen, 0, 1)[..., None])
        fil = filigree_layer(w, h, seed + 1, [(0.0, 0.2), (0.8, 1.0)])
        col = over(col, np.minimum(C(light) * 1.45, 1), fil * 0.55)
        return np.clip(col, 0, 1)
    return f

def flames(w, h, seed):
    r = np.random.default_rng(seed)
    x, y = grid(h, w); yn = y / h
    base = lerp((0.22, 0.02, 0.01), (0.7, 0.16, 0.02), yn) * (0.8 + 0.35 * fbm(h, w, h * 0.5, seed))[..., None]
    im = to_img(base); d = ImageDraw.Draw(im)
    def tongue(x0, H, W, lean, ph, k, kh):
        pts_l, pts_r = [], []
        for t in np.linspace(0, 1, 40):
            hw = W * k * (1 - t) ** 0.9 * (0.55 + 0.45 * math.sin(math.pi * min(t * 1.4, 1)))
            cx = x0 + lean * t ** 1.6 + 0.18 * W * math.sin(6 * t + ph) * t
            yy = h * 1.05 - t * H * kh
            pts_l.append((cx - hw, yy)); pts_r.append((cx + hw, yy))
        return pts_l + pts_r[::-1]
    layers = [((0.3, 0.02, 0.0), 1.15, 1.04), ((0.86, 0.24, 0.02), 1.0, 1.0), ((0.98, 0.52, 0.05), 0.68, 0.84), ((1.0, 0.84, 0.32), 0.36, 0.6)]
    for row, (sp, hs, dim) in enumerate([(0.5, 0.75, 0.7), (0.62, 1.0, 1.0)]):
        step = h * sp
        for i in range(-1, int(w / step) + 2):
            x0 = i * step + r.uniform(-0.15, 0.15) * step + (step / 2 if row == 0 else 0)
            H = h * r.uniform(0.8, 1.08) * hs; W = h * r.uniform(0.2, 0.28); lean = h * r.uniform(0.15, 0.35); ph = r.uniform(0, 6)
            for c, k, kh in layers:
                d.polygon(tongue(x0, H, W, lean, ph, k, kh), fill=rgb255(C(c) * dim))
    a = to_arr(im.filter(ImageFilter.GaussianBlur(h * 0.006)))
    a *= (0.85 + 0.25 * fbm(h, w, h * 0.25, seed + 3))[..., None]
    return np.clip(a, 0, 1)

def crest(color):
    def f(w, h, seed):
        x, y = grid(h, w); yn = y / h
        c = C(color)
        big = fbm(h, w, h * 0.9, seed)
        n = fbm(h, w, h * 0.35, seed + 1, octaves=5)
        ridge = (1 - np.abs(n * 2 - 1)) ** 14
        n2 = fbm(h, w, h * 0.18, seed + 2, octaves=4)
        ridge2 = (1 - np.abs(n2 * 2 - 1)) ** 18
        lines = np.clip(ridge + 0.6 * ridge2, 0, 1)
        col = c * (0.72 + 0.4 * big)[..., None] * (1.12 - 0.3 * yn)[..., None]
        col = col * (1 - 0.42 * lines[..., None])
        up = np.roll(lines, -int(h * 0.012), axis=0)
        col = col + 0.18 * np.clip(up - lines, 0, 1)[..., None]
        # rays from the medallion
        mx, my = 0.12 * w, 0.5 * h
        ang = np.arctan2(y - my, x - mx); dist = np.hypot(x - mx, y - my)
        rays1 = np.asarray(Image.fromarray(np.random.default_rng(seed + 4).random((1, 720)).astype(np.float32), 'F').resize((720, 1), Image.BILINEAR))[0]
        idx = ((ang + math.pi) / (2 * math.pi) * 719).astype(int)
        rays = rays1[idx] ** 3
        fade = np.exp(-np.clip(dist - h * 0.45, 0, None) / (w * 0.13)) * (dist > h * 0.3)
        col = col + (C((1.0, 0.95, 0.85)) * (rays * fade * 0.85)[..., None])
        col = col + C((1.0, 0.97, 0.9)) * (np.exp(-((dist - h * 0.4) / (h * 0.5)) ** 2) * 0.35)[..., None]
        for ry in (0.2, 0.8):
            rule = np.exp(-((yn - ry) / 0.018) ** 2) * np.clip((x - mx) / (w * 0.05), 0, 1)
            col = col + 0.55 * rule[..., None] * (C((1, 1, 1)) - col)
        return np.clip(col, 0, 1)
    return f

def steel(w, h, seed):
    r = np.random.default_rng(seed)
    x, y = grid(h, w); yn = y / h
    rows = np.convolve(r.random(h + 20), np.ones(5) / 5, 'same')[10:10 + h].astype(np.float32)
    v = 0.6 + 0.06 * (1 - yn) + 0.05 * (rows[:, None] - 0.5) + 0.03 * (fbm(h, w, h * 0.4, seed) - 0.5)
    col = np.stack([v * 0.98, v, v * 1.03], -1)
    im = to_img(col); d = ImageDraw.Draw(im); p = int(h * 0.14); lw = max(2, int(h * 0.02))
    d.rectangle([p, p + lw, w - p, h - p + lw], outline=rgb255((0.82, 0.83, 0.86)), width=lw)
    d.rectangle([p, p, w - p, h - p], outline=rgb255((0.22, 0.23, 0.25)), width=lw)
    for cx in (p * 0.5, w - p * 0.5):
        for cy in (p * 0.55, h - p * 0.55):
            rr = h * 0.035
            d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=rgb255((0.35, 0.36, 0.38)))
            d.ellipse([cx - rr * .6, cy - rr * .8, cx + rr * .3, cy + rr * .1], fill=rgb255((0.85, 0.86, 0.88)))
    return to_arr(im)

def holo(w, h, seed):
    x, y = grid(h, w); yn = y / h; xn = x / w
    col = lerp((0.02, 0.6, 0.82), (0.0, 0.2, 0.42), yn)
    tri = 1 / (1 + np.exp(-((0.62 - xn) * w / h * 1.2 - yn * 2.2) * 3))
    col = col * (0.82 + 0.35 * tri)[..., None]
    col = col * (0.92 + 0.12 * fbm(h, w, h * 0.7, seed))[..., None]
    scan = (np.floor(y / max(2, h * 0.025)) % 2 == 0) * 0.06
    col = col * (1 - scan)[..., None]
    im = to_img(col); d = ImageDraw.Draw(im); lc = rgb255((0.55, 0.95, 1.0)); lw = max(2, int(h * 0.012))
    d.line([(h * .25, h * .2), (h * .25, h * .8)], fill=lc, width=lw)
    d.line([(h * .25, h * .2), (h * .45, h * .2)], fill=lc, width=lw)
    d.line([(h * .25, h * .8), (h * .45, h * .8)], fill=lc, width=lw)
    d.rectangle([h * .55, h * .3, h * 1.6, h * .42], outline=lc, width=lw)
    d.rectangle([h * .55, h * .5, h * 1.1, h * .58], outline=lc, width=lw)
    for i in range(24):
        xx = w - h * 0.4 - i * h * 0.08
        d.line([(xx, h * .78), (xx, h * (.72 if i % 4 == 0 else .75))], fill=lc, width=lw)
    for i in range(3):
        d.rectangle([w - h * (0.45 + i * 0.12), h * .18, w - h * (0.37 + i * 0.12), h * .26], fill=lc)
    a = to_arr(im)
    edge = np.clip(1 - np.minimum(yn, 1 - yn) / 0.06, 0, 1) ** 2
    return np.clip(a + 0.25 * edge[..., None] * C((0.5, 1, 1)), 0, 1)

def candy_ribbon(w, h, seed):
    x, y = grid(h, w); s = h * 0.13
    l = np.minimum(np.abs((x + y) / s % 1 - .5), np.abs((x - y) / s % 1 - .5))
    col = solid(h, w, (0.99, 0.74, 0.88))
    col = over(col, (0.86, 0.32, 0.62), np.clip((0.12 - l) / 0.05, 0, 1) * 0.7)
    col = col * (0.92 + 0.1 * fbm(h, w, h * 0.5, seed))[..., None]
    im = to_img(col); d = ImageDraw.Draw(im)
    pad = h * 0.12; t, b, m = 0.24 * h, 0.76 * h, 0.5 * h
    hexa = [(pad, m), (pad + h * .26, t), (w - pad - h * .26, t), (w - pad, m), (w - pad - h * .26, b), (pad + h * .26, b)]
    d.polygon(hexa, fill=rgb255((0.62, 0.02, 0.36)))
    k = h * 0.025
    hexa2 = [(pad + k * 1.6, m), (pad + h * .26 + k, t + k), (w - pad - h * .26 - k, t + k), (w - pad - k * 1.6, m), (w - pad - h * .26 - k, b - k), (pad + h * .26 + k, b - k)]
    d.polygon(hexa2, fill=rgb255((1.0, 0.12, 0.62)))
    for yy in (0.08 * h, 0.92 * h):
        pts = [(xx, yy + (h * 0.03 if (i % 2) else -h * 0.03)) for i, xx in enumerate(np.arange(0, w + h * .06, h * .06))]
        d.line(pts, fill=rgb255((0.6, 0.05, 0.35)), width=max(2, int(h * .022)))
    a = to_arr(im)
    gl = ((y > t) & (y < m)) * np.clip(1 - (y - t) / (m - t), 0, 1) ** 1.5
    inside = mask_arr(_poly(h, w, hexa2))
    a = a + 0.32 * (gl * inside)[..., None] * (1 - a)
    return np.clip(a, 0, 1)

def _poly(h, w, pts):
    m, d = lmask(h, w); d.polygon(pts, fill=255); return m

def sprinkle(w, h, seed):
    r = np.random.default_rng(seed)
    mott = fbm(h, w, h * 0.45, seed)
    col = lerp((0.92, 0.44, 0.66), (1.0, 0.78, 0.88), mott)
    im = to_img(col); d = ImageDraw.Draw(im)
    sp = h * 0.17
    for j, yy in enumerate(np.arange(h * 0.25, h * 0.8, sp * 0.8)):
        for xx in np.arange((j % 2) * sp / 2, w + sp, sp):
            rr = h * r.uniform(0.028, 0.04); cx = xx + r.uniform(-1, 1) * h * .02; cy = yy + r.uniform(-1, 1) * h * .02
            d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(255, 252, 252))
    pal = [(0.95, 0.2, 0.25), (1.0, 0.85, 0.2), (0.35, 0.8, 0.3), (1.0, 0.55, 0.15), (0.98, 0.45, 0.7), (0.6, 0.85, 0.35)]
    for yy in (0.1 * h, 0.9 * h):
        for xx in np.arange(h * 0.03, w, h * 0.085):
            c = pal[r.integers(len(pal))]; rr = h * 0.042
            d.ellipse([xx - rr, yy - rr, xx + rr, yy + rr], fill=rgb255(C(c) * 0.8))
            d.ellipse([xx - rr * .85, yy - rr * .9, xx + rr * .8, yy + rr * .75], fill=rgb255(c))
            d.ellipse([xx - rr * .55, yy - rr * .6, xx - rr * .05, yy - rr * .15], fill=rgb255(C(c) * 0.4 + 0.6))
    return to_arr(im.filter(ImageFilter.GaussianBlur(h * 0.003)))

def bubbles(w, h, seed):
    r = np.random.default_rng(seed)
    x, y = grid(h, w); yn = y / h
    col = lerp((0.1, 0.26, 0.07), (0.32, 0.5, 0.14), fbm(h, w, h * 0.2, seed))
    band = (yn > 0.17) & (yn < 0.83)
    col = np.where(band[..., None], lerp((0.52, 0.84, 0.97), (0.7, 0.92, 1.0), fbm(h, w, h * 0.3, seed + 1)), col)
    im = to_img(col); d = ImageDraw.Draw(im)
    for _ in range(int(w / h * 30)):
        cx = r.uniform(0, w); cy = r.choice([r.uniform(0, .17), r.uniform(.83, 1)]) * h; rr = h * r.uniform(0.02, 0.05)
        d.ellipse([cx - rr * 1.6, cy - rr, cx + rr * 1.6, cy + rr], fill=rgb255(r.choice([(0.18, 0.4, 0.1), (0.42, 0.62, 0.2)])))
    R = h * 0.31; step = R * 1.5
    for i, cx in enumerate(np.arange(R * 0.8, w + R, step)):
        d.ellipse([cx - R, h / 2 - R, cx + R, h / 2 + R], fill=rgb255((0.06, 0.42, 0.72)))
        d.ellipse([cx - R * .92, h / 2 - R * .92, cx + R * .92, h / 2 + R * .92], fill=rgb255((0.2, 0.66, 0.94)))
        d.ellipse([cx - R * .6, h / 2 - R * .75, cx + R * .45, h / 2 - R * .05], fill=rgb255((0.42, 0.8, 0.99)))
    pal = [(1, .45, .7), (1, .6, .15), (1, .9, .25), (.95, .25, .25), (.7, .45, .95)]
    for _ in range(int(w / h * 9)):
        cx = r.uniform(0, w); cy = r.choice([r.uniform(.03, .14), r.uniform(.86, .97)]) * h; c = pal[r.integers(len(pal))]; rr = h * 0.026
        for k in range(5):
            a = k * 2 * math.pi / 5; px, py = cx + rr * 1.1 * math.cos(a), cy + rr * 1.1 * math.sin(a)
            d.ellipse([px - rr, py - rr, px + rr, py + rr], fill=rgb255(c))
        d.ellipse([cx - rr * .6, cy - rr * .6, cx + rr * .6, cy + rr * .6], fill=rgb255((1, .95, .5)))
    a = to_arr(im.filter(ImageFilter.GaussianBlur(h * 0.003)))
    return np.clip(a * (0.9 + 0.15 * fbm(h, w, h * 0.12, seed + 5))[..., None], 0, 1)

def serpents(w, h, seed):
    r = np.random.default_rng(seed)
    im = to_img(lerp((0.03, 0.05, 0.02), (0.09, 0.12, 0.05), fbm(h, w, h * 0.5, seed))); d = ImageDraw.Draw(im)
    for _ in range(int(w / h * 7)):
        p0 = (r.uniform(-h, w + h), r.uniform(-.3, 1.3) * h)
        pts = bez(p0, (p0[0] + r.uniform(-1.5, 1.5) * h, r.uniform(-.5, 1.5) * h), (p0[0] + r.uniform(-2, 2) * h, r.uniform(-.5, 1.5) * h), (p0[0] + r.uniform(-2.5, 2.5) * h, r.uniform(-.3, 1.3) * h), 80)
        wd = h * r.uniform(0.1, 0.2); tone = r.uniform(0.8, 1.15)
        for k, c in [(1.15, (0.02, 0.03, 0.01)), (1.0, (0.2, 0.27, 0.1)), (0.72, (0.34, 0.42, 0.16)), (0.42, (0.5, 0.57, 0.27)), (0.15, (0.7, 0.74, 0.45))]:
            d.line(pts, fill=rgb255(C(c) * tone), width=max(1, int(wd * k)), joint='curve')
    a = to_arr(im.filter(ImageFilter.GaussianBlur(h * 0.008)))
    x, y = grid(h, w); s = h * 0.035
    scale = 0.9 + 0.1 * (np.sin(x / s) * np.sin(y / s + np.sin(x / s)) > 0)
    return np.clip(a * scale[..., None] * (0.85 + 0.25 * fbm(h, w, h * 0.1, seed + 2))[..., None], 0, 1)

def street(w, h, seed):
    r = np.random.default_rng(seed)
    x, y = grid(h, w)
    col = lerp((0.78, 0.68, 0.42), (0.93, 0.86, 0.62), fbm(h, w, h * 0.4, seed))
    bh = h * 0.2; row = np.floor(y / bh); bx = (x + (row % 2) * h * 0.3) % (h * 0.6)
    mortar = (((y % bh) < h * 0.02) | (bx < h * 0.02)).astype(np.float32)
    col = col * (1 - 0.12 * mortar)[..., None]
    strokes = [((0.08, 0.58, 0.68), 0.36), ((0.08, 0.08, 0.09), 0.16), ((0.12, 0.22, 0.55), 0.22), ((0.97, 0.74, 0.08), 0.12), ((0.08, 0.08, 0.09), 0.06)]
    for i, (c, wd) in enumerate(strokes * max(2, int(w / h / 3))):
        m, d = lmask(h, w)
        x0 = r.uniform(-h, w); pts = bez((x0, r.uniform(0.2, 0.9) * h), (x0 + r.uniform(0.5, 2) * h, r.uniform(-.6, 1.6) * h), (x0 + r.uniform(1.5, 3.5) * h, r.uniform(-.6, 1.6) * h), (x0 + r.uniform(3, 6) * h, r.uniform(0.1, 0.9) * h), 80)
        d.line(pts, fill=255, width=int(wd * h), joint='curve')
        for _ in range(3):
            px, py = pts[r.integers(10, 70)]; L = h * r.uniform(0.1, 0.35); dw = wd * h * 0.18
            d.line([(px, py), (px, py + L)], fill=255, width=max(2, int(dw)))
            d.ellipse([px - dw * .7, py + L - dw * .7, px + dw * .7, py + L + dw * .7], fill=255)
        mm = blur(mask_arr(m), h * 0.01) + (fbm(h, w, h * 0.05, seed + 10 + i, octaves=3) - 0.5) * 0.35
        a = np.clip((mm - 0.45) / 0.08, 0, 1)
        shade = C(c) * (0.85 + 0.25 * fbm(h, w, h * 0.3, seed + 30 + i))[..., None]
        col = col * (1 - a[..., None]) + shade * a[..., None]
    return np.clip(col, 0, 1)

def leather(w, h, seed):
    x, y = grid(h, w); yn = y / h; xn = x / w
    col = lerp((0.16, 0.17, 0.08), (0.36, 0.37, 0.19), fbm(h, w, h * 0.5, seed))
    grain = fbm(h, w, h * 0.02, seed + 1, octaves=2)
    n = fbm(h, w, h * 0.4, seed + 2, octaves=4); crease = (1 - np.abs(2 * n - 1)) ** 10
    col = col * (0.85 + 0.2 * grain)[..., None] * (1 - 0.35 * crease)[..., None]
    col = col * (0.75 + 0.35 * np.sin(np.pi * xn) ** 0.5)[..., None]
    im = to_img(col); d = ImageDraw.Draw(im)
    R = h * 0.13
    for cx in np.arange(R * 1.6, w, R * 2.6):
        d.ellipse([cx - R, h * .8 - R, cx + R, h * .8 + R], outline=rgb255((0.1, 0.1, 0.04)), width=max(2, int(h * .03)))
        d.arc([cx - R, h * .8 - R + 2, cx + R, h * .8 + R + 2], 200, 340, fill=rgb255((0.45, 0.45, 0.25)), width=max(1, int(h * .012)))
    for yy in (0.12 * h, 0.62 * h):
        for xx in np.arange(h * .1, w - h * .1, h * .09):
            d.line([(xx, yy + 2), (xx + h * .05, yy + 2)], fill=rgb255((0.06, 0.06, 0.02)), width=max(2, int(h * .018)))
            d.line([(xx, yy), (xx + h * .05, yy)], fill=rgb255((0.72, 0.66, 0.42)), width=max(2, int(h * .014)))
    cx = w / 2; bw = h * 0.13; bh = h * 0.3; gold = rgb255((0.8, 0.68, 0.34)); dk = rgb255((0.12, 0.1, 0.04))
    d.rounded_rectangle([cx - bw * 1.25 + 3, -h * .05 + 4, cx + bw * 1.25 + 3, bh + 4], radius=bw * .35, fill=dk)
    d.rounded_rectangle([cx - bw * 1.25, -h * .05, cx + bw * 1.25, bh], radius=bw * .35, fill=gold)
    d.rounded_rectangle([cx - bw * .8, h * .02, cx + bw * .8, bh - bw * .45], radius=bw * .2, fill=rgb255((0.2, 0.2, 0.1)))
    d.line([(cx, h * .0), (cx, bh - bw * .2)], fill=gold, width=max(2, int(h * .03)))
    d.line([(cx - bw * 1.1, -h * .02), (cx + bw * 1.1, -h * .02)], fill=rgb255((0.95, 0.86, 0.55)), width=max(1, int(h * .012)))
    return to_arr(im)
