"""Find where ULuxBattlePlayerSetup stores the roster pick (an unreflected native field).

Follows UE4SS.log for lines written by the SC6NetplayProbe mod:
    SETUPADDR 0x<addr> fight=<GetFightStyle()> char=<GetCharacter()> tag=<...> name=<...>
For each line it immediately reads the object's bytes from the game process (read-only ReadProcessMemory)
and keeps the offsets whose value equals the known fight style (or char) in EVERY sample so far.
With a few different picks the candidate list shrinks to the real field.

Usage (Windows, run while the game is open):
    python tools/research/setupscan.py                     # default log path + SoulcaliburVI.exe
    python tools/research/setupscan.py --log L --pid N     # explicit (used by the self-test)
"""
from __future__ import annotations

import argparse
import ctypes
import ctypes.wintypes as wt
import json
import os
import subprocess
import sys
import time
import re

OBJ_SIZE = 0x2E0  # sizeof(ULuxBattlePlayerSetup) from the SDK dump
SUB_SIZE = 0x200  # bytes read behind each pointer found in the object (depth 1)
DEFAULT_LOG = r"E:\Game Libraries\SteamLibrary\steamapps\common\SoulcaliburVI\SoulcaliburVI\Binaries\Win64\ue4ss\UE4SS.log"
LINE_RE = re.compile(r"SETUPADDR 0x([0-9A-Fa-f]+) fight=(-?\d+) char=(-?\d+) tag=(\S+) name=(\S+)")

PROCESS_VM_READ = 0x0010
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
k32 = ctypes.WinDLL("kernel32", use_last_error=True)
k32.OpenProcess.restype = wt.HANDLE
k32.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
k32.ReadProcessMemory.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
k32.ReadProcessMemory.restype = wt.BOOL
k32.CloseHandle.argtypes = [wt.HANDLE]


def find_pid(exe: str) -> int:
    out = subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {exe}", "/FO", "CSV", "/NH"],
                         capture_output=True, text=True).stdout
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if parts and parts[0].lower() == exe.lower():
            return int(parts[1])
    raise SystemExit(f"{exe} is not running")


class Reader:
    def __init__(self, pid: int):
        self.h = k32.OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not self.h:
            raise SystemExit(f"OpenProcess({pid}) failed: {ctypes.get_last_error()}")

    def read(self, addr: int, size: int) -> bytes | None:
        buf = ctypes.create_string_buffer(size)
        got = ctypes.c_size_t(0)
        if not k32.ReadProcessMemory(self.h, ctypes.c_void_p(addr), buf, size, ctypes.byref(got)) or got.value != size:
            return None
        return buf.raw

    def close(self):
        k32.CloseHandle(self.h)


class Candidates:
    """Offsets (kind, offset, relation) that matched the known value in every sample."""

    def __init__(self):
        self.alive: set[tuple[str, int, str]] | None = None
        self.samples: list[dict] = []

    @staticmethod
    def matches(data: bytes, fight: int, char: int) -> set[tuple[str, int, str]]:
        found = set()
        for off in range(len(data)):
            b = data[off]
            for rel, want in (("fight", fight), ("char", char)):
                if 0 <= want <= 255 and b == want:
                    found.add(("u8", off, rel))
                if off % 4 == 0 and off + 4 <= len(data):
                    if int.from_bytes(data[off:off + 4], "little", signed=True) == want:
                        found.add(("i32", off, rel))
        return found

    def add(self, data: bytes, fight: int, char: int, meta: dict, subs: dict[int, bytes] | None = None) -> None:
        m = self.matches(data, fight, char)
        # depth-1: key sub-object matches by the pointer's offset in the parent ("p+0x0A0->0x10")
        for poff, sub in (subs or {}).items():
            for k, o, rel in self.matches(sub, fight, char):
                m.add((k, (poff << 16) | o, rel))
        self.alive = m if self.alive is None else (self.alive & m)
        self.samples.append({**meta, "fight": fight, "char": char})

    def distinct_values(self) -> int:
        return len({s["fight"] for s in self.samples})

    def report(self) -> list[str]:
        if not self.alive:
            return []
        # i32 first, then u8 not covered by an i32 at the same aligned slot
        i32 = sorted(o for k, o, _ in self.alive if k == "i32")
        rows = []
        for k, o, rel in sorted(self.alive, key=lambda t: (t[0] != "i32", t[1], t[2])):
            if k == "u8" and (o - o % 4) in i32 and o % 4 == 0:
                continue
            if o > 0xFFFF:
                rows.append(f"{k} @[0x{o >> 16:03X}]+0x{o & 0xFFFF:03X} == {rel}")
            else:
                rows.append(f"{k} @0x{o:03X} == {rel}")
        return rows


def follow(path: str, from_start: bool):
    while not os.path.exists(path):
        time.sleep(0.2)
    f = open(path, "r", encoding="utf-8", errors="replace")
    if not from_start:
        f.seek(0, os.SEEK_END)
    while True:
        pos = f.tell()
        line = f.readline()
        if not line:
            time.sleep(0.03)
            if os.path.getsize(path) < pos:  # log rewritten (game restart)
                f.close()
                f = open(path, "r", encoding="utf-8", errors="replace")
            continue
        yield line


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", default=DEFAULT_LOG)
    ap.add_argument("--pid", type=int)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--from-start", action="store_true", help="also process lines already in the log")
    ap.add_argument("--max-samples", type=int, default=0, help="stop after N samples (tests)")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "setupscan_result.json"))
    a = ap.parse_args(argv)

    pid = a.pid or find_pid(a.exe)
    rd = Reader(pid)
    cand = Candidates()
    print(f"setupscan: pid {pid}, following {a.log}", flush=True)
    try:
        for line in follow(a.log, a.from_start):
            m = LINE_RE.search(line)
            if not m:
                continue
            addr, fight, char, tag, name = int(m[1], 16), int(m[2]), int(m[3]), m[4], m[5]
            data = rd.read(addr, OBJ_SIZE)
            if data is None:
                print(f"  could not read {name} @0x{addr:X} (freed already?)", flush=True)
                continue
            subs = {}
            for poff in range(0, OBJ_SIZE - 7, 8):
                ptr = int.from_bytes(data[poff:poff + 8], "little")
                if 0x10000 <= ptr < 0x7FFF_FFFF_FFFF and ptr % 8 == 0 and ptr != addr:
                    sub = rd.read(ptr, SUB_SIZE)
                    if sub is not None:
                        subs[poff] = sub
            cand.add(data, fight, char, {"addr": hex(addr), "tag": tag, "name": name, "pointers": len(subs)}, subs)
            rows = cand.report()
            print(f"sample {len(cand.samples)} {name} fight={fight} char={char} tag={tag}: "
                  f"{len(rows)} candidate(s) over {cand.distinct_values()} distinct picks", flush=True)
            if len(rows) <= 12:
                for r in rows:
                    print("    " + r, flush=True)
            with open(a.out, "w", encoding="utf-8") as fo:
                json.dump({"samples": cand.samples, "candidates": rows}, fo, indent=1)
            if a.max_samples and len(cand.samples) >= a.max_samples:
                break
    except KeyboardInterrupt:
        pass
    finally:
        rd.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
