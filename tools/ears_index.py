"""Makes ui/ears/index.json: which ear profiles there are, six very different ones to start the ear test with, and for each profile the
others from most to least alike. python tools/ears_index.py (numpy). Compares the sound at both ears from 24 directions at 36 frequencies
(500 Hz to 14 kHz), overall loudness taken out."""
import glob, json, os, struct
import numpy as np
D = os.path.join(os.path.dirname(__file__), '..', 'ui', 'ears')
def ring(p):
    """MinPHR02, two ears: the head responses at ear height, [azimuth][ear][sample] with the delay put back."""
    b = open(p, 'rb').read(); rate, st, ct, n, fd = struct.unpack_from('<IBBBB', b, 8); assert b[:8] == b'MinPHR02' and rate == 48000 and ct == 1 and fd == 1, p
    ev = b[18]; az = list(b[19:19 + ev]); o = 19 + ev; w = 3 if st else 2; tot = sum(az); base = sum(az[:ev // 2]); m = az[ev // 2]
    raw = np.frombuffer(b, np.uint8, tot * n * 2 * w, o).reshape(-1, w).astype(np.int64); v = sum(raw[:, i] << (8 * i) for i in range(w)); lim = 1 << (8 * w - 1)
    h = (np.where(v >= lim, v - 2 * lim, v) / lim).reshape(tot, n, 2)[base:base + m].transpose(0, 2, 1); return h
P = sorted(os.path.basename(p)[:-4] for p in glob.glob(os.path.join(D, 'irc_*.mhr'))); f = (np.geomspace(500, 14000, 36) / 48000 * 1024).astype(int); X = []
for p in P:
    h = ring(os.path.join(D, p + '.mhr')); s = 20 * np.log10(np.abs(np.fft.rfft(h, 1024))[:, :, f] + 1e-6); X.append((s - s.mean()).ravel())
X = np.array(X); d = np.sqrt(((X[:, None] - X[None]) ** 2).mean(2)); near = {p: [P[j] for j in d[i].argsort(kind='stable') if j != i] for i, p in enumerate(P)}
# six starters: every profile should be close to one of them (k-medoids from the most central one)
c = [int(d.sum(1).argmin())]
while len(c) < 6: c.append(int(d[:, c].min(1).argmax()))
cost = lambda c: d[:, c].min(1).sum()
while True:
    best = min(([*c[:i], j, *c[i + 1:]] for i in range(6) for j in range(len(P)) if j not in c), key=cost)
    if cost(best) >= cost(c) - 1e-9: break
    c = best
json.dump({'profiles': P, 'starters': [P[i] for i in c], 'near': near}, open(os.path.join(D, 'index.json'), 'w', newline='\n'), separators=(',', ':'))
print(len(P), 'profiles; starters', [P[i] for i in c], '; irc_1002:', near['irc_1002'][:6])
