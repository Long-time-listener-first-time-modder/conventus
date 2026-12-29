# SPDX-License-Identifier: MIT
"""Cut the full moon out of a photo on a black sky, for the crimson-moon background (ui/moon.webp, read by ui/scene.js;
the photo is NASA's, credited in the README).

python tools/art/make_moon.py photo.png moon.png ui/moon.webp 1024   (needs numpy, scipy, Pillow)

The moon's edge is found along 1440 rays from the centre (the outermost lit point, so limb features stay), smoothed into
an outline that keeps the photo's own slightly out-of-round shape, and cut with a soft ~1 px edge. Grey, sky
see-through. The disc's mean radius is 504 px of 1024: scene.js MOON_R. The centre below is for the reference photo
(3000 x 3000); pass another as cx cy after the size.
"""
import sys, numpy as np
from PIL import Image
from scipy import ndimage
src, out_png, out_webp, size = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
im = np.asarray(Image.open(src).convert('L')).astype(float)
cx, cy = (float(sys.argv[5]), float(sys.argv[6])) if len(sys.argv) > 6 else (1487.53, 1520.04)
N = 1440
ang = np.linspace(0, 2*np.pi, N, endpoint=False)
R = np.full(N, np.nan)
for i, a in enumerate(ang):
    rs = np.arange(950, 1300, 0.5)
    v = ndimage.uniform_filter1d(ndimage.map_coordinates(im, [cy+np.sin(a)*rs, cx+np.cos(a)*rs], order=1), 5)
    hi = np.nonzero(v > 70)[0]                                     # the outermost lit point (limb features included)
    if len(hi): R[i] = rs[hi[-1]] + 0.5
ok = ~np.isnan(R); R = np.interp(np.arange(N), np.nonzero(ok)[0], R[ok], period=N)
R = ndimage.median_filter(R, 9, mode='wrap')
F = np.fft.rfft(R); F[16:] = 0; Rs = np.fft.irfft(F, N)          # a smooth outline (the photo's own shape, slightly out of round)
Rmean = Rs.mean()
print('mean radius', Rmean, 'min/max', Rs.min(), Rs.max())
half = int(np.ceil(Rs.max() + 30))
x0, y0 = int(round(cx)) - half, int(round(cy)) - half
crop = im[y0:y0+2*half, x0:x0+2*half]
yy, xx = np.mgrid[:2*half, :2*half]
dx, dy = xx + x0 - cx, yy + y0 - cy
d = np.hypot(dx, dy); th = (np.arctan2(dy, dx)) % (2*np.pi)
edge = np.interp(th, np.r_[ang, 2*np.pi], np.r_[Rs, Rs[0]]) - 3.0     # just inside the outline
feather = 4.0                                                          # source px (~1.8 px at 1024)
alpha = np.clip((edge - d) / feather + 0.5, 0, 1)
# output square: the mean diameter fills `size` less a small margin
margin = 8
scale = (size/2 - margin) / Rmean
side = int(round(size / scale))
cc = half                                                               # centre of crop
s0 = cc - side//2
pad = max(0, -s0)
L = np.pad(crop * alpha, pad); A = np.pad(alpha * 255, pad)
s0 += pad
L = L[s0:s0+side, s0:s0+side]; A = A[s0:s0+side, s0:s0+side]
rgba = np.dstack([L, L, L, A]).clip(0, 255).astype(np.uint8)          # already premultiplied (L*alpha)
img = Image.fromarray(rgba, 'RGBa').resize((size, size), Image.LANCZOS).convert('RGBA')
img.save(out_png, optimize=True)
img.save(out_webp, 'WEBP', quality=92, method=6, alpha_quality=100)
print('radius in output px', Rmean*size/side)
