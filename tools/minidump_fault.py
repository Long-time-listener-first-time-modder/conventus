"""Read a Windows minidump's exception record and say which module the faulting address belongs to.

Usage: python tools/minidump_fault.py <UE4Minidump.dmp>
Prints the exception code, the faulting address as module+offset, the thread's stack-ish candidate return addresses
that fall inside loaded modules (a rough call trail, no symbols), and the module list summary.
"""
import struct
import sys

STREAM_THREADLIST, STREAM_MODULELIST, STREAM_EXCEPTION, STREAM_MEMORY64 = 3, 4, 6, 9
CODES = {0xC0000005: "ACCESS_VIOLATION", 0xC000001D: "ILLEGAL_INSTRUCTION", 0x80000003: "BREAKPOINT",
         0x80000004: "SINGLE_STEP", 0xC0000409: "STACK_BUFFER_OVERRUN / fail-fast", 0xC00000FD: "STACK_OVERFLOW",
         0xE06D7363: "C++ exception"}


def read_name(d, rva):
    n = struct.unpack_from("<I", d, rva)[0]
    return d[rva + 4: rva + 4 + n].decode("utf-16-le", "replace")


def main(path):
    d = open(path, "rb").read()
    sig, ver, nstreams, dir_rva = struct.unpack_from("<4sIII", d, 0)
    assert sig == b"MDMP", "not a minidump"
    streams = {}
    for i in range(nstreams):
        st, size, rva = struct.unpack_from("<III", d, dir_rva + 12 * i)
        streams.setdefault(st, (size, rva))

    modules = []
    if STREAM_MODULELIST in streams:
        _, rva = streams[STREAM_MODULELIST]
        n = struct.unpack_from("<I", d, rva)[0]
        for i in range(n):
            base, size = struct.unpack_from("<QI", d, rva + 4 + 108 * i)
            name_rva = struct.unpack_from("<I", d, rva + 4 + 108 * i + 20)[0]
            modules.append((base, size, read_name(d, name_rva).split("\\")[-1]))

    def where(addr):
        for base, size, name in modules:
            if base <= addr < base + size:
                return f"{name}+0x{addr - base:X}"
        return f"0x{addr:X} (not in a module)"

    if STREAM_EXCEPTION not in streams:
        print("no exception stream")
        return
    _, rva = streams[STREAM_EXCEPTION]
    thread_id = struct.unpack_from("<I", d, rva)[0]
    code, flags, rec, addr, nparams = struct.unpack_from("<IIQQI", d, rva + 8)
    params = struct.unpack_from("<" + "Q" * min(nparams, 15), d, rva + 8 + 32)
    ctx_size, ctx_rva = struct.unpack_from("<II", d, rva + 8 + 152)
    print(f"exception 0x{code:08X} {CODES.get(code, '')} in thread {thread_id}")
    print(f"  faulting address: {where(addr)}")
    if code == 0xC0000005 and len(params) >= 2:
        print(f"  {'write to' if params[0] == 1 else 'execute' if params[0] == 8 else 'read from'} 0x{params[1]:X}")
    if ctx_size >= 0x100:
        rip = struct.unpack_from("<Q", d, ctx_rva + 0xF8)[0]
        rsp = struct.unpack_from("<Q", d, ctx_rva + 0x98)[0]
        regs = {n: struct.unpack_from("<Q", d, ctx_rva + off)[0] for n, off in
                (("rax", 0x78), ("rcx", 0x80), ("rdx", 0x88), ("rbx", 0x90), ("rbp", 0xA0), ("rsi", 0xA8), ("rdi", 0xB0),
                 ("r8", 0xB8), ("r9", 0xC0))}
        print(f"  rip {where(rip)}   rsp 0x{rsp:X}")
        print("  " + "  ".join(f"{k}=0x{v:X}" for k, v in regs.items()))
        # walk captured stack memory for addresses inside modules (rough trail)
        if STREAM_MEMORY64 in streams:
            _, mrva = streams[STREAM_MEMORY64]
            nranges, base_rva = struct.unpack_from("<QQ", d, mrva)
            off = base_rva
            for i in range(nranges):
                start, size = struct.unpack_from("<QQ", d, mrva + 16 + 16 * i)
                if start <= rsp < start + size:
                    trail = []
                    for p in range(rsp, min(start + size, rsp + 0x2000), 8):
                        v = struct.unpack_from("<Q", d, off + (p - start))[0]
                        w = where(v)
                        if "not in a module" not in w:
                            trail.append(w)
                        if len(trail) >= 25:
                            break
                    print("  stack trail (return-address candidates):")
                    for t in trail:
                        print("    " + t)
                    break
                off += size
        elif 5 in streams:                     # MINIDUMP_MEMORY_LIST (32-bit descriptors)
            _, mrva = streams[5]
            nr = struct.unpack_from("<I", d, mrva)[0]
            for i in range(nr):
                start, dsz, drva = struct.unpack_from("<QII", d, mrva + 4 + 16 * i)
                if start <= rsp < start + dsz:
                    trail = []
                    for p in range(rsp, min(start + dsz, rsp + 0x3000), 8):
                        v = struct.unpack_from("<Q", d, drva + (p - start))[0]
                        w = where(v)
                        if "not in a module" not in w:
                            trail.append(w)
                        if len(trail) >= 40:
                            break
                    print("  stack trail (return-address candidates):")
                    for t in trail:
                        print("    " + t)
                    break
    print(f"modules: {len(modules)}; ours/loaders: " +
          ", ".join(n for _, _, n in modules if n.lower() in ("sc6hook.dll", "ue4ss.dll", "dwmapi.dll", "dxgi.dll")))


if __name__ == "__main__":
    main(sys.argv[1])
