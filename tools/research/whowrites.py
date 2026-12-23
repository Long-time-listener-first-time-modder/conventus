"""Which instruction writes to an address? A minimal hardware write-watchpoint (like Cheat Engine's
"find out what writes to this address"), read-only for the target's memory.

Attaches as a debugger, sets DR0 (write, LEN) on every thread, records the RIP after each trap (the instruction AFTER
the write), clears the debug registers and detaches. DebugSetProcessKillOnExit(FALSE): if this tool dies, the game
keeps running. Stops after --hits traps or --seconds.

Usage:  python tools/research/whowrites.py --addr 0x... [--len 2] [--hits 200] [--seconds 10] [--pid N]
        python tools/research/whowrites.py --live P2   (address = latest LIVEINPUT BattleFrameInput + 0x470 from the UE4SS log)
"""
from __future__ import annotations

import argparse
import collections
import ctypes
import ctypes.wintypes as wt
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from setupscan import DEFAULT_LOG, find_pid  # noqa: E402

k32 = ctypes.WinDLL("kernel32", use_last_error=True)

DBG_CONTINUE = 0x00010002
DBG_EXCEPTION_NOT_HANDLED = 0x80010001
EXCEPTION_DEBUG_EVENT, CREATE_THREAD_DEBUG_EVENT, CREATE_PROCESS_DEBUG_EVENT = 1, 2, 3
EXIT_PROCESS_DEBUG_EVENT, LOAD_DLL_DEBUG_EVENT = 5, 6
EXCEPTION_BREAKPOINT, EXCEPTION_SINGLE_STEP = 0x80000003, 0x80000004
THREAD_ALL = 0x0002 | 0x0008 | 0x0010 | 0x0040   # SUSPEND_RESUME | GET_CONTEXT | SET_CONTEXT | QUERY_INFORMATION
CONTEXT_AMD64, CONTEXT_DEBUG_REGISTERS, CONTEXT_CONTROL = 0x100000, 0x10, 0x1
TH32CS_SNAPTHREAD = 0x4


class EXCEPTION_RECORD(ctypes.Structure):
    _fields_ = [("ExceptionCode", wt.DWORD), ("ExceptionFlags", wt.DWORD), ("ExceptionRecord", ctypes.c_void_p),
                ("ExceptionAddress", ctypes.c_void_p), ("NumberParameters", wt.DWORD),
                ("ExceptionInformation", ctypes.c_uint64 * 15)]


class EXCEPTION_DEBUG_INFO(ctypes.Structure):
    _fields_ = [("ExceptionRecord", EXCEPTION_RECORD), ("dwFirstChance", wt.DWORD)]


class CREATE_THREAD_DEBUG_INFO(ctypes.Structure):
    _fields_ = [("hThread", wt.HANDLE), ("lpThreadLocalBase", ctypes.c_void_p), ("lpStartAddress", ctypes.c_void_p)]


class _U(ctypes.Union):
    _fields_ = [("Exception", EXCEPTION_DEBUG_INFO), ("CreateThread", CREATE_THREAD_DEBUG_INFO), ("raw", ctypes.c_byte * 160)]


class DEBUG_EVENT(ctypes.Structure):
    _fields_ = [("dwDebugEventCode", wt.DWORD), ("dwProcessId", wt.DWORD), ("dwThreadId", wt.DWORD), ("u", _U)]


class THREADENTRY32(ctypes.Structure):
    _fields_ = [("dwSize", wt.DWORD), ("cntUsage", wt.DWORD), ("th32ThreadID", wt.DWORD), ("th32OwnerProcessID", wt.DWORD),
                ("tpBasePri", wt.LONG), ("tpDeltaPri", wt.LONG), ("dwFlags", wt.DWORD)]


# AMD64 CONTEXT: only the parts we touch, at their documented offsets (struct is 0x4D0 bytes, 16-aligned)
CTX_SIZE, OFF_FLAGS, OFF_DR0, OFF_DR6, OFF_DR7, OFF_RIP = 0x4D0, 0x30, 0x48, 0x68, 0x70, 0xF8


def ctx_buffer():
    raw = ctypes.create_string_buffer(CTX_SIZE + 16)
    addr = (ctypes.addressof(raw) + 15) & ~15
    return raw, addr


def get_ctx(h, flags):
    raw, a = ctx_buffer()
    ctypes.c_uint32.from_address(a + OFF_FLAGS).value = flags
    if not k32.GetThreadContext(h, ctypes.c_void_p(a)):
        return None, None
    return raw, a


def set_dr(h, dr0: int | None, length: int):
    raw, a = get_ctx(h, CONTEXT_AMD64 | CONTEXT_DEBUG_REGISTERS)
    if a is None:
        return False
    if dr0 is None:
        ctypes.c_uint64.from_address(a + OFF_DR7).value = 0
    else:
        len_bits = {1: 0b00, 2: 0b01, 8: 0b10, 4: 0b11}[length]
        ctypes.c_uint64.from_address(a + OFF_DR0).value = dr0
        # L0 enable (bit 0), RW0 = 01 (write) at bits 16-17, LEN0 at bits 18-19
        ctypes.c_uint64.from_address(a + OFF_DR7).value = 1 | (0b01 << 16) | (len_bits << 18)
    ctypes.c_uint64.from_address(a + OFF_DR6).value = 0
    ctypes.c_uint32.from_address(a + OFF_FLAGS).value = CONTEXT_AMD64 | CONTEXT_DEBUG_REGISTERS
    return bool(k32.SetThreadContext(h, ctypes.c_void_p(a)))


def threads_of(pid: int):
    snap = k32.CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0)
    te = THREADENTRY32(); te.dwSize = ctypes.sizeof(te)
    out = []
    ok = k32.Thread32First(snap, ctypes.byref(te))
    while ok:
        if te.th32OwnerProcessID == pid:
            out.append(te.th32ThreadID)
        ok = k32.Thread32Next(snap, ctypes.byref(te))
    k32.CloseHandle(snap)
    return out


def module_of(pid: int, rip: int):
    """Return (module name, base) for an address using the toolhelp module list."""
    class MODULEENTRY32W(ctypes.Structure):
        _fields_ = [("dwSize", wt.DWORD), ("th32ModuleID", wt.DWORD), ("th32ProcessID", wt.DWORD), ("GlblcntUsage", wt.DWORD),
                    ("ProccntUsage", wt.DWORD), ("modBaseAddr", ctypes.c_void_p), ("modBaseSize", wt.DWORD),
                    ("hModule", wt.HMODULE), ("szModule", ctypes.c_wchar * 256), ("szExePath", ctypes.c_wchar * 260)]
    snap = k32.CreateToolhelp32Snapshot(0x8 | 0x10, pid)
    me = MODULEENTRY32W(); me.dwSize = ctypes.sizeof(me)
    ok = k32.Module32FirstW(snap, ctypes.byref(me))
    res = ("?", 0)
    while ok:
        base = me.modBaseAddr or 0
        if base <= rip < base + me.modBaseSize:
            res = (me.szModule, base)
            break
        ok = k32.Module32NextW(snap, ctypes.byref(me))
    k32.CloseHandle(snap)
    return res


def watch(pid: int, addr: int, length: int, max_hits: int, seconds: float, log=print):
    k32.OpenThread.restype = wt.HANDLE
    if not k32.DebugActiveProcess(pid):
        raise SystemExit(f"DebugActiveProcess failed: {ctypes.get_last_error()}")
    k32.DebugSetProcessKillOnExit(False)
    handles = {}
    hits = collections.Counter()
    ev = DEBUG_EVENT()
    armed = False
    t_end = time.time() + seconds
    try:
        while time.time() < t_end and sum(hits.values()) < max_hits:
            if not k32.WaitForDebugEvent(ctypes.byref(ev), 200):
                continue
            code, tid = ev.dwDebugEventCode, ev.dwThreadId
            status = DBG_CONTINUE
            if code == CREATE_THREAD_DEBUG_EVENT:
                h = ev.u.CreateThread.hThread
                handles[tid] = h
                if armed:
                    set_dr(h, addr, length)
            elif code == EXCEPTION_DEBUG_EVENT:
                rec = ev.u.Exception.ExceptionRecord
                if rec.ExceptionCode == EXCEPTION_BREAKPOINT and not armed:
                    # the attach breakpoint: all threads are stopped here -> arm every thread
                    for t in threads_of(pid):
                        h = handles.get(t) or k32.OpenThread(THREAD_ALL, False, t)
                        if h:
                            handles[t] = h
                            set_dr(h, addr, length)
                    armed = True
                    log(f"whowrites: armed write watchpoint on 0x{addr:X} (len {length}) in {len(handles)} threads")
                elif rec.ExceptionCode == EXCEPTION_SINGLE_STEP:
                    h = handles.get(tid) or k32.OpenThread(THREAD_ALL, False, tid)
                    raw, a = get_ctx(h, CONTEXT_AMD64 | CONTEXT_CONTROL | CONTEXT_DEBUG_REGISTERS)
                    if a is not None:
                        rip = ctypes.c_uint64.from_address(a + OFF_RIP).value
                        hits[rip] += 1
                        ctypes.c_uint64.from_address(a + OFF_DR6).value = 0
                        ctypes.c_uint32.from_address(a + OFF_FLAGS).value = CONTEXT_AMD64 | CONTEXT_DEBUG_REGISTERS
                        k32.SetThreadContext(h, ctypes.c_void_p(a))
                else:
                    status = DBG_EXCEPTION_NOT_HANDLED
            elif code == EXIT_PROCESS_DEBUG_EVENT:
                log("whowrites: target exited")
                k32.ContinueDebugEvent(ev.dwProcessId, tid, DBG_CONTINUE)
                return hits
            k32.ContinueDebugEvent(ev.dwProcessId, tid, status)
    finally:
        # 1) disarm every thread
        for t in threads_of(pid):
            h = handles.get(t) or k32.OpenThread(THREAD_ALL, False, t)
            if h:
                k32.SuspendThread(h)
                set_dr(h, None, length)
                k32.ResumeThread(h)
        # 2) drain debug events that were already queued (a trap that fired while disarming). Detaching with a pending
        #    EXCEPTION_SINGLE_STEP hands it to the game unhandled -> crash (happened 2026-11-23 07:25:03).
        quiet_until = time.time() + 0.5
        drained = 0
        while time.time() < quiet_until:
            if not k32.WaitForDebugEvent(ctypes.byref(ev), 50):
                continue
            quiet_until = time.time() + 0.5
            drained += 1
            st = DBG_CONTINUE
            if ev.dwDebugEventCode == EXCEPTION_DEBUG_EVENT:
                code = ev.u.Exception.ExceptionRecord.ExceptionCode
                if code == EXCEPTION_SINGLE_STEP:
                    h = handles.get(ev.dwThreadId) or k32.OpenThread(THREAD_ALL, False, ev.dwThreadId)
                    if h:
                        set_dr(h, None, length)       # clears DR6/DR7 for that thread again
                elif code != EXCEPTION_BREAKPOINT:
                    st = DBG_EXCEPTION_NOT_HANDLED
            elif ev.dwDebugEventCode == CREATE_THREAD_DEBUG_EVENT:
                set_dr(ev.u.CreateThread.hThread, None, length)
            k32.ContinueDebugEvent(ev.dwProcessId, ev.dwThreadId, st)
        k32.DebugActiveProcessStop(pid)
        log(f"whowrites: watchpoint cleared, {drained} queued event(s) drained, detached")
    return hits


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--addr")
    ap.add_argument("--live", choices=["P1", "P2"], help="use the latest BattleFrameInput address from the UE4SS log")
    ap.add_argument("--len", type=int, default=2, choices=[1, 2, 4, 8])
    ap.add_argument("--hits", type=int, default=100000, help="safety cap; the run normally ends on --seconds")
    ap.add_argument("--seconds", type=float, default=10)
    ap.add_argument("--pid", type=int)
    ap.add_argument("--exe", default="SoulcaliburVI.exe")
    ap.add_argument("--log", default=DEFAULT_LOG)
    a = ap.parse_args(argv)
    if a.live:
        from livescan import latest_battle
        fi = latest_battle(a.log).get("BattleFrameInput")
        if not fi:
            raise SystemExit("no LIVEINPUT BattleFrameInput address in the log")
        addr = fi + (0x3E0 if a.live == "P1" else 0x470)
    else:
        addr = int(a.addr, 16)
    pid = a.pid or find_pid(a.exe)
    print(f"whowrites: pid {pid}, watching writes to 0x{addr:X}", flush=True)
    hits = watch(pid, addr, a.len, a.hits, a.seconds, log=lambda s: print(s, flush=True))
    print(f"whowrites: {sum(hits.values())} writes trapped", flush=True)
    for rip, n in hits.most_common(10):
        mod, base = module_of(pid, rip)
        print(f"  RIP after write 0x{rip:X}  = {mod}+0x{rip - base:X}  x{n}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
