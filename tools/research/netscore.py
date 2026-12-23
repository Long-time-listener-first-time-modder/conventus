"""Referee for the in-game netplay test with tools/fakepeer.js (read-only for game memory).

Collects both input-log rings for --seconds, then checks player index 1 (driven by the fake opponent) frame by frame
against the fake peer's pattern: frame gt -> PATTERN[(gt // PHASE) % 3] for gt >= delay, 0 below. Also reports how many
of player index 0's frames carried input (the local controller, delayed by `delay` frames through the lockstep path).

Usage: python tools/research/netscore.py [--wait 1700] [--delay-start 15] [--seconds 40] [--delay 3] [--phase 240]
"""
from __future__ import annotations

import argparse
import collections
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, Reader, find_pid  # noqa: E402
from livescan import latest_battle  # noqa: E402

PATTERN = [0x8, 0x400, 0x0]
RINGS = {0: 0x3C0, 1: 0x23C0}
STRIDE, N = 16, 512


def harvest(rd, il, used):
    for p, base in RINGS.items():
        ring = rd.read(il + base, STRIDE * N)
        if ring is None:
            return False
        for i in range(N):
            r, fr, bits = struct.unpack_from("<iHxxI", ring, i * STRIDE)
            if 0 <= r <= 9 and fr:
                used[p][(r, fr)] = bits & 0xFFFF
    return True


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wait", type=float, default=0)
    ap.add_argument("--delay-start", type=float, default=0)
    ap.add_argument("--seconds", type=float, default=40)
    ap.add_argument("--delay", type=int, default=3)
    ap.add_argument("--phase", type=int, default=240)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--remote-player", type=int, default=1, choices=[0, 1],
                    help="player index driven by the remote side (1 if this PC is side 1, 0 if side 2)")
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
    print(f"netscore: input log 0x{il:X}", flush=True)
    if a.delay_start:
        time.sleep(a.delay_start)
    rd = Reader(find_pid(a.exe))
    used = {0: {}, 1: {}}
    t_end = time.time() + a.seconds
    while time.time() < t_end:
        if not harvest(rd, il, used):
            print("netscore: input log unreadable (battle over?)", flush=True)
            break
        time.sleep(1.0)
    rd.close()

    remote, local = a.remote_player, 1 - a.remote_player
    ok = bad = 0
    bad_examples = []
    per_round = collections.Counter()
    for (r, gt), v in sorted(used[remote].items()):
        if r == 9:
            continue                      # pre-fight frames are neutral by design (lockstep starts at round 0)
        want = 0 if gt < a.delay else PATTERN[(gt // a.phase) % len(PATTERN)]
        if v == want:
            ok += 1
        else:
            bad += 1
            if len(bad_examples) < 8:
                bad_examples.append(f"round {r} frame {gt}: logged {v:#06x}, pattern {want:#06x}")
        per_round[r] += 1
    active = sum(1 for (r, _), v in used[local].items() if v and r != 9)
    fight_local = sum(1 for (r, _) in used[local] if r != 9)
    print(f"netscore: player index {remote} (remote opponent): {ok} fight frames match the pattern, {bad} differ "
          f"(rounds {dict(per_round)})", flush=True)
    for e in bad_examples:
        print("  " + e, flush=True)
    print(f"netscore: player index {local} (your controller via lockstep): {fight_local} fight frames logged, "
          f"{active} with input", flush=True)
    print("netscore: " + ("PASS" if ok > 0 and bad == 0 else "FAIL"), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
