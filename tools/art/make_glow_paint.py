# SPDX-License-Identifier: MIT
"""The fire glow's brushwork for the crimson moon background (ui/glow-paint.webp, a mask on .crimson-glow in
ui/style.css).

python3 tools/art/make_glow_paint.py ui/glow-paint.webp   (needs numpy, Pillow)

The glow's colours are CSS gradients that drift; this picture is a still mask over them, white with a see-through
pattern of oil paint strokes (oil.py), so the glow reads as painted and the colours slide beneath the paint. A mask is
drawn by the graphics card with the layer, so it costs nothing per frame. 1440 x 446: the glow is the bottom 55 % of the
screen, the mask is stretched to it. No canvas weave here: the sky under the glow has it at the screen's own resolution
(ui/paint.js).
"""
import os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from oil import Brush
from painterly import noise

OUT = sys.argv[1]
W, H = 1440, 446
rng = np.random.default_rng(95)
# thicker and thinner paint in soft patches; the brush runs along the horizon and licks upward here and there
base = 0.80 + 0.34 * (noise(H, W, 120, 91) - 0.5) + 0.16 * (noise(H, W, 40, 92) - 0.5)
turn = (noise(H, W, 170, 93) - 0.5) * 2.6
b = Brush(base.astype(np.float32).copy(), rng)
for r, share in ((26, 1.0), (14, 0.35)):
    step = r * 0.9
    pts = [(x, y) for y in np.arange(0, H + step, step) for x in np.arange(0, W + step, step)]
    rng.shuffle(pts)
    for x, y in pts:
        if rng.random() > share:
            continue
        cx, cy = int(np.clip(x + rng.uniform(-.5, .5) * step, 0, W - 1)), int(np.clip(y + rng.uniform(-.5, .5) * step, 0, H - 1))
        b.stroke(cx, cy, r, turn[cy, cx] + rng.normal(0, 0.2), base[cy, cx] + rng.normal(0, 0.075))
gy, gx = np.gradient(b.ridge)
alpha = np.clip(b.canvas + 0.05 + np.clip((gx * 0.6 + gy * 0.8) * 0.5, -0.05, 0.05), 0.5, 1)   # the glow keeps its strength
out = np.dstack([np.full((H, W, 3), 255, np.uint8), (alpha * 255 + 0.5).astype(np.uint8)])
Image.fromarray(out, 'RGBA').save(OUT, 'WEBP', quality=88, method=6)
print('wrote', OUT, 'alpha mean %.2f' % alpha.mean())
