# SPDX-License-Identifier: MIT
# Conventus rank icons: one fixed look, drawn from scratch (no game art).
# python3 build.py <out_dir> <CinzelDecorative.ttf>
# Writes, for each of the 21 ranks (7 tiers x divisions III, II, I):
#   large/<tier>-<div>.png  780x548  (rank-up screen: frame, ribbon with the tier name, 1-3 stars)
#   small/<tier>-<div>.png  200x182  (lists and cards: frame, corner letter, stars on the ribbon)
# and per tier: emblem/<tier>-128.png, emblem/<tier>-64.png (frame and motif only, for 26-34 px rows).
import math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT, FONT = sys.argv[1], sys.argv[2]

def C(c): return np.array(c, np.float32)
def rgb(c, a=255): return tuple(int(max(0, min(1, v)) * 255) for v in c) + (a,)

# ---------------------------------------------------------------- the ladder (matches rust-server/core/src/rating.rs)
TIERS = [
    # id, name, short, frame shape, rim metal, field colour, ribbon colour, motif
    ('initiate', 'Initiate', 'I', 'square', (0.50, 0.50, 0.52), (0.17, 0.19, 0.22), (0.44, 0.47, 0.52), 'spark'),
    ('squire', 'Squire', 'S', 'square', (0.70, 0.48, 0.28), (0.22, 0.14, 0.09), (0.58, 0.38, 0.22), 'shield'),
    ('knight', 'Knight', 'K', 'chamfer', (0.74, 0.78, 0.84), (0.10, 0.15, 0.26), (0.28, 0.44, 0.64), 'sword'),
    ('champion', 'Champion', 'C', 'hexagon', (0.80, 0.64, 0.32), (0.06, 0.20, 0.20), (0.16, 0.52, 0.48), 'chevron'),
    ('paladin', 'Paladin', 'P', 'round', (0.86, 0.72, 0.40), (0.17, 0.10, 0.26), (0.47, 0.30, 0.62), 'cross'),
    ('warlord', 'Warlord', 'W', 'octagon', (0.84, 0.64, 0.30), (0.24, 0.06, 0.07), (0.66, 0.17, 0.17), 'swords'),
    ('soul-sovereign', 'Soul Sovereign', 'SS', 'octagon+', (0.95, 0.78, 0.38), (0.07, 0.08, 0.20), (0.84, 0.63, 0.22), 'crown'),
]
DIVS = [('iii', 'III', 1), ('ii', 'II', 2), ('i', 'I', 3)]    # stars: III = 1, II = 2, I = 3

IVORY_HI, IVORY_LO = C((0.98, 0.94, 0.84)), C((0.70, 0.62, 0.48))
INK = (0.07, 0.05, 0.04)
LIGHT = np.array([-0.4, -1.0]); LIGHT /= np.linalg.norm(LIGHT)

# ---------------------------------------------------------------- helpers
def noise(h, w, scale, seed):
    r = np.random.default_rng(seed)
    g = r.random((max(3, int(h / scale) + 3), max(3, int(w / scale) + 3))).astype(np.float32)
    return np.asarray(Image.fromarray(g, 'F').resize((w, h), Image.BICUBIC))

def mask(size, draw_fn):
    m = Image.new('L', size, 0); draw_fn(ImageDraw.Draw(m)); return m

def poly_mask(size, pts): return mask(size, lambda d: d.polygon(pts, fill=255))

def fill_layer(size, m, top, bottom, y0, y1, tex=None):
    """RGBA layer: vertical gradient top->bottom between y0..y1, alpha = mask."""
    w, h = size
    t = np.clip((np.arange(h, dtype=np.float32) - y0) / max(1, (y1 - y0)), 0, 1)[:, None, None]
    a = C(top) * (1 - t) + C(bottom) * t
    a = np.broadcast_to(a, (h, w, 3)).copy()
    if tex is not None: a *= tex[..., None]
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'RGB').convert('RGBA')
    im.putalpha(m); return im

def outline(m, px):
    return m.filter(ImageFilter.MaxFilter(int(px) * 2 + 1)) if px >= 1 else m

def shadow(m, dx, dy, r, alpha):
    s = Image.new('RGBA', m.size, (0, 0, 0, 0))
    a = m.transform(m.size, Image.AFFINE, (1, 0, -dx, 0, 1, -dy)).filter(ImageFilter.GaussianBlur(r))
    a = a.point(lambda v: int(v * alpha))
    s.putalpha(a); return s

def regular(cx, cy, R, n, rot):
    return [(cx + R * math.cos(rot + 2 * math.pi * i / n), cy + R * math.sin(rot + 2 * math.pi * i / n)) for i in range(n)]

def shape_pts(shape, cx, cy, half):
    if shape == 'square':
        return [(cx - half, cy - half), (cx + half, cy - half), (cx + half, cy + half), (cx - half, cy + half)]
    if shape == 'chamfer':
        c = half * 0.22
        return [(cx - half + c, cy - half), (cx + half - c, cy - half), (cx + half, cy - half + c), (cx + half, cy + half - c),
                (cx + half - c, cy + half), (cx - half + c, cy + half), (cx - half, cy + half - c), (cx - half, cy - half + c)]
    if shape == 'hexagon':
        return regular(cx, cy, half * 1.12, 6, 0)          # flat top and bottom
    if shape == 'round':
        return regular(cx, cy, half * 1.06, 96, 0)
    if shape.startswith('octagon'):
        return regular(cx, cy, half * 1.10, 8, math.pi / 8)
    raise ValueError(shape)

def inset(pts, cx, cy, d):
    """Shrink a convex polygon by roughly d (scales about the centre, using the inradius)."""
    rin = min(abs((b[0] - a[0]) * (a[1] - cy) - (a[0] - cx) * (b[1] - a[1])) / math.hypot(b[0] - a[0], b[1] - a[1])
              for a, b in zip(pts, pts[1:] + pts[:1]))
    k = (rin - d) / rin
    return [(cx + (x - cx) * k, cy + (y - cy) * k) for x, y in pts]

def star(cx, cy, R, r=None):
    r = r or R * 0.45
    return [(cx + (R if i % 2 == 0 else r) * math.sin(math.pi * i / 5), cy - (R if i % 2 == 0 else r) * math.cos(math.pi * i / 5)) for i in range(10)]

# ---------------------------------------------------------------- frame
def frame(canvas, tier, cx, cy, half, s):
    tid, _, _, shape, metal, field, ribbon, motif = tier
    size = canvas.size
    outer = shape_pts(shape, cx, cy, half)
    rim_w = half * (0.13 if shape != 'square' else 0.11)
    inner = inset(outer, cx, cy, rim_w)
    m_out = poly_mask(size, outer)

    # behind the frame: Warlord spikes, Sovereign rays
    if shape.startswith('octagon'):
        back = Image.new('L', size, 0); d = ImageDraw.Draw(back)
        R0 = half * 1.10
        if shape == 'octagon':
            for i in range(8):
                a = math.pi / 8 + 2 * math.pi * i / 8
                tip = (cx + R0 * 1.22 * math.cos(a), cy + R0 * 1.22 * math.sin(a))
                l = (cx + R0 * 0.9 * math.cos(a - 0.14), cy + R0 * 0.9 * math.sin(a - 0.14))
                r = (cx + R0 * 0.9 * math.cos(a + 0.14), cy + R0 * 0.9 * math.sin(a + 0.14))
                d.polygon([l, tip, r], fill=255)
        else:
            for i in range(16):
                a = 2 * math.pi * i / 16
                L = R0 * (1.30 if i % 2 == 0 else 1.17)
                w = 0.085 if i % 2 == 0 else 0.07
                tip = (cx + L * math.cos(a), cy + L * math.sin(a))
                l = (cx + R0 * 0.85 * math.cos(a - w), cy + R0 * 0.85 * math.sin(a - w))
                r = (cx + R0 * 0.85 * math.cos(a + w), cy + R0 * 0.85 * math.sin(a + w))
                d.polygon([l, tip, r], fill=255)
        canvas.alpha_composite(Image.new('RGBA', size, rgb(INK)), (0, 0)) if False else None
        canvas.alpha_composite(fill_layer(size, outline(back, 1.2 * s), INK, INK, 0, 1))
        canvas.alpha_composite(fill_layer(size, back, C(metal) * 1.08, C(metal) * 0.55, cy - R0 * 1.3, cy + R0 * 1.3))

    # rim: each edge shaded by how it faces the light, a little metal grain
    rim = np.zeros((size[1], size[0], 3), np.float32)
    tex = 0.92 + 0.14 * noise(size[1], size[0], 6 * s, hash(tid) % 999)
    n = len(outer)
    for i in range(n):
        a, b = np.array(outer[i], float), np.array(outer[(i + 1) % n], float)
        dv = b - a; nv = np.array([dv[1], -dv[0]]); nv /= np.linalg.norm(nv)
        shade = 0.72 + 0.42 * float(nv @ LIGHT)
        q = np.asarray(poly_mask(size, [outer[i], outer[(i + 1) % n], inner[(i + 1) % n], inner[i]])).astype(np.float32)[..., None] / 255
        rim = rim * (1 - q) + q * C(metal) * shade
    rim = np.clip(rim * tex[..., None], 0, 1)
    rim_im = Image.fromarray((rim * 255).astype(np.uint8), 'RGB').convert('RGBA'); rim_im.putalpha(m_out)

    canvas.alpha_composite(shadow(m_out, 0, 3 * s, 5 * s, 0.55))
    canvas.alpha_composite(fill_layer(size, outline(m_out, 1.3 * s), INK, INK, 0, 1))
    canvas.alpha_composite(rim_im)

    # field: the tier colour, lit from the upper middle, darker at the edges
    m_in = poly_mask(size, inner)
    w, h = size
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    rr = np.hypot((xx - cx) / half, (yy - (cy - half * 0.25)) / half)
    glow = np.clip(1.25 - 0.55 * rr, 0.35, 1.25)
    fa = C(field)[None, None, :] * glow[..., None] * (0.94 + 0.1 * noise(h, w, 10 * s, 7))[..., None]
    if shape == 'octagon+':       # faint light rays behind the crown
        ang = np.arctan2(yy - cy, xx - cx)
        rays = (0.5 + 0.5 * np.cos(ang * 12)) ** 6 * np.clip(1 - rr * 0.8, 0, 1)
        fa = fa + C((0.35, 0.42, 0.75))[None, None, :] * rays[..., None] * 0.5
    f_im = Image.fromarray((np.clip(fa, 0, 1) * 255).astype(np.uint8), 'RGB').convert('RGBA'); f_im.putalpha(m_in)
    canvas.alpha_composite(f_im)
    # inner lip: dark line, then a thin light line just inside the rim
    d = ImageDraw.Draw(canvas)
    d.polygon(inner, outline=rgb(INK), width=max(1, int(1.6 * s)))
    d.polygon(inset(outer, cx, cy, rim_w * 0.42), outline=rgb(np.minimum(C(metal) * 1.35, 1), 150), width=max(1, int(0.8 * s)))
    if shape == 'octagon+':
        d.polygon(inset(outer, cx, cy, rim_w * 0.78), outline=rgb(C(metal) * 0.45, 200), width=max(1, int(0.8 * s)))
    if shape == 'chamfer':           # rivets on the four cut corners
        for px, py in [(-1, -1), (1, -1), (1, 1), (-1, 1)]:
            rx, ry = cx + px * half * 0.80, cy + py * half * 0.80
            rr_ = rim_w * 0.26
            d.ellipse([rx - rr_ - s, ry - rr_ - s, rx + rr_ + s, ry + rr_ + s], fill=rgb(INK))
            d.ellipse([rx - rr_, ry - rr_, rx + rr_, ry + rr_], fill=rgb(C(metal) * 1.15))
            d.ellipse([rx - rr_ * 0.5, ry - rr_ * 0.6, rx, ry - rr_ * 0.1], fill=rgb((1, 1, 1), 170))
    if shape == 'round':             # small studs round the ring
        for i in range(12):
            a = 2 * math.pi * i / 12 - math.pi / 2
            R = half * 1.06 - rim_w * 0.5
            rx, ry = cx + R * math.cos(a), cy + R * math.sin(a); rr_ = rim_w * 0.17
            d.ellipse([rx - rr_, ry - rr_, rx + rr_, ry + rr_], fill=rgb(np.minimum(C(metal) * 1.3, 1)), outline=rgb(C(metal) * 0.4), width=max(1, int(0.6 * s)))

    # the motif
    draw_motif(canvas, motif, cx, cy, half - rim_w, s, field, metal)

# ---------------------------------------------------------------- motifs (unit box -1..1, y down)
def shield_pts(k=1.0, n=40):
    top = [(x, -0.72 - 0.08 * (1 - (x / 0.62) ** 2)) for x in np.linspace(-0.62, 0.62, 15)]
    right = [(0.62, -0.72), (0.62, -0.12)]
    for u in np.linspace(0, 1, n)[1:]:      # quadratic curve down to the point
        p0, p1, p2 = np.array([0.62, -0.12]), np.array([0.60, 0.50]), np.array([0.0, 0.86])
        q = (1 - u) ** 2 * p0 + 2 * (1 - u) * u * p1 + u * u * p2
        right.append(tuple(q))
    left = [(-x, y) for x, y in reversed(right[:-1])]
    pts = top + right[1:] + left[:-1]
    return [(x * k, y * k) for x, y in pts]

def draw_motif(canvas, motif, cx, cy, R, s, field, metal):
    size = canvas.size
    S = R * 0.74
    T = lambda pts: [(cx + x * S, cy + y * S) for x, y in pts]
    prim = Image.new('L', size, 0); dp = ImageDraw.Draw(prim)     # ivory metal shapes
    det = Image.new('L', size, 0); dd = ImageDraw.Draw(det)       # inlaid detail in the field colour
    gem = Image.new('L', size, 0); dg = ImageDraw.Draw(gem)       # glowing gem (Sovereign)

    def circ(d, x, y, r, f=255): d.ellipse([cx + (x - r) * S, cy + (y - r) * S, cx + (x + r) * S, cy + (y + r) * S], fill=f)
    def rect(d, x0, y0, x1, y1, f=255): d.polygon(T([(x0, y0), (x1, y0), (x1, y1), (x0, y1)]), fill=f)

    def sword(d, ang, length=1.55, w=0.075, f=255, guard=0.26):
        ca, sa = math.cos(ang), math.sin(ang)
        R_ = lambda x, y: (x * ca - y * sa, x * sa + y * ca)
        L2 = length / 2
        blade = [(-w, -L2 + 0.38), (w, -L2 + 0.38), (w, L2 - 0.16), (0, L2), (-w, L2 - 0.16)]
        d.polygon(T([R_(x, y) for x, y in blade]), fill=f)
        d.polygon(T([R_(x, y) for x, y in [(-guard, -L2 + 0.30), (guard, -L2 + 0.30), (guard, -L2 + 0.40), (-guard, -L2 + 0.40)]]), fill=f)
        d.polygon(T([R_(x, y) for x, y in [(-0.045, -L2 + 0.06), (0.045, -L2 + 0.06), (0.045, -L2 + 0.31), (-0.045, -L2 + 0.31)]]), fill=f)
        px, py = R_(0, -L2 + 0.03); circ(d, px, py, 0.075, f)

    if motif == 'spark':
        circ(dp, 0, 0, 0.66); circ(dp, 0, 0, 0.50, 0)
        circ(dp, 0, 0, 0.20)
    elif motif == 'shield':
        dp.polygon(T(shield_pts()), fill=255)
        dd.polygon(T(shield_pts(0.80)), fill=255); dd.polygon(T(shield_pts(0.70)), fill=0)
    elif motif == 'sword':
        dp.polygon(T(shield_pts()), fill=255)
        sword(dd, 0, length=1.32, w=0.07, guard=0.30)
    elif motif == 'chevron':
        dp.polygon(T(shield_pts()), fill=255)
        dd.polygon(T([(-0.62, 0.28), (0, -0.30), (0.62, 0.28), (0.62, 0.52), (0, -0.06), (-0.62, 0.52)]), fill=255)
        dp.polygon(T(star(0, -0.50, 0.15)), fill=0); dd.polygon(T(star(0, -0.50, 0.15)), fill=255)
        dd.polygon(T([(-1, 0.52), (1, 0.52), (1, 2), (-1, 2)]), fill=0)
        prim_clip = poly_mask(size, T(shield_pts())); det = Image.composite(det, Image.new('L', size, 0), prim_clip); dd = ImageDraw.Draw(det)
    elif motif == 'cross':
        circ(dp, 0, -0.08, 0.92); circ(dp, 0, -0.08, 0.82, 0)        # halo ring behind the shield
        dp.polygon(T(shield_pts(0.92)), fill=255)
        rect(dd, -0.085, -0.62, 0.085, 0.62); rect(dd, -0.46, -0.30, 0.46, -0.13)
        circ(dd, 0, -0.215, 0.16)
        clip = poly_mask(size, T(shield_pts(0.86))); det = Image.composite(det, Image.new('L', size, 0), clip); dd = ImageDraw.Draw(det)
    elif motif == 'swords':
        sword(dp, math.radians(38), length=1.75, w=0.085, guard=0.30)
        sword(dp, math.radians(-38), length=1.75, w=0.085, guard=0.30)
        for ang in (38, -38):     # inlaid fuller down each blade
            a = math.radians(ang); ca, sa = math.cos(a), math.sin(a)
            pts = [(-0.022, -0.32), (0.022, -0.32), (0.022, 0.62), (-0.022, 0.62)]
            dd.polygon(T([(x * ca - y * sa, x * sa + y * ca) for x, y in pts]), fill=255)
    elif motif == 'crown':
        crown = [(-0.72, 0.40), (-0.80, -0.30), (-0.38, 0.02), (0, -0.62), (0.38, 0.02), (0.80, -0.30), (0.72, 0.40)]
        dp.polygon(T(crown), fill=255)
        rect(dp, -0.74, 0.40, 0.74, 0.62)
        for x, y in [(-0.80, -0.30), (0, -0.62), (0.80, -0.30)]: circ(dp, x, y - 0.08, 0.11)
        rect(dd, -0.74, 0.46, 0.74, 0.50)
        for x in (-0.45, 0.45): circ(dd, x, 0.24, 0.06)
        circ(dg, 0, 0.18, 0.15)

    # soft shadow, dark edge, ivory fill with a top light, then the inlay
    canvas.alpha_composite(shadow(prim, 0, 2.5 * s, 3 * s, 0.6))
    canvas.alpha_composite(fill_layer(size, outline(prim, 1.1 * s), INK, INK, 0, 1))
    canvas.alpha_composite(fill_layer(size, prim, IVORY_HI, IVORY_LO, cy - S, cy + S))
    hi = prim.filter(ImageFilter.MinFilter(int(2 * s) * 2 + 1)).transform(size, Image.AFFINE, (1, 0, 0, 0, 1, -1.5 * s))
    hi = Image.composite(Image.new('L', size, 0), prim, hi).point(lambda v: v * 0.0)  # (kept simple: no extra rim light)
    deep = C(field) * 1.3
    canvas.alpha_composite(fill_layer(size, det, np.minimum(deep * 1.3, 1), deep * 0.7, cy - S, cy + S))
    if gem.getbbox():
        glow = gem.filter(ImageFilter.GaussianBlur(6 * s)).point(lambda v: min(255, v * 2))
        canvas.alpha_composite(fill_layer(size, glow, (0.55, 0.75, 1.0), (0.55, 0.75, 1.0), 0, 1))
        canvas.alpha_composite(fill_layer(size, outline(gem, 0.9 * s), INK, INK, 0, 1))
        canvas.alpha_composite(fill_layer(size, gem, (0.85, 0.95, 1.0), (0.25, 0.45, 0.95), cy, cy + 0.33 * S))

# ---------------------------------------------------------------- ribbon
def ribbon(canvas, col, cx, yc, half_w, h, tail, s, droop):
    size = canvas.size
    col = C(col)
    n = 60
    xs = np.linspace(cx - half_w, cx + half_w, n)
    u = (xs - cx) / half_w
    off = droop * (u ** 2)              # ends lift up: a gentle smile
    top = [(x, yc - h / 2 - o) for x, o in zip(xs, off)]
    bot = [(x, yc + h / 2 - o) for x, o in zip(xs, off)]
    endL, endR = top[0], top[-1]
    drop = h * 0.42
    # tails behind the band ends, lower, with a swallowtail notch
    for sgn in (-1, 1):
        e_top = endR if sgn > 0 else endL
        ex = e_top[0]; ey = e_top[1]
        inner_x = ex - sgn * h * 0.55
        outer_x = ex + sgn * tail
        t_top, t_bot = ey + drop, ey + drop + h
        lift = -droop * 0.35
        pts = [(inner_x, t_top), (outer_x, t_top + lift), (outer_x - sgn * h * 0.42, (t_top + t_bot) / 2 + lift), (outer_x, t_bot + lift), (inner_x, t_bot)]
        m = poly_mask(size, pts)
        canvas.alpha_composite(shadow(m, 0, 2 * s, 3 * s, 0.45))
        canvas.alpha_composite(fill_layer(size, outline(m, 1.1 * s), INK, INK, 0, 1))
        canvas.alpha_composite(fill_layer(size, m, col * 0.82, col * 0.48, t_top, t_bot))
        # fold: the dark triangle joining the band to the tail
        fold = poly_mask(size, [(ex, ey + h), (inner_x, t_top), (inner_x, t_bot), (ex, ey + h) if True else None][:3] + [(ex - sgn * h * 0.0, ey + h)])
        fold = poly_mask(size, [(ex, ey + h * 0.5), (ex, ey + h), (inner_x, t_bot), (inner_x, t_top)])
        canvas.alpha_composite(fill_layer(size, outline(fold, 0.9 * s), INK, INK, 0, 1))
        canvas.alpha_composite(fill_layer(size, fold, col * 0.38, col * 0.28, ey, t_bot))
    band = top + list(reversed(bot))
    m = poly_mask(size, band)
    canvas.alpha_composite(shadow(m, 0, 3 * s, 4 * s, 0.5))
    canvas.alpha_composite(fill_layer(size, outline(m, 1.3 * s), INK, INK, 0, 1))
    # per-column gradient follows the curve: light at the top edge, deep at the bottom
    w, hh = size
    yy = np.arange(hh, dtype=np.float32)[:, None]
    xcol = np.arange(w, dtype=np.float32)
    off_x = droop * (np.clip((xcol - cx) / half_w, -1, 1) ** 2)
    t = np.clip((yy - (yc - h / 2 - off_x[None, :])) / h, 0, 1)
    shade = 1.18 - 0.55 * t - 0.25 * np.exp(-((t - 0.08) / 0.05) ** 2) * -1
    a = col[None, None, :] * shade[..., None] * (0.95 + 0.08 * noise(hh, w, 8 * s, 3))[..., None]
    im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8), 'RGB').convert('RGBA'); im.putalpha(m)
    canvas.alpha_composite(im)
    d = ImageDraw.Draw(canvas)
    # thin trim lines along both edges
    trim_t = [(x, y + h * 0.13) for x, y in top]; trim_b = [(x, y - h * 0.13) for x, y in bot]
    d.line(trim_t, fill=rgb(np.minimum(col * 1.55 + 0.15, 1), 200), width=max(1, int(0.9 * s)))
    d.line(trim_b, fill=rgb(col * 0.45, 200), width=max(1, int(0.9 * s)))
    return lambda x: yc - droop * (np.clip((x - cx) / half_w, -1, 1) ** 2)

def draw_star(canvas, x, y, R, s):
    m = poly_mask(canvas.size, star(x, y, R))
    canvas.alpha_composite(shadow(m, 0, 1.5 * s, 2 * s, 0.6))
    canvas.alpha_composite(fill_layer(canvas.size, outline(m, 1.0 * s), INK, INK, 0, 1))
    canvas.alpha_composite(fill_layer(canvas.size, m, (1.0, 0.93, 0.62), (0.80, 0.55, 0.18), y - R, y + R))

def text_on(canvas, txt, x, y, px, col, s, outline_px=1.2):
    f = ImageFont.truetype(FONT, int(px))
    d = ImageDraw.Draw(canvas)
    d.text((x, y), txt, font=f, anchor='mm', fill=rgb(col), stroke_width=max(1, int(outline_px * s)), stroke_fill=rgb(INK))

def badge(canvas, tier, x, y, size_, s):
    _, _, short, _, metal, _, rib, _ = tier
    half = size_ / 2
    pts = [(x - half, y - half), (x + half, y - half), (x + half, y + half), (x - half, y + half)]
    m = poly_mask(canvas.size, pts)
    canvas.alpha_composite(shadow(m, 0, 2 * s, 3 * s, 0.6))
    canvas.alpha_composite(fill_layer(canvas.size, outline(m, 1.2 * s), INK, INK, 0, 1))
    canvas.alpha_composite(fill_layer(canvas.size, m, np.minimum(C(metal) * 1.2, 1), C(metal) * 0.7, y - half, y + half))
    ip = inset(pts, x, y, size_ * 0.11)
    mi = poly_mask(canvas.size, ip)
    canvas.alpha_composite(fill_layer(canvas.size, mi, np.minimum(C(rib) * 1.15, 1), C(rib) * 0.6, y - half, y + half))
    ImageDraw.Draw(canvas).polygon(ip, outline=rgb(INK, 200), width=max(1, int(0.7 * s)))
    px = size_ * (0.62 if len(short) == 1 else 0.46)
    text_on(canvas, short, x, y + size_ * 0.02, px, (1, 0.97, 0.88), s, 0.9)


# ---------------------------------------------------------------- painterly finish (like the stage pictures)
def _box(a, r):
    """Mean over (r+1)x(r+1) windows whose top-left is each pixel (integral image), edge padded."""
    h, w = a.shape[:2]
    pad = np.pad(a, ((0, r + 1), (0, r + 1)) + ((0, 0),) * (a.ndim - 2), mode='edge')
    ii = np.cumsum(np.cumsum(pad, 0), 1)
    ii = np.pad(ii, ((1, 0), (1, 0)) + ((0, 0),) * (a.ndim - 2))
    k = r + 1
    return (ii[k:k + h, k:k + w] - ii[:h, k:k + w] - ii[k:k + h, :w] + ii[:h, :w]) / (k * k)

def kuwahara(rgb_, r):
    lum = rgb_ @ np.array([0.3, 0.59, 0.11], np.float32)
    m = _box(rgb_, r); ml = _box(lum, r); ml2 = _box(lum * lum, r)
    var = ml2 - ml * ml
    h, w = lum.shape
    best = np.full((h, w), np.inf, np.float32); out = np.zeros_like(rgb_)
    for dy in (0, r):
        for dx in (0, r):
            # window covering [y-dy, y-dy+r] x [x-dx, x-dx+r]
            sv = np.pad(var, ((dy, 0), (dx, 0)), mode='edge')[:h, :w]
            sm = np.pad(m, ((dy, 0), (dx, 0), (0, 0)), mode='edge')[:h, :w]
            pick = sv < best
            best[pick] = sv[pick]; out[pick] = sm[pick]
    return out

def painterly(im, s, stroke_px, seed):
    a = np.asarray(im).astype(np.float32) / 255
    rgb_, alpha = a[..., :3], a[..., 3]
    h, w = alpha.shape
    r = max(2, int(stroke_px * s))
    dab = (noise(h, w, 3 * s, seed + 7) - 0.5) * 0.22 + (noise(h, w, 9 * s, seed + 8) - 0.5) * 0.14
    pr = kuwahara(rgb_ * (1 + dab)[..., None], r)
    # brush streaks: stretched noise in two directions, mixed by a slow field
    def streak(ax, ay, sd):
        n = np.random.default_rng(sd).random((max(3, int(h / (ay * s))), max(3, int(w / (ax * s))))).astype(np.float32)
        return np.asarray(Image.fromarray(n, 'F').resize((w, h), Image.BICUBIC))
    mix = np.clip(noise(h, w, 40 * s, seed + 1) * 1.6 - 0.3, 0, 1)
    st = streak(10, 1.6, seed + 2) * mix + streak(1.6, 10, seed + 3) * (1 - mix)
    st = (st - st.mean()) * 0.22
    hue = (noise(h, w, 18 * s, seed + 4) - 0.5) * 0.06
    pr = pr * (1 + st)[..., None] + np.stack([hue, hue * 0.3, -hue], -1)
    # canvas weave, lit from the upper left
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    per = 2.6 * s
    weave = np.sin(xx * 2 * np.pi / per) * np.sin(yy * 2 * np.pi / per) * 0.5 + noise(h, w, 1.2 * s, seed + 5) * 0.8
    gy, gx = np.gradient(weave)
    lit = 1 + (-gx * 0.6 - gy * 0.8) * (0.9 / s) * 2.2
    pr = pr * lit[..., None]
    # keep the hard outline where the shape meets the transparent background
    edge = alpha < 0.999
    pr[edge] = rgb_[edge]
    out = np.concatenate([np.clip(pr, 0, 1), alpha[..., None]], -1)
    return Image.fromarray((out * 255).astype(np.uint8), 'RGBA')

# ---------------------------------------------------------------- layouts
def small(tier, stars):
    s = 8; W, H = 200 * s, 182 * s
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    octish = tier[3] in ('octagon', 'octagon+', 'round', 'hexagon')
    half = (54 if not octish else 52) * s
    if tier[3] == 'octagon+': half = 48 * s
    if tier[3] == 'octagon': half = 50 * s
    frame(c, tier, 100 * s, 72 * s, half, s)
    yline = ribbon(c, tier[6], 100 * s, 142 * s, 78 * s, 25 * s, 16 * s, s, 5 * s)
    c = painterly(c, s, 1.1, 11)          # paint first, so stars and letters stay crisp
    gap = 21 * s; x0 = 100 * s - gap * (stars - 1) / 2
    for i in range(stars):
        x = x0 + i * gap; draw_star(c, x, yline(x) + 0.5 * s, 9 * s, s)
    badge(c, tier, 46 * s, 22 * s, 36 * s, s)
    return c.resize((200, 182), Image.LANCZOS)

def large(tier, stars):
    s = 3; W, H = 780 * s, 548 * s
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    half = 150 * s
    if tier[3] in ('octagon', 'round', 'hexagon'): half = 140 * s
    if tier[3] == 'octagon+': half = 132 * s
    frame(c, tier, 390 * s, 212 * s, half, s)
    yline = ribbon(c, tier[6], 390 * s, 412 * s, 250 * s, 66 * s, 92 * s, s, 14 * s)
    c = painterly(c, s, 2.2, 21)          # paint first, so the name and stars stay crisp
    name = tier[1].upper().replace(' ', '  '); px = 38 * s
    while ImageFont.truetype(FONT, int(px)).getlength(name) > 400 * s: px -= s
    text_on(c, name, 390 * s, yline(390 * s) - 1 * s, px, (1, 0.96, 0.86), s, 1.6)
    sizes = {1: [25], 2: [22, 22], 3: [19, 25, 19]}[stars]
    gap = 54 * s; x0 = 390 * s - gap * (stars - 1) / 2
    for i, R in enumerate(sizes):
        x = x0 + i * gap; draw_star(c, x, 476 * s, R * s, s)
    return c.resize((780, 548), Image.LANCZOS)

def emblem(tier, px):
    s = 8; W = 128 * s
    c = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    half = {'square': 54, 'chamfer': 54, 'hexagon': 50, 'round': 52, 'octagon': 42, 'octagon+': 40}[tier[3]] * s
    frame(c, tier, 64 * s, 63 * s, half, s)
    c = painterly(c, s, 0.9, 31)
    return c.resize((px, px), Image.LANCZOS)

if __name__ == '__main__':
    only = sys.argv[3] if len(sys.argv) > 3 else None
    for sub in ('large', 'small', 'emblem'): os.makedirs(os.path.join(OUT, sub), exist_ok=True)
    for tier in TIERS:
        if only and tier[0] != only: continue
        for did, dname, stars in DIVS:
            small(tier, stars).save(os.path.join(OUT, 'small', f'{tier[0]}-{did}.png'))
            large(tier, stars).save(os.path.join(OUT, 'large', f'{tier[0]}-{did}.png'))
        for px in (128, 64):
            emblem(tier, px).save(os.path.join(OUT, 'emblem', f'{tier[0]}-{px}.png'))
        print('drew', tier[1])
