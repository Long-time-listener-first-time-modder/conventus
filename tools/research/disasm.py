"""Linear disassembly of SoulcaliburVI.exe at an RVA (capstone), quicker than headless Ghidra for one function.

Usage: python tools/research/disasm.py <exe> <rva hex> [count=200] [--stop-ret]
Annotates call/jmp targets as RVAs and RIP-relative memory operands as absolute RVAs (globals).
"""
import sys

import capstone
import pefile
from capstone import x86


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    exe, rva = args[0], int(args[1], 16)
    count = int(args[2]) if len(args) > 2 else 200
    stop_ret = "--stop-ret" in sys.argv
    pe = pefile.PE(exe, fast_load=True)
    off = pe.get_offset_from_rva(rva)
    raw = open(exe, "rb")
    raw.seek(off)
    code = raw.read(count * 15)
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
    md.detail = True
    n = 0
    for ins in md.disasm(code, rva):
        note = ""
        for op in ins.operands:
            if op.type == x86.X86_OP_MEM and op.mem.base == x86.X86_REG_RIP:
                note = f"   ; global +0x{ins.address + ins.size + op.mem.disp:X}"
        print(f"  +0x{ins.address:06X}  {ins.mnemonic} {ins.op_str}{note}")
        n += 1
        if n >= count or (stop_ret and ins.mnemonic == "ret"):
            break


if __name__ == "__main__":
    main()
