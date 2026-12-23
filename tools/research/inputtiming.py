"""Read-only: how far ahead/behind GameTime is the newest input record in each ring? (live sample)"""
import collections, struct, sys, time, os
sys.path.insert(0, os.path.dirname(__file__))
from setupscan import Reader, find_pid, DEFAULT_LOG
from inputscan import latest_addr
addr = latest_addr(DEFAULT_LOG); pid = find_pid("SoulcaliburVI.exe"); rd = Reader(pid)
RINGS = {"P1 ring0": 0x3C0, "P2 ring1": 0x23C0}
hist = {k: collections.Counter() for k in RINGS}
t_end = time.perf_counter() + float(sys.argv[1] if len(sys.argv) > 1 else 5)
n = 0
while time.perf_counter() < t_end:
    d = rd.read(addr, 0x43E0)
    if d is None: break
    rnd, gt = struct.unpack_from("<ii", d, 0x3A0)
    for name, base in RINGS.items():
        newest = max((struct.unpack_from("<H", d, base + i * 16 + 4)[0] for i in range(512)
                      if struct.unpack_from("<i", d, base + i * 16)[0] == rnd), default=None)
        if newest is not None: hist[name][newest - gt] += 1
    n += 1
print(f"input log 0x{addr:X}: {n} samples")
for k, h in hist.items(): print(f"  {k}: newest_record_frame - GameTime -> {dict(sorted(h.items()))}")
