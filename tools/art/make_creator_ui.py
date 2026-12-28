"""The character creator's menus in the launcher's Moonlit look: night-blue panels, gold brush strokes for frames, lines and the lit row.
Each picture takes the place of the game's own one of that name, at its size (bridge/src/creatorui.js builds the pak on the player's PC).
Nothing here is taken from the game: only the sizes and where its lines sit.

    python tools/art/make_creator_ui.py      writes bridge/src/creator-ui/*.png
"""
import pathlib
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT, UI = ROOT / 'bridge/src/creator-ui', ROOT / 'ui'
NIGHT, GOLD = ((5, 9, 24), (13, 22, 52), (30, 46, 90)), ((96, 66, 24), (190, 146, 66), (232, 196, 118), (255, 244, 214))
rng = np.random.default_rng(31)


def ramp(v, stops):
    v = np.clip(v, 0, 1)
    return np.dstack([np.interp(v, np.linspace(0, 1, len(stops)), [s[i] for s in stops]) for i in range(3)])


def streaks(h, w, across=2.4, along=90):
    n = np.zeros((h, w))
    for k, a in ((1, .6), (2.3, .4)):
        g = Image.fromarray(rng.random((int(h / across * k) + 3, int(w / along * k) + 3)).astype(np.float32)).resize((w, h), Image.BICUBIC)
        n += (np.asarray(g) - .5) * 2 * a
    return n


def new(w, h):
    return Image.new('RGBA', (w, h), (0, 0, 0, 0))


def layer(rgb, alpha):
    return Image.fromarray(np.clip(np.dstack([rgb, alpha * 255]) + .5, 0, 255).astype(np.uint8), 'RGBA')


def panel(w, h, alpha=.9, light=0.):
    """night-blue paint, a little lighter towards the top"""
    v = .38 + light + streaks(h, w) * .14 + np.linspace(.1, -.12, h)[:, None]
    return layer(ramp(v, NIGHT), np.full((h, w), alpha))


def stroke(w, h, fade=0, tone=.55, alpha=1.):
    """one gold pull of the brush along x: ragged ends, bristles; fade: the share of the width the right end runs out over"""
    b = Image.open(UI / 'stroke-bar.webp').convert('RGBA').resize((max(w, 2), max(h, 2)), Image.LANCZOS)
    a = np.asarray(b).astype(float) / 255
    al = a[..., 3] * alpha
    if fade: al = al * np.clip((w - np.arange(w)) / (w * fade), 0, 1)
    return layer(ramp(a[..., 0] * 1.05 + tone - .5, GOLD), al)


def put(im, x, y, part):
    t = new(*im.size); t.paste(part, (int(x), int(y))); im.alpha_composite(t)


def hline(im, y, x0, x1, t=5): put(im, x0, y - t // 2, stroke(x1 - x0, t))
def vline(im, x, y0, y1, t=5): put(im, x - t // 2, y0, stroke(y1 - y0, t).transpose(Image.ROTATE_90))


def frame(im, x0, y0, x1, y1, t=6, sides='lrtb'):
    if 't' in sides: hline(im, y0, x0 - 6 if 'l' in sides else 0, x1 + 6 if 'r' in sides else im.width, t)
    if 'b' in sides: hline(im, y1, x0 - 6 if 'l' in sides else 0, x1 + 6 if 'r' in sides else im.width, t)
    if 'l' in sides: vline(im, x0, max(0, y0 - 5), min(im.height, y1 + 5), t)
    if 'r' in sides: vline(im, x1, max(0, y0 - 5), min(im.height, y1 + 5), t)
    return im


def window(w, h, lines=(), sides='lrtb', edge=17):
    im, l, r = new(w, h), edge if 'l' in sides else 0, w - edge if 'r' in sides else w
    put(im, l, 5, panel(r - l, h - 10))
    for y in lines: hline(im, y, l + 6, r - 6, 4)
    return frame(im, edge, 6, w - edge - 1, h - 7, 6, sides)


def box(w, h, inset, t):
    return frame(new(w, h), inset, inset, w - 1 - inset, h - 1 - inset, t)


def big(w, h, draw, k=4):
    im = Image.new('RGBA', (w * k, h * k), (0, 0, 0, 0)); draw(ImageDraw.Draw(im), k); return im.resize((w, h), Image.LANCZOS)


def tri(w, h, pts, fill, edge=(20, 26, 52, 255)):
    return big(w, h, lambda d, k: d.polygon([(x * k, y * k) for x, y in pts], fill=fill, outline=edge, width=k * 2))


def pictures():
    P, gold, dim = {}, (240, 206, 130, 255), (120, 104, 72, 200)
    P['com_window01'] = window(668, 644, range(76, 600, 70))
    P['com_chara_window'] = window(370, 644, (456, 537))
    P['com_window07'] = window(584, 664, (105,))
    P['com_window10'] = window(224, 256, (93,))
    P['window_small'], P['window_normal'] = window(216, 184), window(680, 344)
    P['com_window08'] = window(128, 256, (93,), 'ltb')
    P['com_window08_right'] = window(128, 184, (), 'lrtb')
    im = window(128, 184, (), 'rtb'); vline(im, 3, 4, 180, 4); P['com_window08_right'] = im
    im = new(314, 707); put(im, 2, 2, panel(310, 703, 1.)); P['com_colorpalette'] = frame(im, 4, 4, 309, 702, 5)
    P['com_window01_creation'] = panel(511, 69, .85)
    P['creation_photoframeline'] = frame(new(512, 750), 11, 33, 501, 735, 7)
    P['window_pattern'] = new(578, 340)
    P['com_window01_line'], P['scroll_line'] = new(10, 80), new(30, 84)
    vline(P['com_window01_line'], 5, 4, 76, 3); vline(P['scroll_line'], 15, 0, 84, 3)
    P['scroll_thumb'] = new(30, 50); put(P['scroll_thumb'], 9, 0, stroke(50, 12).transpose(Image.ROTATE_90))
    P['personality_separate_line'] = new(4, 70); vline(P['personality_separate_line'], 2, 0, 70, 3)
    P['cursor'] = stroke(128, 40, .12, .34, .92)
    for n, w, h, i, t in (('com_thumbnail_cursor', 206, 290, 11, 9), ('com_thumbnail_cursor02', 148, 302, 11, 8), ('com_thumbnail_cursor03', 144, 144, 11, 8), ('com_thumbnail_cursor04', 64, 64, 6, 5)): P[n] = box(w, h, i, t)
    for n, w, h in (('com_thumbnail_icon_01', 178, 262), ('com_thumbnail_icon_02', 120, 274), ('com_thumbnail_icon_03', 116, 116), ('com_thumbnail_icon_04', 50, 50)):
        im = new(w, h); d = ImageDraw.Draw(im); d.rectangle((0, 0, w - 1, h - 1), outline=(150, 122, 68, 255), width=2); P[n] = im
    P['com_partsicon_bg'], P['com_colorboxicon_bg'] = panel(110, 110, .8, .25), panel(44, 44, .8, .25)
    for n, w, h, f in (('window_titleplate_side', 340, 92, .22), ('window_titleplate', 680, 92, 0), ('window_titleplate_small', 584, 80, 0)):
        im, t = new(w, h), int(h * .62); s = stroke(w + 40, t, f, .62)   # its left end is stretched to the screen's edge: no ragged start there
        put(im, 0, h - t - 4, s.crop((40, 0, w + 40, t)) if 'side' in n else s.resize((w, t))); P[n] = im
    im = new(288, 40); put(im, 0, 1, panel(288, 38, .8)); hline(im, 1, 0, 288, 3); hline(im, 38, 0, 288, 3); P['com_address_obi'] = im
    im = new(1015, 45); put(im, 0, 2, panel(1015, 41, .92)); hline(im, 2, 0, 1010, 3); hline(im, 42, 0, 1010, 3)
    a = np.asarray(im).copy(); a[..., 3] = (a[..., 3] * np.clip((1015 - np.arange(1015)) / 200, 0, 1)).astype(np.uint8); P['notification'] = Image.fromarray(a, 'RGBA')
    a = np.zeros((16, 16, 4), np.uint8); a[0:1] = (222, 184, 104, 255); a[9:11] = (222, 184, 104, 255); a[11:] = (8, 13, 32, 215); P['explanatorywindow'] = Image.fromarray(a, 'RGBA')
    for n, al, c in (('com_window08_tab01', 1., (52, 74, 134)), ('com_window08_tab02', .75, (14, 22, 50))):
        a = np.zeros((32, 32, 4), np.uint8); a[4:28, 4:28] = (*c, int(255 * al)); a[25:28, 4:28] = (222, 184, 104, 255 if al == 1 else 90); P[n] = Image.fromarray(a, 'RGBA')
    for n, w in (('creation_tab_line', 80), ('museum_text_line', 128), ('separate_line_side', 64)):
        h = 4 if n == 'creation_tab_line' else 2; a = np.zeros((h, w, 4), np.uint8); a[...] = (190, 150, 78, 0); a[..., 3] = (np.minimum(1, (w - np.arange(w)) / w * 2) * 190).astype(np.uint8); P[n] = Image.fromarray(a, 'RGBA')
    P['spinbox_on'], P['spinbox_off'] = (tri(40, 58, [(7, 29), (31, 8), (31, 50)], c) for c in (gold, dim))
    P['creation_colerpic_spinbox'] = tri(16, 22, [(2, 11), (13, 2), (13, 20)], gold)
    P['ui_cr_cursor'] = tri(56, 40, [(4, 5), (52, 5), (28, 37)], gold)
    knob = lambda d, k: d.ellipse((2 * k, 8 * k, 16 * k, 22 * k), fill=gold, outline=(20, 26, 52, 255), width=2 * k)
    P['com_slider_icon'] = P['common_slider_icon'] = big(18, 30, knob)
    im = new(390, 10); hline(im, 5, 0, 390, 4); P['com_slider_line'] = im
    im = new(1728, 8); hline(im, 4, 0, 1728, 4); P['common_slider_line'] = im
    im = new(128, 40); put(im, 0, 0, panel(128, 40, .85)); hline(im, 38, 0, 128, 3); P['creation_sticker_plate'] = im
    return P


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    for n, im in pictures().items(): im.save(OUT / f'{n}.png', optimize=True)
    print(len(pictures()), 'pictures', sum(f.stat().st_size for f in OUT.glob('*.png')) // 1024, 'KB')
