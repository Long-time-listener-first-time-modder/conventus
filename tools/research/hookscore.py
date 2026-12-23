"""Score the native hook (sc6hook.dll) in a live match, using the input log as the referee (read-only for game memory).

Writes the DLL's control file (mode=test for one player, a timed pattern), waits, switches it off, then reads that
player's input-log ring (what the simulation actually used each frame) and prints run lengths. A frame-exact hook shows
clean runs of the pattern (e.g. ~240 frames each for 4 s phases at 60 fps) with no stray frames.

Usage:  python tools/research/hookscore.py [--player 1] [--seconds 36] [--pattern 8:4,400:4,0:4] [--wait 1700] [--delay-start 20]
"""
from __future__ import annotations

import argparse
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, Reader, find_pid  # noqa: E402
from livescan import latest_battle  # noqa: E402

MOD_DIR = os.path.join(os.path.dirname(DEFAULT_LOG), "Mods", "SC6NetplayProbe")
RINGS = {0: 0x3C0, 1: 0x23C0}
STRIDE, N = 16, 512


def write_ctl(text: str):
    path = os.path.join(MOD_DIR, "sc6hook_ctl.txt")
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        f.write(text)
    os.replace(tmp, path)


def harvest(rd: Reader, il: int, player: int, used: dict):
    ring = rd.read(il + RINGS[player], STRIDE * N)
    if ring is None:
        return False
    for i in range(N):
        r, fr, bits = struct.unpack_from("<iHxxI", ring, i * STRIDE)
        if 0 <= r <= 8 and fr:
            used[(r, fr)] = bits & 0xFFFF
    return True


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--player", type=int, default=1, choices=[0, 1])
    ap.add_argument("--seconds", type=float, default=36)
    ap.add_argument("--pattern", default="8:4,400:4,0:4")
    ap.add_argument("--wait", type=float, default=0, help="wait up to N s for the next battle")
    ap.add_argument("--delay-start", type=float, default=0)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    a = ap.parse_args(argv)

    addrs = latest_battle(DEFAULT_LOG)
    if a.wait:
        first = addrs.get("INPUTLOG")
        deadline = time.time() + a.wait
        while time.time() < deadline:
            cur = latest_battle(DEFAULT_LOG)
            if cur.get("INPUTLOG") and cur.get("INPUTLOG") != first:
                addrs = cur
                break
            time.sleep(0.2)
    il = addrs.get("INPUTLOG")
    if not il:
        raise SystemExit("no INPUTLOG address; start a battle")
    pid = find_pid(a.exe)
    print(f"hookscore: pid {pid}, input log 0x{il:X}, player {a.player}, pattern {a.pattern}", flush=True)
    if a.delay_start:
        print(f"hookscore: waiting {a.delay_start:.0f}s for the fight to start", flush=True)
        time.sleep(a.delay_start)
    rd = Reader(pid)
    used = {}
    harvest(rd, il, a.player, used)
    before = set(used)
    write_ctl(f"mode=test player={a.player} pattern={a.pattern}\n")
    print("hookscore: test mode ON", flush=True)
    t_end = time.time() + a.seconds
    try:
        while time.time() < t_end:
            if not harvest(rd, il, a.player, used):
                print("hookscore: input log unreadable (battle over?)", flush=True)
                break
            time.sleep(1.0)
    finally:
        write_ctl("mode=off\n")
        print("hookscore: test mode OFF", flush=True)
    time.sleep(0.3)
    harvest(rd, il, a.player, used)
    rd.close()

    keys = sorted(k for k in used if k not in before)
    if not keys:
        print("hookscore: no new frames logged", flush=True)
        return 1
    runs = []
    for k in keys:
        v = used[k]
        if runs and runs[-1][2] == v and runs[-1][1][0] == k[0] and runs[-1][1][1] == k[1] - 1:
            runs[-1][1] = k
        else:
            runs.append([k, k, v])
    print(f"hookscore: {len(keys)} frames logged for player {a.player} during/after the test:", flush=True)
    for (r0, f0), (r1, f1), v in runs:
        print(f"  round {r0} frames {f0:5d}-{f1:5d}  ({f1 - f0 + 1:4d} frames)  input {v:#06x}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
