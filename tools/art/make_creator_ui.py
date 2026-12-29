# SPDX-License-Identifier: MIT
"""The character creator's menus in the launcher's Moonlit look: night-blue panels, gold brush strokes for frames, lines and the lit row.
Each picture takes the place of the game's own one of that name, at its size (bridge/src/creatorui.js builds the pak on the player's PC).
Nothing here is taken from the game: only the sizes and where its lines sit.

    python tools/art/make_creator_ui.py      writes bridge/src/creator-ui/*.png
"""
import pathlib
import numpy as np
from PIL import Image, ImageEnhance, ImageDraw, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT, UI = ROOT / 'bridge/src/creator-ui', ROOT / 'ui'
NIGHT, GOLD = ((5, 9, 24), (13, 22, 52), (30, 46, 90)), ((96, 66, 24), (190, 146, 66), (232, 196, 118), (255, 244, 214))
rng = np.random.default_rng(31)


def ramp(v, stops):
    v = np.clip(v, 0, 1)
    return np.dstack([np.interp(v, np.linspace(0, 1, len(stops)), [s[i] for s in stops]) for i in range(3)])


def compass(n=128, k=8):
    from PIL import ImageDraw
    G, S = (232, 196, 118), n * k; m, u = S / 2, S / 2 / 100 * .86           # u: one unit of the emblem's -100..100 box
    def layer():
        im = Image.new('RGBA', (S, S), G + (0,)); return im, ImageDraw.Draw(im)
    def ring(d, r, w, a=255, fill=None): d.ellipse([m - r * u, m - r * u, m + r * u, m + r * u], outline=G + (a,), width=round(w * u), fill=fill)
    dial, d = layer(); ring(d, 98, 4, fill=(9, 14, 38, 225)); ring(d, 62, 2.6)
    for i in range(72): t = i * np.pi / 36; d.line([m + np.sin(t) * 84 * u, m + np.cos(t) * 84 * u, m + np.sin(t) * 89 * u, m + np.cos(t) * 89 * u], fill=G + (190,), width=round(1.6 * u))
    star, d = layer()
    for i in range(4): t = i * np.pi / 4; x, y = np.cos(t) * 94 * u, np.sin(t) * 94 * u; d.line([m - x, m - y, m + x, m + y], fill=G + (150,), width=round(1.8 * u))
    p = [(0, -80), (9, -9), (80, 0), (9, 9), (0, 80), (-9, 9), (-80, 0), (-9, -9)]; p = [(m + x * u, m + y * u) for x, y in p]
    d.polygon(p, fill=(20, 26, 58, 255)); d.line(p + p[:2], fill=G + (255,), width=round(3.4 * u), joint='curve'); ring(d, 11, 3, fill=(20, 26, 58, 255))
    small = lambda im: im.convert('RGBa').resize((n, n), Image.LANCZOS).convert('RGBA')
    none = Image.new('RGBA', (n, n), G + (0,)); return {'UI_LD_loading_01': small(dial), 'UI_LD_Clock_hand_01': small(star), 'UI_LD_Clock_hand_02': none, 'UI_LD_Clock_hand_03': none, 'UI_LD_Clock_sub': none}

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


def row(w, h, lit=False, fade=.45, alpha=.94):
    """a row of the main menu: a slate-blue pull of the brush that thins out to the right"""
    b = np.asarray(Image.open(UI / 'stroke-button.webp').convert('RGBA').resize((w, h), Image.LANCZOS)).astype(float) / 255
    x = np.linspace(0, 1, w); al = b[..., 3] * alpha * np.clip(1 - np.clip(x - (1 - fade), 0, 1) / fade * .92, 0, 1)
    tones = ((30, 46, 98), (66, 92, 164), (112, 142, 214)) if lit else ((12, 18, 42), (30, 42, 82), (58, 74, 120))
    return layer(ramp(b[..., 0] * 1.1 - .1, tones), al)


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


def icon(name, w=64):
    """a button prompt as the launcher and the overlay draw it: the shape in vellum with its letter cut out, on a soft dark shadow"""
    a = Image.open(UI / 'icons/pad' / f'{name}.png').convert('RGBA').split()[3] if isinstance(name, str) else name
    a = a.crop(a.getbbox()); a.thumbnail((50, 50), Image.LANCZOS)
    m = Image.new('L', (w, 64)); m.paste(a, (max(0, (w - 12 - a.width) // 2), (56 - a.height) // 2))   # a gap before the label, level with it
    sh = np.clip(np.asarray(m.filter(ImageFilter.GaussianBlur(2.2))).astype(float) / 255 * 1.5, 0, .85)
    im = layer(np.zeros((64, w, 3)), sh)
    im.alpha_composite(layer(np.full((64, w, 3), (239, 230, 210), float), np.asarray(m) / 255)); return im


def stick(text, down=False, k=4):
    """a stick: a round cap with its letters cut out on a short stem; down: an arrow pressing it"""
    im = Image.new('L', (60 * k, 60 * k)); d = ImageDraw.Draw(im)
    d.rounded_rectangle((22 * k, 38 * k, 38 * k, 58 * k), 5 * k, fill=255); d.ellipse((13 * k, 48 * k, 47 * k, 59 * k), fill=255)
    d.ellipse((5 * k, 6 * k, 55 * k, 46 * k), fill=0); d.ellipse((7 * k, 4 * k, 53 * k, 44 * k), fill=255)
    f = ImageFont.truetype('arialbd.ttf', 22 * k); d.text((30 * k, (28 if down else 24) * k), text, fill=0, font=f, anchor='mm')
    if down: d.polygon([(23 * k, 6 * k), (37 * k, 6 * k), (30 * k, 16 * k)], fill=0)
    return im.resize((60, 60), Image.LANCZOS)


def dpad(on, k=4):
    """the d-pad cross: the directions not in use are faded, as in the launcher"""
    im = Image.new('L', (60 * k, 60 * k)); d = ImageDraw.Draw(im)
    for s, box in (('u', (21, 3, 39, 21)), ('d', (21, 39, 39, 57)), ('l', (3, 21, 21, 39)), ('r', (39, 21, 57, 39)), ('', (21, 21, 39, 39))):
        d.rectangle([v * k for v in box], fill=255 if s in on else 72)
    return im.resize((60, 60), Image.LANCZOS)


def tags():
    P = {f'button_{t}': icon(f) for t, f in dict(A='a', B='b', X='x', Y='y', LB='lb', RB='rb', LT='lt', RT='rt', START='menu', BACK='view').items()}
    P |= {f'button_{t}': icon(dpad(d)) for t, d in dict(UDLR='udlr', UD='ud', LR='lr', L='l', R='r').items()}
    P |= {f'button_{t}': icon(stick(t[0] + 'S', t[1] == 'P')) for t in ('LS', 'RS', 'LP', 'RP')}
    P |= {f'menu_{t}': icon(t.lower(), 128) for t in ('LB', 'RB')}
    return {'image_tag_' + n: im for n, im in P.items()}


def window(w, h, lines=(), sides='lrtb', edge=17):
    im, l, r = new(w, h), edge if 'l' in sides else 0, w - edge if 'r' in sides else w
    put(im, l, 5, panel(r - l, h - 10))
    for y in lines: hline(im, y, l + 6, r - 6, 4)
    b = trim(new(w - 2 * edge + 20, h)); put(im, edge - 10, 0, b); return im


def trim(im, t=20):
    """the launcher's own window trim (ui/stroke-frame.webp, cut in nine as style.css does) with the thin line inside it"""
    s, c, (w, h) = Image.open(UI / 'stroke-frame.webp').convert('RGBA'), 60, im.size
    (W, H), line = s.size, ImageDraw.Draw(im)
    line.rectangle((t - 3, t - 3, w - t + 2, h - t + 2), outline=(120, 130, 164, 170))
    for x0, x1, X0, X1 in ((0, c, 0, t), (c, W - c, t, w - t), (W - c, W, w - t, w)):
        for y0, y1, Y0, Y1 in ((0, c, 0, t), (c, H - c, t, h - t), (H - c, H, h - t, h)):
            if (X0, Y0) != (t, t): put(im, X0, Y0, s.crop((x0, y0, x1, y1)).resize((X1 - X0, Y1 - Y0), Image.LANCZOS))
    return im


def card(w, h):
    """a card of the main menu"""
    im = new(w, h); put(im, 8, 8, panel(w - 16, h - 16, .9)); return trim(im)


def box(w, h, inset, t):
    return frame(new(w, h), inset, inset, w - 1 - inset, h - 1 - inset, t)


def big(w, h, draw, k=4):
    im = Image.new('RGBA', (w * k, h * k), (0, 0, 0, 0)); draw(ImageDraw.Draw(im), k); return im.resize((w, h), Image.LANCZOS)


def tri(w, h, pts, fill, edge=(20, 26, 52, 255)):
    return big(w, h, lambda d, k: d.polygon([(x * k, y * k) for x, y in pts], fill=fill, outline=edge, width=k * 2))


def pictures():
    P, gold, dim = {}, (240, 206, 130, 255), (120, 104, 72, 200)
    im = new(668, 644)                                     # the main menu's rows; eight: battle comments is out
    for i in range(8): put(im, 24, 10 + 70 * i, row(612, 62))
    P['com_window01'] = im
    P['com_chara_window'] = window(370, 644, (456, 537))
    P['com_window07'] = window(584, 664, (105,))
    P['com_window10'] = window(224, 256, (93,))
    P['window_small'], P['window_normal'] = window(216, 184), window(680, 344)
    v = np.asarray(P['window_normal']).astype(float) / 255               # the game shows this one brighter (its picture is linear): painted to match the others
    v[..., :3] = np.where(v[..., :3] <= .04045, v[..., :3] / 12.92, ((v[..., :3] + .055) / 1.055) ** 2.4)
    P['window_normal'] = Image.fromarray((v * 255 + .5).astype(np.uint8), 'RGBA')
    # the list of created characters: two cards beside each other, as on the main menu; on the first a pull of the brush for its two tabs
    P['com_window08'], P['com_window08_right'] = card(128, 256), card(128, 184)
    # the game's loading icon, a clock: our compass (ui/index.html #astrolabe). The dial holds the rings, a hand the turning star
    P.update(compass())
    # the move list (Practice): the buttons on the left, the moves on the right, as two cards; the moves' lines are part of the picture
    for n, w, x0, x1, lines in (('CL_Controller_Frame', 518, 8, 516, (132,)), ('CL_List_Frame', 1116, 0, 1100, (84, 132, 252, 372, 492, 612, 732))):
        c = new(x1 - x0, 851); put(c, 5, 5, panel(x1 - x0 - 10, 841, .94))
        for y in lines: put(c, 12, y - 1, stroke(x1 - x0 - 24, 3))
        P[n] = new(w, 851); put(P[n], x0, 0, trim(c, 12))
    a = np.zeros((4, 112, 4), np.uint8); a[...] = (120, 134, 176, 0); a[1:3, :, 3] = (np.clip((112 - np.arange(112)) / 60, 0, 1) * 110).astype(np.uint8); P['CL_List_Line'] = Image.fromarray(a, 'RGBA')
    im = new(314, 707); put(im, 2, 2, panel(310, 703, 1.)); P['com_colorpalette'] = frame(im, 4, 4, 309, 702, 5)
    P['com_window01_creation'] = panel(511, 69, .85)
    P['creation_photoframeline'] = frame(new(512, 750), 11, 33, 501, 735, 7)
    P |= tags()
    P['window_pattern'] = new(578, 340)
    P['com_window01_line'], P['scroll_line'] = new(10, 80), new(30, 84)
    vline(P['com_window01_line'], 5, 4, 76, 3); vline(P['scroll_line'], 15, 0, 84, 3)
    P['scroll_thumb'] = new(30, 50); put(P['scroll_thumb'], 9, 0, stroke(50, 12).transpose(Image.ROTATE_90))
    P['personality_separate_line'] = new(4, 70); vline(P['personality_separate_line'], 2, 0, 70, 3)
    P['cursor'] = im = new(128, 40); put(im, 3, 3, row(122, 34, True, .3, 1.)); frame(im, 4, 4, 123, 35, 4)
    for n, w, h, i, t in (('com_thumbnail_cursor', 206, 290, 11, 9), ('com_thumbnail_cursor02', 148, 302, 11, 8), ('com_thumbnail_cursor03', 144, 144, 11, 8), ('com_thumbnail_cursor04', 64, 64, 6, 5)): P[n] = box(w, h, i, t)
    for n, w, h in (('com_thumbnail_icon_01', 178, 262), ('com_thumbnail_icon_02', 120, 274), ('com_thumbnail_icon_03', 116, 116), ('com_thumbnail_icon_04', 50, 50)):
        im = new(w, h); d = ImageDraw.Draw(im); d.rectangle((0, 0, w - 1, h - 1), outline=(150, 122, 68, 255), width=2); P[n] = im
    P['com_partsicon_bg'], P['com_colorboxicon_bg'] = panel(110, 110, .8, .25), panel(44, 44, .8, .25)
    for n, w, h in (('window_titleplate_side', 340, 92), ('window_titleplate', 680, 92), ('window_titleplate_small', 584, 80)):
        P[n] = new(w, h)                                   # the page's name stands free, gold with a dark shadow, as on the launcher's pages
    im = new(288, 40); put(im, 0, 1, panel(288, 38, .8)); hline(im, 1, 0, 288, 3); hline(im, 38, 0, 288, 3); P['com_address_obi'] = im
    im = new(1015, 45); put(im, 0, 2, panel(1015, 41, .92)); hline(im, 2, 0, 1010, 3); hline(im, 42, 0, 1010, 3)
    a = np.asarray(im).copy(); a[..., 3] = (a[..., 3] * np.clip((1015 - np.arange(1015)) / 200, 0, 1)).astype(np.uint8); P['notification'] = Image.fromarray(a, 'RGBA')
    a = np.zeros((16, 16, 4), np.uint8); a[...] = (6, 10, 26, 0); a[..., 3] = (np.linspace(0, 1, 16) ** .8 * 200).astype(np.uint8)[:, None]
    P['explanatorywindow'] = Image.fromarray(a, 'RGBA')   # the help line and the prompts: a dark fade at the foot of the screen, no box
    b = ImageEnhance.Brightness(row(288, 32, True, .01, 1.).crop((128, 0, 160, 32))).enhance(.62); t = new(32, 32); t.paste(b.crop((0, 8, 32, 24)), (0, 8)); P['com_window08_tab01'] = t         # the open tab: a fuller blue; gold belongs to the highlighted item alone
    P['com_window08_tab02'] = new(32, 32)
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
    P['creation_tab_line'], P['newdata_bg'] = new(80, 4), panel(172, 256, .85, .12)   # no dashes over the tabs; an empty slot
    return P


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    for n, im in pictures().items(): im.save(OUT / f'{n}.png', optimize=True)
    print(len(pictures()), 'pictures', sum(f.stat().st_size for f in OUT.glob('*.png')) // 1024, 'KB')
