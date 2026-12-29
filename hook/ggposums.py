# SPDX-License-Identifier: MIT
"""Compare the per-frame checksum files (sc6hook_sums.txt, gsums=1) of the two sides of one GGPO match.
Usage: python hook/ggposums.py A/sc6hook_sums.txt B/sc6hook_sums.txt
Prints how many common frames match, the first mismatch, and frames written without a real snapshot (state != 1)."""
import sys


def load(p):
    d = {}
    for line in open(p, encoding="utf-8", errors="replace"):
        f = line.split()
        if len(f) == 5 and f[0].lstrip("-").isdigit():
            d[int(f[0])] = (f[1], f[2], f[3], f[4])
    return d


def main():
    a, b = load(sys.argv[1]), load(sys.argv[2])
    common = sorted(set(a) & set(b))
    real = [f for f in common if a[f][2] == "1" and b[f][2] == "1"]
    bad = [f for f in real if a[f][3] != b[f][3]]
    print(f"frames: A {len(a)}, B {len(b)}, common {len(common)}, both real {len(real)}; "
          f"checksums equal {len(real) - len(bad)}, different {len(bad)}")
    if bad:
        f = bad[0]
        print(f"first difference: frame {f} (round {a[f][0]} gt {a[f][1]}): A {a[f][3]} B {b[f][3]}; "
              f"differing frames {bad[:12]}{' ...' if len(bad) > 12 else ''}")
    unreal = [f for f in common if a[f][2] != "1" or b[f][2] != "1"]
    if unreal:
        print(f"frames without a real snapshot on a side: {len(unreal)} (first {unreal[:8]})")
    return 1 if bad or not real else 0


if __name__ == "__main__":
    sys.exit(main())
