# SPDX-License-Identifier: MIT
"""Offline test of the rollback lab (hook/rblab.inc.c) against hook/test_rblab.exe.

Case 1 (det): a deterministic toy sim -> every rep must report DETERMINISTIC and "state after load EQUALS".
Case 2 (nondet): the toy sim uses state the serializer does not save -> every rep must report DIVERGED and dump streams.
Usage: python hook/run_rblab_test.py   (after hook/build.bat)
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")


def run(case, k=200, reps=3, frames=2000):
    d = tempfile.mkdtemp(prefix=f"rblab_{case}_")
    shutil.copy(os.path.join(OUT, "sc6hook.dll"), d)
    r = subprocess.run([os.path.join(OUT, "test_rblab.exe"), d, str(frames), case, str(k), str(reps)],
                       capture_output=True, text=True, timeout=120)
    print(r.stdout.strip())
    rb = open(os.path.join(d, "sc6hook_rb.txt")).read() if os.path.exists(os.path.join(d, "sc6hook_rb.txt")) else ""
    log = open(os.path.join(d, "sc6hook.log")).read()
    return d, rb, log


def main():
    ok = True
    d, rb, log = run("det")
    print(rb)
    results = re.findall(r"RESULT (\w+)", rb)
    loads = re.findall(r"state after load (EQUALS|DIFFERS FROM)", rb)
    if results != ["DETERMINISTIC"] * 3 or loads != ["EQUALS"] * 3 or "ABORTED" in rb:
        print("FAIL det case:", results, loads); ok = False
    d2, rb2, log2 = run("nondet")
    print(rb2)
    results2 = re.findall(r"RESULT (\w+)", rb2)
    if results2 != ["DIVERGED"] * 3 or not os.path.exists(os.path.join(d2, "sc6hook_rb_a.bin")):
        print("FAIL nondet case:", results2); ok = False
    if "TEST override" not in log:
        print("FAIL: lab did not use the test override"); ok = False
    print("PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
