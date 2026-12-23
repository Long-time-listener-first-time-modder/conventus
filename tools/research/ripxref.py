"""Find all instructions in .text whose RIP-relative operand points into [lo, hi) (globals xref).
Usage: python tools/research/ripxref.py <exe> <lo hex> <hi hex>"""
import sys, struct
import capstone, pefile
from capstone import x86
pe = pefile.PE(sys.argv[1], fast_load=True)
t = next(s for s in pe.sections if s.Name.startswith(b".text"))
d, b = t.get_data(), t.VirtualAddress
lo, hi = int(sys.argv[2], 16), int(sys.argv[3], 16)
md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64); md.detail = True
seen = set()
for p in range(len(d) - 4):
    disp = struct.unpack_from("<i", d, p)[0]
    for tail in (0, 1, 2, 4):           # disp32 followed by 0/1/2/4 immediate bytes
        end = p + 4 + tail
        if lo <= b + end + disp < hi:
            for back in range(1, 8):
                s = p - back
                if s < 0 or s in seen: continue
                ins = next(md.disasm(d[s:s + 15], b + s), None)
                if not (ins and ins.size == end - s): continue
                hit = False
                for op in ins.operands:
                    if op.type == x86.X86_OP_MEM and op.mem.base == x86.X86_REG_RIP:
                        a = ins.address + ins.size + op.mem.disp
                        if lo <= a < hi:
                            hit = True
                            seen.add(s)
                            w = "W" if op.access & capstone.CS_AC_WRITE else ("lea" if ins.mnemonic == "lea" else "r")
                            print(f"+0x{ins.address:X} {w:3s} global +0x{a:X}  {ins.mnemonic} {ins.op_str}")
                if hit: break
