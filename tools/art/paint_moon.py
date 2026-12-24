"""Give the crimson-moon photo the painterly finish of the stage pictures (ui/moon-painted.webp, drawn by ui/scene.js).

python3 tools/art/paint_moon.py ui/moon.webp ui/moon-painted.webp   (needs numpy, Pillow)

The brushwork of tools/art/painterly.py without the canvas weave: ui/paint.js lays that over the whole sky at the
screen's own resolution, so the moon and the sky share one canvas. The edge and its see-through sky are kept as they are.
"""
import os, sys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from painterly import painterly

SRC, OUT = sys.argv[1], sys.argv[2]
a = np.asarray(Image.open(SRC).convert('RGBA')).astype(np.float32) / 255
rgb_, alpha = a[..., :3], a[..., 3]
s = rgb_.shape[1] / 582 * 1.6     # brush scale against the stage picture (582 px), as the moon is drawn at 1080p-4K
# paint over a filled disc (the sky colour of the cut-out edge stays out of the strokes), then keep the old alpha
fill = rgb_ * alpha[..., None] + (1 - alpha[..., None]) * rgb_[alpha > 0.5].mean(0)
pr = painterly(fill, s, 3, 51, weave=False, streaks=0.12, drift=0.03)
out = np.concatenate([pr, alpha[..., None]], -1)
Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA').save(OUT, 'WEBP', quality=90, method=6)
print('wrote', OUT)
