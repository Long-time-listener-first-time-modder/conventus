# SPDX-License-Identifier: MIT
# Run: python tools/art/make_stage_shape.py (needs Pillow). Writes ui/stages/STG015-shape.png.
# Faraway Meadow's arena shape, drawn for Conventus in the game's shape-picture style, as the launcher's mask
# (white, see-through = shape): rings as the game's (136 px), a square floor with its grid, an infinity sign.
from PIL import Image, ImageDraw, ImageFilter
import math, os
K=8; N=136*K; c=N/2
def ring(d, r, w, a):
    d.ellipse([c-(r+w/2)*K, c-(r+w/2)*K, c+(r+w/2)*K, c+(r+w/2)*K], outline=a, width=int(w*K))
A=Image.new('L',(N,N),0); d=ImageDraw.Draw(A)
# faint glow inside the inner ring (the game's ~1-13)
g=Image.new('L',(N,N),0); gd=ImageDraw.Draw(g)
for r in range(53*K,0,-K): gd.ellipse([c-r,c-r,c+r,c+r], fill=int(13*(1-r/(53*K))**0.6+1))
A=Image.composite(g,A,g); d=ImageDraw.Draw(A)
ring(d,63.5,2,114); ring(d,55,3,158)
h=26   # floor half size (the game's square stage: 25)
x0,x1=(68-h)*K,(68+h)*K
d.rectangle([x0,x0,x1,x1], fill=166)
for k in range(1,6):                                   # grid lines, as the game's floors
    p=x0+k*(x1-x0)/6; d.line([p,x0,p,x1],fill=118,width=K); d.line([x0,p,x1,p],fill=118,width=K)
d.rectangle([x0,x0,x1,x1], outline=252, width=2*K)    # bright edge
d.rectangle([x0+2*K,x0+2*K,x1-2*K,x1-2*K], outline=205, width=2*K)
# infinity sign (lemniscate of Bernoulli), clear gap round a solid stroke
pts=[]
a=18.5
for i in range(721):
    t=2*math.pi*i/720; s=math.sin(t); den=1+s*s
    pts.append((c+a*math.cos(t)/den*K, c+a*math.sin(t)*math.cos(t)/den*K*1.15))
d.line(pts, fill=0, width=int(8*K), joint='curve')
for p in (pts[0],): pass
d.line(pts, fill=255, width=int(3.6*K), joint='curve')
A=A.resize((136,136),Image.LANCZOS)
out=Image.new('RGBA',(136,136),(255,255,255,0)); out.putalpha(A)
out.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ui', 'stages', 'STG015-shape.png'))
