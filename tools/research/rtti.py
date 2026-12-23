"""MSVC x64 RTTI resolver for SoulcaliburVI.exe: class name -> TypeDescriptor -> CompleteObjectLocator(s) -> vtable(s),
plus code sites that reference each vtable (lea reg,[rip+vtable]: constructors / destructors).

Usage: python tools/research/rtti.py <exe> <substring of RTTI name> [--vt N] [--refs]
  --vt N   print the first N vtable entries as RVAs (default 24)
  --refs   scan .text for RIP-relative LEA/MOV that point at each vtable
"""
import re
import struct
import sys

import pefile


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    exe, needle = args[0], args[1]
    nvt = 24
    if "--vt" in sys.argv:
        nvt = int(sys.argv[sys.argv.index("--vt") + 1])
    want_refs = "--refs" in sys.argv
    pe = pefile.PE(exe, fast_load=True)
    base = pe.OPTIONAL_HEADER.ImageBase
    img = pe.get_memory_mapped_image()
    secs = {s.Name.rstrip(b"\0").decode(): s for s in pe.sections}
    rdata, text = secs[".rdata"], secs[".text"]

    def sec_bytes(s):
        return img[s.VirtualAddress: s.VirtualAddress + s.Misc_VirtualSize], s.VirtualAddress

    rd, rd_rva = sec_bytes(rdata)
    for m in re.finditer(rb"\.\?A[VU][A-Za-z0-9_@?$]+@@\0", img):
        name = m.group(0)[:-1].decode()
        if needle not in name:
            continue
        td_rva = m.start() - 0x10
        print(f"### {name}  TypeDescriptor +0x{td_rva:X}")
        # COL: u32 sig(1), offset, cdOffset, TD rva, CHD rva, self rva
        pat = struct.pack("<I", td_rva)
        for j in (k.start() for k in re.finditer(re.escape(pat), rd)):
            col = rd_rva + j - 0xC
            if col % 4 or struct.unpack_from("<I", img, col)[0] != 1:
                continue
            if struct.unpack_from("<I", img, col + 0x14)[0] != col:
                continue
            off = struct.unpack_from("<I", img, col + 4)[0]
            colva = struct.pack("<Q", base + col)
            for k in re.finditer(re.escape(colva), rd):
                vt = rd_rva + k.start() + 8
                ents = []
                for e in range(nvt):
                    v = struct.unpack_from("<Q", img, vt + 8 * e)[0] - base
                    if not (text.VirtualAddress <= v < text.VirtualAddress + text.Misc_VirtualSize):
                        break
                    ents.append(v)
                print(f"  COL +0x{col:X} (this-offset 0x{off:X})  vtable +0x{vt:X}  ({len(ents)} code entries shown)")
                for e, v in enumerate(ents):
                    print(f"    [{e:2d}] vt+0x{8*e:03X} -> +0x{v:X}")
                if want_refs:
                    tx, tx_rva = sec_bytes(text)
                    refs = []
                    for p in range(0, len(tx) - 7):
                        if tx[p] in (0x48, 0x4C) and tx[p + 1] in (0x8D, 0x8B) and (tx[p + 2] & 0xC7) == 0x05:
                            disp = struct.unpack_from("<i", tx, p + 3)[0]
                            if tx_rva + p + 7 + disp == vt:
                                refs.append(tx_rva + p)
                    print("    code refs: " + ", ".join(f"+0x{r:X}" for r in refs[:40]))


if __name__ == "__main__":
    main()
