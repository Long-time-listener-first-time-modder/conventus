# SPDX-License-Identifier: MIT
# Preview sheet: python3 sheet.py <out_dir> <CinzelDecorative.ttf>
import os, sys
from PIL import Image, ImageDraw, ImageFont
OUT, FONT = sys.argv[1], sys.argv[2]
T = [('initiate', 'Initiate'), ('squire', 'Squire'), ('knight', 'Knight'), ('champion', 'Champion'),
     ('paladin', 'Paladin'), ('warlord', 'Warlord'), ('soul-sovereign', 'Soul Sovereign')]
D = [('iii', 'III'), ('ii', 'II'), ('i', 'I')]
f = ImageFont.truetype(FONT, 26); fs = ImageFont.truetype(FONT, 18)
BG = (34, 32, 36, 255)

# sheet 1: every small icon, a row per tier, plus the emblems at real list size
cw, ch = 210, 196
W = 200 + cw * 3 + 230; H = 70 + ch * 7
im = Image.new('RGBA', (W, H), BG); d = ImageDraw.Draw(im)
d.text((20, 18), 'Conventus rank icons (small 200x182, emblems at 64 and 32 px)', font=f, fill=(230, 210, 160))
for r, (tid, name) in enumerate(T):
    y = 70 + r * ch
    d.text((20, y + 80), name, font=fs, fill=(220, 215, 205))
    for c, (did, dn) in enumerate(D):
        im.alpha_composite(Image.open(f'{OUT}/small/{tid}-{did}.png'), (200 + c * cw, y))
    e = Image.open(f'{OUT}/emblem/{tid}-64.png')
    im.alpha_composite(e, (200 + cw * 3 + 20, y + 50))
    im.alpha_composite(e.resize((32, 32), Image.LANCZOS), (200 + cw * 3 + 110, y + 66))
im.convert('RGB').save(f'{OUT}/preview-small.png')

# sheet 2: the large rank-up badge for division I of each tier, plus Knight III/II/I to show the stars
lw, lh = 390, 274
im = Image.new('RGBA', (lw * 4, lh * 3 + 60), BG); d = ImageDraw.Draw(im)
d.text((20, 16), 'Rank-up badges (780x548, shown at half size)', font=f, fill=(230, 210, 160))
grid = [(t, 'i') for t, _ in T] + [('knight', 'iii'), ('knight', 'ii')]   # every tier at I, then Knight III and II for the stars
for k, (tid, did) in enumerate(grid[:12]):
    x, y = (k % 4) * lw, 60 + (k // 4) * lh
    big = Image.open(f'{OUT}/large/{tid}-{did}.png').resize((lw, lh), Image.LANCZOS)
    im.alpha_composite(big, (x, y))
im.convert('RGB').save(f'{OUT}/preview-large.png')
print('sheets done')
