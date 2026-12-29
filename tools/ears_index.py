# SPDX-License-Identifier: MIT
"""Makes ui/ears/index.json: which ear profiles there are, and the tree the ear test (ui/eartest.js) goes down: four profiles that differ as
much as possible, each standing for the ones most like it, then the same again inside the chosen group, three rounds at most.
python tools/ears_index.py (numpy, about a minute). How different two profiles are: the sound at both ears from 24 directions in 12 bands
(400 Hz to 14 kHz), overall loudness taken out, and the time between the ears (the size of the head)."""
import glob, itertools, json, os, struct
import numpy as np
D = os.path.join(os.path.dirname(__file__), '..', 'ui', 'ears')
def ring(p):
    """MinPHR02, two ears: the head responses at ear height, [azimuth][ear][sample], and the time between the ears in microseconds."""
    b = open(p, 'rb').read(); rate, st, ct, n, fd = struct.unpack_from('<IBBBB', b, 8); assert b[:8] == b'MinPHR02' and rate == 48000 and ct == 1 and fd == 1, p
    ev = b[18]; az = list(b[19:19 + ev]); o = 19 + ev; w = 3 if st else 2; tot = sum(az); base = sum(az[:ev // 2]); m = az[ev // 2]; end = o + tot * n * 2 * w
    raw = np.frombuffer(b, np.uint8, tot * n * 2 * w, o).reshape(-1, w).astype(np.int64); v = sum(raw[:, i] << (8 * i) for i in range(w)); lim = 1 << (8 * w - 1)
    h = (np.where(v >= lim, v - 2 * lim, v) / lim).reshape(tot, n, 2)[base:base + m].transpose(0, 2, 1)
    t = np.frombuffer(b, np.uint8, tot * 2, end).reshape(tot, 2)[base:base + m].astype(float); return h, (t[:, 0] - t[:, 1]) / rate * 1e6
P = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(D, 'irc_*.mhr'))); f = np.fft.rfftfreq(1024, 1 / 48000); edges = np.geomspace(400, 14000, 13); S = []; T = []
for p in P:
    h, t = ring(os.path.join(D, p + '.mhr')); e = np.abs(np.fft.rfft(h, 1024)) ** 2
    s = np.stack([10 * np.log10(e[:, :, (f >= a) & (f < b)].mean(2) + 1e-9) for a, b in zip(edges[:-1], edges[1:])], 2); S.append((s - s.mean()).ravel()); T.append(t)
rms = lambda x: np.sqrt(((np.array(x)[:, None] - np.array(x)[None]) ** 2).mean(2)); d = np.hypot(rms(S) / 1.5, rms(T) / 60)          # 1 = about what one can just hear
def split(ex, g, most):
    """The four of g furthest apart (the closest two of them count), ex, chosen before, among them, whose groups hold at most `most` profiles: [(example, group)]."""
    e = d[np.ix_(g, g)]; best = (-1, None)
    for c in itertools.combinations(range(len(g)), 4):
        if ex is not None and g.index(ex) not in c: continue
        q = e[np.ix_(c, c)][np.triu_indices(4, 1)].min()
        if q > best[0]:
            own = e[:, c].argmin(1)
            if np.bincount(own).max() <= most: best = (q, [(g[m], [g[j] for j in np.flatnonzero(own == i)]) for i, m in enumerate(c)])
    return best[1]
def node(ex, g):                                          # "irc_1002", or [the example, node, node, ...]
    if len(g) == 1: return P[ex]
    return [P[ex], *([P[j] for j in g] if len(g) <= 4 else [node(m, s) for m, s in split(None if len(g) == len(P) else ex, g, 16 if len(g) > 16 else 4)])]
tree = node(int(d.sum(1).argmin()), list(range(len(P))))
json.dump({'profiles': P, 'tree': tree}, open(os.path.join(D, 'index.json'), 'w', newline='\n'), separators=(',', ':'))
def show(n, k=0):
    if isinstance(n, str): return
    i = [P.index(x if isinstance(x, str) else x[0]) for x in n[1:]]; print('  ' * k + ' '.join(P[j] for j in i), '%.1f' % min(d[a, b] for a in i for b in i if a != b))
    for x in n[1:]: show(x, k + 1)
show(tree); print('median of all pairs %.1f' % np.median(d[np.triu_indices(len(P), 1)]))
