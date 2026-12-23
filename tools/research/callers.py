"""Find direct callers (E8 rel32 CALL and E9 rel32 JMP) of given RVAs in SoulcaliburVI.exe's .text.
Usage: python tools/research/callers.py <exe> <rva hex> [...]"""
import struct, sys
import pefile
pe = pefile.PE(sys.argv[1], fast_load=True)
t = next(s for s in pe.sections if s.Name.startswith(b".text"))
d, b = t.get_data(), t.VirtualAddress
targets = {int(a, 16): [] for a in sys.argv[2:]}
for p in range(len(d) - 5):
    op = d[p]
    if op in (0xE8, 0xE9):
        tgt = b + p + 5 + struct.unpack_from("<i", d, p + 1)[0]
        if tgt in targets:
            targets[tgt].append((b + p, "call" if op == 0xE8 else "jmp"))
for tgt, refs in targets.items():
    print(f"+0x{tgt:X}: {len(refs)} ref(s) " + ", ".join(f"{k} +0x{r:X}" for r, k in refs[:30]))
