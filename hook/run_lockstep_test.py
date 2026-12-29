# SPDX-License-Identifier: MIT
"""Two-instance lockstep test: two stand-in "PCs" running sc6hook.dll in netplay mode, joined by bridge/src/netrelay.js.
Passes if both instances fed the game the same (player0, player1) input on every frame, equal to each side's local pad
delayed by D frames (0 for the first D frames of each round).

Usage: python hook/run_lockstep_test.py [--latency 40] [--jitter 15] [--loss 0.05] [--delay 3] [--frames 1500]
"""
import argparse, os, shutil, subprocess, sys, tempfile, time

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(here)
ap = argparse.ArgumentParser()
ap.add_argument("--latency", type=float, default=40)
ap.add_argument("--jitter", type=float, default=15)
ap.add_argument("--loss", type=float, default=0.05)
ap.add_argument("--delay", type=int, default=3)
ap.add_argument("--frames", type=int, default=1500)
ap.add_argument("--change", type=int, default=800, help="frame index where the round changes")
ap.add_argument("--intro", type=int, default=300, help="round-9 intro frames before round 0")
ap.add_argument("--late", type=int, default=37, help="PC 2 first sees the battle this many intro frames late")
a = ap.parse_args()
first_gt = {1: 0, 2: a.late}

work = tempfile.mkdtemp(prefix="sc6lockstep-")
dirs = {}
for side in (1, 2):
    d = os.path.join(work, f"pc{side}")
    os.makedirs(d)
    for f in ("sc6hook.dll", "test_net.exe"):
        shutil.copy(os.path.join(here, "out", f), d)
    dirs[side] = d
ports = {1: 7481, 2: 7482}
secs = int((a.frames + a.intro) * 0.006) + 25
relay = subprocess.Popen(["node", os.path.join(root, "bridge", "src", "netrelay.js"), "--a", str(ports[1]), "--b", str(ports[2]),
                          "--latency", str(a.latency), "--jitter", str(a.jitter), "--loss", str(a.loss), "--seconds", str(secs)],
                         stdout=subprocess.PIPE, text=True)
time.sleep(0.5)
procs = [subprocess.Popen([os.path.join(dirs[s], "test_net.exe"), dirs[s], str(s), str(ports[s]), str(a.delay),
                           str(a.frames), str(a.change), str(a.intro), str(first_gt[s])],
                          stdout=subprocess.PIPE, text=True) for s in (1, 2)]
for p in procs:
    p.wait(timeout=secs + 30)
relay.terminate()
relay_out = relay.communicate()[0].strip()

def load(side):
    rows = {}
    for line in open(os.path.join(dirs[side], "used.txt")):
        r, gt, o0, o1 = line.split()
        rows[(int(r), int(gt))] = (int(o0, 16), int(o1, 16))
    return rows

u1, u2 = load(1), load(2)
D = a.delay
mismatch = wrong = 0
for k in sorted(set(u1) | set(u2)):
    v1, v2 = u1.get(k), u2.get(k)
    r, gt = k
    if r == 9 and (v1 is None or v2 is None):
        v1 = v1 if v1 is not None else v2      # the late PC never saw these intro frames: only check the other one
        v2 = v1
    exp = (0, 0) if (r == 9 or gt < D) else ((1 << 12) | ((gt - D) & 0x3FF), (2 << 12) | ((gt - D) & 0x3FF))
    if v1 != v2:
        mismatch += 1
        if mismatch <= 5: print(f"  MISMATCH frame {k}: pc1 {v1} pc2 {v2}")
    if v1 != exp:
        wrong += 1
        if wrong <= 5: print(f"  WRONG frame {k}: got {v1} expected {exp}")
log = lambda s: [l for l in open(os.path.join(dirs[s], "sc6hook.log")) if "netplay:" in l][-1:]
print(f"frames pc1={len(u1)} pc2={len(u2)}  mismatches={mismatch}  wrong={wrong}")
print("relay:", relay_out.splitlines()[-1] if relay_out else "?")
for s in (1, 2):
    for l in log(s): print(f"pc{s} {l.strip()}")
fight1 = sum(1 for k in u1 if k[0] != 9)
fight2 = sum(1 for k in u2 if k[0] != 9)
print(f"fight frames pc1={fight1} pc2={fight2} (expected {a.frames}); intro frames pc1={len(u1) - fight1} pc2={len(u2) - fight2}")
print("PASS" if mismatch == 0 and wrong == 0 and fight1 == fight2 == a.frames else "FAIL")
print("work dir:", work)
