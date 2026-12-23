"""Diff two battle-state streams dumped by the rollback lab (sc6hook_rb_*.bin), dword by dword.

Classifies each differing dword as: float-noise (both finite floats, relative diff < 1e-3), float-big, pointer-like
(0x7FF... user-mode code/data address or 0 vs such), or int. Groups contiguous differences into clusters.
Usage: python tools/research/rbdiff.py <a.bin> <b.bin> [--all]
"""
import math
import struct
import sys


def kind(x, y):
    def ptr(v): return v == 0 or 0x10000 < v < 0x7FFFFFFFFFFF
    fx, fy = struct.unpack("<f", struct.pack("<I", x))[0], struct.unpack("<f", struct.pack("<I", y))[0]
    if all(math.isfinite(v) and (v == 0 or 1e-6 < abs(v) < 1e7) for v in (fx, fy)):
        rel = abs(fx - fy) / max(abs(fx), abs(fy), 1e-9)
        return ("float-noise" if rel < 1e-3 else "float-big"), f"{fx:.6g} vs {fy:.6g}"
    return "int", f"{x:#x} vs {y:#x}"


def main():
    a, b = open(sys.argv[1], "rb").read(), open(sys.argv[2], "rb").read()
    n = min(len(a), len(b)) // 4 * 4
    print(f"sizes {len(a)} {len(b)}")
    diffs = []
    for o in range(0, n, 4):
        x, y = struct.unpack_from("<I", a, o)[0], struct.unpack_from("<I", b, o)[0]
        if x != y:
            k, txt = kind(x, y)
            # pointer pairs: check the qword
            if o % 8 in (0, 4):
                q = o - o % 8
                qa, qb = struct.unpack_from("<Q", a, q)[0], struct.unpack_from("<Q", b, q)[0]
                if any(0x7F0000000000 <= v < 0x800000000000 for v in (qa, qb)) and all(v == 0 or 0x10000 < v < 0x800000000000 for v in (qa, qb)):
                    k, txt = "pointer", f"{qa:#x} vs {qb:#x}"
            diffs.append((o, k, txt))
    tot = {}
    for _, k, _ in diffs: tot[k] = tot.get(k, 0) + 1
    print("differing dwords:", len(diffs), tot)
    clusters, cur = [], []
    for d in diffs:
        if cur and d[0] > cur[-1][0] + 32: clusters.append(cur); cur = []
        cur.append(d)
    if cur: clusters.append(cur)
    for c in clusters:
        ks = {}
        for _, k, _ in c: ks[k] = ks.get(k, 0) + 1
        print(f"0x{c[0][0]:05X}-0x{c[-1][0]+3:05X}: {len(c)} dwords {ks}")
        for o, k, txt in c:
            if k != "float-noise" or "--all" in sys.argv:
                print(f"    +0x{o:05X} {k:11s} {txt}")


if __name__ == "__main__":
    main()
