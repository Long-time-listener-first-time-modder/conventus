"""Give the crimson-moon photo the painterly finish of the stage pictures (ui/moon-painted.webp, drawn by ui/scene.js).

python3 tools/art/paint_moon.py ui/moon.webp ui/moon-painted.webp   (needs numpy, Pillow)

The same brushwork as the rank icons (tools/art/rank_icons/build.py painterly()): colour dabs, a Kuwahara filter that
turns detail into flat strokes, brush streaks in two directions mixed by a slow field and a faint warm/cool drift. The
canvas weave is left out here: ui/paint.js lays it over the whole sky at the screen's own resolution, so the moon and
the sky share one canvas. The edge and its see-through sky are kept as they are.
"""
import sys
import numpy as np
from PIL import Image

SRC, OUT = sys.argv[1], sys.argv[2]
STROKE = 3          # Kuwahara window (px of the 1024 picture): about 1 px at 1080p, 2 px at 4K
SEED = 51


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


a = np.asarray(Image.open(SRC).convert('RGBA')).astype(np.float32) / 255
rgb_, alpha = a[..., :3], a[..., 3]
h, w = alpha.shape
s = w / 582 * 1.6          # brush scale against the stage picture (582 px) as the moon is drawn at 1080p-4K
dab = (noise(h, w, 3 * s, SEED + 7) - 0.5) * 0.16 + (noise(h, w, 9 * s, SEED + 8) - 0.5) * 0.10
# paint over a filled disc (the sky colour of the cut-out edge stays out of the strokes), then keep the old alpha
fill = rgb_ * alpha[..., None] + (1 - alpha[..., None]) * rgb_[alpha > 0.5].mean(0)
pr = kuwahara(fill * (1 + dab)[..., None], STROKE)
mix = np.clip(noise(h, w, 40 * s, SEED + 1) * 1.6 - 0.3, 0, 1)
st = streak(h, w, 10 * s, 1.6 * s, SEED + 2) * mix + streak(h, w, 1.6 * s, 10 * s, SEED + 3) * (1 - mix)
st = (st - st.mean()) * 0.12
hue = (noise(h, w, 18 * s, SEED + 4) - 0.5) * 0.015
pr = pr * (1 + st)[..., None] + np.stack([hue, hue * 0.3, -hue], -1)
out = np.concatenate([np.clip(pr, 0, 1), alpha[..., None]], -1)
Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA').save(OUT, 'WEBP', quality=90, method=6)
print('wrote', OUT)
