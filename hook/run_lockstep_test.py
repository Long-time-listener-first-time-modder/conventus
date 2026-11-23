"""Two-instance lockstep test: two stand-in "PCs" running sc6hook.dll in netplay mode, joined by tools/netrelay.js.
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
a = ap.parse_args()

work = tempfile.mkdtemp(prefix="sc6lockstep-")
dirs = {}
for side in (1, 2):
    d = os.path.join(work, f"pc{side}")
    os.makedirs(d)
    for f in ("sc6hook.dll", "test_net.exe"):
        shutil.copy(os.path.join(here, "out", f), d)
    dirs[side] = d
ports = {1: 7481, 2: 7482}
secs = int(a.frames * 0.006) + 25
relay = subprocess.Popen(["node", os.path.join(root, "tools", "netrelay.js"), "--a", str(ports[1]), "--b", str(ports[2]),
                          "--latency", str(a.latency), "--jitter", str(a.jitter), "--loss", str(a.loss), "--seconds", str(secs)],
                         stdout=subprocess.PIPE, text=True)
time.sleep(0.5)
procs = [subprocess.Popen([os.path.join(dirs[s], "test_net.exe"), dirs[s], str(s), str(ports[s]), str(a.delay),
                           str(a.frames), str(a.change)], stdout=subprocess.PIPE, text=True) for s in (1, 2)]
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
    exp = (0, 0) if gt < D else ((1 << 12) | ((gt - D) & 0x3FF), (2 << 12) | ((gt - D) & 0x3FF))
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
print("PASS" if mismatch == 0 and wrong == 0 and len(u1) == len(u2) == a.frames else "FAIL")
print("work dir:", work)
