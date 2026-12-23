"""Injection experiment: overwrite player 2's input records in ALuxBattleFrameInputLog with a known pattern.

Layout (tools/research/inputdecode.py, MODLOG 2026-11-23): two rings of 512 x 16-byte records, P1 @+0x3C0, P2 @+0x23C0.
Record: +0x00 i32 round, +0x04 u16 frame, +0x08 u32 input bits, +0x0C i32 flag. GameTime @+0x3A4, round @+0x3A0.
With InputDelay=1 the game writes the record for frame f+1 during frame f, so a fast external poller can replace the
input field of every not-yet-consumed P2 record. Only the 4-byte input field of P2 records whose round/frame match the
live match is written; nothing else is touched.

Usage:  python tools/research/inputinject.py [--seconds 30] [--delay-start 18] [--pattern 8:4,400:4,0:4]
"""
from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wt
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, find_pid, k32  # noqa: E402
from inputscan import latest_addr  # noqa: E402

ROUND_OFF, GAMETIME_OFF = 0x3A0, 0x3A4
P2_RING, STRIDE, N = 0x23C0, 16, 512
RING_BYTES = STRIDE * N

PROCESS_VM_READ, PROCESS_VM_WRITE, PROCESS_VM_OPERATION = 0x10, 0x20, 0x08
k32.WriteProcessMemory.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
k32.WriteProcessMemory.restype = wt.BOOL


class Mem:
    def __init__(self, pid: int):
        self.h = k32.OpenProcess(PROCESS_VM_READ | PROCESS_VM_WRITE | PROCESS_VM_OPERATION, False, pid)
        if not self.h:
            raise SystemExit(f"OpenProcess({pid}) failed: {ctypes.get_last_error()}")

    def read(self, addr: int, size: int) -> bytes | None:
        buf = ctypes.create_string_buffer(size)
        got = ctypes.c_size_t(0)
        ok = k32.ReadProcessMemory(self.h, ctypes.c_void_p(addr), buf, size, ctypes.byref(got))
        return buf.raw if ok and got.value == size else None

    def write_u32(self, addr: int, value: int) -> bool:
        data = struct.pack("<I", value & 0xFFFFFFFF)
        done = ctypes.c_size_t(0)
        return bool(k32.WriteProcessMemory(self.h, ctypes.c_void_p(addr), data, 4, ctypes.byref(done))) and done.value == 4

    def close(self):
        k32.CloseHandle(self.h)


def parse_pattern(s: str):
    """'8:4,400:4,0:4' -> [(0x8, 4.0), (0x400, 4.0), (0x0, 4.0)] (hex value : seconds)."""
    out = []
    for part in s.split(","):
        v, secs = part.split(":")
        out.append((int(v, 16), float(secs)))
    return out


def value_at(pattern, t: float) -> int:
    cycle = sum(d for _, d in pattern)
    t %= cycle
    for v, d in pattern:
        if t < d:
            return v
        t -= d
    return pattern[-1][0]


def inject(mem: Mem, addr: int, pattern, seconds: float, log=print):
    """Overwrite P2 records ahead of GameTime for `seconds`. Returns stats."""
    t0 = time.perf_counter()
    written = 0
    frames_done = set()
    last_report = t0
    stats = {"writes": 0, "frames": 0, "skipped_mismatch": 0, "read_fail": 0}
    while time.perf_counter() - t0 < seconds:
        head = mem.read(addr + ROUND_OFF, 8)
        ring = mem.read(addr + P2_RING, RING_BYTES)
        if head is None or ring is None:
            stats["read_fail"] += 1
            if stats["read_fail"] > 2000:
                log("inputinject: input log no longer readable; stopping")
                break
            time.sleep(0.001)
            continue
        rnd, gt = struct.unpack("<ii", head)
        want = value_at(pattern, time.perf_counter() - t0)
        for i in range(N):
            o = i * STRIDE
            r_round, r_frame, r_input = struct.unpack_from("<iHxxI", ring, o)
            # only this round's records for the current or upcoming frames (not yet consumed)
            if r_round != rnd or not (gt <= r_frame <= gt + 4):
                continue
            if r_input == want:
                continue
            if mem.write_u32(addr + P2_RING + o + 8, want):
                stats["writes"] += 1
                if (rnd, r_frame) not in frames_done:
                    frames_done.add((rnd, r_frame))
            else:
                stats["skipped_mismatch"] += 1
        now = time.perf_counter()
        if now - last_report >= 2:
            last_report = now
            log(f"inputinject: t={now - t0:4.1f}s round={rnd} frame={gt} p2_input={want:#06x} "
                f"records_written={len(frames_done)} writes={stats['writes']}")
    stats["frames"] = len(frames_done)
    return stats


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=DEFAULT_LOG)
    ap.add_argument("--pid", type=int)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--addr")
    ap.add_argument("--wait", type=float, default=0, help="wait up to N s for a NEW INPUTLOG line (next battle)")
    ap.add_argument("--delay-start", type=float, default=0, help="seconds to wait after finding the battle (intros)")
    ap.add_argument("--seconds", type=float, default=30)
    ap.add_argument("--pattern", default="8:4,400:4,0:4", help="hexvalue:seconds,... (default guard 4s, 0x400 4s, none 4s)")
    a = ap.parse_args(argv)

    addr = int(a.addr, 16) if a.addr else None
    if addr is None:
        seen = latest_addr(a.log)
        deadline = time.time() + a.wait
        while a.wait and time.time() < deadline:
            cur = latest_addr(a.log)
            if cur and cur != seen:
                seen = cur
                break
            time.sleep(0.2)
        addr = seen
    if not addr:
        raise SystemExit("no INPUTLOG address; start a battle with the probe mod loaded")
    pattern = parse_pattern(a.pattern)
    pid = a.pid or find_pid(a.exe)
    print(f"inputinject: pid {pid}, input log 0x{addr:X}, pattern {[(hex(v), d) for v, d in pattern]}", flush=True)
    if a.delay_start:
        print(f"inputinject: waiting {a.delay_start:.0f}s for the intros", flush=True)
        time.sleep(a.delay_start)
    mem = Mem(pid)
    try:
        stats = inject(mem, addr, pattern, a.seconds, log=lambda s: print(s, flush=True))
    finally:
        mem.close()
    print(f"inputinject: done {stats}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
