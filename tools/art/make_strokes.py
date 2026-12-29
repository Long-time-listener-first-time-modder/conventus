# SPDX-License-Identifier: MIT
"""The painted buttons and menu bars (theme setting "Button look": Brush strokes): writes ui/stroke-{bar,button}.webp.
Each picture is a few long pulls of a wide, bristly brush: its alpha is their ragged shape (the CSS mask), its grey the light and dark of
the paint, laid over the theme's own colour (style.css), so any theme can use it.
  python tools/art/make_strokes.py      (needs numpy + Pillow)
"""
import os
import numpy as np
from PIL import Image

UI = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui')
SS = 2                                                                    # painted twice as large, then scaled down


def smooth(rng, n, step):
    k = max(2, int(n / step) + 2)
    return np.interp(np.linspace(0, k - 1, n), np.arange(k), rng.random(k))


def block(name, w, h, seed, pulls):
    W, H, rng = w * SS, h * SS, np.random.default_rng(seed)
    grey, shape = np.full((H, W), .5), np.zeros((H, W))
    x, yy = np.arange(W), np.arange(H)[:, None]
    for cy, half, x0, x1, tone in pulls:                                  # shares of the height and width; tone: lighter / darker paint
        n = 96                                                            # bristles across the brush
        fine, broad = rng.random(n), smooth(rng, n, 9)
        load, dry = .35 * fine + .65 * broad, smooth(rng, n, 2.5)
        mid = cy * H + (smooth(rng, W, W / 3) - .5) * H * .07             # the hand is not quite steady
        v = (yy - mid[None]) / (half * H)                                 # -1 .. 1 across the brush
        at = (v + 1) / 2 * (n - 1)
        b, d = np.interp(at, np.arange(n), load), np.interp(at, np.arange(n), dry)
        start, end = (x0 + .022 * d) * W, (x1 - .05 * d ** 2) * W         # each bristle lifts off somewhere else
        m = np.clip((1 - np.abs(v)) * half * H / (3 * SS), 0, 1) * np.clip((x - start) / (4 * SS), 0, 1) * np.clip((end - x) / (10 * SS), 0, 1)
        along = np.stack([smooth(rng, W, W / 7) for _ in range(5)])       # the paint thins and thickens along the pull
        thick = np.take_along_axis(along, np.clip(((v + 1) / 2 * 4.99).astype(int), 0, 4), 0)
        val = .5 + tone + (b - .5) * .42 + (thick - .5) * .1 + np.clip(np.abs(v) - .82, 0, .18) * .5   # ridges of paint at the brush's edges
        grey += (val - grey) * m
        shape = np.maximum(shape, m)
    grey += np.linspace(.06, -.08, H)[:, None]                            # brighter at the top, like the plain gold plates
    out = np.dstack([np.clip(grey, 0, 1)] * 3 + [shape])
    im = Image.fromarray((out * 255).astype(np.uint8), 'RGBA').resize((w, h), Image.LANCZOS)
    im.save(os.path.join(UI, f'stroke-{name}.webp'), quality=90, method=6)


block('bar', 1100, 132, 11, [(.5, .44, .012, .985, -.03), (.25, .24, .0, .97, .05), (.76, .23, .006, .995, -.05), (.5, .2, .02, .93, .03)])
block('button', 460, 96, 23, [(.5, .45, .012, .99, -.02), (.27, .26, .0, .98, .05), (.75, .24, .01, 1.0, -.05)])


def pull(rng, L, T, half, x0, x1):
    """One long, thin pull of the brush along x, on a strip L x T: its light (0 - 1) and its shape."""
    n = 26
    load, dry = .5 * rng.random(n) + .5 * smooth(rng, n, 5), rng.random(n)
    x, yy = np.arange(L), np.arange(T)[:, None]
    mid = T / 2 + (smooth(rng, L, L / 5) - .5) * half * .45
    h = half * (.78 + .34 * smooth(rng, L, L / 7))                         # the hand presses more, then less
    v = (yy - mid[None]) / h[None]
    at = (v + 1) / 2 * (n - 1)
    b, d = np.interp(at, np.arange(n), load), np.interp(at, np.arange(n), dry)
    m = np.clip((1 - np.abs(v)) * half / 4, 0, 1) * np.clip((x - x0 - d * half * 1.6) / 6, 0, 1) * np.clip((x1 - d * half * 2.4 - x) / 9, 0, 1)
    light = .5 + (b - .5) * .55 + (smooth(rng, L, L / 11)[None] - .5) * .18 - v * .16      # lit from above
    return np.clip(light, 0, 1), m


def frame():
    """The trim around windows (a CSS border-image: 60 px slices): four pulls that cross at the corners, in the default look's gold.
    ui/look.js tints it for another theme."""
    S, B, k = 660, 60, 2
    N, T, rng = S * k, B * k, np.random.default_rng(5)
    grey, shape = np.full((N, N), .5), np.zeros((N, N))
    for side in range(4):
        light, m = pull(rng, N, T, 10.5 * k, 5 * k, N - 4 * k)
        if side % 2:
            light, m = light[:, ::-1], m[:, ::-1]
        at = np.s_[:T, :] if side == 0 else np.s_[-T:, :] if side == 2 else np.s_[:, :T] if side == 3 else np.s_[:, -T:]
        if side % 2:
            light, m = light.T, m.T
        grey[at] += (light - grey[at]) * m
        shape[at] = np.maximum(shape[at], m)
    stops, cols = [0, .35, .62, 1], np.array([(112, 78, 32), (190, 150, 74), (228, 188, 98), (252, 234, 178)])
    rgb = np.dstack([np.interp(grey, stops, cols[:, c]) for c in range(3)])
    im = Image.fromarray(np.dstack([rgb, shape * 255]).astype(np.uint8), 'RGBA').resize((S, S), Image.LANCZOS)
    im.save(os.path.join(UI, 'stroke-frame.webp'), quality=90, method=6)


frame()
