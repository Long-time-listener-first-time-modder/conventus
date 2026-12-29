# SPDX-License-Identifier: MIT
"""One brush stroke of oil paint for pictures made ahead of time (numpy): ui/paint.js oil() paints the launcher's sky and
clouds the same way. Used by paint_moon.py (the crimson moon) and make_glow_paint.py (the fire's glow).
"""
import numpy as np


class Brush:
    def __init__(self, canvas, rng):
        self.canvas, self.ridge, self.rng = canvas, np.zeros_like(canvas), rng
        self.yy, self.xx = np.mgrid[0:canvas.shape[0], 0:canvas.shape[1]].astype(np.float32)

    def stroke(self, cx, cy, r, th, val):
        """One dab of paint: r half width, th direction, slightly bent, dry at its end, with bristle streaks."""
        rng, (H, W) = self.rng, self.canvas.shape
        ln = r * rng.uniform(2.2, 3.6)
        R = int(ln + r) + 2
        s = np.s_[max(0, cy - R):min(H, cy + R), max(0, cx - R):min(W, cx + R)]
        dx, dy = self.xx[s] - cx, self.yy[s] - cy
        u = (dx * np.cos(th) + dy * np.sin(th)) / ln
        v = (-dx * np.sin(th) + dy * np.cos(th)) / r + rng.uniform(-0.35, 0.35) * (u * u - 0.3)
        n = max(5, int(r * 0.45))
        br = np.interp(v, np.linspace(-1, 1, n), rng.random(n)).astype(np.float32)      # one value per bristle
        end = 0.84 + 0.16 * br - 0.38 * v * v                                          # round, ragged ends
        m = np.clip((1 - np.abs(v)) * r / 2.5, 0, 1) * np.clip((end - np.abs(u)) * ln / 4, 0, 1)
        m *= 0.92 - 0.35 * np.clip(u, 0, 1) * br                                       # the paint runs out
        self.canvas[s] += (val * (1 + (br - 0.5) * 0.05) - self.canvas[s]) * m
        self.ridge[s] += ((br - 0.5) * 0.8 + 0.5 * np.abs(v) ** 3 - self.ridge[s]) * m
