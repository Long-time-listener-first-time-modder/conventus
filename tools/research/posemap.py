"""Read-only: locate the Sc player objects and the data blocks of their pose sub-objects in the running game.

Player objects: *(exe+0x470DE90), *(exe+0x470DE98). Sub-objects at player+0x35A0 and player+0x27760 expose their data
block through vt[0x28] (what the battle serializer calls). This tool reads each sub-object's vtable and the vt[0x28]
function, disassembles that function (capstone) and, if it is a simple accessor, computes the data block address.
Usage: python tools/research/posemap.py [--watch P1|P2 --block 35A0|27760 --off 0xF80]   (prints the address to watch)
"""
import argparse
import ctypes
import ctypes.wintypes as wt
import os
import sys

import capstone

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import find_pid  # noqa: E402

k32 = ctypes.WinDLL("kernel32", use_last_error=True)
psapi = ctypes.WinDLL("psapi")


def rpm(h, addr, n):
    buf = ctypes.create_string_buffer(n)
    got = ctypes.c_size_t()
    if not k32.ReadProcessMemory(h, ctypes.c_void_p(addr), buf, n, ctypes.byref(got)) or got.value != n:
        raise OSError(f"read {addr:#x} failed")
    return buf.raw


def q(h, a):
    return int.from_bytes(rpm(h, a, 8), "little")


def exe_base(h):
    mods = (wt.HMODULE * 1024)()
    need = wt.DWORD()
    psapi.EnumProcessModulesEx(h, mods, ctypes.sizeof(mods), ctypes.byref(need), 3)
    return mods[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--watch", choices=["P1", "P2"])
    ap.add_argument("--block", default="35A0")
    ap.add_argument("--off", default="0xF80")
    a = ap.parse_args()
    pid = find_pid("SoulcaliburVI.exe")
    h = k32.OpenProcess(0x0410, False, pid)
    base = exe_base(h)
    print(f"pid {pid} exe base {base:#x}")
    md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64)
    result = {}
    for name, g in (("P1", 0x470DE90), ("P2", 0x470DE98)):
        p = q(h, base + g)
        if not p:   # pointers are set only in battle; the objects themselves are static (MODLOG research 2)
            p = base + (0x47ACAE0 if name == "P2" else 0x47156F0)
        print(f"{name} player object {p:#x} (exe+{p - base:#x})")
        for blk in (0x35A0, 0x27760):
            sub = p + blk
            vt = q(h, sub)
            fn = q(h, vt + 0x28)
            code = rpm(h, fn, 48)
            ins = list(md.disasm(code, fn))[:8]
            txt = "; ".join(f"{i.mnemonic} {i.op_str}" for i in ins)
            print(f"  +{blk:#x} vtable exe+{vt - base:#x}  vt[0x28]=exe+{fn - base:#x}: {txt}")
            # simple accessor patterns: lea rax,[rcx+X]; ret  |  mov rax,[rcx+X]; ret
            data = None
            i0 = ins[0]
            if i0.mnemonic in ("lea", "mov") and "rcx +" in i0.op_str and ins[1].mnemonic == "ret":
                x = int(i0.op_str.split("+")[1].strip(" ]"), 16)
                data = sub + x if i0.mnemonic == "lea" else q(h, sub + x)
            if data is None and "qword ptr [rcx + 0x28]" in txt and "shl rax, 6" in txt:
                data = q(h, sub + 0x28)      # vt[0x28](i) = *(sub+0x28) + i*0x40 (matrix array)
            if data:
                print(f"    data block {data:#x}")
                result[(name, f"{blk:X}")] = data
    if a.watch:
        d = result.get((a.watch, a.block.upper().lstrip("0X") or a.block))
        if d is None:
            d = result.get((a.watch, a.block.upper()))
        if d is None:
            print("no simple accessor; cannot compute the watch address")
            return
        print(f"WATCH {d + int(a.off, 16):#x}")


if __name__ == "__main__":
    main()
