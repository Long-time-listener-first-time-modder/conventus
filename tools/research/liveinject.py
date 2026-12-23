"""Injection experiment 2: write player 2's LIVE input and score it with the input log.

Live input (tools/research/livescan.py, MODLOG 2026-11-23): ALuxBattleFrameInput +0x3E0 = P1 u16, +0x470 = P2 u16, same bits as
the input log. The input log (ring1 @ InputLog+0x23C0) records what the simulation actually used for P2 each frame, one
frame late, so it is the scorecard: success = fraction of frames whose logged P2 input equals the value being injected.
Only the 2-byte P2 field is written; it stops after --seconds.

Usage:  python tools/research/liveinject.py [--wait 1700] [--delay-start 18] [--seconds 36] [--pattern 8:4,400:4,0:4]
"""
from __future__ import annotations

import argparse
import collections
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, find_pid  # noqa: E402
from livescan import latest_battle  # noqa: E402
from inputinject import Mem, parse_pattern, value_at  # noqa: E402

P2_LIVE = 0x470
RING_P2, STRIDE, N = 0x23C0, 16, 512


def write_u16(mem: Mem, addr: int, value: int) -> bool:
    import ctypes
    from inputinject import k32
    data = struct.pack("<H", value & 0xFFFF)
    done = ctypes.c_size_t(0)
    return bool(k32.WriteProcessMemory(mem.h, ctypes.c_void_p(addr), data, 2, ctypes.byref(done))) and done.value == 2


def harvest(mem: Mem, il: int, used: dict):
    ring = mem.read(il + RING_P2, STRIDE * N)
    if ring is None:
        return
    for i in range(N):
        r, fr, bits = struct.unpack_from("<iHxxI", ring, i * STRIDE)
        if 0 <= r <= 8 and fr:
            used[(r, fr)] = bits


def run(mem: Mem, fi: int, il: int, pattern, seconds: float, log=print):
    intended = {}                    # (round, frame) -> value being written while that frame was current
    used = {}                        # (round, frame) -> P2 bits the sim used (from the log)
    t0 = time.perf_counter()
    next_harvest = 0.0
    writes = fails = 0
    while time.perf_counter() - t0 < seconds:
        now = time.perf_counter()
        v = value_at(pattern, now - t0)
        if write_u16(mem, fi + P2_LIVE, v):
            writes += 1
        else:
            fails += 1
            if fails > 5000:
                log("liveinject: writes failing (battle over?); stopping")
                break
        head = mem.read(il + 0x3A0, 8)
        if head:
            rnd, gt = struct.unpack("<ii", head)
            intended.setdefault((rnd, gt), v)
        if now >= next_harvest:
            next_harvest = now + 1.0
            harvest(mem, il, used)
    time.sleep(0.1)
    harvest(mem, il, used)
    # restore an idle value so P2 is not left holding the last injected input
    write_u16(mem, fi + P2_LIVE, 0)
    # score: logged input for frame f vs value intended while frame f (and f+1, log lag) was current
    per_value = collections.defaultdict(lambda: [0, 0])
    for (r, f), v in intended.items():
        u = used.get((r, f - 1))     # the log for frame f-1 holds what was live while GameTime == f (lag -1)
        if u is None:
            continue
        per_value[v][1] += 1
        if (u & 0xFFFF) == v:
            per_value[v][0] += 1
    return {"writes": writes, "frames": len(intended),
            "per_value": {f"{v:#06x}": {"hit": h, "of": n, "rate": round(h / n, 3) if n else None}
                          for v, (h, n) in sorted(per_value.items())}}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=DEFAULT_LOG)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--wait", type=float, default=0)
    ap.add_argument("--delay-start", type=float, default=0)
    ap.add_argument("--seconds", type=float, default=36)
    ap.add_argument("--pattern", default="8:4,400:4,0:4")
    a = ap.parse_args(argv)
    addrs = latest_battle(a.log)
    if a.wait:
        first = addrs.get("INPUTLOG")
        deadline = time.time() + a.wait
        while time.time() < deadline:
            cur = latest_battle(a.log)
            if cur.get("INPUTLOG") and cur.get("INPUTLOG") != first:
                addrs = cur
                break
            time.sleep(0.2)
    if "BattleFrameInput" not in addrs or "INPUTLOG" not in addrs:
        raise SystemExit(f"need LIVEINPUT BattleFrameInput + INPUTLOG in the log (got {addrs})")
    pid = find_pid(a.exe)
    fi, il = addrs["BattleFrameInput"], addrs["INPUTLOG"]
    pattern = parse_pattern(a.pattern)
    print(f"liveinject: pid {pid}, FrameInput 0x{fi:X}, InputLog 0x{il:X}, pattern {[(hex(v), d) for v, d in pattern]}", flush=True)
    if a.delay_start:
        print(f"liveinject: waiting {a.delay_start:.0f}s for the intros", flush=True)
        time.sleep(a.delay_start)
    mem = Mem(pid)
    try:
        res = run(mem, fi, il, pattern, a.seconds, log=lambda s: print(s, flush=True))
    finally:
        mem.close()
    print(f"liveinject: {res['writes']} writes over {res['frames']} frames", flush=True)
    for v, r in res["per_value"].items():
        print(f"  injected {v}: game used it on {r['hit']}/{r['of']} frames ({r['rate']})", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
