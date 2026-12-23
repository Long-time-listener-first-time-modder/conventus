"""Find the LIVE per-player input state (read-only), using the input log as the answer key.

The probe mod logs, at STAGE_INTRO of each battle:
    LIVEINPUT BattleFrameInput 0x...   LIVEINPUT BattleCommonInput 0x...   INPUTLOG 0x...
The input log's rings record, one frame late, exactly which input bits each player used on each frame
(ring0 = P1 @+0x3C0, ring1 = P2 @+0x23C0; record +0 round, +4 u16 frame, +8 u32 bits). This tool snapshots the live
candidate objects every frame, then for every input bit seen in the answer key finds the bit inside the candidates
whose on/off pattern over all frames agrees best (at frame lags -2..+2). Bit patterns are Python ints over frames.

Usage:  python tools/research/livescan.py [--seconds 60] [--wait 1700]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, Reader, find_pid  # noqa: E402

LOG_RE = re.compile(r"(LIVEINPUT (\w+)|INPUTLOG) 0x([0-9A-Fa-f]+)")
SIZES = {"BattleFrameInput": 0x510, "BattleCommonInput": 0x650}
SKIP_HEADER = 0x388           # skip the UObject/AActor header; live data is after the reflected fields
RING = {"P1": 0x3C0, "P2": 0x23C0}
STRIDE, N = 16, 512
LAGS = range(-2, 3)


def latest_battle(log_path: str):
    """Addresses from the last battle block in the log: {'INPUTLOG': a, 'BattleFrameInput': b, ...}."""
    cur, last = {}, {}
    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                m = LOG_RE.search(line)
                if not m:
                    continue
                key = m[2] if m[2] else "INPUTLOG"
                cur[key] = int(m[3], 16)
                if key == "INPUTLOG":          # INPUTLOG is logged last for a battle
                    last, cur = cur, {}
    except FileNotFoundError:
        pass
    return last


def capture(rd: Reader, addrs: dict, seconds: float):
    """Snapshots per frame + the answer key {(round, frame): {'P1': bits, 'P2': bits}}."""
    il = addrs["INPUTLOG"]
    targets = {k: addrs[k] for k in SIZES if k in addrs}
    snaps = []                    # (round, gametime, {name: bytes})
    key = {}
    last = None
    t_end = time.perf_counter() + seconds
    next_ring = 0.0
    while time.perf_counter() < t_end:
        head = rd.read(il + 0x3A0, 8)
        if head is None:
            break
        rnd, gt = struct.unpack("<ii", head)
        if (rnd, gt) != last:
            last = (rnd, gt)
            snap = {}
            for name, a in targets.items():
                b = rd.read(a, SIZES[name])
                if b is not None:
                    snap[name] = b[SKIP_HEADER:]
            snaps.append((rnd, gt, snap))
        now = time.perf_counter()
        if now >= next_ring:                    # rings hold 512 frames (~8.5 s): harvest every second
            next_ring = now + 1.0
            for who, base in RING.items():
                ring = rd.read(il + base, STRIDE * N)
                if ring is None:
                    continue
                for i in range(N):
                    r, fr, bits = struct.unpack_from("<iHxxI", ring, i * STRIDE)
                    if 0 <= r <= 8 and fr:
                        key.setdefault((r, fr), {})[who] = bits
    return snaps, key


def analyze(snaps, key):
    frames = [(r, g) for r, g, _ in snaps]
    names = sorted({n for _, _, s in snaps for n in s})
    out = {"frames": len(snaps), "key_frames": len(key), "results": {}}
    for name in names:
        size = len(next(s[name] for _, _, s in snaps if name in s))
        rows = [s.get(name) for _, _, s in snaps]
        # candidate bits: (byte offset, bit) whose value ever changes
        cand = {}
        for off in range(size):
            vals = {row[off] for row in rows if row is not None}
            if len(vals) < 2:
                continue
            for bit in range(8):
                mask = 0
                for i, row in enumerate(rows):
                    if row is not None and (row[off] >> bit) & 1:
                        mask |= 1 << i
                if mask:
                    cand[(off, bit)] = mask
        res = {}
        for who in ("P1", "P2"):
            oracle_bits = set()
            for v in key.values():
                b = v.get(who, 0)
                for k in range(32):
                    if (b >> k) & 1:
                        oracle_bits.add(1 << k)
            for ob in sorted(oracle_bits):
                best = []
                for lag in LAGS:
                    known = target = 0
                    for i, (r, g) in enumerate(frames):
                        v = key.get((r, g + lag))
                        if v is None or who not in v:
                            continue
                        known |= 1 << i
                        if v[who] & ob:
                            target |= 1 << i
                    n_known = known.bit_count()
                    n_on = target.bit_count()
                    if n_known < 60 or n_on < 5:
                        continue
                    for (off, bit), m in cand.items():
                        agree = (~(m ^ target) & known).bit_count()
                        hit = (m & target).bit_count()      # frames where both are on
                        best.append((agree / n_known, hit / n_on, lag, off, bit))
                best.sort(reverse=True)
                res[f"{who} {ob:#x}"] = [
                    {"agree": round(a, 4), "recall": round(rc, 3), "lag": lg,
                     "offset": f"0x{off + SKIP_HEADER:X}", "bit": bt}
                    for a, rc, lg, off, bt in best[:3]]
        out["results"][name] = {"candidate_bits": len(cand), "best": res}
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=DEFAULT_LOG)
    ap.add_argument("--pid", type=int)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--seconds", type=float, default=60)
    ap.add_argument("--wait", type=float, default=0, help="wait up to N s for the NEXT battle's addresses")
    ap.add_argument("--delay-start", type=float, default=0)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "out", "livescan_summary.json"))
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
    if "INPUTLOG" not in addrs or not any(k in addrs for k in SIZES):
        raise SystemExit(f"no LIVEINPUT/INPUTLOG addresses found (got {addrs}); start a battle with the mod loaded")
    pid = a.pid or find_pid(a.exe)
    print("livescan: pid", pid, {k: hex(v) for k, v in addrs.items()}, flush=True)
    if a.delay_start:
        time.sleep(a.delay_start)
    rd = Reader(pid)
    snaps, key = capture(rd, addrs, a.seconds)
    rd.close()
    res = analyze(snaps, key)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(res, f, indent=1)
    print(f"livescan: {res['frames']} frames, {res['key_frames']} answer-key frames", flush=True)
    for name, r in res["results"].items():
        print(f"  {name}: {r['candidate_bits']} candidate bits", flush=True)
        for k, lst in r["best"].items():
            top = lst[0] if lst else None
            if top:
                print(f"    {k}: agree {top['agree']:.3f} recall {top['recall']:.2f} lag {top['lag']:+d} "
                      f"@ {top['offset']} bit {top['bit']}", flush=True)
    print(f"livescan: summary -> {a.out}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
