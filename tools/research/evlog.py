"""Summarise sc6hook_events.bin (listener events: round, frame, slot, first 0x30 bytes of the parameter block).
Usage: python tools/research/evlog.py <events.bin> [--slot N] [--timeline]"""
import struct, sys, collections
REC = struct.Struct("<iiBBxx48s")
def load(p):
    d = open(p, "rb").read()
    return [REC.unpack_from(d, i) for i in range(0, len(d) - REC.size + 1, REC.size)]
def main():
    ev = load(sys.argv[1])
    by = collections.defaultdict(list)
    for r, gt, s, m, p in ev: by[s].append((r, gt, p))
    if "--slot" in sys.argv:
        s = int(sys.argv[sys.argv.index("--slot") + 1])
        for r, gt, p in by[s][:60]:
            w = struct.unpack("<12I", p)
            print(f"r={r} gt={gt}  " + " ".join(f"{x:08x}" for x in w[:9]))
        return
    if "--timeline" in sys.argv:
        for r, gt, s, m, p in ev:
            if s in (1, 5, 6, 7, 18, 25, 2, 20, 22): continue
            print(f"r={r} gt={gt} slot {s} p0={struct.unpack_from('<I', p)[0]:08x}")
        return
    print(f"{len(ev)} events")
    for s in sorted(by):
        L = by[s]; gts = [g for _, g, _ in L]
        w0 = collections.Counter(struct.unpack_from("<I", p)[0] for _, _, p in L)
        rounds = collections.Counter(r for r, _, _ in L)
        print(f"slot {s:2}: n={len(L):4} gt {min(gts)}..{max(gts)} rounds {dict(rounds)}  p0 values {len(w0)}: "
              + ", ".join(f"{k:#x}×{v}" for k, v in w0.most_common(5)))
main()
