"""Static scan of SoulcaliburVI.exe for instructions that use a given memory displacement ([reg+disp32]).

Used to find who reads/writes a known struct field (e.g. ALuxBattleManager.BattleTickInfo.ScBattleFrame @0x1490) without
running the game. Pre-filters raw bytes for the little-endian disp32, then decodes candidate instruction starts a few bytes
before it with capstone and keeps decodes whose memory operand really has that displacement.

Usage: python tools/research/dispscan.py <exe> <disp hex> [<disp hex> ...] [--writes] [--func]
  --writes  only instructions whose memory operand is written (mov/inc/add/... to memory)
  --func    also print the nearest preceding function start guess (after INT3/RET padding)
"""
import struct
import sys

import capstone
import pefile
from capstone import x86


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    writes_only = "--writes" in sys.argv
    want_func = "--func" in sys.argv
    exe, disps = args[0], [int(d, 16) for d in args[1:]]
    pe = pefile.PE(exe, fast_load=True)
    text = next(s for s in pe.sections if s.Name.rstrip(b"\0") == b".text")
    data = text.get_data()
    base_rva = text.VirtualAddress
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
    md.detail = True
    for disp in disps:
        pat = struct.pack("<i", disp)
        hits, seen = [], set()
        i = data.find(pat)
        while i != -1:
            for back in range(2, 11):              # opcode/prefix/modrm/sib bytes before the disp32
                s = i - back
                if s < 0 or s in seen:
                    continue
                try:
                    ins = next(md.disasm(data[s:s + 16], base_rva + s), None)
                except capstone.CsError:
                    ins = None
                if ins is None or ins.size < back + 4:
                    continue
                mem = [op for op in ins.operands if op.type == x86.X86_OP_MEM and op.mem.disp == disp
                       and op.mem.base not in (0, x86.X86_REG_RIP)]
                if not mem:
                    continue
                written = bool(mem[0].access & capstone.CS_AC_WRITE)
                seen.add(s)
                if writes_only and not written:
                    continue
                hits.append((ins.address, ins.mnemonic, ins.op_str, written, s))
                break
            i = data.find(pat, i + 1)
        print(f"=== disp 0x{disp:X}: {len(hits)} instruction(s)" + (" (writes only)" if writes_only else ""))
        for rva, mn, ops, w, s in hits:
            line = f"  +0x{rva:06X}  {'W' if w else 'r'}  {mn} {ops}"
            if want_func:
                j = s
                while j > 0 and not (data[j - 1] in (0xCC, 0xC3) and data[j - 2] in (0xCC, 0xC3)) and s - j < 0x4000:
                    j -= 1
                line += f"   (func ~+0x{base_rva + j:06X})"
            print(line)


if __name__ == "__main__":
    main()
