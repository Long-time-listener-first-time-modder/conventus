# SPDX-License-Identifier: MIT
"""The painterly finish of the stage pictures, for pictures made ahead of time (numpy + Pillow).

The same parts as the rank icons (tools/art/rank_icons/build.py painterly()) and the launcher's painted backgrounds
(ui/paint.js): colour dabs, a Kuwahara filter that turns detail into flat strokes, brush streaks in two directions mixed
by a slow field, a faint warm / cool drift and the canvas weave lit from the upper left.

    from painterly import painterly
    out = painterly(rgb, s, stroke, seed)        # rgb: float32 HxWx3 in 0..1

Used by tools/art/paint_moon.py (the crimson moon) and tools/art/profile_themes/build.py (Crest: Amber's page).
"""
import numpy as np
from PIL import Image


def noise(h, w, scale, seed):
    r = np.random.default_rng(seed)
    g = r.random((max(3, int(h / scale) + 3), max(3, int(w / scale) + 3))).astype(np.float32)
    return np.asarray(Image.fromarray(g, 'F').resize((w, h), Image.BICUBIC))


def _box(a, r):
    """Mean over (r+1)x(r+1) windows whose top-left is each pixel (integral image), edge padded."""
    h, w = a.shape[:2]
    pad = np.pad(a, ((0, r + 1), (0, r + 1)) + ((0, 0),) * (a.ndim - 2), mode='edge')
    ii = np.cumsum(np.cumsum(pad.astype(np.float64), 0), 1)
    ii = np.pad(ii, ((1, 0), (1, 0)) + ((0, 0),) * (a.ndim - 2))
    k = r + 1
    return ((ii[k:k + h, k:k + w] - ii[:h, k:k + w] - ii[k:k + h, :w] + ii[:h, :w]) / (k * k)).astype(np.float32)


def kuwahara(rgb_, r):
    lum = rgb_ @ np.array([0.3, 0.59, 0.11], np.float32)
    m = _box(rgb_, r); ml = _box(lum, r); ml2 = _box(lum * lum, r)
    var = ml2 - ml * ml
    h, w = lum.shape
    best = np.full((h, w), np.inf, np.float32); out = np.zeros_like(rgb_)
    for dy in (0, r):
        for dx in (0, r):
            sv = np.pad(var, ((dy, 0), (dx, 0)), mode='edge')[:h, :w]
            sm = np.pad(m, ((dy, 0), (dx, 0), (0, 0)), mode='edge')[:h, :w]
            pick = sv < best
            best[pick] = sv[pick]; out[pick] = sm[pick]
    return out


def streak(h, w, ax, ay, sd):
    n = np.random.default_rng(sd).random((max(3, int(h / ay)), max(3, int(w / ax)))).astype(np.float32)
    return np.asarray(Image.fromarray(n, 'F').resize((w, h), Image.BICUBIC))


def painterly(rgb_, s, stroke, seed, weave=True, streaks=0.22, drift=0.06, keep=0.0):
    """s: brush scale in pixels per stage-picture pixel; stroke: Kuwahara window; streaks / drift: their strength;
    weave: the canvas weave (left out where ui/paint.js lays it at screen resolution); keep: share of the original
    kept (finer detail, softer strokes). Lighter and darker in proportion, so dark pictures stay dark."""
    h, w = rgb_.shape[:2]
    dab = (noise(h, w, 3 * s, seed + 7) - 0.5) * 0.22 + (noise(h, w, 9 * s, seed + 8) - 0.5) * 0.14
    pr = kuwahara(rgb_ * (1 + dab)[..., None], stroke)
    mix = np.clip(noise(h, w, 40 * s, seed + 1) * 1.6 - 0.3, 0, 1)
    st = streak(h, w, 10 * s, 1.6 * s, seed + 2) * mix + streak(h, w, 1.6 * s, 10 * s, seed + 3) * (1 - mix)
    st = (st - st.mean()) * streaks
    hue = (noise(h, w, 18 * s, seed + 4) - 0.5) * drift
    pr = pr * (1 + st)[..., None] * (1 + np.stack([hue, hue * 0.3, -hue], -1))
    if weave:
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        per = 2.6 * s
        wv = np.sin(xx * 2 * np.pi / per) * np.sin(yy * 2 * np.pi / per) * 0.5 + noise(h, w, 1.2 * s, seed + 5) * 0.8
        gy, gx = np.gradient(wv)
        pr = pr * (1 + (-gx * 0.6 - gy * 0.8) * 0.04 * per / np.pi)[..., None]   # about 4% at the threads
    return np.clip(pr * (1 - keep) + rgb_ * keep, 0, 1)
