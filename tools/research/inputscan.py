"""Find the per-frame input record layout inside ALuxBattleFrameInputLog (read-only).

The probe mod logs `INPUTLOG 0x<addr> ...` when a battle reaches STAGE_INTRO. This tool reads that object from the game
process as fast as possible, keeps one snapshot per game frame (GameTime @0x3A4), and finds:
  * the ring buffer stride/length (where each new frame's record is written),
  * which bytes inside a record vary, and their value histograms (= candidate direction/button bits),
  * a timeline of record values so they can be matched to the inputs the tester held.
Raw frames are saved to tools/research/out/inputscan_<time>.bin for offline analysis (gitignored).

Usage:  python tools/research/inputscan.py [--seconds 40] [--pid N] [--log PATH] [--addr 0x...]
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import re
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, Reader, find_pid  # noqa: E402

OBJ_SIZE = 0x43E0          # sizeof(ALuxBattleFrameInputLog)
GAMETIME_OFF = 0x3A4
ROUND_OFF = 0x3A0
HIST_START = 0x3B8         # first byte after the reflected fields
ADDR_RE = re.compile(r"INPUTLOG 0x([0-9A-Fa-f]+)")


def latest_addr(log_path: str) -> int | None:
    addr = None
    try:
        with open(log_path, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                m = ADDR_RE.search(line)
                if m:
                    addr = int(m[1], 16)
    except FileNotFoundError:
        pass
    return addr


def capture(rd: Reader, addr: int, seconds: float, out_path: str | None, log_path: str | None = None):
    """Return (frames, reads, addresses): frames = list of (gametime, round, history_bytes), one per distinct gametime.
    If the input log object goes away (the game rebuilds it), switch to the next INPUTLOG address from the log."""
    frames = []
    last_key = None
    t_end = time.perf_counter() + seconds
    out = open(out_path, "wb") if out_path else None
    reads = 0
    addresses = [addr]
    while time.perf_counter() < t_end:
        data = rd.read(addr, OBJ_SIZE)
        reads += 1
        if data is None:
            nxt = latest_addr(log_path) if log_path else None
            if nxt and nxt != addr:
                print(f"inputscan: input log moved 0x{addr:X} -> 0x{nxt:X}", flush=True)
                addr = nxt
                addresses.append(addr)
            else:
                time.sleep(0.005)
            continue
        gt = struct.unpack_from("<i", data, GAMETIME_OFF)[0]
        rnd = struct.unpack_from("<i", data, ROUND_OFF)[0]
        if (rnd, gt) != last_key:
            hist = data[HIST_START:]
            frames.append((gt, rnd, hist))
            if out:
                out.write(struct.pack("<ii", gt, rnd) + hist)
            last_key = (rnd, gt)
    if out:
        out.close()
    return frames, reads, addresses


def load(path: str):
    rec = 8 + OBJ_SIZE - HIST_START
    data = open(path, "rb").read()
    return [(*struct.unpack_from("<ii", data, i), data[i + 8:i + rec]) for i in range(0, len(data) - rec + 1, rec)]


def analyze(frames):
    """Find where each frame's new record lands and what varies inside it."""
    if len(frames) < 10:
        return {"error": f"only {len(frames)} frames captured"}
    hist_len = len(frames[0][2])
    # per consecutive frame pair: changed byte offsets
    first_changed = []        # (gametime, min changed offset, max changed offset)
    change_count = collections.Counter()
    for (gt0, _, a), (gt1, _, b) in zip(frames, frames[1:]):
        if gt1 != gt0 + 1:
            continue      # skipped frame or round reset: ignore pair
        diff = [i for i in range(hist_len) if a[i] != b[i]]
        for i in diff:
            change_count[i] += 1
        if diff:
            first_changed.append((gt1, diff[0], diff[-1]))
    if not first_changed:
        return {"error": "nothing in the history changed between consecutive frames"}

    # stride = most common positive step of the first-changed offset between consecutive frames
    steps = collections.Counter()
    for (g0, o0, _), (g1, o1, _) in zip(first_changed, first_changed[1:]):
        if g1 == g0 + 1 and o1 > o0:
            steps[o1 - o0] += 1
    stride, stride_votes = (steps.most_common(1)[0] if steps else (None, 0))

    result = {
        "frames": len(frames),
        "gametime_range": [frames[0][0], frames[-1][0]],
        "bytes_ever_changed": len(change_count),
        "stride_candidates": steps.most_common(5),
    }
    if not stride:
        result["note"] = "no consistent stride; inspect hot_offsets"
        result["hot_offsets"] = [(f"0x{HIST_START + o:X}", c) for o, c in change_count.most_common(20)]
        return result

    # ring length: offsets where the write position wraps back
    offs = [o for _, o, _ in first_changed]
    base = min(offs) - (min(offs) % 1)
    top = max(offs)
    entries = (top - base) // stride + 1
    result.update({"stride": stride, "stride_votes": stride_votes,
                   "ring_first_offset": f"0x{HIST_START + base:X}", "ring_last_offset": f"0x{HIST_START + top:X}",
                   "ring_entries_seen": entries})

    # align each frame's record: position of the record written at that frame
    # use the first-changed offset snapped to the stride grid relative to base
    per_pos = collections.defaultdict(collections.Counter)   # byte index in record -> value histogram
    timeline = []
    last = frames[-1][2]
    for gt, o, _ in first_changed:
        slot = base + ((o - base) // stride) * stride
        rec = last[slot:slot + stride] if gt >= frames[-1][0] - entries else None
        # use the snapshot taken at that frame (more reliable than 'last' after wraparound)
        snap = next((h for g, _, h in frames if g == gt), None)
        if snap is None:
            continue
        rec = snap[slot:slot + stride]
        for i, v in enumerate(rec):
            per_pos[i][v] += 1
        timeline.append((gt, rec.hex()))
    varying = {f"+0x{i:02X}": dict(sorted(h.items())[:16]) for i, h in sorted(per_pos.items()) if len(h) > 1}
    result["record_bytes_that_vary"] = varying
    result["timeline_sample"] = timeline[:: max(1, len(timeline) // 40)][:40]
    return result


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=DEFAULT_LOG)
    ap.add_argument("--pid", type=int)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--addr", help="input log address (default: latest INPUTLOG line in the log)")
    ap.add_argument("--seconds", type=float, default=40)
    ap.add_argument("--wait", type=float, default=0, help="seconds to wait for a new INPUTLOG line first")
    ap.add_argument("--out-dir", default=os.path.join(os.path.dirname(__file__), "out"))
    ap.add_argument("--from-file", help="analyze a saved inputscan_*.bin instead of capturing")
    a = ap.parse_args(argv)
    os.makedirs(a.out_dir, exist_ok=True)
    if a.from_file:
        frames = load(a.from_file)
        print(f"inputscan: {len(frames)} frames loaded from {a.from_file}", flush=True)
        return report(analyze(frames), a.out_dir)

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
        raise SystemExit("no INPUTLOG address found; start a battle with the probe mod loaded")
    pid = a.pid or find_pid(a.exe)
    rd = Reader(pid)
    os.makedirs(a.out_dir, exist_ok=True)
    raw = os.path.join(a.out_dir, f"inputscan_{int(time.time())}.bin")
    print(f"inputscan: pid {pid}, input log 0x{addr:X}, capturing {a.seconds:.0f}s -> {raw}", flush=True)
    frames, reads, addresses = capture(rd, addr, a.seconds, raw, a.log)
    rd.close()
    print(f"inputscan: {len(frames)} frames from {reads} reads, addresses {[hex(x) for x in addresses]}", flush=True)
    return report(analyze(frames), a.out_dir)


def report(res, out_dir) -> int:
    summary = os.path.join(out_dir, "inputscan_summary.json")
    with open(summary, "w", encoding="utf-8") as f:
        json.dump(res, f, indent=1)
    for k in ("frames", "gametime_range", "bytes_ever_changed", "stride", "stride_votes", "stride_candidates",
              "ring_first_offset", "ring_last_offset", "ring_entries_seen", "error", "note"):
        if k in res:
            print(f"  {k}: {res[k]}", flush=True)
    if "record_bytes_that_vary" in res:
        print("  record bytes that vary (value: count):", flush=True)
        for pos, hist in res["record_bytes_that_vary"].items():
            print(f"    {pos}: {hist}", flush=True)
    print(f"inputscan: summary -> {summary}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
