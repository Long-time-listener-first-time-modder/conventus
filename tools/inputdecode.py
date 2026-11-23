"""Decode a saved inputscan capture: per frame, find the record for (round, frame) in each candidate ring and print
run-length timelines of the input field. Record layout (true start = InputLog+0x3C0, stride 16):
  +0x00 i32 round, +0x04 u16 frame, +0x08 u16/u32 input bits, +0x0C flag."""
import struct, sys, collections
sys.path.insert(0, __import__("os").path.dirname(__file__))
from inputscan import load, HIST_START

RING0 = 0x3C0 - HIST_START          # offset of ring 0 inside the saved history bytes
STRIDE, N = 16, 512
RINGS = {"ring0 (@0x3C0)": RING0, "ring1 (@0x23C0)": RING0 + STRIDE * N}

def records(hist, base):
    for i in range(N):
        o = base + i * STRIDE
        if o + STRIDE > len(hist):
            return
        rnd, frame, inp, flag = struct.unpack_from("<iHxxIi", hist, o)
        yield rnd, frame, inp, flag

def main(path):
    frames = load(path)
    last = frames[-1][2]
    for name, base in RINGS.items():
        # take each (round, frame) record from the latest snapshot that still holds it
        seen = {}
        for gt, rnd, hist in frames:
            for r, f, inp, flag in records(hist, base):
                if r in (0, 1, 2, 3, 4) and f:
                    seen[(r, f)] = (inp, flag)
        if not seen:
            print(f"{name}: no records"); continue
        keys = sorted(seen)
        print(f"{name}: {len(keys)} records, rounds {sorted(set(k[0] for k in keys))}")
        runs, cur, start = [], None, None
        for k in keys:
            v = seen[k][0]
            if v != cur:
                if cur is not None:
                    runs.append((start, prev, cur))
                cur, start = v, k
            prev = k
        runs.append((start, prev, cur))
        hist = collections.Counter(seen[k][0] for k in keys)
        print("  values:", {hex(v): c for v, c in hist.most_common(12)})
        for (r0, f0), (r1, f1), v in runs:
            n = (f1 - f0 + 1) if r0 == r1 else None
            if n is None or n >= 12:     # skip sub-0.2 s blips
                print(f"  round {r0} frames {f0:5d}-{f1:5d} ({(n or 0)/60:4.1f}s): input {v:#010x}")

if __name__ == "__main__":
    main(sys.argv[1])
