"""The fire glow's brushwork for the crimson moon background (ui/glow-paint.webp, a mask on .crimson-glow in
ui/style.css).

python3 tools/art/make_glow_paint.py ui/glow-paint.webp   (needs numpy, Pillow)

The glow's colours are CSS gradients that drift; this picture is a still mask over them, white with a see-through
pattern: the stage pictures' brushwork (tools/art/painterly.py) on soft patches, so the glow reads as painted strokes on
canvas and the colours slide beneath the paint. A mask is drawn by the graphics card with the layer, so it costs
nothing per frame. 960 x 297: the glow is the bottom 55 % of the screen and soft, the mask is stretched to it. No
canvas weave here: the sky under the glow has it at the screen's own resolution (ui/paint.js).
"""
import os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from painterly import painterly, noise

OUT = sys.argv[1]
W, H = 960, 297
# soft patches of thicker and thinner paint, longer than tall (the glow lies along the horizon)
base = 0.62 + 0.22 * noise(H, W, 30, 91) + 0.12 * noise(H, W, 9, 92) + 0.06 * noise(H, W, 3, 93)
rgb = np.repeat(base[..., None], 3, -1).astype(np.float32)
p = painterly(rgb, 1.0, 3, 95, weave=False, streaks=0.1, drift=0)[..., 0]
alpha = np.clip(0.9 + (p - p.mean()) / p.std() * 0.09, 0.6, 1)   # 60-100 %, mostly 80-100 %: the glow keeps its strength
out = np.dstack([np.full((H, W, 3), 255, np.uint8), (alpha * 255 + 0.5).astype(np.uint8)])
Image.fromarray(out, 'RGBA').save(OUT, 'WEBP', quality=88, method=6)
print('wrote', OUT, 'alpha mean %.2f' % alpha.mean())
